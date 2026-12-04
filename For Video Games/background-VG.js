let participantNames = [];  // list of all names
let myName = null;
let myClientIndex = null;
let lastOpenedParticipantKey = null;
let huddleModeEnabled = false;
let selectedPlayers = [];   // names chosen by host
let participantModeOverrides = {};
let latestNewtabViewport = null;
let fourPlayerModeEnabled = false;
let marioKartModeEnabled = false;
let returnToCenterState = { sendSpecialRtc: false, directions: [] };
let sessionVdoUrl = null;
let popupBroadcastListenerRegistered = false;

const HOST_NAME = "anthony at jett foundation";
const OBS_PARTICIPANT_NAME = "obs";
const POPUP_REOPEN_DELAY = 150;

logParticipants().then(() => {
    if (!isHost()) {
        browser.webfuseSession.broadcastMessage("request_mario_kart_mode");
        browser.webfuseSession.broadcastMessage("request_return_to_center_state");
        browser.webfuseSession.broadcastMessage("request_vdo_url");
    }
}).catch(err => {
    console.error("Failed to synchronize Mario Kart Mode:", err);
});

function registerPopupSendStateBroadcastListener() {
    if (popupBroadcastListenerRegistered) {
        return;
    }

    const popupController = browser.browserAction ?? browser.action;
    if (!popupController) {
        return;
    }

    const listeners = [popupController.onBroadcastMessage, popupController.onMessage];
    for (const listener of listeners) {
        if (!listener || typeof listener.addListener !== "function") {
            continue;
        }

        listener.addListener(async (message) => {
            if (!message || message.action !== "overjoyed_sendstate") {
                return;
            }

            const payload = typeof message.payload === "string" ? message.payload : "";
            if (!payload) {
                return;
            }

            await dispatchSendStateToWisejTabs(payload);
        });

        popupBroadcastListenerRegistered = true;
        break;
    }
}

registerPopupSendStateBroadcastListener();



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

function isHost() {
    return normalizeParticipantName(myName) === HOST_NAME;
}

function notifyRuntime(action, data = {}) {
    return Promise.race([
        browser.runtime.sendMessage({ action, ...data }).catch(() => undefined),
        sleep(100).then(() => undefined)
    ]);
}

async function dispatchBridgeMessageToContentScripts(message, payload) {
    if (!browser.tabs || typeof browser.tabs.query !== "function" || typeof browser.tabs.sendMessage !== "function") {
        return { delivered: 0 };
    }

    let delivered = 0;
    const tabs = await browser.tabs.query({});

    for (const tab of tabs) {
        if (!tab || typeof tab.id !== "number") {
            continue;
        }

        const tabUrl = typeof tab.url === "string" ? tab.url : "";
        if (!tabUrl.startsWith("http://") && !tabUrl.startsWith("https://")) {
            continue;
        }

        try {
            await browser.tabs.sendMessage(tab.id, {
                action: "webfuse_bridge_send",
                message,
                payload,
            });
            delivered += 1;
        } catch {
            // Ignore tabs without a receiving content script.
        }
    }

    return { delivered };
}

    async function dispatchSendStateToWisejTabs(payload) {
        if (!browser.tabs || typeof browser.tabs.query !== "function" || typeof browser.tabs.sendMessage !== "function") {
            return { delivered: 0 };
        }

        let delivered = 0;
        const tabs = await browser.tabs.query({});

        for (const tab of tabs) {
            if (!tab || typeof tab.id !== "number") {
                continue;
            }

            const tabUrl = typeof tab.url === "string" ? tab.url : "";
            if (!tabUrl.startsWith("http://") && !tabUrl.startsWith("https://")) {
                continue;
            }

            const isWisejSurface = tabUrl.includes("/Offline.html") || tabUrl.includes("localhost:49152");
            if (!isWisejSurface) {
                continue;
            }

            try {
                await browser.tabs.sendMessage(tab.id, {
                    action: "overjoyed_sendstate",
                    payload,
                });
                delivered += 1;
            } catch {
                // Ignore tabs without an injected content script.
            }
        }

        return { delivered };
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
        console.warn("Failed to toggle huddle mode:", err);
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

async function handleMarioKartMode(message) {
    if (message !== "mario_kart_mode enabled" && message !== "mario_kart_mode disabled") {
        return false;
    }

    marioKartModeEnabled = message === "mario_kart_mode enabled";
    await notifyRuntime("mario_kart_mode_updated", { enabled: marioKartModeEnabled });
    return true;
}

function broadcastMarioKartMode() {
    browser.webfuseSession.broadcastMessage(
        marioKartModeEnabled ? "mario_kart_mode enabled" : "mario_kart_mode disabled"
    );
}

const RETURN_TO_CENTER_DIRECTIONS = [
    "Up", "Up Right", "Right", "Down Right", "Down", "Down Left", "Left", "Up Left"
];

function isValidReturnToCenterState(state) {
    return state && typeof state.sendSpecialRtc === "boolean" &&
        Array.isArray(state.directions) &&
        state.directions.every(direction => RETURN_TO_CENTER_DIRECTIONS.includes(direction));
}

async function updateReturnToCenterState(state) {
    returnToCenterState = { sendSpecialRtc: state.sendSpecialRtc, directions: [...new Set(state.directions)] };
    await notifyRuntime("return_to_center_state_updated", returnToCenterState);
}

async function broadcastReturnToCenterState(state = returnToCenterState) {
    const result = await browser.webfuseSession.broadcastMessage(`return_to_center_state ${JSON.stringify(state)}`);
    if (result === false) {
        throw new Error("Unable to broadcast return-to-center state");
    }
}

function isValidVdoUrl(value) {
    if (value === null) {
        return true;
    }
    if (typeof value !== "string" || !value) {
        return false;
    }
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
    } catch (error) {
        return false;
    }
}

async function updateVdoUrl(url) {
    sessionVdoUrl = url;
    await notifyRuntime("vdo_url_updated", { url });
}

async function broadcastVdoUrl(url = sessionVdoUrl) {
    const result = await browser.webfuseSession.broadcastMessage(`vdo_url ${JSON.stringify(url)}`);
    if (result === false) {
        throw new Error("Unable to broadcast VDO link");
    }
}

async function handlePausePlayers(message) {
    if (!isPausePlayersMessage(message)) {
        return false;
    }

    await notifyRuntime("players_paused");
    await revokePopupStatus();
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
            const activeParticipants = participants.filter(p => p.online === true);
            const resolvedClientIndex = clientIndex ?? null;
            const previousParticipantNames = [...participantNames];
            const me = activeParticipants.find(p => p.self === true);

            participantNames = activeParticipants.map(mapParticipantRecord);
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
            if (isHost()) {
                broadcastMarioKartMode();
            }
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

    const departingParticipant = clientIndex !== null
        ? participantNames.find(participant => participant.client_index === clientIndex)
        : null;

    const departingName = departingParticipant?.name ?? null;
    const normalizedDepartingName = normalizeParticipantName(departingName);

    participantNames = participantNames.filter(participant => participant.client_index !== clientIndex);

    if (normalizedDepartingName) {
        selectedPlayers = selectedPlayers.filter(
            name => normalizeParticipantName(name) !== normalizedDepartingName
        );
        delete participantModeOverrides[normalizedDepartingName];
        notifyRuntime("player_order_updated", { selectedPlayers: [...selectedPlayers] });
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
    if (message === "request_vdo_url") {
        await ensureParticipantState();
        if (isHost()) {
            await broadcastVdoUrl();
        }
        return;
    }

    if (typeof message === "string" && message.startsWith("vdo_url ")) {
        let url;
        try {
            url = JSON.parse(message.slice("vdo_url ".length));
        } catch (error) {
            console.warn("Invalid VDO link message:", error);
            return;
        }
        if (!isValidVdoUrl(url)) {
            console.warn("Invalid VDO link in session message");
            return;
        }
        await updateVdoUrl(url);
        return;
    }

    if (message === "request_return_to_center_state") {
        await ensureParticipantState();
        if (isHost()) {
            await broadcastReturnToCenterState();
        }
        return;
    }

    if (typeof message === "string" && message.startsWith("return_to_center_state ")) {
        let state;
        try {
            state = JSON.parse(message.slice("return_to_center_state ".length));
        } catch (error) {
            console.warn("Invalid return-to-center state:", error);
            return;
        }
        if (!isValidReturnToCenterState(state)) {
            console.warn("Invalid return-to-center state:", state);
            return;
        }
        await updateReturnToCenterState(state);
        return;
    }

    if (message === "request_mario_kart_mode") {
        await ensureParticipantState();
        if (isHost()) {
            broadcastMarioKartMode();
        }
        return;
    }

    if (await handleMarioKartMode(message)) {
        return;
    }

    if (message === "end_session") {
        await notifyRuntime("end_session");
        await revokePopupStatus();
        return;
    }

    if (await handleModeOverride(message)) {
        return;
    }

    if (await handleTurnChange(message)) {
        return;
    }

    if (await handlePausePlayers(message)) {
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
    if (message && message.action === "get_vdo_url") {
        return { url: sessionVdoUrl };
    }

    if (message && message.action === "set_vdo_url") {
        await ensureParticipantState();
        if (!isHost() || !isValidVdoUrl(message.url)) {
            console.warn("Rejected VDO link update");
            return { ok: false };
        }
        await broadcastVdoUrl(message.url);
        await updateVdoUrl(message.url);
        return { ok: true, url: sessionVdoUrl };
    }

    if (message && message.action === "get_return_to_center_state") {
        return { ...returnToCenterState, directions: [...returnToCenterState.directions] };
    }

    if (message && message.action === "set_return_to_center_state") {
        await ensureParticipantState();
        const state = {
            sendSpecialRtc: message.sendSpecialRtc === undefined ? returnToCenterState.sendSpecialRtc : message.sendSpecialRtc,
            directions: message.directions === undefined ? returnToCenterState.directions : message.directions
        };
        if (!isHost() || !isValidReturnToCenterState(state)) {
            console.warn("Rejected return-to-center state update");
            return { ok: false };
        }
        await broadcastReturnToCenterState(state);
        await updateReturnToCenterState(state);
        return { ok: true, ...returnToCenterState };
    }

    if (message && message.action === "get_mario_kart_mode") {
        return { enabled: marioKartModeEnabled };
    }

    if (message && message.action === "set_mario_kart_mode") {
        await ensureParticipantState();
        if (!isHost() || typeof message.enabled !== "boolean") {
            console.warn("Rejected Mario Kart Mode update: host access and a boolean value are required");
            return { ok: false, enabled: marioKartModeEnabled };
        }

        const modeMessage = message.enabled ? "mario_kart_mode enabled" : "mario_kart_mode disabled";
        browser.webfuseSession.broadcastMessage(modeMessage);
        await handleMarioKartMode(modeMessage);
        return { ok: true, enabled: marioKartModeEnabled };
    }

    if (message && message.action === "activate_webfuse_testfunction") {
        const payload = typeof message.payload === "string" ? message.payload : "Bridge button activated";
        const envelope = { message: "testfunction", payload };
        let sentViaSession = false;

        if (browser.webfuseSession && typeof browser.webfuseSession.broadcastMessage === "function") {
            try {
                browser.webfuseSession.broadcastMessage(envelope);
                sentViaSession = true;
            } catch (err) {
                console.warn("Failed to broadcast testfunction via webfuseSession:", err);
            }
        }

        const result = await dispatchBridgeMessageToContentScripts("testfunction", payload);
        return {
            ok: sentViaSession || result.delivered > 0,
            sentViaSession,
            delivered: result.delivered,
        };
    }

        if (message && message.action === "overjoyed_sendstate") {
            const payload = typeof message.payload === "string" ? message.payload : "";
            if (!payload) {
                return { ok: false, delivered: 0 };
            }

            const result = await dispatchSendStateToWisejTabs(payload);
            return { ok: result.delivered > 0, delivered: result.delivered };
        }

    if (message && message.action === "webfuse_bridge_message") {
        return { ok: true };
    }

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

    if (message && message.action === "four_player_mode_updated") {
        fourPlayerModeEnabled = Boolean(message.enabled);
        await populatePopup();
        return { ok: true, enabled: fourPlayerModeEnabled };
    }

    if (typeof message === "string" && message.includes("popup_ready")) {
        await logParticipants();
        return {
            action: "participant_list",
            participants: participantNames.map(p => p.name),
            playerModeOverrides: { ...participantModeOverrides },
            selectedPlayers: [...selectedPlayers],
            fourPlayerModeEnabled,
            marioKartModeEnabled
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
        const activeParticipants = participants.filter(p => p.online === true);

        participantNames = activeParticipants.map(mapParticipantRecord);

        const me = activeParticipants.find(p => p.self === true);
        myName = me ? me.name : null;
        myClientIndex = getParticipantClientIndex(me);
        await maybeOpenJoinTabForSelf(previousParticipantNames);

    } catch (err) {
        console.error("Error getting participants:", err);
    }

    await populatePopup();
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
        selectedPlayers: [...selectedPlayers],
        fourPlayerModeEnabled,
        marioKartModeEnabled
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