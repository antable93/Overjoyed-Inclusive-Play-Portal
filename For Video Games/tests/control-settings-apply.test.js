const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "newtab-VG.html"), "utf8");
const handler = source.slice(
  source.indexOf("  async function sendState()"),
  source.indexOf('  applyButton.addEventListener("click", sendState);')
);
const rtcHandler = source.slice(
  source.indexOf("  async function sendSpecialRtcState()"),
  source.indexOf('  sendSpecialRtc.addEventListener("change", sendSpecialRtcState);')
);
const vdoFormHandler = source.slice(
  source.indexOf('  vdoLinkForm.addEventListener("submit"'),
  source.indexOf('  document.addEventListener("visibilitychange"')
);

function createApply(response = undefined, players = ["Host", "Sam"]) {
  const messages = [];
  const errors = [];
  const context = vm.createContext({
    getControlSettingsPlayerOrder: () => players,
    settings: { device: "xbox", bindings: { "MM Up": { mode: "toggle" } } },
    DEVICE_OPTIONS: { kb: ["A"], xbox: ["LT or L2"], switch: ["A Button"] },
    CONTROL_MODES: {
      MM: ["Disable", "Toggle", "Once", "Variable"],
      LC: ["Disable", "Toggle", "Once", "Return to Center"],
      RC: ["Disable", "Toggle", "Once", "Return to Center"]
    },
    MOVE_DIRECTIONS: ["Up", "Up Right", "Right", "Down Right", "Down", "Down Left", "Left", "Up Left"],
    bindingInputs: ["MM", "LC", "RC"].flatMap(group =>
      ["Up", "Up Right", "Right", "Down Right", "Down", "Down Left", "Left", "Up Left"]
        .map(direction => ({ key: `${group} ${direction}`, element: { value: "LT or L2" } }))
    ),
    applyButton: { disabled: false },
    settingsStatus: { textContent: "" },
    browser: {
      runtime: {
        async sendMessage(message) { messages.push(message); return { ok: true }; }
      },
      webfuseSession: {
        async sendChatMessage(payload) {
          messages.push(payload);
          if (response instanceof Error) throw response;
          return response;
        }
      }
    },
    console: { error: (...args) => errors.push(args) }
  });
  vm.runInContext(handler, context);
  return { context, messages, errors, apply: () => vm.runInContext("sendState()", context) };
}

function createRtcSend({ selectedOrderIndex = 0, forceHost = false, checked = true, response = { ok: true } } = {}) {
  const messages = [];
  const context = vm.createContext({
    selectedOrderIndex,
    forceHost: { checked: forceHost },
    sendSpecialRtc: { disabled: false, checked },
    specialRtcStatus: { textContent: "" },
    browser: {
      runtime: {
        async sendMessage(message) {
          messages.push(message);
          if (response instanceof Error) throw response;
          return response;
        }
      }
    },
    console: { error() {} }
  });
  vm.runInContext(rtcHandler, context);
  return { context, messages, send: () => vm.runInContext("sendSpecialRtcState()", context) };
}

test("VDO link form applies a link and restores defaults when cleared", async () => {
  let submit;
  const messages = [];
  const context = vm.createContext({
    vdoLinkForm: { addEventListener(event, callback) { submit = callback; } },
    vdoLinkInput: { value: "  https://vdo.ninja/?view=test  " },
    applyVdoLinkButton: { disabled: false },
    vdoLinkStatus: { textContent: "" },
    sessionVdoUrl: null,
    browser: { runtime: { async sendMessage(message) { messages.push(message); return { ok: true, url: message.url }; } } },
    console: { error() {} }
  });
  vm.runInContext(vdoFormHandler, context);
  await submit({ preventDefault() {} });
  assert.equal(messages[0].action, "set_vdo_url");
  assert.equal(messages[0].url, "https://vdo.ninja/?view=test");
  assert.equal(context.vdoLinkInput.value, messages[0].url);
  context.vdoLinkInput.value = "";
  await submit({ preventDefault() {} });
  assert.equal(messages[1].url, null);
  assert.match(context.vdoLinkStatus.textContent, /Default VDO feeds restored/);
});

test("VDO link form reports a rejected link without changing the active feed", async () => {
  let submit;
  const context = vm.createContext({
    vdoLinkForm: { addEventListener(event, callback) { submit = callback; } },
    vdoLinkInput: { value: "http://vdo.ninja/" },
    applyVdoLinkButton: { disabled: false },
    vdoLinkStatus: { textContent: "" },
    sessionVdoUrl: "https://vdo.ninja/?view=old",
    syncHostUiVisibility() { throw new Error("Should not refresh on failure"); },
    browser: { runtime: { async sendMessage() { return { ok: false }; } } },
    console: { error() {} }
  });
  vm.runInContext(vdoFormHandler, context);
  await submit({ preventDefault() {} });
  assert.equal(context.sessionVdoUrl, "https://vdo.ninja/?view=old");
  assert.match(context.vdoLinkStatus.textContent, /valid HTTPS link/);
  assert.equal(context.applyVdoLinkButton.disabled, false);
});

test("RTC checkbox sends the selected player number and enables session suppression", async () => {
  const { context, messages, send } = createRtcSend({ selectedOrderIndex: 1, forceHost: true });
  await send();
  assert.equal(messages.length, 2);
  assert.equal(messages[0].action, "overjoyed_sendstate");
  assert.equal(messages[0].payload, "3|Overjoyed -special-rtc");
  assert.equal(messages[1].action, "set_return_to_center_state");
  assert.equal(messages[1].sendSpecialRtc, true);
  assert.match(context.specialRtcStatus.textContent, /RTC command sent/);
  assert.equal(context.sendSpecialRtc.disabled, false);
});

test("RTC checkbox requires a selected player unless the host is locked as player one", async () => {
  const noSelection = createRtcSend({ selectedOrderIndex: -1 });
  await noSelection.send();
  assert.equal(noSelection.messages.length, 0);
  assert.match(noSelection.context.specialRtcStatus.textContent, /Select a player first/);

  const hostSelected = createRtcSend({ selectedOrderIndex: -1, forceHost: true });
  await hostSelected.send();
  assert.equal(hostSelected.messages[0].payload, "1|Overjoyed -special-rtc");
});

test("unchecking RTC re-enables popup return-to-center without sending a payload", async () => {
  const { messages, send } = createRtcSend({ checked: false, selectedOrderIndex: -1 });
  await send();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].action, "set_return_to_center_state");
  assert.equal(messages[0].sendSpecialRtc, false);
});

test("RTC checkbox reports sendstate failures and restores its state", async () => {
  const { context, send } = createRtcSend({ response: { ok: false } });
  await send();
  assert.match(context.specialRtcStatus.textContent, /No game tab received/);
  assert.equal(context.sendSpecialRtc.disabled, false);
  assert.equal(context.sendSpecialRtc.checked, false);
});

test("Apply sends one prefixed payload per player on every press", async () => {
  const { context, messages, apply } = createApply(undefined, ["A", "B", "C"]);
  await apply();
  const chats = messages.filter(message => typeof message === "string");
  assert.equal(chats.length, 3);
  chats.forEach((message, index) => {
    assert.ok(message.startsWith(`${index + 1}|`));
  });
  const payload = JSON.parse(chats[0].slice(2));
  assert.equal(payload.type, "control_settings");
  assert.equal(payload.active, true);
  assert.equal(payload.device, "xbox");
  assert.equal(Object.keys(payload.bindings).length, 24);
  assert.deepEqual(payload.bindings["MM Up"], { value: "LT or L2", mode: "toggle" });
  assert.deepEqual(payload.bindings["LC Up"], { value: "LT or L2", mode: null });
  assert.equal(chats[2].slice(2), chats[0].slice(2));
  assert.equal(messages[3].action, "set_return_to_center_state");
  assert.equal(messages[3].directions.length, 0);
  assert.equal(context.applyButton.disabled, false);
  assert.match(context.settingsStatus.textContent, /sent via Webfuse for 3 players.*not confirmed/);
  await apply();
  assert.equal(messages.length, 8);
});

test("Apply synchronizes only LC directions set to return to center", async () => {
  const check = createApply();
  check.context.settings.bindings["LC Up"] = { mode: "return to center" };
  check.context.settings.bindings["RC Right"] = { mode: "return to center" };
  await check.apply();
  const update = check.messages.find(message => message.action === "set_return_to_center_state");
  assert.deepEqual(Array.from(update.directions), ["Up"]);
});

test("Apply uses the actual player-order callback across script scopes", async () => {
  const check = createApply();
  delete check.context.getControlSettingsPlayerOrder;
  const playerScriptStart = source.lastIndexOf("<script>", source.indexOf('  function buildFinalOrder()'));
  const playerScriptEnd = source.indexOf("  function syncSelectedNamesToParticipants()");
  const playerScript = source.slice(playerScriptStart + "<script>".length, playerScriptEnd) + "\n});";
  check.context.document = {
    addEventListener(event, callback) { if (event === "DOMContentLoaded") callback(); },
    getElementById(id) { return { checked: id === "forceHost" }; }
  };
  vm.runInContext(playerScript, check.context);
  await check.apply();
  assert.equal(check.messages.length, 2);
  assert.match(check.messages[0], /^1\|/);
});

test("Apply uses the Webfuse chat route used by Active when no Wisej tab exists", async () => {
  const check = createApply(undefined, ["Host"]);
  const chatMessages = [];
  check.context.browser.webfuseSession = {
    async sendChatMessage(payload) { chatMessages.push(payload); }
  };
  await check.apply();
  assert.equal(chatMessages.length, 1);
  assert.match(chatMessages[0], /^1\|/);
  assert.equal(JSON.parse(chatMessages[0].slice(2)).type, "control_settings");
});

test("Apply requires at least one player", async () => {
  const { context, messages, apply } = createApply(undefined, []);
  await apply();
  assert.equal(messages.length, 0);
  assert.match(context.settingsStatus.textContent, /Add at least one player/);
});

test("Apply reports an unavailable player order", async () => {
  const { context, messages, errors, apply } = createApply();
  delete context.getControlSettingsPlayerOrder;
  await apply();
  assert.equal(messages.length, 0);
  assert.match(context.settingsStatus.textContent, /player order is unavailable/);
  assert.equal(errors.length, 1);
});

test("Apply requires a selected device", async () => {
  const { context, messages, apply } = createApply();
  context.settings.device = null;
  await apply();
  assert.equal(messages.length, 0);
  assert.match(context.settingsStatus.textContent, /Choose KB, Xbox, or Switch/);
});

test("Apply surfaces Webfuse transport failures", async () => {
  for (const response of [false, new Error("Bridge disconnected")]) {
    const check = createApply(response);
    await check.apply();
    assert.match(check.context.settingsStatus.textContent, /Unable to apply/);
    assert.equal(check.errors.length, 1);
    assert.equal(check.context.applyButton.disabled, false);
  }
});

test("Apply reports when Webfuse chat is unavailable", async () => {
  const check = createApply();
  delete check.context.browser.webfuseSession;
  await check.apply();
  assert.match(check.context.settingsStatus.textContent, /Webfuse chat is unavailable/);
  assert.equal(check.context.applyButton.disabled, false);
});
