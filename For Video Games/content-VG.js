const JOIN_TAB_CHECK_INTERVAL_MS = 2000;
const EXT_BRIDGE_CHANNEL = "overjoyed-webfuse-bridge";
const EXT_TO_PAGE = "extension-to-page";
const PAGE_TO_EXT = "page-to-extension";
const WEBFUSE_TARGET_ORIGINS = [
	"https://webfuse-com-p.webfuse.com",
	"https://webfuse.com",
];
const ENABLE_LEGACY_WEBFUSE_SENDSTATE_FORWARD = false;

let joinTabCheckTimer = null;

function getOriginFromUrl(value) {
	if (typeof value !== "string" || !value) {
		return null;
	}

	try {
		return new URL(value).origin;
	} catch {
		return null;
	}
}

function getWebfuseTargetOriginsFromSession(session) {
	const candidates = [
		getOriginFromUrl(session?.url),
		getOriginFromUrl(session?.sessionUrl),
		getOriginFromUrl(session?.iframeUrl),
		...WEBFUSE_TARGET_ORIGINS,
	].filter(Boolean);

	return [...new Set(candidates)];
}

function sendWebfuseMessageWithOriginFallback(session, payload) {
	const targetOrigins = getWebfuseTargetOriginsFromSession(session);
	let lastError = null;

	for (const origin of targetOrigins) {
		try {
			session.sendMessage(payload, origin);
			return true;
		} catch (error) {
			lastError = error;
		}
	}

	if (lastError) {
		console.warn("[OverjoyedBridge] Failed forwarding message to Webfuse session:", lastError);
	}

	return false;
}

function getPayloadText(payload) {
	if (typeof payload === "string") {
		return payload;
	}

	if (typeof payload?.message === "string") {
		return payload.message;
	}

	return "";
}

(function (w, e, b, f, u, s) {
    w[f] = w[f] || {
        initSpace: function () {
            return new Promise(resolve => {
                w[f].q = arguments;
                w[f].resolve = resolve;
            });
        },
    };
    u = e.createElement(b);
    s = e.getElementsByTagName(b)[0];
    u.async = 1;
    u.src = 'https://webfuse.com/surfly.js';
    s.parentNode.insertBefore(u, s);
})(window, document, 'script', 'webfuse');

webfuse.initSpace('wk_azRmWG7bu1oRVQue30PUgMzWu_OIzXld', '3052', { 
    session_autorestore_enabled: false
})
 .then(space => {
    const session = space.session();

browser.webfuseSession.on.addListener((payload) => {
	if (!ENABLE_LEGACY_WEBFUSE_SENDSTATE_FORWARD) {
		return;
	}

	const payloadText = getPayloadText(payload);

	const isSendStatePayload = payloadText.includes("|Overjoyed - X:") && payloadText.includes("Action:");
	if (!isSendStatePayload) {
		return;
	}

	sendWebfuseMessageWithOriginFallback(session, payloadText);
	});

    // Start the Session
         space.button({ position: 'topleft' });
		
		})
  .catch(function (error) {
    console.error('Failed:', error);
  });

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
	const TARGET_ORIGINS = ${JSON.stringify(WEBFUSE_TARGET_ORIGINS)};

	const getOriginFromUrl = (value) => {
		if (typeof value !== "string" || !value) {
			return null;
		}

		try {
			return new URL(value).origin;
		} catch {
			return null;
		}
	};

	const sendWithOriginFallback = (session, payload) => {
		const candidates = [
			getOriginFromUrl(session && (session.url || session.sessionUrl || session.iframeUrl)),
			...TARGET_ORIGINS,
		].filter(Boolean);

		const uniqueCandidates = [...new Set(candidates)];
		let lastError = null;

		for (const origin of uniqueCandidates) {
			try {
				session.sendMessage(payload, origin);
				return true;
			} catch (error) {
				lastError = error;
			}
		}

		if (lastError) {
			console.warn("[OverjoyedBridge] Failed to send message to Webfuse session:", lastError);
		}

		return false;
	};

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

		sendWithOriginFallback(session, outgoing);
	});
})();`;

	(document.documentElement || document.head || document.body).appendChild(script);
	script.remove();
}

function requestJoinTabCheck() {
	browser.runtime.sendMessage({ action: "check_join_tab" }).catch(() => undefined);
}
browser.runtime.onMessage.addListener((message) => {
	console.debug("[OverjoyedBridge] runtime message received", message?.action || "unknown");
	if (message && message.action === "overjoyed_sendstate") {
		window.postMessage(
			{
				channel: "overjoyed-wisej",
				type: "sendstate",
				payload: message.payload,
			},
			"*"
		);
		return;
	}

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
