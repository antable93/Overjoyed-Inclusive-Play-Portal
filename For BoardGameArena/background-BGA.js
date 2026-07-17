const TARGET_URL_FALLBACK = "https://boardgamearena.com/?" + Date.now() + "#player";
const LOG_PREFIX = "[BGA Background]";
const SOURCE_CODE_UPDATE_EVENT = "bga_source_code_update";
const MOVE_NON_HOST_TABS = "MOVE_NON_HOST_TABS";
const NAVIGATE_TARGET_URL_EVENT = "bga_navigate_target_url";
const HEAVY_PARTICIPANT_NAME = "anthony at jett foundation";
const handledParticipantIndexes = new Set();

// New variable for cross-tab syncing
let sharedPageTitleCode = null;


// Helper to handle browser/chrome namespace
const runtime = (typeof browser !== "undefined" && browser.runtime) ? browser.runtime : chrome.runtime;

function log(...args) {
	console.log(LOG_PREFIX, ...args);
}

function warn(...args) {
	console.warn(LOG_PREFIX, ...args);
}

function error(...args) {
	console.error(LOG_PREFIX, ...args);
}

function safeHasFunction(target, propertyName) {
	try {
		return typeof target?.[propertyName] === "function";
	} catch (caughtError) {
		error(`Failed to inspect session.${propertyName}`, caughtError);
		return false;
	}
}

function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function getParticipantName(participant) {
	if (!participant || typeof participant !== "object") {
		return null;
	}

	const nameKeys = ["name", "displayName", "username"];
	for (const key of nameKeys) {
		const value = participant[key];
		if (typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}

	return null;
}

function normalizeParticipantName(name) {
	return typeof name === "string" ? name.trim().toLowerCase() : "";
}

function isHeavyParticipantName(name) {
	return normalizeParticipantName(name) === HEAVY_PARTICIPANT_NAME;
}

async function shouldEnableHeavyBgaWork(session) {
	if (!session || typeof session.getParticipants !== "function") {
		return false;
	}

	try {
		const participants = await session.getParticipants();
		if (!Array.isArray(participants)) {
			return false;
		}

		const selfParticipant = participants.find((participant) => isSelfParticipant(participant)) || null;
		return isHeavyParticipantName(getParticipantName(selfParticipant));
	} catch (caughtError) {
		warn("Unable to resolve participant identity for heavy BGA gating", caughtError);
		return false;
	}
}

function readNumericField(record, keys) {
	if (!record || typeof record !== "object") {
		return null;
	}

	for (const key of keys) {
		const numericValue = Number(record[key]);
		if (Number.isFinite(numericValue)) {
			return numericValue;
		}
	}

	return null;
}

function isSelfParticipant(record) {
	if (!record || typeof record !== "object") {
		return false;
	}

	return Boolean(
		record.self === true ||
		record.isSelf === true ||
		record.is_self === true ||
		record.me === true
	);
}

function followParticipantByIndex(session, clientIndex) {
	if (typeof clientIndex !== "number") {
		throw new Error(`Invalid clientIndex: ${clientIndex}`);
	}

	if (safeHasFunction(session, "followParticipant")) {
		session.followParticipant(clientIndex);
		return;
	}

	if (safeHasFunction(session, "follow_participant")) {
		session.follow_participant(clientIndex);
		return;
	}

	throw new Error("No followParticipant/follow_participant method available on session API");
}

function ensurePlayerHash(targetUrl) {
	const trimmed = typeof targetUrl === "string" ? targetUrl.trim() : "";
	if (!trimmed) {
		return "";
	}

	try {
		const parsed = new URL(trimmed);
		if (!parsed.hash || parsed.hash === "#") {
			parsed.hash = "#player";
		}
		return parsed.toString();
	} catch {
		return trimmed;
	}
}

async function moveNonHostTabsToTargetUrl(targetUrl) {
	const normalizedTargetUrl = ensurePlayerHash(targetUrl);
	if (!normalizedTargetUrl) {
		throw new Error("targetUrl is required");
	}

	const session = getSessionApi();
	if (!session) {
		throw new Error("Webfuse Session API unavailable");
	}

	if (!safeHasFunction(session, "getParticipants")) {
		throw new Error("Required session method is unavailable (getParticipants)");
	}

	if (!safeHasFunction(session, "broadcastMessage")) {
		throw new Error("Required session method is unavailable (broadcastMessage)");
	}

	const participants = await session.getParticipants();
	if (!Array.isArray(participants) || !participants.length) {
		throw new Error("No participants available");
	}

	const selfParticipant = participants.find((participant) => isSelfParticipant(participant)) || null;
	const selfClientIndex = getParticipantClientIndex(selfParticipant);
	const hostHintParticipant = participants.find((participant) => participant?.host === true || participant?.isHost === true) || null;
	const hostHintClientIndex = getParticipantClientIndex(hostHintParticipant);
	const hostClientIndex = selfClientIndex !== null ? selfClientIndex : hostHintClientIndex;

	const candidateParticipants = participants.filter((participant) => {
		const participantClientIndex = getParticipantClientIndex(participant);
		return participantClientIndex !== null;
	});

	const dedupedCandidates = [];
	const seenIndexes = new Set();
	for (const participant of candidateParticipants) {
		const participantClientIndex = getParticipantClientIndex(participant);
		if (participantClientIndex === null || seenIndexes.has(participantClientIndex)) {
			continue;
		}

		seenIndexes.add(participantClientIndex);
		dedupedCandidates.push(participant);
	}

	const nonHostParticipants = dedupedCandidates.filter((participant) => {
		const participantClientIndex = getParticipantClientIndex(participant);
		if (participantClientIndex === null) {
			return false;
		}

		if (hostClientIndex === null) {
			return true;
		}

		return participantClientIndex !== hostClientIndex;
	});

	if (!nonHostParticipants.length) {
		throw new Error(
			`No non-host participants resolved (participants=${participants.length}, hostClientIndex=${String(hostClientIndex)}, sample=${JSON.stringify(participants.slice(0, 3))})`
		);
	}

	const targetClientIndexes = nonHostParticipants
		.map((participant) => getParticipantClientIndex(participant))
		.filter((value) => Number.isFinite(value));

	session.broadcastMessage(JSON.stringify({
		event_type: NAVIGATE_TARGET_URL_EVENT,
		targetUrl: normalizedTargetUrl,
		excludeClientIndex: hostClientIndex,
		targetClientIndexes,
		ts: Date.now(),
		source: "background"
	}));

	if (selfClientIndex !== null) {
		try {
			followParticipantByIndex(session, selfClientIndex);
		} catch (caughtError) {
			warn("Failed to restore host follow participant after move", caughtError);
		}
	}

	return {
		hostClientIndex,
		targetUrl: normalizedTargetUrl,
		participantsTotal: participants.length,
		nonHostTotal: nonHostParticipants.length,
		moved: [],
		failed: [],
		dispatched: true,
		dispatchMode: "relocate-broadcast",
		targetClientIndexes
	};
}
let latestSourceCode = null;
let latestSourceCodeVersion = 0;

function storeLatestSourceCode(code, source) {
	const nextSourceCode = typeof code === "string" && code.length ? code : null;
	const didChange = nextSourceCode !== latestSourceCode;
	latestSourceCode = nextSourceCode;
	if (didChange) {
		latestSourceCodeVersion += 1;
	}
	//console.log(didChange ? "[BG] Stored code length:" : "[BG] Source code unchanged length:", latestSourceCode ? latestSourceCode.length : 0, `(${source})`);
	return didChange;
}

function broadcastSourceCodeUpdate(code) {
	if (typeof code !== "string" || !code.length) {
		return;
	}

	const session = getSessionApi();
	if (!session || typeof session.broadcastMessage !== "function") {
		warn("Cannot broadcast source code update; broadcastMessage is unavailable");
		return;
	}

	try {
		session.broadcastMessage(JSON.stringify({
			event_type: SOURCE_CODE_UPDATE_EVENT,
			code,
			version: latestSourceCodeVersion,
			ts: Date.now()
		}));
		//console.log("[BG] Broadcast source code update length:", code.length);
	} catch (caughtError) {
		error("Failed to broadcast source code update", caughtError);
	}
}

function parseSessionMessage(message) {
	if (typeof message !== "string") {
		return message;
	}

	try {
		return JSON.parse(message);
	} catch {
		return message;
	}
}

function handleSourceCodeSessionMessage(message) {
	const payload = parseSessionMessage(message);
	if (!payload || typeof payload !== "object" || payload.event_type !== SOURCE_CODE_UPDATE_EVENT) {
		return false;
	}

	storeLatestSourceCode(payload.code, "session broadcast");
	return true;
}

runtime.onMessage.addListener((message) => {
	try {
		const messageType = message?.type;
		console.log("[BG] Received:", messageType);

		if (messageType === "SOURCE_CODE_UPDATE") {
			const didChange = storeLatestSourceCode(message.code, "runtime message");
			if (didChange) {
				broadcastSourceCodeUpdate(latestSourceCode);
			}

			return {
				ok: true,
				changed: didChange,
				version: latestSourceCodeVersion,
				code: latestSourceCode
			};
		}

		if (messageType === "GET_SOURCE_CODE") {
			const rawSinceVersion = Number(message?.sinceVersion);
			const sinceVersion = Number.isFinite(rawSinceVersion) ? rawSinceVersion : -1;
			const changed = latestSourceCodeVersion > sinceVersion;
			return {
				changed,
				version: latestSourceCodeVersion,
				code: changed ? latestSourceCode : null
			};
		}

		if (messageType === MOVE_NON_HOST_TABS) {
			const targetUrl = typeof message?.targetUrl === "string" ? message.targetUrl.trim() : "";
			if (!targetUrl) {
				return { ok: false, error: "targetUrl is required" };
			}

			return (async () => {
				try {
					const result = await moveNonHostTabsToTargetUrl(targetUrl);
					if (result.moved.length === 0 && result.failed.length > 0) {
						return {
							ok: false,
							error: "openTab failed for all non-host participants",
							details: result
						};
					}

					return { ok: true, ...result };
				} catch (caughtError) {
					return {
						ok: false,
						error: caughtError instanceof Error ? caughtError.message : String(caughtError)
					};
				}
			})();
		}

		return { ok: false, error: `Unsupported message type: ${String(messageType)}` };
	} catch (err) {
		console.error("[BG] Error:", err);
		return { ok: false, error: String(err), code: null };
	}
});

// --- INITIALIZATION ---
(async function initializeBackground() {
try {
	log("Background worker booting...");
	const session = getSessionApi();
	log("Session API lookup result", { hasSession: Boolean(session) });

	const hasOnFunction = safeHasFunction(session, "on");
	const hasOnAddListener = safeHasFunction(session.on, "addListener");
	if (!session || (!hasOnFunction && !hasOnAddListener)) {
		warn("Session API unavailable or missing .on handler");
		return;
	}

	const shouldRunHeavyWork = await shouldEnableHeavyBgaWork(session);
	if (!shouldRunHeavyWork) {
		log("Skipping heavy background initialization for non-allowed participant");
		return;
	}

	log("Session API methods detected:", {
		hasGetParticipants: safeHasFunction(session, "getParticipants"),
		hasOpenTab: safeHasFunction(session, "openTab"),
		hasFollowParticipant: safeHasFunction(session, "followParticipant"),
		hasFollowUnderscore: safeHasFunction(session, "follow_participant")
	});

	const canRunJoinAutomation = safeHasFunction(session, "getParticipants") && safeHasFunction(session, "openTab");
	if (!canRunJoinAutomation) {
		warn("Required session methods (getParticipants/openTab) are missing; join automation cannot run");
	}

	if (globalThis.__bgaL2ParticipantJoinBackgroundHookInstalled) {
		log("participant_joined listener already registered, skipping duplicate install");
		return;
	}

	globalThis.__bgaL2ParticipantJoinBackgroundHookInstalled = true;
	log("Registering participant listener (VG-style)");

	if (hasOnAddListener) {
		session.on.addListener((message) => {
			if (handleSourceCodeSessionMessage(message)) {
				return;
			}

			if (canRunJoinAutomation) {
				void handleParticipantJoinedMessage(session, message);
			}
		});
		log("Registered browser.webfuseSession.on.addListener handler");
return;
	}

	if (hasOnFunction && canRunJoinAutomation) {
		session.on("participant_joined", (_session, event) => {
			void triggerJoinAutomation(session, event, "participant_joined");
		});
		log("Registered session.on('participant_joined') fallback handler");
	}
} catch (caughtError) {
	error("Background worker initialization failed", caughtError);
}
})();
// --- CORE FUNCTIONS ---

function getParticipantClientIndex(record) {
	const numericClientIndex = readNumericField(record, [
		"clientIndex",
		"client_index",
		"ownerClientIndex",
		"participantIndex",
		"index"
	]);
	const result = Number.isFinite(numericClientIndex) ? numericClientIndex : null;
	if (result === null) log("Failed to parse clientIndex from record:", record);
	return result;
}

function getSessionApi() {
	log("Checking for Webfuse Session API", {
		hasBrowser: typeof browser !== "undefined",
		hasChrome: typeof chrome !== "undefined"
	});

	if (typeof browser !== "undefined" && browser.webfuseSession) {
		log("Using browser.webfuseSession");
		return browser.webfuseSession;
	}

	if (typeof chrome !== "undefined" && chrome.webfuseSession) {
		log("Using chrome.webfuseSession");
		return chrome.webfuseSession;
	}

	warn("Webfuse Session API not found in background context");
	return null;
}

function followSelf(session, selfIndex) {
	if (typeof selfIndex !== "number") {
		warn("Skipping follow because selfIndex is invalid", selfIndex);
		return;
	}

	if (safeHasFunction(session, "followParticipant")) {
		log("Calling session.followParticipant", { selfIndex });
		session.followParticipant(selfIndex);
		return;
	}

	if (safeHasFunction(session, "follow_participant")) {
		log("Calling session.follow_participant", { selfIndex });
		session.follow_participant(selfIndex);
		return;
	}

	warn("No follow method exposed on session API", {
		hasFollowParticipant: safeHasFunction(session, "followParticipant"),
		hasFollowUnderscore: safeHasFunction(session, "follow_participant")
	});
}

function getSessionTabUrl(tab) {
	if (!tab || typeof tab !== "object") {
		return null;
	}
	const url = tab.url;
	return typeof url === "string" ? url : null;
}

function getSessionTabSsid(tab) {
	if (!tab || typeof tab !== "object") {
		return null;
	}
	const rawSsid = tab.ssid;
	const numericSsid = Number(rawSsid);
	return Number.isFinite(numericSsid) ? numericSsid : null;
}

async function resolveJoinTargetUrlFromHostTab(session, participants) {
	const fallbackTargetUrl = ensurePlayerHash(TARGET_URL_FALLBACK);

	if (!session || typeof session !== "object") {
		return fallbackTargetUrl;
	}

	if (safeHasFunction(session, "getActiveTab")) {
		try {
			const activeTab = await session.getActiveTab();
			const activeTabUrl = getSessionTabUrl(activeTab);
			const normalizedActiveUrl = ensurePlayerHash(activeTabUrl);
			if (normalizedActiveUrl) {
				return normalizedActiveUrl;
			}
		} catch (caughtError) {
			warn("Failed to resolve active tab URL for join target", caughtError);
		}
	}

	if (safeHasFunction(session, "getTabs")) {
		try {
			const tabs = await session.getTabs();
			if (Array.isArray(tabs) && tabs.length) {
				const selfParticipant = Array.isArray(participants)
					? participants.find((currentParticipant) => isSelfParticipant(currentParticipant))
					: null;
				const selfClientIndex = getParticipantClientIndex(selfParticipant);

				const selfOwnedTab = Number.isFinite(selfClientIndex)
					? tabs.find((tab) => getTabOwnerClientIndex(tab) === selfClientIndex)
					: null;
				const candidateTab = selfOwnedTab || tabs[0];
				const candidateUrl = getSessionTabUrl(candidateTab);
				const normalizedCandidateUrl = ensurePlayerHash(candidateUrl);
				if (normalizedCandidateUrl) {
					return normalizedCandidateUrl;
				}
			}
		} catch (caughtError) {
			warn("Failed to resolve tabs URL for join target", caughtError);
		}
	}

	return fallbackTargetUrl;
}

function normalizeUrlForComparison(rawUrl) {
	if (typeof rawUrl !== "string" || !rawUrl.trim()) {
		return null;
	}
	try {
		const parsed = new URL(rawUrl.trim());
		const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
		const orderedParams = Array.from(parsed.searchParams.entries()).sort((a, b) => {
			if (a[0] === b[0]) return a[1].localeCompare(b[1]);
			return a[0].localeCompare(b[0]);
		});
		return { origin: parsed.origin, pathname, params: new Map(orderedParams) };
	} catch(e) {return null;	}
}

function urlsMatch(sessionTabUrl, targetUrl) {
	const tab = normalizeUrlForComparison(sessionTabUrl);
	const target = normalizeUrlForComparison(targetUrl);

	if (!tab || !target) {
		log("URL matching failed: one or both URLs could not be normalized", { sessionTabUrl, targetUrl });
		return sessionTabUrl === targetUrl;
	}

	if (tab.origin !== target.origin || tab.pathname !== target.pathname) {
		log("URL mismatch: Origin or Pathname different", { tab, target });
		return false;
	}

	for (const [key, value] of target.params.entries()) {
		if (!tab.params.has(key) || tab.params.get(key) !== value) {
			log(`URL mismatch: param [${key}] expected ${value}, got ${tab.params.get(key)}`);
			return false;
		}
	}

	return true;
}

async function isExactUrlAlreadyOpen(session, targetUrl) {
	if (!safeHasFunction(session, "getTabs")) {
		warn("session.getTabs unavailable, cannot check existing tabs");
		return false;
	}

	try {
		const tabs = await session.getTabs();
		if (!Array.isArray(tabs)) {
			warn("session.getTabs returned non-array payload", tabs);
			return false;
		}

		const isAlreadyOpen = tabs.some((tab) => urlsMatch(getSessionTabUrl(tab), targetUrl));
		log("Checked target URL in session tabs", {
			targetUrl,
			isAlreadyOpen,
			tabUrls: tabs.map((tab) => getSessionTabUrl(tab)).filter((url) => typeof url === "string")
		});
		return isAlreadyOpen;
	} catch (caughtError) {
		error("Failed checking existing tabs before openTab", { targetUrl, caughtError });
		return false;
	}
}

async function triggerJoinAutomation(session, participant, source) {
	const clientIndex = getParticipantClientIndex(participant);
	if (clientIndex === null) {
		warn("Join automation skipped because participant has no numeric clientIndex", {
			source,
			participant
		});
		return;
	}

	if (handledParticipantIndexes.has(clientIndex)) {
		log("Join automation already handled for participant", {
			source,
			clientIndex
		});
		return;
	}

	handledParticipantIndexes.add(clientIndex);
	log("Triggering join automation", {
		source,
		clientIndex,
		participant
	});

	try {
		const participants = await session.getParticipants();
		log("Participants fetched for join automation", participants);

		const me = Array.isArray(participants)
			? participants.find((currentParticipant) => currentParticipant && currentParticipant.self)
			: null;

		log("Resolved self participant", me);

		const selfClientIndex = getParticipantClientIndex(me);
		if (selfClientIndex !== null) {
			followSelf(session, selfClientIndex);
		} else {
			warn("Could not resolve self participant from participants list");
		}

		const joinTargetUrl = await resolveJoinTargetUrlFromHostTab(session, participants);
		log("Opening target tab for everyone", joinTargetUrl);
		await session.openTab(joinTargetUrl);
		log("Target tab open requested successfully", joinTargetUrl);
	} catch (caughtError) {
		handledParticipantIndexes.delete(clientIndex);
		error("Join automation failed", { source, clientIndex, caughtError });
	}
}

function scheduleParticipantRefresh(session, joinedClientIndex) {
	(async () => {
		try {
			const participants = await session.getParticipants();
			if (!Array.isArray(participants)) {
				warn("Participant refresh returned non-array payload", participants);
				return;
			}

			if (typeof joinedClientIndex === "number") {
				const joinedParticipant = participants.find(
					(participant) => getParticipantClientIndex(participant) === joinedClientIndex
				);

				if (!joinedParticipant) {
					warn("Joined participant was not present in refreshed list yet", joinedClientIndex);
				}

				await triggerJoinAutomation(
					session,
					joinedParticipant || { clientIndex: joinedClientIndex },
					"event_refresh"
				);
				return;
			}

			warn("Join refresh ran without a valid clientIndex", joinedClientIndex);
		} catch (caughtError) {
			error("Error refreshing participants after join", caughtError);
		}
	})();
}

function handleParticipantJoinedMessage(session, message) {
	if (!message || message.event_type !== "participant_joined") {
		return false;
	}

	const joinedClientIndex = getParticipantClientIndex(message);
	log("participant_joined received", {
		message,
		joinedClientIndex
	});

	scheduleParticipantRefresh(session, joinedClientIndex);
	return true;
}

// --- HOST TITLE LOOKUP ---

const HOST_TITLE_DEBUG = true;
const HOST_TITLE_REQUEST_TIMEOUT_MS = 8000;
const FALLBACK_HOST_NAME = "anthony at jett foundation";
const FALLBACK_HOST_CLIENT_INDEX = 0;
const pendingHostTitleRequests = new Map();

function hostTitleDebug(step, data = {}) {
	if (!HOST_TITLE_DEBUG) return;
	//console.log("[BGA background/host-title]", step, data);
}

function getSessionApiForHostLookup() {
	if (typeof browser !== "undefined" && browser.webfuseSession) return browser.webfuseSession;
	if (typeof chrome !== "undefined" && chrome.webfuseSession) return chrome.webfuseSession;
	return null;
}

function getParticipantClientIndex(record) {
	return readNumericField(record, [
		"clientIndex",
		"client_index",
		"ownerClientIndex",
		"participantIndex",
		"index"
	]);
}

function resolveHostParticipant(participants) {
	if (!Array.isArray(participants)) {
		log("resolveHostParticipant: Participants is not an array, using fallback");
		return {
			clientIndex: FALLBACK_HOST_CLIENT_INDEX,
			hostName: FALLBACK_HOST_NAME,
			raw: null,
			resolver: "fallback_non_array"
		};
	}

	const hostParticipant = participants.find((participant) => getParticipantClientIndex(participant) === 0);

	if (!hostParticipant) {
		log("resolveHostParticipant: No participant with clientIndex 0 found, using fallback");
		return {
			clientIndex: FALLBACK_HOST_CLIENT_INDEX,
			hostName: FALLBACK_HOST_NAME,
			raw: null,
			resolver: "fallback_not_found"
		};
	}

	const clientIndex = getParticipantClientIndex(hostParticipant);
	const hostName = typeof hostParticipant.name === "string" ? hostParticipant.name.trim().toLowerCase() : null;

	return {
		clientIndex,
		hostName: hostName && hostName.length ? hostName : null,
		raw: hostParticipant,
		resolver: "participants"
	};
}

function getSessionTabs(sessionApi) {
	if (!sessionApi || typeof sessionApi.getTabs !== "function") {
		return Promise.resolve([]);
	}
	return Promise.resolve(sessionApi.getTabs()).then((tabs) => {
		if (!Array.isArray(tabs)) return [];
		return tabs;
	}).catch(() => []);
}

function getTabOwnerClientIndex(tab) {
	return readNumericField(tab, [
		"ownerClientIndex",
		"owner_client_index",
		"clientIndex",
		"client_index"
	]);
}

function getTabUrl(tab) {
	const value = tab.url;
	return typeof value === "string" ? value : null;
}

function getTabSsid(tab) {
	const value = tab.ssid;
	const numeric = Number(value);
	return Number.isFinite(numeric) ? numeric : null;
}

function resolveHostTab(sessionTabs, hostClientIndex, hostName) {
	if (!Array.isArray(sessionTabs) || !sessionTabs.length) {
		log("resolveHostTab: No tabs available to search");
		return null;
	}

	if (Number.isFinite(hostClientIndex)) {
		const byOwner = sessionTabs.find((tab) => getTabOwnerClientIndex(tab) === hostClientIndex);
		if (byOwner) {
			log("resolveHostTab: Found tab by owner index", hostClientIndex);
			return byOwner;
		}
	}

	if (hostName) {
		const byNameHint = sessionTabs.find((tab) => {
			const rawTitle = tab.title;
			return typeof rawTitle === "string" && rawTitle.toLowerCase().includes(hostName);
		});

		if (byNameHint) {
			log("resolveHostTab: Found tab by name hint", hostName);
			return byNameHint;
		}
	}

	log("resolveHostTab: No matching tab found, returning first available tab");
	return sessionTabs[0];
}

function createRequestId() {
	return `host-title-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function requestHostTitleViaBroadcast(sessionApi, payload) {
	if (!sessionApi || typeof sessionApi.broadcastMessage !== "function") {
		log("requestHostTitleViaBroadcast: broadcastMessage method unavailable");
		return Promise.resolve({ error: "broadcast_unavailable" });
	}

	const requestId = payload.requestId;

	return new Promise((resolve) => {
		const timeoutId = setTimeout(() => {
			pendingHostTitleRequests.delete(requestId);
			hostTitleDebug("host title request timed out", { requestId });
			resolve({ error: "host_title_response_timeout" });
		}, HOST_TITLE_REQUEST_TIMEOUT_MS);

		pendingHostTitleRequests.set(requestId, {
			resolve,
			timeoutId
		});

		try {
			sessionApi.broadcastMessage(JSON.stringify(payload));
			hostTitleDebug("host title broadcast sent", payload);
		} catch (caughtError) {
			clearTimeout(timeoutId);
			pendingHostTitleRequests.delete(requestId);
			resolve({ error: "broadcast_failed", detail: String(caughtError) });
		}
	});
}