const JOIN_TAB_CHECK_INTERVAL_MS = 2000;
const EXT_BRIDGE_CHANNEL = "overjoyed-webfuse-bridge";
const EXT_TO_PAGE = "extension-to-page";
const PAGE_TO_EXT = "page-to-extension";

let joinTabCheckTimer = null;

function injectWebfusePageBridge() {
	if (window.__overjoyedWebfuseExtBridgeInjected) {
		return;
	}

	window.__overjoyedWebfuseExtBridgeInjected = true;

	const script = document.createElement("script");
	script.textContent = `(() => {
	if (window.__overjoyedWebfusePageBridgeInstalled) {
		return;
	}

	window.__overjoyedWebfusePageBridgeInstalled = true;

	const CHANNEL = "${EXT_BRIDGE_CHANNEL}";
	const EXT_TO_PAGE_DIR = "${EXT_TO_PAGE}";
	const PAGE_TO_EXT_DIR = "${PAGE_TO_EXT}";

	const resolveSession = () => {
		if (!window.webfuse) {
			return null;
		}

		if (webfuse.isInsideSession && webfuse.currentSession) {
			return webfuse.currentSession;
		}

		if (typeof webfuse.listSessions === "function") {
			const sessions = webfuse.listSessions();
			if (sessions && sessions.length) {
				return sessions[0];
			}
		}

		return null;
	};

	const attachInboundListener = (session) => {
		if (!session || typeof session.on !== "function" || session.__overjoyedInboundAttached) {
			return;
		}

		session.__overjoyedInboundAttached = true;
		session.on("message", (currentSession, event) => {
			window.postMessage({
				channel: CHANNEL,
				direction: PAGE_TO_EXT_DIR,
				data: event && event.data ? event.data : null
			}, "*");
		});
	};

	const wireSessionListeners = () => {
		const existing = resolveSession();
		if (existing) {
			attachInboundListener(existing);
		}

		if (window.webfuse && typeof webfuse.on === "function") {
			webfuse.on("session_started", (session) => {
				attachInboundListener(session);
			});
		}
	};

	wireSessionListeners();

	window.addEventListener("message", (event) => {
		const data = event && event.data ? event.data : null;
		if (!data || data.channel !== CHANNEL || data.direction !== EXT_TO_PAGE_DIR) {
			return;
		}

		const session = resolveSession();
		if (!session || typeof session.sendMessage !== "function") {
			console.warn("[OverjoyedBridge] No Webfuse session available for sendMessage.");
			return;
		}

		const outgoing = {
			message: typeof data.message === "string" ? data.message : "testfunction",
			payload: data.payload
		};

		session.sendMessage(outgoing, window.location.origin);
	});
})();`;

	(document.documentElement || document.head || document.body).appendChild(script);
	script.remove();
}

function requestJoinTabCheck() {
	browser.runtime.sendMessage({ action: "check_join_tab" }).catch(() => undefined);
}

function ensureJoinTabCheckLoop() {
	if (joinTabCheckTimer !== null) {
		return;
	}

	joinTabCheckTimer = window.setInterval(() => {
		if (!document.hidden) {
			requestJoinTabCheck();
		}
	}, JOIN_TAB_CHECK_INTERVAL_MS);
}

browser.runtime.onMessage.addListener((message) => {
	if (!message || message.action !== "webfuse_bridge_send") {
		return;
	}

	window.postMessage(
		{
			channel: EXT_BRIDGE_CHANNEL,
			direction: EXT_TO_PAGE,
			message: typeof message.message === "string" ? message.message : "testfunction",
			payload: message.payload,
		},
		"*"
	);
});

window.addEventListener("message", (event) => {
	const data = event && event.data ? event.data : null;
	if (!data || data.channel !== EXT_BRIDGE_CHANNEL || data.direction !== PAGE_TO_EXT) {
		return;
	}

	browser.runtime
		.sendMessage({ action: "webfuse_bridge_message", payload: data.data })
		.catch(() => undefined);
});

injectWebfusePageBridge();

requestJoinTabCheck();
ensureJoinTabCheckLoop();

document.addEventListener("visibilitychange", () => {
	if (!document.hidden) {
		requestJoinTabCheck();
	}
});
