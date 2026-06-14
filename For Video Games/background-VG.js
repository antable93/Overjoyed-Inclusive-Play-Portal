let participantNames = [];  // list of all names
let myName = null;
let myClientIndex = null;
let lastOpenedParticipantKey = null;
let huddleModeEnabled = false;
let selectedPlayers = [];   // names chosen by host
let participantModeOverrides = {};
let latestNewtabViewport = null;

const HOST_NAME = "anthony at jett foundation";
const OBS_PARTICIPANT_NAME = "obs";
const POPUP_REOPEN_DELAY = 150;

const SOCKET_CONFIGS = [
    { name: "socket1", url: "ws://localhost:50001/ws" }
  ];

const RECONNECT_DELAY = 2000;
const OBS_WS_URL = "ws://192.168.1.79:4455";
const OBS_RECONNECT_DELAY = 2000;
const OBS_CUSTOM_EVENT_NAME = "webfuse_player_order";

const sockets = {};
const connected = {};
const reconnectTimers = {};
const pendingMessages = {};
let obsSocket = null;
let obsIdentified = false;
let obsReconnectTimer = null;
const pendingObsPlayerOrderEvents = [];

function flushPendingMessages(name) {
    const socket = sockets[name];
    const queue = pendingMessages[name];

    if (!socket || socket.readyState !== WebSocket.OPEN || !queue || !queue.length) {
        return;
    }

    while (queue.length) {
        socket.send(queue.shift());
    }
}

function connectWebSocket(name, url) {
    // Prevent duplicate connections
    if (
        sockets[name] &&
        (sockets[name].readyState === WebSocket.OPEN ||
         sockets[name].readyState === WebSocket.CONNECTING)
    ) {
        return;
    }

    console.log(`[${name}] Connecting…`);
    connected[name] = false;

    let socket;
    try {
        socket = new WebSocket(url);
    } catch (error) {
        console.error(`[${name}] Failed to create WebSocket for ${url}`, error);

        if (!reconnectTimers[name]) {
            reconnectTimers[name] = setTimeout(() => {
                reconnectTimers[name] = null;
                connectWebSocket(name, url);
            }, RECONNECT_DELAY);
        }

        return;
    }

    sockets[name] = socket;

    socket.addEventListener("open", () => {
        console.log(`[${name}] Connected`);
        connected[name] = true;
        flushPendingMessages(name);

        // Clear pending reconnect timer
        if (reconnectTimers[name]) {
            clearTimeout(reconnectTimers[name]);
            reconnectTimers[name] = null;
        }
    });

    socket.addEventListener("message", (event) => {
        // handle messages
    });

    socket.addEventListener("error", (err) => {
        // DO NOT call close() here
        console.warn(`[${name}] WebSocket error (waiting for close)`);
    });

    socket.addEventListener("close", () => {
        if (connected[name]) {
            console.warn(`[${name}] Disconnected`);
        }

        connected[name] = false;

        // Prevent reconnect stacking
        if (reconnectTimers[name]) return;

        reconnectTimers[name] = setTimeout(() => {
            reconnectTimers[name] = null;
            connectWebSocket(name, url);
        }, RECONNECT_DELAY);
    });
}


SOCKET_CONFIGS.forEach(cfg => {
    connected[cfg.name] = false;
    pendingMessages[cfg.name] = [];
});

logParticipants();

function sendSafe(name, message) {
    const config = SOCKET_CONFIGS.find(socketConfig => socketConfig.name === name);
    if (!config) {
        return;
    }

    const socket = sockets[name];
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(message);
        return;
    }

    pendingMessages[name].push(message);
    connectWebSocket(name, config.url);
}

function buildObsRequestId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }

    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function flushPendingObsPlayerOrderEvents() {
    if (!obsSocket || obsSocket.readyState !== WebSocket.OPEN || !obsIdentified) {
        return;
    }

    while (pendingObsPlayerOrderEvents.length) {
        const eventPayload = pendingObsPlayerOrderEvents.shift();
        const request = {
            op: 6,
            d: {
                requestType: "BroadcastCustomEvent",
                requestId: buildObsRequestId(),
                requestData: {
                    eventName: OBS_CUSTOM_EVENT_NAME,
                    eventData: eventPayload
                }
            }
        };

        obsSocket.send(JSON.stringify(request));
    }
}

function connectObsWebSocket() {
    if (obsSocket && (obsSocket.readyState === WebSocket.OPEN || obsSocket.readyState === WebSocket.CONNECTING)) {
        return;
    }

    console.log(`[obs] Connecting to ${OBS_WS_URL}`);
    obsIdentified = false;
    obsSocket = new WebSocket(OBS_WS_URL);

    obsSocket.addEventListener("open", () => {
        console.log("[obs] Socket open");
        if (obsReconnectTimer) {
            clearTimeout(obsReconnectTimer);
            obsReconnectTimer = null;
        }
    });

    obsSocket.addEventListener("message", (event) => {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }

        if (!message || typeof message !== "object") {
            return;
        }

        if (message.op === 0) {
            // OBS Hello: no-password setup identifies without auth payload.
            obsSocket.send(JSON.stringify({
                op: 1,
                d: {
                    rpcVersion: 1,
                    eventSubscriptions: 0
                }
            }));
            return;
        }

        if (message.op === 2) {
            obsIdentified = true;
            console.log("[obs] Identified");
            flushPendingObsPlayerOrderEvents();
            return;
        }

        if (message.op === 7 && message.d && message.d.requestStatus && message.d.requestStatus.result === false) {
            console.warn("[obs] Request failed:", message.d.requestStatus.comment || "unknown");
        }
    });

    obsSocket.addEventListener("error", () => {
        console.warn("[obs] WebSocket error (waiting for close)");
    });

    obsSocket.addEventListener("close", () => {
        obsIdentified = false;
        console.warn("[obs] Disconnected");

        if (obsReconnectTimer) {
            return;
        }

        obsReconnectTimer = setTimeout(() => {
            obsReconnectTimer = null;
            connectObsWebSocket();
        }, OBS_RECONNECT_DELAY);
    });
}

function sendObsPlayerOrder(order = []) {
    if (!isObsParticipant()) {
        return;
    }

    pendingObsPlayerOrderEvents.push({
        type: "player_order",
        order: Array.isArray(order) ? order : [],
        ts: Date.now()
    });

    connectObsWebSocket();
    flushPendingObsPlayerOrderEvents();
}



// -----------------------------
// WebFuse Events
// -----------------------------
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function parseTurnChangeMessage(message) {
    if (typeof message !== "string") {
        return null;
    }

    if (message === "turn_change") {
        return [];
    }

    if (!message.startsWith("turn_change ")) {
        return null;
    }

    return message.slice("turn_change ".length).trim()
        .split(",")
        .map(name => name.trim())
        .filter(Boolean);
}

function parseModeOverrideMessage(message) {
    if (typeof message !== "string" || !message.startsWith("mode_override ")) {
        return null;
    }

    const payloadText = message.slice("mode_override ".length).trim();
    if (!payloadText) {
        return null;
    }

    try {
        const payload = JSON.parse(payloadText);
        const mode = String(payload?.mode ?? "").trim().toLowerCase();
        const name = typeof payload?.name === "string" ? payload.name.trim() : "";

        if (!name || (mode !== "desktop" && mode !== "phone" && mode !== "auto")) {
            return null;
        }

        return { mode, name };
    } catch (err) {
        console.warn("Failed to parse mode override payload:", err);
        return null;
    }
}

function buildModeOverrideMessage(mode, name) {
    return `mode_override ${JSON.stringify({ mode, name })}`;
}

function isPausePlayersMessage(message) {
    return typeof message === "string" && message.startsWith("pause_players");
}

function isOverjoyedMessage(message) {
    return typeof message === "string" && message.includes("Overjoyed");
}

function isHost() {
    return normalizeParticipantName(myName) === HOST_NAME;
}

function isObsParticipant() {
    return normalizeParticipantName(myName) === OBS_PARTICIPANT_NAME;
}

function notifyRuntime(action, data = {}) {
    return Promise.race([
        browser.runtime.sendMessage({ action, ...data }).catch(() => undefined),
        sleep(100).then(() => undefined)
    ]);
}

function normalizeViewportDimensions(dimensions) {
    if (!dimensions || typeof dimensions !== "object") {
        return null;
    }

    const width = Number(dimensions.width);
    const height = Number(dimensions.height);

    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return null;
    }

    return {
        width: Math.round(width),
        height: Math.round(height)
    };
}

async function getSessionScreenViewport() {
    if (!browser.webfuseSession || typeof browser.webfuseSession.getScreenSize !== "function") {
        return latestNewtabViewport;
    }

    try {
        const screenSize = await browser.webfuseSession.getScreenSize();
        const normalizedViewport = normalizeViewportDimensions(screenSize);

        if (normalizedViewport) {
            latestNewtabViewport = normalizedViewport;
        }
    } catch (err) {
        console.error("Failed to get session screen size:", err);
    }

    return latestNewtabViewport;
}

function getPopupController() {
    return browser.browserAction ?? browser.action ?? null;
}

function configureExtensionPopup() {
    const popupController = getPopupController();
    if (!popupController) {
        return;
    }

    if (typeof popupController.enablePopup === "function") {
        popupController.enablePopup();
    }
}

async function closeExtensionPopup() {
    if (!isHost()) {
        return;
    }

    const popupController = getPopupController();
    if (!popupController || typeof popupController.closePopup !== "function") {
        return;
    }

    await popupController.closePopup();
}

async function openExtensionPopup() {
    const popupController = getPopupController();
    if (!popupController || typeof popupController.openPopup !== "function") {
        return false;
    }

    configureExtensionPopup();

    try {
        popupController.openPopup(true);
        return true;
    } catch (errorWithKeepOpen) {
        try {
            popupController.openPopup();
            return true;
        } catch (errorWithoutArgs) {
            console.error("Failed to open popup:", errorWithoutArgs ?? errorWithKeepOpen);
            return false;
        }
    }
}

async function openParticipantJoinPopup(clientIndex) {
    if (clientIndex === null || clientIndex !== myClientIndex) {
        return false;
    }

    if (isHost()) {
        return false;
    }

    try {
        if (browser.webfuseSession && typeof browser.webfuseSession.openNewTab === "function") {
            browser.webfuseSession.openNewTab();
            await sleep(POPUP_REOPEN_DELAY);
            return await openExtensionPopup();
        }

        console.warn("webfuseSession.openNewTab is unavailable; falling back to the extension popup");
        return await openExtensionPopup();
    } catch (err) {
        console.error("Failed to open participant join surface:", err);
        return false;
    }
}

async function ensureHuddleModeEnabled() {
    if (huddleModeEnabled) {
        return true;
    }

    if (!browser.webfuseSession || typeof browser.webfuseSession.toggleHuddleMode !== "function") {
        console.error("Failed to toggle huddle mode: webfuseSession.toggleHuddleMode is unavailable");
        return false;
    }

    try {
        huddleModeEnabled = await browser.webfuseSession.toggleHuddleMode();
        return huddleModeEnabled;
    } catch (err) {
        console.error("Failed to toggle huddle mode:", err);
        return false;
    }
}

async function ensureParticipantState() {
    if (myName && participantNames.length) {
        return true;
    }

    try {
        await logParticipants();
    } catch (err) {
        console.error("Failed to ensure participant state:", err);
    }

    return Boolean(myName && participantNames.length);
}

async function handleTurnChange(message, options = {}) {
    const namesArray = parseTurnChangeMessage(message);
    if (!namesArray) {
        return false;
    }

    console.log("turn broadcast received:", message);
    selectedPlayers = namesArray;
    console.log("Selected players updated:", selectedPlayers);
    await notifyRuntime("player_order_updated", { selectedPlayers: [...selectedPlayers] });
    await populatePopup();
    sendObsPlayerOrder(selectedPlayers);

    if (!options.hostOnly || isHost()) {
        await updatePopupStatus();
    }

    return true;
}

async function handleModeOverride(message) {
    const parsedMessage = parseModeOverrideMessage(message);
    if (!parsedMessage) {
        return false;
    }

    await ensureParticipantState();

    const normalizedTargetName = normalizeParticipantName(parsedMessage.name);
    if (parsedMessage.mode === "auto") {
        delete participantModeOverrides[normalizedTargetName];
    } else {
        participantModeOverrides[normalizedTargetName] = parsedMessage.mode;
    }

    if (normalizedTargetName !== normalizeParticipantName(myName)) {
        await populatePopup();
        return true;
    }

    await notifyRuntime("force_mode_override", {
        mode: parsedMessage.mode,
        targetName: parsedMessage.name
    });

    await populatePopup();

    return true;
}

async function handlePausePlayers(message) {
    if (!isPausePlayersMessage(message)) {
        return false;
    }

    await notifyRuntime("players_paused");
    await revokePopupStatus();
    return true;
}

function forwardOverjoyedMessage(message, options = {}) {
    if (!isOverjoyedMessage(message)) {
        return false;
    }

    if (options.requireConnected && !connected.socket1) {
        return true;
    }

    console.log("Sent to Wisej Player 1:", message);
    sendSafe("socket1", message);
    return true;
}

function getParticipantClientIndex(participant) {
    if (!participant || typeof participant !== "object") {
        return null;
    }

    return participant.client_index ?? participant.clientIndex ?? null;
}

function getParticipantName(participant) {
    if (!participant || typeof participant !== "object") {
        return null;
    }

    return typeof participant.name === "string" ? participant.name.trim() : null;
}

function mapParticipantRecord(participant) {
    return {
        name: participant.name,
        client_index: getParticipantClientIndex(participant)
    };
}

function getParticipantKey(name, clientIndex) {
    const normalizedName = normalizeParticipantName(name);

    if (clientIndex !== null) {
        return `client:${clientIndex}`;
    }

    if (normalizedName) {
        return `name:${normalizedName}`;
    }

    return null;
}

async function maybeOpenJoinTabForSelf(previousParticipants = []) {
    const selfKey = getParticipantKey(myName, myClientIndex);
    if (!selfKey) {
        lastOpenedParticipantKey = null;
        return false;
    }

    if (lastOpenedParticipantKey === selfKey) {
        return false;
    }

    const alreadyTracked = previousParticipants.some(participant => (
        getParticipantKey(participant.name, participant.client_index) === selfKey
    ));

    if (alreadyTracked) {
        return false;
    }

    if (isHost()) {
        lastOpenedParticipantKey = selfKey;
        await ensureHuddleModeEnabled();
        return false;
    }

    const didOpen = await openParticipantJoinPopup(myClientIndex);
    if (didOpen) {
        lastOpenedParticipantKey = selfKey;
    }

    return didOpen;
}

function scheduleParticipantRefresh(clientIndex) {
    (async () => {
        try {
            const participants = await browser.webfuseSession.getParticipants();
            const resolvedClientIndex = clientIndex ?? null;
            const previousParticipantNames = [...participantNames];
            const me = participants.find(p => p.self === true);

            participantNames = participants.map(mapParticipantRecord);
            myName = me ? me.name : null;
            myClientIndex = getParticipantClientIndex(me);

            if (resolvedClientIndex !== null) {
                const participant = participantNames.find(x => x.client_index === resolvedClientIndex);
                if (!participant) {
                    console.warn("Joined participant was not present in refreshed list yet:", resolvedClientIndex);
                }

                await openParticipantJoinPopup(resolvedClientIndex);
            }

            await maybeOpenJoinTabForSelf(previousParticipantNames);

            console.log("JOINED:", participantNames);
            await populatePopup();
        } catch (err) {
            console.error("Error refreshing participants after join:", err);
        }
    })();
}

function handleParticipantJoined(message) {
    if (!message || message.event_type !== "participant_joined") {
        return false;
    }

    scheduleParticipantRefresh(getParticipantClientIndex(message));
    return true;
}

function handleParticipantLeft(message) {
    if (!message || message.event_type !== "participant_left") {
        return false;
    }

    const clientIndex = getParticipantClientIndex(message);
    const departingNameFromMessage = getParticipantName(message);
    const normalizedDepartingNameFromMessage = normalizeParticipantName(departingNameFromMessage);

    const departingParticipant = participantNames.find((participant) => {
        if (clientIndex !== null) {
            return participant.client_index === clientIndex;
        }

        return normalizeParticipantName(participant.name) === normalizedDepartingNameFromMessage;
    });

    const departingName = departingParticipant?.name ?? departingNameFromMessage ?? null;
    const normalizedDepartingName = normalizeParticipantName(departingName);

    const previousParticipantCount = participantNames.length;
    participantNames = participantNames.filter((participant) => {
        if (clientIndex !== null && participant.client_index === clientIndex) {
            return false;
        }

        if (normalizedDepartingName && normalizeParticipantName(participant.name) === normalizedDepartingName) {
            return false;
        }

        return true;
    });

    if (normalizedDepartingName) {
        selectedPlayers = selectedPlayers.filter(
            name => normalizeParticipantName(name) !== normalizedDepartingName
        );
        delete participantModeOverrides[normalizedDepartingName];
        notifyRuntime("player_order_updated", { selectedPlayers: [...selectedPlayers] });
        sendObsPlayerOrder(selectedPlayers);
    }

    notifyRuntime("participant_left", {
        name: departingName,
        participantName: departingName,
        clientIndex
    });

    scheduleParticipantRefresh(null);

    console.log("LEFT:", participantNames);
    populatePopup();
    return true;
}

function handleHuddleMode(message) {
    if (!message || message.event_type !== "huddle_mode") {
        return false;
    }

    huddleModeEnabled = Boolean(message.enabled);
    return true;
}

function handleScreenResized(message) {
    if (!message || message.event_type !== "screen_resized") {
        return false;
    }

    latestNewtabViewport = normalizeViewportDimensions(message);

    if (latestNewtabViewport) {
        notifyRuntime("viewport_dimensions_updated", latestNewtabViewport);
    }

    return true;
}

browser.webfuseSession.on.addListener(async (message) => {
    if (await handleModeOverride(message)) {
        return;
    }

    if (await handleTurnChange(message)) {
        return;
    }

    if (await handlePausePlayers(message)) {
        return;
    }

    if (forwardOverjoyedMessage(message)) {
        return;
    }

    if (handleParticipantJoined(message)) {
        return;
    }

    if (handleHuddleMode(message)) {
        return;
    }

    if (handleScreenResized(message)) {
        return;
    }

    handleParticipantLeft(message);
});

//STEP 1 --- Listen for messages from content script
browser.runtime.onMessage.addListener(async (message) => {
    if (message && message.action === "force_player_mode") {
        if (!isHost()) {
            return { ok: false };
        }

        const mode = String(message.mode ?? "").trim().toLowerCase();
        const name = typeof message.name === "string" ? message.name.trim() : "";
        if (!name || (mode !== "desktop" && mode !== "phone" && mode !== "auto")) {
            return { ok: false };
        }

        const modeMessage = buildModeOverrideMessage(mode, name);
        browser.webfuseSession.broadcastMessage(modeMessage);
        await handleModeOverride(modeMessage);
        return { ok: true };
    }

    if (typeof message === "string" && message.includes("popup_ready")) {
        await logParticipants();
        return {
            action: "participant_list",
            participants: participantNames.map(p => p.name),
            playerModeOverrides: { ...participantModeOverrides },
            selectedPlayers: [...selectedPlayers]
        };
    }

    if (message && message.action === "viewport_dimensions_updated") {
        latestNewtabViewport = await getSessionScreenViewport();

        if (latestNewtabViewport) {
            notifyRuntime("viewport_dimensions_updated", latestNewtabViewport);
        }

        return {
            viewport: latestNewtabViewport
        };
    }

    if (message && message.action === "request_viewport_dimensions") {
        latestNewtabViewport = await getSessionScreenViewport();

        return {
            viewport: latestNewtabViewport
        };
    }

    if (message && message.action === "request_player_number") {
        return {
            playerNumber: getPlayerNumberForName(message.name)
        };
    }

    if (message && message.action === "check_join_tab") {
        await logParticipants();
        return {
            participantName: myName,
            clientIndex: myClientIndex
        };
    }

    if (message && message.action === "open_extension_popup") {
        if (!isHost()) {
            return { opened: false };
        }

        const opened = await openExtensionPopup();
        return { opened };
    }

    if (forwardOverjoyedMessage(message, { requireConnected: true })) {
        return;
    }

    if (await handleTurnChange(message, { hostOnly: true })) {
        return;
    }

    await handlePausePlayers(message);

});

//STEP 2 --- get participants and log their names
async function logParticipants() {
    try {
        const previousParticipantNames = [...participantNames];
        const participants = await browser.webfuseSession.getParticipants();
        console.log("Fetched participants:", participants);

        participantNames = participants.map(mapParticipantRecord);

console.log(participantNames);

        const me = participants.find(p => p.self === true);
        myName = me ? me.name : null;
        myClientIndex = getParticipantClientIndex(me);
        await maybeOpenJoinTabForSelf(previousParticipantNames);

    } catch (err) {
        console.error("Error getting participants:", err);
    }

    await populatePopup();
    sendObsPlayerOrder(selectedPlayers);
}


//STEP 3 --- update popup content and display status
async function updatePopupStatus() {
    const hasParticipantState = await ensureParticipantState();

    console.log("Name " + myName);
    console.log("Active players:", selectedPlayers);

    if (isHost()) {
        await closeExtensionPopup();
        return;
    }

    const shouldOpen = !hasParticipantState || !myName || participantNames.some(
        participant => normalizeParticipantName(participant.name) === normalizeParticipantName(myName)
    );

    if (shouldOpen) {
        await openExtensionPopup();
    }
}

async function revokePopupStatus() {
    console.log("revoke");
    await closeExtensionPopup();
}

async function populatePopup() {
    await notifyRuntime("participant_list", {
        action: "participant_list",
        participants: participantNames.map(p => p.name),
        playerModeOverrides: { ...participantModeOverrides },
        selectedPlayers: [...selectedPlayers]
    });
}

function normalizeParticipantName(name) {
    return typeof name === "string" ? name.trim().toLowerCase() : "";
}

function getPlayerNumberForName(name) {
    const normalizedName = normalizeParticipantName(name);
    if (!normalizedName || !selectedPlayers.length) {
        return null;
    }

    const maxPlayers = 4;
    const playersToSend = selectedPlayers.slice(0, maxPlayers);
    const playerIndex = playersToSend.findIndex((playerName) => normalizeParticipantName(playerName) === normalizedName);

    if (playerIndex === -1) {
        return null;
    }

    return String(playerIndex + 1);
}