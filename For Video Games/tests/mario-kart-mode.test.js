const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const directory = path.join(__dirname, "..");
const backgroundSource = fs.readFileSync(path.join(directory, "background-VG.js"), "utf8");
const popupSource = fs.readFileSync(path.join(directory, "popup-VG.html"), "utf8");
const newtabSource = fs.readFileSync(path.join(directory, "newtab-VG.html"), "utf8");
const hostName = "Anthony at Jett Foundation";

async function createBackground(name = hostName) {
    const broadcasts = [];
    const notifications = [];
    const warnings = [];
    let runtimeListener;
    let sessionListener;
    const browser = {
        runtime: {
            onMessage: { addListener(listener) { runtimeListener = listener; } },
            async sendMessage(message) { notifications.push(message); }
        },
        browserAction: { openPopup() {} },
        webfuseSession: {
            on: { addListener(listener) { sessionListener = listener; } },
            async getParticipants() {
                return [{ name, self: true, online: true, client_index: 1 }];
            },
            async toggleHuddleMode() { return true; },
            broadcastMessage(message) { broadcasts.push(message); }
        }
    };
    const context = vm.createContext({
        browser,
        URL,
        setTimeout,
        console: {
            log() {},
            warn(...args) { warnings.push(args); },
            error(...args) { throw new Error(args.join(" ")); }
        }
    });
    vm.runInContext(backgroundSource, context);
    await new Promise(resolve => setImmediate(resolve));
    return {
        browser,
        broadcasts,
        notifications,
        warnings,
        runtime: message => runtimeListener(message),
        session: message => sessionListener(message)
    };
}

function createPopup() {
    const elements = new Map();
    for (const id of ["upperDZ", "middleDZ-inner", "lowerDZ",
        ...Array.from({ length: 8 }, (_, index) => `outer${index}`)]) {
        elements.set(id, { style: {} });
    }
    const context = vm.createContext({
        window: {},
        inactiveCompassLabel: "inactive",
        document: { getElementById: id => elements.get(id) },
        tracking: false,
        exits: 0,
        rebuilds: 0,
        exitOverjoyed() { context.exits++; context.tracking = false; },
        buildLabels() { context.rebuilds++; vm.runInContext("applyQuadrantVisibility()", context); },
        resetCursorToStartZone() {},
        updateSquare() {},
        checkZones() {}
    });
    vm.runInContext(popupSource.slice(
        popupSource.indexOf('  let quadrantN = "NORTH";'),
        popupSource.indexOf("function addSvgLabel(")
    ), context);
    vm.runInContext("applyQuadrantVisibility()", context);
    return { context, elements, apply: enabled => vm.runInContext(`applyMarioKartMode(${enabled})`, context) };
}

test("all modified JavaScript and inline scripts parse", () => {
    new vm.Script(backgroundSource);
    for (const source of [popupSource, newtabSource]) {
        for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
            new vm.Script(match[1]);
        }
    }
    assert.doesNotMatch(popupSource, /webfuseSession\.env/);
});

test("new sessions start disabled and state requests do not activate the mode", async () => {
    const background = await createBackground();
    assert.equal((await background.runtime({ action: "get_mario_kart_mode" })).enabled, false);
    await background.session("request_mario_kart_mode");
    assert.equal(background.broadcasts.at(-1), "mario_kart_mode disabled");
});

test("host changes reach local popups and session participants in both directions", async () => {
    const background = await createBackground();
    for (const enabled of [true, false]) {
        const response = await background.runtime({ action: "set_mario_kart_mode", enabled });
        assert.equal(response.ok, true);
        assert.equal(response.enabled, enabled);
        assert.equal(background.broadcasts.at(-1), `mario_kart_mode ${enabled ? "enabled" : "disabled"}`);
        assert.equal(background.notifications.at(-1).action, "mario_kart_mode_updated");
        assert.equal(background.notifications.at(-1).enabled, enabled);
    }
});

test("reopened popups and new-tab pages receive the current session setting", async () => {
    const background = await createBackground();
    await background.runtime({ action: "set_mario_kart_mode", enabled: true });
    assert.equal((await background.runtime({ action: "get_mario_kart_mode" })).enabled, true);
    assert.equal((await background.runtime("popup_ready")).marioKartModeEnabled, true);
    await background.session("request_mario_kart_mode");
    assert.equal(background.broadcasts.at(-1), "mario_kart_mode enabled");
    const freshSession = await createBackground();
    assert.equal((await freshSession.runtime({ action: "get_mario_kart_mode" })).enabled, false);
});

test("participants request session state on startup and apply host broadcasts", async () => {
    const background = await createBackground("Player Two");
    assert.ok(background.broadcasts.includes("request_mario_kart_mode"));
    await background.session("mario_kart_mode enabled");
    assert.equal((await background.runtime({ action: "get_mario_kart_mode" })).enabled, true);
    await background.session("mario_kart_mode disabled");
    assert.equal((await background.runtime({ action: "get_mario_kart_mode" })).enabled, false);
});

test("non-host and non-boolean setting changes are explicitly rejected", async () => {
    const participant = await createBackground("Player Two");
    const response = await participant.runtime({ action: "set_mario_kart_mode", enabled: true });
    assert.equal(response.ok, false);
    assert.equal(response.enabled, false);
    assert.equal(participant.warnings.filter(args =>
        String(args[0]).startsWith("Rejected Mario Kart Mode update")).length, 1);
    const host = await createBackground();
    assert.equal((await host.runtime({ action: "set_mario_kart_mode", enabled: "true" })).ok, false);
    assert.equal(host.warnings.length, 1);
});

test("Mario Kart controls enable only item, left, and right; disabling restores all controls", () => {
    const popup = createPopup();
    assert.equal(popup.context.window.getOverjoyedActiveOuterQuadrants().length, 8);
    popup.apply(true);
    assert.deepEqual(Array.from(popup.context.window.getOverjoyedActiveOuterQuadrants()),
        ["outer4", "outer5", "outer6"]);
    assert.deepEqual(Array.from(vm.runInContext("getCompassLabels()", popup.context)),
        ["inactive", "inactive", "inactive", "inactive", "LEFT", "USE<br>ITEM", "RIGHT", "inactive"]);
    for (const id of ["upperDZ", "middleDZ-inner", "lowerDZ", "outer0", "outer7"]) {
        assert.equal(popup.elements.get(id).style.display, "none");
    }
    popup.apply(false);
    assert.deepEqual(Array.from(vm.runInContext("getCompassLabels()", popup.context)),
        ["SE", "SOUTH", "SW", "WEST", "NW", "NORTH", "NE", "EAST"]);
    for (const element of popup.elements.values()) {
        assert.equal(element.style.display, "");
    }
});

test("backquote/tilde shortcut teleports the popup cursor to the middle deadzone", () => {
    let keydownHandler;
    const updates = [];
    const shortcutStart = popupSource.indexOf("function teleportCursorToMiddleDeadzone()");
    const shortcutEnd = popupSource.indexOf("    // ---------------- Pointer Lock ----------------", shortcutStart);
    const context = vm.createContext({
        isPhone: false,
        squareX: 0,
        squareY: 0,
        getPadCenter: () => ({ x: 300, y: 350 }),
        updateSquare() { updates.push("square"); },
        updateTitle() { updates.push("title"); },
        checkZones() { updates.push("zones"); },
        document: {
            addEventListener(event, handler) {
                if (event === "keydown") keydownHandler = handler;
            }
        }
    });
    vm.runInContext(popupSource.slice(shortcutStart, shortcutEnd), context);

    let prevented = false;
    keydownHandler({
        code: "Backquote",
        key: "~",
        repeat: false,
        preventDefault() { prevented = true; }
    });
    assert.equal(prevented, true);
    assert.equal(context.squareX, 300);
    assert.equal(context.squareY, 350);
    assert.deepEqual(updates, ["square", "zones", "title"]);
});

test("session return-to-center settings synchronize and remain available to reopened popups", async () => {
    const host = await createBackground();
    const result = await host.runtime({
        action: "set_return_to_center_state",
        sendSpecialRtc: true,
        directions: ["Up", "Right"]
    });
    assert.equal(result.ok, true);
    const participant = await createBackground("Player Two");
    await participant.session(host.broadcasts.at(-1));
    const received = await participant.runtime({ action: "get_return_to_center_state" });
    assert.equal(received.sendSpecialRtc, true);
    assert.deepEqual(Array.from(received.directions), ["Up", "Right"]);
    assert.equal(participant.notifications.at(-1).action, "return_to_center_state_updated");
    await host.session("request_return_to_center_state");
    assert.match(host.broadcasts.at(-1), /^return_to_center_state /);
    assert.equal((await participant.runtime({ action: "set_return_to_center_state", sendSpecialRtc: false })).ok, false);
});

test("VDO link updates reach participants, late joiners, and can restore defaults", async () => {
    const host = await createBackground();
    const participant = await createBackground("Player Two");
    const url = "https://vdo.ninja/?view=test";
    assert.equal((await host.runtime({ action: "get_vdo_url" })).url, null);
    assert.equal((await host.runtime({ action: "set_vdo_url", url })).ok, true);
    await participant.session(host.broadcasts.at(-1));
    assert.equal((await participant.runtime({ action: "get_vdo_url" })).url, url);
    assert.equal(participant.notifications.at(-1).action, "vdo_url_updated");
    await host.session("request_vdo_url");
    assert.equal(host.broadcasts.at(-1), `vdo_url ${JSON.stringify(url)}`);
    assert.equal((await host.runtime({ action: "set_vdo_url", url: null })).ok, true);
    await participant.session(host.broadcasts.at(-1));
    assert.equal((await participant.runtime({ action: "get_vdo_url" })).url, null);
});

test("VDO link rejects invalid URLs, non-host updates, and broadcast failures", async () => {
    const host = await createBackground();
    for (const url of ["http://vdo.ninja/", "not-a-url", "https://user:pass@vdo.ninja/"]) {
        assert.equal((await host.runtime({ action: "set_vdo_url", url })).ok, false);
    }
    const participant = await createBackground("Player Two");
    assert.equal((await participant.runtime({ action: "set_vdo_url", url: "https://vdo.ninja/" })).ok, false);
    host.browser.webfuseSession.broadcastMessage = () => false;
    await assert.rejects(host.runtime({ action: "set_vdo_url", url: "https://vdo.ninja/" }));
    assert.equal((await host.runtime({ action: "get_vdo_url" })).url, null);
});

test("VDO link changes the current player or viewer feed without replacing the OBS overlay", () => {
    const sources = [];
    const backdrop = {
        getAttribute() { return sources.at(-1) || ""; },
        set src(value) { sources.push(value); }
    };
    const context = vm.createContext({
        URL,
        sessionVdoUrl: null,
        VDO_AWAITING_TURN_URL: "https://example.test/viewer",
        VDO_BACKDROP_URL: "https://example.test/player",
        isAwaitingTurnPopup: false,
        isObs: false,
        vdoBackdrop: backdrop,
        isObsParticipantName() { return context.isObs; },
    });
    vm.runInContext(popupSource.slice(
        popupSource.indexOf("function getVideoBackdropUrl("),
        popupSource.indexOf("  function normalizeParticipantName(", popupSource.indexOf("function updateSessionVdoUrl("))
    ), context);
    vm.runInContext('updateSessionVdoUrl("https://vdo.ninja/?view=test&quality=9&noaudio&nocontrols#feed")', context);
    context.isAwaitingTurnPopup = true;
    vm.runInContext('updateSessionVdoUrl("https://vdo.ninja/?view=test&quality=9&proaudio&nocontrols#feed")', context);
    context.isAwaitingTurnPopup = false;
    vm.runInContext("updateSessionVdoUrl(null)", context);
    context.isAwaitingTurnPopup = true;
    vm.runInContext("updateSessionVdoUrl(null)", context);
    context.isObs = true;
    vm.runInContext('updateSessionVdoUrl("https://vdo.ninja/?view=test")', context);
    assert.deepEqual(sources, [
        "https://vdo.ninja/?view=test&quality=0&videobitrate=6000&scale=100&framerate=60&proaudio&nocontrols#feed",
        "https://vdo.ninja/?view=test&quality=0&videobitrate=6000&scale=100&framerate=60&noaudio#feed",
        "https://example.test/player",
        "https://example.test/viewer"
    ]);
});

test("a failed session broadcast does not apply the new RTC state locally", async () => {
    const host = await createBackground();
    host.browser.webfuseSession.broadcastMessage = () => false;
    await assert.rejects(host.runtime({ action: "set_return_to_center_state", sendSpecialRtc: true }));
    assert.equal((await host.runtime({ action: "get_return_to_center_state" })).sendSpecialRtc, false);
});

test("LC clicks return to center only for configured quadrants when RTC is unchecked", () => {
    const actions = [];
    const context = vm.createContext({
        leftDown: false,
        rightDown: false,
        zoneId: "outer5",
        tracking: true,
        sendSpecialRtc: false,
        returnToCenterDirections: ["Up"],
        glowOn() {}, glowOff() {}, syncHoldExitState() {},
        sendState() { actions.push("click"); },
        teleportCursorToMiddleDeadzone() { actions.push("center"); }
    });
    vm.runInContext(popupSource.slice(
        popupSource.indexOf("function setButtonState("),
        popupSource.indexOf("function startPhoneTrackingImmediately()")
    ), context);

    vm.runInContext("setButtonState(0, true)", context);
    assert.deepEqual(actions, ["click", "center"]);
    actions.length = 0;
    context.sendSpecialRtc = true;
    vm.runInContext("setButtonState(0, true)", context);
    context.sendSpecialRtc = false;
    context.zoneId = "outer7";
    vm.runInContext("setButtonState(0, true); setButtonState(2, true); setButtonState(0, false)", context);
    assert.deepEqual(actions, ["click", "click", "click", "click"]);
});

test("each outer quadrant uses its matching LC direction", () => {
    let teleports = 0;
    const context = vm.createContext({
        leftDown: false, rightDown: false, tracking: true, sendSpecialRtc: false,
        zoneId: "", returnToCenterDirections: [],
        glowOn() {}, glowOff() {}, syncHoldExitState() {}, sendState() {},
        teleportCursorToMiddleDeadzone() { teleports++; }
    });
    vm.runInContext(popupSource.slice(
        popupSource.indexOf("function setButtonState("),
        popupSource.indexOf("function startPhoneTrackingImmediately()")
    ), context);
    ["Down Right", "Down", "Down Left", "Left", "Up Left", "Up", "Up Right", "Right"].forEach((direction, index) => {
        context.zoneId = `outer${index}`;
        context.returnToCenterDirections = [direction];
        vm.runInContext("setButtonState(0, true)", context);
    });
    assert.equal(teleports, 8);
});

test("cursor can leave the middle deadzone when it is disabled", () => {
    const updates = [];
    const context = vm.createContext({
        squareX: 300, squareY: 350, isPhone: false,
        maybeSnapNorthBridge() { return false; },
        clampToRadius(x, y) { return { x, y }; },
        getZoneIdForPoint() { return "middleDZ-inner"; },
        isZoneEnabled() { return false; },
        updateSquare() { updates.push("square"); },
        checkZones() { updates.push("zones"); },
        updateTitle() { updates.push("title"); }
    });
    vm.runInContext(popupSource.slice(
        popupSource.indexOf("  const moveCursorByDelta ="),
        popupSource.indexOf("  const moveCursorToPoint =")
    ) + "\nmoveCursorByDelta(5, -10);", context);
    assert.equal(context.squareX, 305);
    assert.equal(context.squareY, 340);
    assert.deepEqual(updates, ["square", "zones", "title"]);
});

test("changing active controls safely exits tracking; duplicate state does not rebuild", () => {
    const popup = createPopup();
    popup.context.tracking = true;
    popup.apply(true);
    assert.equal(popup.context.exits, 1);
    assert.equal(popup.context.rebuilds, 1);
    popup.apply(true);
    assert.equal(popup.context.rebuilds, 1);
});

test("new-tab checkbox is unchecked by default and sends explicit boolean updates", async () => {
    const input = newtabSource.match(/<input\b[^>]*id="marioKartMode"[^>]*>/)[0];
    assert.doesNotMatch(input, /\bchecked\b/);
    let changeListener;
    let runtimeListener;
    const sent = [];
    const errors = [];
    const checkbox = {
        checked: false,
        addEventListener(event, listener) {
            assert.equal(event, "change");
            changeListener = listener;
        }
    };
    let response = { ok: true, enabled: true };
    const context = vm.createContext({
        marioKartMode: checkbox,
        browser: { runtime: {
            async sendMessage(message) { sent.push(message); return response; },
            onMessage: { addListener(listener) { runtimeListener = listener; } }
        } },
        console: { error(...args) { errors.push(args); } },
        applyParticipantList() {}
    });
    vm.runInContext(newtabSource.slice(
        newtabSource.indexOf('  marioKartMode.addEventListener("change"'),
        newtabSource.indexOf("  browser.webfuseSession.on.addListener(")
    ), context);
    checkbox.checked = true;
    await changeListener();
    assert.equal(sent[0].action, "set_mario_kart_mode");
    assert.equal(sent[0].enabled, true);
    assert.equal(checkbox.disabled, false);
    runtimeListener({ action: "mario_kart_mode_updated", enabled: false });
    assert.equal(checkbox.checked, false);
    runtimeListener({ action: "participant_list", marioKartModeEnabled: true });
    assert.equal(checkbox.checked, true);
    response = { ok: false, enabled: true };
    checkbox.checked = false;
    await changeListener();
    assert.equal(checkbox.checked, true);
    assert.equal(checkbox.disabled, false);
    assert.equal(errors.length, 1);
});
