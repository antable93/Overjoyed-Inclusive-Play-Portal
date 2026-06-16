const participantsByKey = new Map();
let activeParticipantKey = null;
const pendingJoinedParticipantKeys = new Set();
const participantViewportByClientIndex = new Map();
let lastBroadcastActiveParticipantClientIndex = null;

const GET_PARTICIPANTS_TIMEOUT_MS = 5000;
const REFRESH_PARTICIPANTS_TIMEOUT_MS = 7000;
const RUNTIME_SENDMESSAGE_TIMEOUT_MS = 1500;
const POPUP_MIN_WIDTH_PX = 320;
const POPUP_MIN_HEIGHT_PX = 240;
const POPUP_FALLBACK_WIDTH_PX = 600;
const POPUP_FALLBACK_HEIGHT_PX = 600;
const POPUP_GUTTER_WIDTH_PX = 500;
const HOST_PARTICIPANT_NAME = "anthony at jett foundation";
const DEBUG_LOGS = false;

function debugLog(...args) {
	if (!DEBUG_LOGS) {
		return;
	}

	console.log(...args);
}

function withTimeout(promise, timeoutMs, label) {
	let timeoutId;

	const timeoutPromise = new Promise((_, reject) => {
		timeoutId = setTimeout(() => {
			reject(new Error(`${label} timed out after ${timeoutMs}ms`));
		}, timeoutMs);
	});

	return Promise.race([promise, timeoutPromise]).finally(() => {
		clearTimeout(timeoutId);
	});
}

function getClientIndex(participant) {
	if (!participant || typeof participant !== "object") {
		return null;
	}

	const rawIndex = participant.client_index ?? participant.clientIndex ?? null;
	return Number.isFinite(Number(rawIndex)) ? Number(rawIndex) : rawIndex;
}

function participantKey(participant) {
	const index = getClientIndex(participant);
	if (index !== null && index !== undefined) {
		return `client:${index}`;
	}

	const name = typeof participant?.name === "string" ? participant.name.trim().toLowerCase() : "";
	if (name) {
		return `name:${name}`;
	}

	return null;
}

function participantsSnapshot() {
	return Array.from(participantsByKey.values()).map((participant) => ({
		name: participant.name ?? null,
		client_index: getClientIndex(participant),
		self: Boolean(participant.self)
	}));
}

function participantNamesSnapshot() {
	return participantsSnapshot()
		.map((participant) => participant.name)
		.filter((name) => typeof name === "string" && name.length > 0);
}

function getActiveParticipant() {
	return activeParticipantKey ? participantsByKey.get(activeParticipantKey) ?? null : null;
}

function getSelfParticipant() {
	return Array.from(participantsByKey.values()).find((participant) => participant?.self === true) ?? null;
}

function getSelfParticipantKey() {
	const selfParticipant = getSelfParticipant();
	return selfParticipant ? participantKey(selfParticipant) : null;
}

function getHostParticipantKey() {
	for (const participant of participantsByKey.values()) {
		if (normalizeParticipantName(participant?.name) === HOST_PARTICIPANT_NAME) {
			return participantKey(participant);
		}
	}

	for (const participant of participantsByKey.values()) {
		if (participant && getClientIndex(participant) === 0) {
			return participantKey(participant);
		}
	}

	for (const participant of participantsByKey.values()) {
		if (participant && participant.self === true) {
			return participantKey(participant);
		}
	}

	return null;
}

function safeStringify(value) {
	try {
		return JSON.stringify(value);
	} catch {
		return "{}";
	}
}

function debugBroadcast(step, data = {}) {
	if (!DEBUG_LOGS) {
		return;
	}

	const payload = {
		type: "bga_debug",
		source: "background-BGA",
		step,
		participants: participantsSnapshot(),
		data,
		timestamp: Date.now()
	};

	debugLog("[background-BGA]", step, data);

	if (browser.webfuseSession && typeof browser.webfuseSession.broadcastMessage === "function") {
		browser.webfuseSession.broadcastMessage(safeStringify(payload));
	}
}

function getParticipantListMessage() {
	const activeParticipant = getActiveParticipant();
	const hostParticipantKey = getHostParticipantKey();
	const selfParticipant = getSelfParticipant();
	const selfParticipantKey = selfParticipant ? participantKey(selfParticipant) : null;

	return {
		action: "participant_list",
		participants: participantNamesSnapshot(),
		isHost: Boolean(hostParticipantKey && selfParticipantKey && hostParticipantKey === selfParticipantKey),
		activeParticipantName: activeParticipant && typeof activeParticipant.name === "string"
			? activeParticipant.name
			: null
	};
}

function getPopupController() {
	return browser?.browserAction ?? browser?.action ?? null;
}

function isLocalParticipantHost() {
	const hostParticipantKey = getHostParticipantKey();
	const selfParticipantKey = getSelfParticipantKey();
	return Boolean(hostParticipantKey && selfParticipantKey && hostParticipantKey === selfParticipantKey);
}

function forceOpenPopup() {
	const popupController = getPopupController();
	if (!popupController || typeof popupController.openPopup !== "function") {
		debugLog("[background-BGA] openPopup unavailable");
		return;
	}

	try {
		popupController.openPopup(true);
	} catch (errorWithKeepOpen) {
		try {
			popupController.openPopup();
		} catch (errorWithoutArgs) {
			debugLog("[background-BGA] openPopup failed", errorWithoutArgs ?? errorWithKeepOpen);
		}
	}
}

function closePopupIfNoPendingJoins() {
	if (pendingJoinedParticipantKeys.size > 0) {
		return;
	}

	const popupController = getPopupController();
	if (!popupController || typeof popupController.closePopup !== "function") {
		debugLog("[background-BGA] closePopup unavailable");
		return;
	}

	try {
		popupController.closePopup();
	} catch (error) {
		debugLog("[background-BGA] closePopup failed", error);
	}
}

function markPendingJoinAsControlled(participant) {
	const key = participantKey(participant);
	if (!key || !pendingJoinedParticipantKeys.has(key)) {
		return;
	}

	pendingJoinedParticipantKeys.delete(key);
	closePopupIfNoPendingJoins();
}

function syncLocalPopupForActiveParticipantClientIndex(activeClientIndex) {
	if (isLocalParticipantHost()) {
		lastBroadcastActiveParticipantClientIndex = Number.isFinite(Number(activeClientIndex))
			? Number(activeClientIndex)
			: lastBroadcastActiveParticipantClientIndex;
		return;
	}

	const selfClientIndex = getClientIndex(getSelfParticipant());
	if (!Number.isFinite(Number(selfClientIndex))) {
		return;
	}

	const normalizedActiveClientIndex = Number.isFinite(Number(activeClientIndex))
		? Number(activeClientIndex)
		: null;
	const previousActiveClientIndex = lastBroadcastActiveParticipantClientIndex;
	lastBroadcastActiveParticipantClientIndex = normalizedActiveClientIndex;

	if (normalizedActiveClientIndex === Number(selfClientIndex)) {
		closePopupIfNoPendingJoins();
		return;
	}

	if (previousActiveClientIndex === Number(selfClientIndex)) {
		forceOpenPopup();
	}
}

function cacheParticipantViewport(viewport) {
	const clientIndex = getClientIndex({ clientIndex: viewport?.clientIndex, client_index: viewport?.clientIndex });
	if (!Number.isFinite(Number(clientIndex))) {
		return;
	}

	participantViewportByClientIndex.set(Number(clientIndex), {
		width: sanitizePopupDimension(viewport?.width, POPUP_MIN_WIDTH_PX, POPUP_FALLBACK_WIDTH_PX),
		height: sanitizePopupDimension(viewport?.height, POPUP_MIN_HEIGHT_PX, POPUP_FALLBACK_HEIGHT_PX)
	});
}

function broadcastParticipantViewport(viewport) {
	if (!browser.webfuseSession || typeof browser.webfuseSession.broadcastMessage !== "function") {
		return;
	}

	browser.webfuseSession.broadcastMessage(safeStringify({
		type: "bga_popup_viewport",
		clientIndex: viewport?.clientIndex,
		width: viewport?.width,
		height: viewport?.height
	}));
}

function broadcastActiveParticipantClientIndex(clientIndex) {
	if (!browser.webfuseSession || typeof browser.webfuseSession.broadcastMessage !== "function") {
		return;
	}

	browser.webfuseSession.broadcastMessage(safeStringify({
		type: "bga_tab_control_changed",
		clientIndex
	}));
	}

function maybeSetSessionSizeForParticipantClientIndex(clientIndex) {
	if (!isLocalParticipantHost()) {
		return;
	}

	if (!browser.webfuseSession || typeof browser.webfuseSession.setScreenSize !== "function") {
		return;
	}

	const viewport = participantViewportByClientIndex.get(Number(clientIndex));
	if (!viewport) {
		return;
	}

	try {
		browser.webfuseSession.setScreenSize(viewport.width, viewport.height, false);
	} catch (error) {
		debugLog("[background-BGA] setScreenSize failed", clientIndex, error);
	}
}

async function publishParticipantList() {
	if (!browser.runtime || typeof browser.runtime.sendMessage !== "function") {
		return;
	}

	await withTimeout(
		Promise.resolve(browser.runtime.sendMessage(getParticipantListMessage())),
		RUNTIME_SENDMESSAGE_TIMEOUT_MS,
		"runtime.sendMessage(participant_list)"
	).catch((error) => {
		debugLog("[background-BGA] publishParticipantList skipped", String(error));
	});
}


function getHostParticipant() {
	const hostKey = getHostParticipantKey();
	return hostKey ? participantsByKey.get(hostKey) ?? null : null;
}

function normalizeParticipantName(name) {
	if (typeof name !== "string") {
		return "";
	}

	return name.trim().toLowerCase();
}

function findParticipantByName(name) {
	const targetName = normalizeParticipantName(name);
	if (!targetName) {
		return null;
	}

	for (const participant of participantsByKey.values()) {
		if (normalizeParticipantName(participant?.name) === targetName) {
			return participant;
		}
	}

	return null;
}

async function transferTabControl(clientIndex) {
	debugLog("[background-BGA] attempting to transfer tab control to client index", clientIndex);
	if (!browser.webfuseSession || typeof browser.webfuseSession.transferTabControl !== "function") {
		debugLog("[background-BGA] transferTabControl unavailable");
		return false;
	}

	if (!Number.isFinite(Number(clientIndex))) {
		debugLog("[background-BGA] transferTabControl invalid clientIndex", clientIndex);
		return false;
	}

	try {
		browser.webfuseSession.revokeTabControl();
		const result = browser.webfuseSession.transferTabControl(Number(clientIndex));
		if (result && typeof result.then === "function") {
			await result;
		}

		debugLog("[background-BGA] transferTabControl succeeded", Number(clientIndex));
		return true;
	} catch (error) {
		debugLog("[background-BGA] transferTabControl failed", Number(clientIndex), error);
		return false;
	}
}

async function passTabControlToNextParticipant() {
	const participants = participantsSnapshot().filter((participant) => Boolean(participantKey(participant)));
	if (!participants.length) {
		activeParticipantKey = null;
		await publishParticipantList();
		debugLog("[background-BGA] no participants available for tab control");
		return null;
	}

	const hostParticipant = getHostParticipant();
	if (!hostParticipant) {
		debugLog("[background-BGA] host participant unavailable");
		return null;
	}

	const hostParticipantKey = participantKey(hostParticipant);
	const otherParticipants = participants.filter((participant) => participantKey(participant) !== hostParticipantKey);
	if (!otherParticipants.length) {
		activeParticipantKey = hostParticipantKey;
		await publishParticipantList();
		debugLog("[background-BGA] no non-host participant available for tab control");
		return hostParticipant;
	}

	const currentParticipantKey = activeParticipantKey;
	const currentIsHost = currentParticipantKey === hostParticipantKey;
	const nextParticipant = (currentIsHost || !currentParticipantKey)
		? otherParticipants[0]
		: hostParticipant;

	const nextParticipantKey = participantKey(nextParticipant);
	debugLog("[background-BGA] transfer target", {
		activeParticipantKey,
		hostParticipant: {
			name: hostParticipant.name ?? null,
			client_index: hostParticipant.client_index ?? null
		},
		nextParticipant: {
			name: nextParticipant.name ?? null,
			client_index: nextParticipant.client_index ?? null
		},
		participants
	});

	const didChangeControl = await transferTabControl(nextParticipant.client_index);

	if (!didChangeControl) {
		debugLog("[background-BGA] failed to pass tab control", nextParticipant);
		return null;
	}

	activeParticipantKey = nextParticipantKey;
	markPendingJoinAsControlled(nextParticipant);
	broadcastActiveParticipantClientIndex(nextParticipant.client_index);
	maybeSetSessionSizeForParticipantClientIndex(nextParticipant.client_index);
	syncLocalPopupForActiveParticipantClientIndex(nextParticipant.client_index);
	await publishParticipantList();
	debugLog("[background-BGA] tab control passed", nextParticipant);
	return nextParticipant;
}

async function passTabControlToParticipantName(hotseatPlayerName) {
	const participant = findParticipantByName(hotseatPlayerName);
	if (!participant) {
		debugLog("[background-BGA] hotseat target participant not found", hotseatPlayerName);
		if (browser.webfuseSession && typeof browser.webfuseSession.revokeTabControl === "function") {
			try {
				await Promise.resolve(browser.webfuseSession.revokeTabControl());
				debugLog("[background-BGA] revoked tab control because hotseat target was not found");
			} catch (error) {
				debugLog("[background-BGA] failed to revoke tab control after missing hotseat target", error);
			}
		}
		return null;
	}

	const participantClientIndex = getClientIndex(participant);
	if (!Number.isFinite(Number(participantClientIndex))) {
		debugLog("[background-BGA] hotseat target missing valid client index", participant);
		return null;
	}

	const didChangeControl = await transferTabControl(participantClientIndex);
	if (!didChangeControl) {
		debugLog("[background-BGA] failed to pass tab control to hotseat target", participant);
		return null;
	}

	activeParticipantKey = participantKey(participant);
	markPendingJoinAsControlled(participant);
	broadcastActiveParticipantClientIndex(participantClientIndex);
	maybeSetSessionSizeForParticipantClientIndex(participantClientIndex);
	syncLocalPopupForActiveParticipantClientIndex(participantClientIndex);
	await publishParticipantList();
	debugLog("[background-BGA] tab control passed to hotseat target", participant);
	return participant;
}

async function revokeTabControlToHost() {
	if (!browser.webfuseSession || typeof browser.webfuseSession.revokeTabControl !== "function") {
		debugLog("[background-BGA] revokeTabControl unavailable");
		return false;
	}

	try {
		await Promise.resolve(browser.webfuseSession.revokeTabControl());
		activeParticipantKey = getHostParticipantKey();
		broadcastActiveParticipantClientIndex(0);
		syncLocalPopupForActiveParticipantClientIndex(0);
		await publishParticipantList();
		debugLog("[background-BGA] tab control revoked to host");
		return true;
	} catch (error) {
		debugLog("[background-BGA] revokeTabControl failed", error);
		return false;
	}
}

async function refreshParticipants(reason) {
	debugLog("[background-BGA] refreshParticipants start", reason);

	if (!browser.webfuseSession || typeof browser.webfuseSession.getParticipants !== "function") {
		debugBroadcast("getParticipants unavailable", { reason });
		return;
	}

	try {
		const participants = await withTimeout(
			Promise.resolve(browser.webfuseSession.getParticipants()),
			GET_PARTICIPANTS_TIMEOUT_MS,
			"getParticipants"
		);
		participantsByKey.clear();

		for (const participant of participants) {
			const key = participantKey(participant);
			if (key) {
				participantsByKey.set(key, participant);
			}
		}

		if (activeParticipantKey && !participantsByKey.has(activeParticipantKey)) {
			activeParticipantKey = null;
		}

		if (!activeParticipantKey) {
			activeParticipantKey = getHostParticipantKey();
		}

		debugBroadcast("participants refreshed", { reason, count: participantsByKey.size });
		await publishParticipantList();
		debugLog("[background-BGA] refreshParticipants done", { reason, count: participantsByKey.size });
	} catch (error) {
		debugLog("[background-BGA] refreshParticipants failed", reason, error);
		debugBroadcast("participants refresh failed", { reason, error: String(error) });
	}
}

function parseSessionPayload(rawMessage) {
	if (typeof rawMessage === "string") {
		try {
			return JSON.parse(rawMessage);
		} catch {
			return rawMessage;
		}
	}

	if (
		rawMessage
		&& typeof rawMessage === "object"
		&& rawMessage.payload
		&& typeof rawMessage.payload === "object"
		&& typeof rawMessage.payload.message === "string"
	) {
		try {
			return JSON.parse(rawMessage.payload.message);
		} catch {
			return rawMessage.payload.message;
		}
	}

	if (rawMessage && typeof rawMessage === "object" && typeof rawMessage.message === "string") {
		try {
			return JSON.parse(rawMessage.message);
		} catch {
			return rawMessage.message;
		}
	}

	return rawMessage;
}

function applyJoinOrLeaveEvent(sessionMessage) {
	if (!sessionMessage || typeof sessionMessage !== "object") {
		return false;
	}

	if (sessionMessage.event_type === "participant_joined") {
		const key = participantKey(sessionMessage);
		if (key) {
			participantsByKey.set(key, sessionMessage);
			if (sessionMessage.self === true || key === getSelfParticipantKey()) {
				pendingJoinedParticipantKeys.add(key);
				forceOpenPopup();
			}
		}

		debugBroadcast("participant joined", { participant: sessionMessage });
		refreshParticipants("participant_joined");
		return true;
	}

	if (sessionMessage.event_type === "participant_left") {
		const key = participantKey(sessionMessage);
		if (key) {
			participantsByKey.delete(key);
			pendingJoinedParticipantKeys.delete(key);
			closePopupIfNoPendingJoins();
		}

		debugBroadcast("participant left", { participant: sessionMessage });
		refreshParticipants("participant_left");
		return true;
	}

	return false;
}

async function handleWebfuseMessage(rawMessage) {
	debugLog("[background-BGA] handleWebfuseMessage received", rawMessage);
	const parsed = parseSessionPayload(rawMessage);

	if (applyJoinOrLeaveEvent(parsed)) {
		return;
	}

	if (parsed && typeof parsed === "object" && parsed.type === "bga_popup_viewport") {
		cacheParticipantViewport(parsed);
		maybeSetSessionSizeForParticipantClientIndex(parsed.clientIndex);
		return;
	}

	if (parsed && typeof parsed === "object" && parsed.type === "bga_tab_control_changed") {
		syncLocalPopupForActiveParticipantClientIndex(parsed.clientIndex);
		return;
	}

	if (parsed && typeof parsed === "object" && parsed.type === "bga_hotseat_detected") {
		const hotseatPlayerName = typeof parsed.hotseatPlayerName === "string" ? parsed.hotseatPlayerName : null;
		debugBroadcast("hotseat message received from content", {
			pageUrl: parsed.pageUrl ?? null,
			detector: parsed.detector ?? null,
			detectorSource: parsed.source ?? null,
			hotseatPlayerName
		});

		try {
			await withTimeout(
				refreshParticipants("hotseat_msg_detected"),
				REFRESH_PARTICIPANTS_TIMEOUT_MS,
				"refreshParticipants(webfuse hotseat)"
			);
		} catch (error) {
			debugLog("[background-BGA] hotseat refresh timed out (webfuse), proceeding with cached participants", error);
		}
		const nextParticipant = hotseatPlayerName
			? await passTabControlToParticipantName(hotseatPlayerName)
			: await passTabControlToNextParticipant();

		debugBroadcast("hotseat transfer attempted", {
			trigger: "webfuseSession.on",
			nextParticipant: nextParticipant ? {
				name: nextParticipant.name ?? null,
				client_index: nextParticipant.client_index ?? null
			} : null
		});
		return;
	}
}

async function handleRuntimeMessage(message) {
	debugLog("[background-BGA] handleRuntimeMessage received", message);

	if (message && typeof message === "object" && message.action === "popup_ready") {
		resizePopupToViewport(message.popupSize);
		cacheParticipantViewport(message.popupSize);
		broadcastParticipantViewport(message.popupSize);
		maybeSetSessionSizeForParticipantClientIndex(message.popupSize?.clientIndex);
		await withTimeout(
			refreshParticipants("popup_ready"),
			REFRESH_PARTICIPANTS_TIMEOUT_MS,
			"refreshParticipants(popup_ready)"
		);
		return getParticipantListMessage();
	}

	if (message && typeof message === "object" && message.action === "revoke_tab_control") {
		const didRevoke = await revokeTabControlToHost();
		return { ack: didRevoke ? "revoke_tab_control" : null };
	}

	const isContentHotseatMessage = Boolean(
		message
		&& typeof message === "object"
		&& message.target === "background"
		&& message.action === "hotseat sent"
		&& message.from === "content"
	);

	if (!isContentHotseatMessage) {
		return null;
	}

	const hotseatPlayerName = typeof message.hotseatPlayerName === "string" ? message.hotseatPlayerName : null;

	debugLog("hotseat received");
	try {
		await withTimeout(
			refreshParticipants("hotseat_msg_detected_runtime"),
			REFRESH_PARTICIPANTS_TIMEOUT_MS,
			"refreshParticipants(runtime hotseat)"
		);
	} catch (error) {
		debugLog("[background-BGA] hotseat refresh timed out (runtime), proceeding with cached participants", error);
	}
	const nextParticipant = hotseatPlayerName
		? await passTabControlToParticipantName(hotseatPlayerName)
		: await passTabControlToNextParticipant();

	debugBroadcast("hotseat message received from content", {
		pageUrl: message.url ?? null,
		detector: "div.hotseat_msg|div#hotseat_msg",
		detectorSource: "runtime.sendMessage",
		hotseatPlayerName,
		nextParticipant: nextParticipant ? {
			name: nextParticipant.name ?? null,
			client_index: nextParticipant.client_index ?? null
		} : null
	});

	return { ack: "hotseat received" };
}

function sanitizePopupDimension(value, minimum, fallback) {
	const numericValue = Number(value);
	if (!Number.isFinite(numericValue)) {
		return fallback;
	}

	return Math.max(Math.round(numericValue), minimum);
}

function resizePopupToViewport(popupSize) {
	if (!browser.browserAction || typeof browser.browserAction.resizePopup !== "function") {
		debugLog("[background-BGA] browserAction.resizePopup unavailable");
		return;
	}

	const width = sanitizePopupDimension(
		popupSize?.width,
		POPUP_MIN_WIDTH_PX,
		POPUP_FALLBACK_WIDTH_PX
	);
	const height = sanitizePopupDimension(
		popupSize?.height,
		POPUP_MIN_HEIGHT_PX,
		POPUP_FALLBACK_HEIGHT_PX
	);
	const shouldAddPhoneGutter = popupSize?.isPhoneLayout === true || popupSize?.isNarrowLayout === true;

	try {
		browser.browserAction.resizePopup(
			shouldAddPhoneGutter ? width + POPUP_GUTTER_WIDTH_PX : width,
			height
		);
	} catch (error) {
		debugLog("[background-BGA] resizePopup failed", error);
	}
}

function initializeBackgroundBGA() {
	if (!browser.webfuseSession || !browser.webfuseSession.on || typeof browser.webfuseSession.on.addListener !== "function") {
		debugLog("[background-BGA] webfuseSession.on is unavailable");
		return;
	}

	debugBroadcast("background start");
	resizePopupToViewport();
	refreshParticipants("startup");

	browser.webfuseSession.on.addListener((message) => {
		handleWebfuseMessage(message);
	});

	if (browser.runtime && browser.runtime.onMessage && typeof browser.runtime.onMessage.addListener === "function") {
		browser.runtime.onMessage.addListener((message) => {
			return handleRuntimeMessage(message).catch((error) => {
				debugLog("[background-BGA] handleRuntimeMessage error", error);
				debugBroadcast("runtime message handling failed", { error: String(error) });
				return null;
			});
		});
	}

	debugBroadcast("listener attached");
}

initializeBackgroundBGA();
