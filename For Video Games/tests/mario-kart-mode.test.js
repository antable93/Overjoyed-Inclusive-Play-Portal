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
