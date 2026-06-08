let hotseatCurrentlyVisible = false;
let backgroundHotseatAlertShown = false;
let lastHotseatElement = null;
const DEBUG_LOGS = false;
const HOTSEAT_NOTIFY_COOLDOWN_MS = 1200;

let hotseatMaskObserver = null;
let observedHotseatMask = null;
let hotseatMaskAttachObserver = null;
let hotseatEvaluationPending = false;
let lastHotseatNotificationAt = 0;

function safeStringify(value) {
	try {
		return JSON.stringify(value);
	} catch {
		return "{}";
	}
}

function debugLog(step, data = {}) {
	if (!DEBUG_LOGS) {
		return;
	}

	const message = `[content-BGA] ${step}${Object.keys(data).length ? `\n${safeStringify(data)}` : ""}`;
	console.log(message);
}

function getHotseatMaskElement() {
	return document.querySelector("#hotseat_mask");
}

function getHotseatPlayerName() {
	const element = document.querySelector("#hotseat_mask_player_name .playername");
	if (!element) {
		return null;
	}

	const name = (element.textContent ?? "").trim();
	return name.length ? name : null;
}

function isHotseatMaskDisplayed(element) {
	if (!element || !element.isConnected) {
		return false;
	}

	return window.getComputedStyle(element).display === "block";
}

function notifyBackgroundHotseatDetected() {
	if (!browser.runtime || typeof browser.runtime.sendMessage !== "function") {
		debugLog("runtime.sendMessage unavailable");
		return;
	}

	const currentUrl = window.location.href;
	const now = Date.now();
	if (now - lastHotseatNotificationAt < HOTSEAT_NOTIFY_COOLDOWN_MS) {
		debugLog("skipping duplicate hotseat notification", {
			cooldownMs: HOTSEAT_NOTIFY_COOLDOWN_MS
		});
		return;
	}
	lastHotseatNotificationAt = now;

	const hotseatPlayerName = getHotseatPlayerName();

	browser.runtime.sendMessage({
		target: "background",
		action: "hotseat sent",
		from: "content",
		url: currentUrl,
		hotseatPlayerName
	}).then((response) => {
		if (response && response.ack === "hotseat received") {
			debugLog("background acknowledged", response);
		}
	}).catch((error) => {
		debugLog("failed to notify background", { error: String(error) });
	});

	debugLog("hotseat detected and sent to background", { url: currentUrl, hotseatPlayerName });
}

function evaluateHotseatState(trigger) {
	const hotseatElement = getHotseatMaskElement();
	const visible = isHotseatMaskDisplayed(hotseatElement);
	const isReappearedElement = visible && hotseatElement !== lastHotseatElement;

	if (visible && (!hotseatCurrentlyVisible || isReappearedElement)) {
		hotseatCurrentlyVisible = true;
		lastHotseatElement = hotseatElement;
		debugLog("hotseat became visible", { trigger, reappeared: isReappearedElement });
		notifyBackgroundHotseatDetected();
		return;
	}

	if (!visible && hotseatCurrentlyVisible) {
		hotseatCurrentlyVisible = false;
		lastHotseatElement = null;
		debugLog("hotseat no longer visible", { trigger });
	}
}

function scheduleHotseatEvaluation(trigger) {
	if (hotseatEvaluationPending) {
		return;
	}

	hotseatEvaluationPending = true;
	const evaluate = () => {
		hotseatEvaluationPending = false;
		evaluateHotseatState(trigger);
	};

	if (typeof window.requestAnimationFrame === "function") {
		window.requestAnimationFrame(evaluate);
		return;
	}

	window.setTimeout(evaluate, 16);
}

function attachHotseatMaskObserver() {
	const hotseatMask = getHotseatMaskElement();
	if (!hotseatMask) {
		return false;
	}

	if (hotseatMaskObserver && observedHotseatMask === hotseatMask) {
		return true;
	}

	if (hotseatMaskObserver) {
		hotseatMaskObserver.disconnect();
		hotseatMaskObserver = null;
	}

	hotseatMaskObserver = new MutationObserver(() => {
		scheduleHotseatEvaluation("hotseat-mask-mutation");
	});

	hotseatMaskObserver.observe(hotseatMask, {
		attributes: true,
		attributeFilter: ["class", "style", "hidden", "aria-hidden"]
	});

	observedHotseatMask = hotseatMask;
	scheduleHotseatEvaluation("hotseat-mask-observed");
	debugLog("hotseat mask observer attached");
	return true;
}

function ensureHotseatMaskObserverAttached() {
	if (attachHotseatMaskObserver()) {
		if (hotseatMaskAttachObserver) {
			hotseatMaskAttachObserver.disconnect();
			hotseatMaskAttachObserver = null;
		}
		return;
	}

	if (hotseatMaskAttachObserver) {
		return;
	}

	hotseatMaskAttachObserver = new MutationObserver(() => {
		if (attachHotseatMaskObserver()) {
			hotseatMaskAttachObserver.disconnect();
			hotseatMaskAttachObserver = null;
		}
	});

	hotseatMaskAttachObserver.observe(document.documentElement, {
		childList: true,
		subtree: true
	});
}

function attachWebfuseDebugListener() {
	if (!DEBUG_LOGS) {
		return;
	}

	if (!browser.webfuseSession || !browser.webfuseSession.on || typeof browser.webfuseSession.on.addListener !== "function") {
		debugLog("webfuseSession.on unavailable");
		return;
	}

	browser.webfuseSession.on.addListener((rawMessage) => {
		let parsed = rawMessage;

		if (typeof rawMessage === "string") {
			try {
				parsed = JSON.parse(rawMessage);
			} catch {
				parsed = rawMessage;
			}
		} else if (
			rawMessage
			&& typeof rawMessage === "object"
			&& rawMessage.payload
			&& typeof rawMessage.payload === "object"
			&& typeof rawMessage.payload.message === "string"
		) {
			try {
				parsed = JSON.parse(rawMessage.payload.message);
			} catch {
				parsed = rawMessage.payload.message;
			}
		} else if (rawMessage && typeof rawMessage === "object" && typeof rawMessage.message === "string") {
			try {
				parsed = JSON.parse(rawMessage.message);
			} catch {
				parsed = rawMessage.message;
			}
		}

		const isBackgroundHotseatConfirmation = Boolean(
			parsed
			&& typeof parsed === "object"
			&& parsed.type === "bga_debug"
			&& parsed.step === "hotseat message received from content"
		);

		if (!isBackgroundHotseatConfirmation || backgroundHotseatAlertShown) {
			return;
		}

		backgroundHotseatAlertShown = true;
		debugLog("background hotseat confirmation", parsed.data ?? {});
	});

	debugLog("webfuse debug listener attached");
}

function startHotseatWatchers() {
	scheduleHotseatEvaluation("startup");
	ensureHotseatMaskObserverAttached();

	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) {
			ensureHotseatMaskObserverAttached();
			scheduleHotseatEvaluation("visibility");
		}
	});

	debugLog("hotseat watchers started");
}

function initializeContentBGA() {
	debugLog("content script start", { url: window.location.href });
	attachWebfuseDebugListener();
	startHotseatWatchers();
}

initializeContentBGA();
