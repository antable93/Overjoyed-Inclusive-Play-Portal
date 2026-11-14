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
    bindingInputs: ["MM", "LC", "RC"].flatMap(group =>
      ["Up", "Up Right", "Right", "Down Right", "Down", "Down Left", "Left", "Up Left"]
        .map(direction => ({ key: `${group} ${direction}`, element: { value: "LT or L2" } }))
    ),
    applyButton: { disabled: false },
    settingsStatus: { textContent: "" },
    browser: {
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

test("Apply sends one prefixed payload per player on every press", async () => {
  const { context, messages, apply } = createApply(undefined, ["A", "B", "C"]);
  await apply();
  assert.equal(messages.length, 3);
  messages.forEach((message, index) => {
    assert.ok(message.startsWith(`${index + 1}|`));
  });
  const payload = JSON.parse(messages[0].slice(2));
  assert.equal(payload.type, "control_settings");
  assert.equal(payload.active, true);
  assert.equal(payload.device, "xbox");
  assert.equal(Object.keys(payload.bindings).length, 24);
  assert.deepEqual(payload.bindings["MM Up"], { value: "LT or L2", mode: "toggle" });
  assert.deepEqual(payload.bindings["LC Up"], { value: "LT or L2", mode: null });
  assert.equal(messages[2].slice(2), messages[0].slice(2));
  assert.equal(context.applyButton.disabled, false);
  assert.match(context.settingsStatus.textContent, /sent via Webfuse for 3 players.*not confirmed/);
  await apply();
  assert.equal(messages.length, 6);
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
  assert.equal(check.messages.length, 1);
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
