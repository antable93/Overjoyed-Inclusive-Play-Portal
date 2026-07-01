(async () => {
  const SOURCE_CODE_UPDATE_EVENT = "bga_source_code_update";
  const ACTION_BUTTON_CLICK_EVENT = "bga_action_button_click";
  const ACTION_BUTTON_RESULT_EVENT = "bga_action_button_result";
  const HOTSEAT_PLAYER_TURN_EVENT = "bga_hotseat_player_turn";
  const isTarget = window.location.href.endsWith("#player");
  let lastSourcePageTitleCode = null;
  let latestBroadcastPageTitleCode = null;
  let lastKnownSourceCodeVersion = -1;
  let lastAppliedTargetPageTitleCode = null;
  let actionButtonMirrorInstalled = false;
  let hotseatListenerInstalled = false;
  let lastBroadcastHotseatPlayerName = null;
  let latestHotseatPlayerName = null;
  console.log(`[BGA-Content] Initialization: ${isTarget ? "TARGET" : "SOURCE"} mode active.`);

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

  function handleSourceCodeBroadcast(message) {
    const payload = parseSessionMessage(message);
    if (!payload || typeof payload !== "object" || payload.event_type !== SOURCE_CODE_UPDATE_EVENT) {
      return false;
    }

    latestBroadcastPageTitleCode = typeof payload.code === "string" && payload.code.length ? payload.code : null;
    const payloadVersion = Number(payload.version);
    if (Number.isFinite(payloadVersion)) {
      lastKnownSourceCodeVersion = Math.max(lastKnownSourceCodeVersion, payloadVersion);
    }
    console.log(
      "[BGA-Content] Received source code broadcast length:",
      latestBroadcastPageTitleCode ? latestBroadcastPageTitleCode.length : 0
    );
    return true;
  }

  function normalizePlayerName(name) {
    if (typeof name !== "string") {
      return "";
    }

    return name.replace(/\s+/g, " ").trim().toLowerCase();
  }

  function canonicalizePlayerName(name) {
    const normalized = normalizePlayerName(name);
    if (!normalized) {
      return "";
    }

    return normalized
      .replace(/\([^)]*\)/g, " ")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function arePlayerNamesEquivalent(leftName, rightName) {
    const left = canonicalizePlayerName(leftName);
    const right = canonicalizePlayerName(rightName);
    if (!left || !right) {
      return false;
    }

    if (left === right) {
      return true;
    }

    if (left.length >= 3 && right.includes(left)) {
      return true;
    }

    if (right.length >= 3 && left.includes(right)) {
      return true;
    }

    return false;
  }

  function getHotseatActivePlayerName() {
    const hotseatMask = document.querySelector("#hotseat_mask");
    if (!hotseatMask) {
      return null;
    }

    const style = hotseatMask.getAttribute("style") || "";
    const hiddenByStyle = /display\s*:\s*none/i.test(style);
    if (hiddenByStyle) {
      return null;
    }

    const nameNode = hotseatMask.querySelector("#hotseat_mask_player_name .playername, #hotseat_mask_player_name");
    const name = (nameNode?.textContent || "").trim();
    return name || null;
  }

  function getCurrentTargetParticipantNameFromDom() {
    const targetNameSelectors = [
      "#connected_username",
      "#header_username",
      ".username",
      ".playername",
      "#current_player_board .player-name a",
      ".current-player-board .player-name a",
      "#current_player_board .player-name",
      ".current-player-board .player-name"
    ];

    for (const selector of targetNameSelectors) {
      const node = document.querySelector(selector);
      const text = (node?.textContent || "").trim();
      if (text) {
        return text;
      }
    }

    return null;
  }

  function extractParticipantDisplayName(participant) {
    if (!participant || typeof participant !== "object") {
      return null;
    }

    const candidateKeys = ["name", "displayName", "username"];
    for (const key of candidateKeys) {
      const value = participant[key];
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }

    return null;
  }

  async function getCurrentTargetParticipantName() {
    const session = browser?.webfuseSession;
    if (typeof session?.getParticipants === "function") {
      try {
        const participants = await session.getParticipants();
        if (Array.isArray(participants)) {
          const selfParticipant = participants.find((participant) => participant && participant.self);
          const selfName = extractParticipantDisplayName(selfParticipant);
          if (selfName) {
            return selfName;
          }
        }
      } catch (err) {
        console.warn("[BGA-Content] WARNING: Failed to resolve participant name from webfuseSession.getParticipants.", err);
      }
    }

    return getCurrentTargetParticipantNameFromDom();
  }

  async function unhideTargetPageTitleForMatchingParticipant(hotseatPlayerName) {
    const myName = await getCurrentTargetParticipantName();

    const pageTitle = document.querySelector("#page-title");
    if (!pageTitle) {
      return false;
    }

    const isMatch = arePlayerNamesEquivalent(hotseatPlayerName, myName);
    if (!isMatch) {
      pageTitle.style.setProperty("display", "none", "important");
      pageTitle.hidden = true;
      console.log("[BGA-Content] Hotseat mismatch; hid #page-title.", {
        hotseatPlayerName,
        participantName: myName
      });
      return false;
    }

    pageTitle.style.setProperty("display", "block", "important");
    pageTitle.hidden = false;
    console.log("[BGA-Content] Hotseat match; unhid #page-title for participant:", myName);
    return true;
  }

  function broadcastHotseatTurn(playerName) {
    const session = browser?.webfuseSession;
    if (typeof session?.broadcastMessage !== "function") {
      return;
    }

    try {
      session.broadcastMessage(JSON.stringify({
        event_type: HOTSEAT_PLAYER_TURN_EVENT,
        playerName,
        ts: Date.now(),
        source: "host"
      }));
      console.log("[BGA-Content] Broadcast hotseat active player:", playerName);
    } catch {
      // Best effort broadcast.
    }
  }

  function handleHotseatPlayerTurnBroadcast(message) {
    const payload = parseSessionMessage(message);
    if (!payload || typeof payload !== "object" || payload.event_type !== HOTSEAT_PLAYER_TURN_EVENT) {
      return false;
    }

    if (!isTarget) {
      return true;
    }

    const hotseatPlayerName = typeof payload.playerName === "string" ? payload.playerName : "";
    if (!hotseatPlayerName) {
      return true;
    }

    latestHotseatPlayerName = hotseatPlayerName;
    void unhideTargetPageTitleForMatchingParticipant(hotseatPlayerName);
    return true;
  }

  function installHostHotseatListener() {
    if (isTarget || hotseatListenerInstalled) {
      return;
    }

    const publishCurrentHotseatState = () => {
      const hotseatName = getHotseatActivePlayerName();
      if (!hotseatName) {
        return;
      }

      const normalizedName = normalizePlayerName(hotseatName);
      if (!normalizedName || normalizedName === lastBroadcastHotseatPlayerName) {
        return;
      }

      lastBroadcastHotseatPlayerName = normalizedName;
      broadcastHotseatTurn(hotseatName);
    };

    const observer = new MutationObserver(() => {
      publishCurrentHotseatState();
    });

    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
      attributeFilter: ["style", "class", "hidden"]
    });

    setInterval(() => {
      publishCurrentHotseatState();
    }, 500);

    hotseatListenerInstalled = true;
    publishCurrentHotseatState();
    console.log("[BGA-Content] Host hotseat listener installed.");
  }

  function normalizeActionLabel(label) {
    if (typeof label !== "string") {
      return "";
    }

    return label.replace(/\s+/g, " ").trim().toLowerCase();
  }

  function getActionButtons() {
    return Array.from(document.querySelectorAll("#page-title #generalactions a, #page-title #generalactions button"));
  }

  function getActionClickPayloadFromElement(actionButtonElement) {
    if (!(actionButtonElement instanceof Element)) {
      return null;
    }

    const actionButtons = getActionButtons();
    const index = actionButtons.indexOf(actionButtonElement);
    if (index < 0) {
      return null;
    }

    const label = (actionButtonElement.textContent || "").trim();
    const normalizedLabel = normalizeActionLabel(label);
    if (!normalizedLabel) {
      return null;
    }

    const wfId = actionButtonElement.getAttribute("wf-id") || null;

    return {
      index,
      label,
      normalizedLabel,
      wfId
    };
  }

  function buildActionSelector(actionPayload) {
    if (!actionPayload || typeof actionPayload.index !== "number" || actionPayload.index < 0) {
      return null;
    }

    return `#page-title #generalactions > :nth-child(${actionPayload.index + 1})`;
  }

  function getNestedFunction(root, path) {
    let current = root;

    for (const key of path) {
      if (!current || typeof current !== "object" || !(key in current)) {
        return null;
      }

      current = current[key];
    }

    return typeof current === "function" ? current : null;
  }

  function buildAutomationTargets(selector, actionElement, actionPayload) {
    const targets = [];
    const payloadWfId = typeof actionPayload?.wfId === "string" ? actionPayload.wfId.trim() : "";
    const liveWfId = actionElement?.getAttribute?.("wf-id") || "";

    if (payloadWfId) {
      targets.push(payloadWfId);
    }

    if (liveWfId && liveWfId !== payloadWfId) {
      targets.push(liveWfId);
    }

    if (selector) {
      targets.push(selector);
    }

    if (actionPayload?.normalizedLabel) {
      targets.push(`#page-title #generalactions a, #page-title #generalactions button`);
    }

    return targets;
  }

  async function callActClick(act, target, options) {
    if (!act || typeof act.click !== "function") {
      throw new Error("automation.act.click is unavailable");
    }

    try {
      await act.click(target, options);
      return;
    } catch (errorFromPositional) {
      try {
        await act.click({ target, options });
        return;
      } catch (errorFromObject) {
        throw new Error(
          `positional=${errorFromPositional instanceof Error ? errorFromPositional.message : String(errorFromPositional)}; object=${errorFromObject instanceof Error ? errorFromObject.message : String(errorFromObject)}`
        );
      }
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function findHostActionElement(actionPayload) {
    const actionButtons = getActionButtons();
    const indexedAction = actionButtons[actionPayload.index];
    const normalizedLabel = actionPayload.normalizedLabel;

    if (indexedAction && normalizeActionLabel(indexedAction.textContent || "") === normalizedLabel) {
      return indexedAction;
    }

    return actionButtons.find((button) => normalizeActionLabel(button.textContent || "") === normalizedLabel) || null;
  }

  async function clickActionOnHostWithAutomation(actionPayload) {
    const automation = browser?.webfuseSession?.automation;
    const act = automation?.act;
    if (!automation || !act) {
      console.warn("[BGA-Content] WARNING: automation API unavailable on host tab; cannot mirror click.");
      return {
        ok: false,
        reason: "automation_unavailable"
      };
    }

    const selector = buildActionSelector(actionPayload);
    let actionElement = findHostActionElement(actionPayload);
    if (!actionElement) {
      for (let attempt = 1; !actionElement && attempt <= 4; attempt += 1) {
        await delay(120 * attempt);
        actionElement = findHostActionElement(actionPayload);
      }
    }

    const clickTargets = buildAutomationTargets(selector, actionElement, actionPayload);
    const attemptErrors = [];
    const clickOptions = {
      waitForTarget: true,
      moveMouse: false
    };

    for (const clickTarget of clickTargets) {
      try {
        await callActClick(act, clickTarget, clickOptions);
        console.log("[BGA-Content] Mirrored action click via automation.act.click:", {
          clickTarget,
          clickOptions
        });
        return {
          ok: true,
          reason: "clicked",
          clickTarget
        };
      } catch (err) {
        attemptErrors.push({
          method: "automation.act.click",
          target: clickTarget,
          options: clickOptions,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    console.warn("[BGA-Content] WARNING: Could not invoke an automation click method for host action.", {
      actionPayload,
      selector,
      actionWfId: actionElement?.getAttribute?.("wf-id") || null,
      actionElementFound: Boolean(actionElement),
      availableActions: getActionButtons().map((button, index) => ({
        index,
        label: (button.textContent || "").trim()
      })),
      clickTargets,
      attemptErrors
    });
    return {
      ok: false,
      reason: actionElement ? "act_click_failed" : "action_not_found",
      details: {
        clickTargets,
        attemptErrors
      }
    };
  }

  function handleActionButtonResultBroadcast(message) {
    const payload = parseSessionMessage(message);
    if (!payload || typeof payload !== "object" || payload.event_type !== ACTION_BUTTON_RESULT_EVENT) {
      return false;
    }

    if (!isTarget) {
      return true;
    }

    console.log("[BGA-Content] Host mirrored click result:", payload.result || payload);
    return true;
  }

  function broadcastActionButtonResult(resultPayload) {
    const session = browser?.webfuseSession;
    if (typeof session?.broadcastMessage !== "function") {
      return;
    }

    try {
      session.broadcastMessage(JSON.stringify({
        event_type: ACTION_BUTTON_RESULT_EVENT,
        result: resultPayload,
        ts: Date.now(),
        source: "host"
      }));
    } catch {
      // Best-effort telemetry.
    }
  }

  function handleActionButtonBroadcast(message) {
    const payload = parseSessionMessage(message);
    if (!payload || typeof payload !== "object" || payload.event_type !== ACTION_BUTTON_CLICK_EVENT) {
      return false;
    }

    if (isTarget) {
      return true;
    }

    const actionPayload = payload.action;
    if (!actionPayload || typeof actionPayload !== "object") {
      return true;
    }

    void (async () => {
      const clickResult = await clickActionOnHostWithAutomation(actionPayload);
      broadcastActionButtonResult({
        clickId: payload.clickId || null,
        action: actionPayload,
        ...clickResult
      });
    })();
    return true;
  }

  function broadcastActionButtonClick(actionPayload) {
    const session = browser?.webfuseSession;
    if (typeof session?.broadcastMessage !== "function") {
      console.warn("[BGA-Content] WARNING: webfuseSession.broadcastMessage unavailable; action click sync skipped.");
      return;
    }

    try {
      session.broadcastMessage(JSON.stringify({
        event_type: ACTION_BUTTON_CLICK_EVENT,
        clickId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        action: actionPayload,
        ts: Date.now(),
        source: "target"
      }));
      console.log("[BGA-Content] Broadcast action button click:", actionPayload);
    } catch (err) {
      console.error("[BGA-Content] Error broadcasting action button click:", err);
    }
  }

  function installTargetActionButtonMirror() {
    if (!isTarget || actionButtonMirrorInstalled) {
      return;
    }

    document.addEventListener("click", (event) => {
      const actionButton = event.target instanceof Element
        ? event.target.closest("#page-title #generalactions a, #page-title #generalactions button")
        : null;

      if (!actionButton) {
        return;
      }

      const actionPayload = getActionClickPayloadFromElement(actionButton);
      if (!actionPayload) {
        return;
      }

      broadcastActionButtonClick(actionPayload);
    }, true);

    actionButtonMirrorInstalled = true;
    console.log("[BGA-Content] Target action button mirroring installed.");
  }

  function installSourceCodeBroadcastListener() {
    const session = browser?.webfuseSession;
    if (!session?.on?.addListener) {
      console.warn("[BGA-Content] WARNING: webfuseSession.on.addListener unavailable; source code broadcast fallback disabled.");
      return;
    }

    session.on.addListener((message) => {
      if (handleSourceCodeBroadcast(message)) {
        return;
      }

      if (handleHotseatPlayerTurnBroadcast(message)) {
        return;
      }

      if (handleActionButtonResultBroadcast(message)) {
        return;
      }

      handleActionButtonBroadcast(message);
    });
    console.log("[BGA-Content] Broadcast listener installed.");
  }

  function broadcastSourceCodeFromContent(code) {
    if (typeof code !== "string" || !code.length) {
      return;
    }

    const session = browser?.webfuseSession;
    if (typeof session?.broadcastMessage !== "function") {
      console.warn("[BGA-Content] WARNING: webfuseSession.broadcastMessage unavailable; source code broadcast skipped.");
      return;
    }

    try {
      session.broadcastMessage(JSON.stringify({
        event_type: SOURCE_CODE_UPDATE_EVENT,
        code,
        ts: Date.now(),
        source: "content"
      }));
      //console.log("[BGA-Content] Broadcast source code length:", code.length);
    } catch (err) {
      //console.error("[BGA-Content] Error broadcasting source code:", err);
    }
  }

  function createPageTitleElement(code) {
    const template = document.createElement("template");
    template.innerHTML = code.trim();

    const pageTitle = template.content.querySelector("#page-title");
    return pageTitle ? pageTitle.cloneNode(true) : null;
  }

  function extractPageTitleCode(domSnapshot) {
    const template = document.createElement("template");
template.innerHTML = domSnapshot
    .replace(/<iframe\b/g, '<div')
    .replace(/<\/iframe>/g, '</div>');

    function hasVisibleElementById(html, elementId) {
      const hasElementRegex = new RegExp(`id=["']${elementId}["']`, "i");
      const hiddenByStyleRegex = new RegExp(
        `id=["']${elementId}["'][^>]*\\bstyle=["'][^"']*\\bdisplay\\s*:\\s*none\\b`,
        "i"
      );

      return hasElementRegex.test(html) && !hiddenByStyleRegex.test(html);
    }

    const pageTitles = Array.from(template.content.querySelectorAll("#page-title"));
    const activePageTitle = pageTitles.find((pageTitle) => {
      const pageTitleHtml = pageTitle.outerHTML;
      const hasVisibleActivePlayerStatus = hasVisibleElementById(pageTitleHtml, "active_player_statusbar");
      
      const activePlayerHasInlineBlock = /id=["']active_player_statusbar["'][^>]*\bstyle=["'][^"']*\bdisplay\s*:\s*inline-block\b/i.test(pageTitleHtml);

      if (!hasVisibleActivePlayerStatus) {
        return false;
      }

      if (!activePlayerHasInlineBlock) {
        return false;
      }

      return true;
    });

    //console.log("[BGA-Content] #page-title candidates found:", pageTitles.length);

    if (!activePageTitle) {
      return null;
    }

    return activePageTitle.outerHTML;
  }

  function replacePageTitle(code) {
    const currentPageTitle = document.querySelector("#page-title");
    if (!currentPageTitle) {
      console.warn("[BGA-Content] WARNING: Could not find existing #page-title to replace.");
      return false;
    }

    const replacementPageTitle = createPageTitleElement(code);
    if (!replacementPageTitle) {
      console.warn("[BGA-Content] WARNING: Received code did not contain a #page-title element.");
      return false;
    }

    currentPageTitle.replaceWith(replacementPageTitle);
    return true;
  }

  if (!isTarget) {
    // SOURCE TAB: Grab the page-title code every 5 seconds
    //console.log("[BGA-Content] Starting source tab interval (5s).");
    installSourceCodeBroadcastListener();
    installHostHotseatListener();
    setInterval(async () => {
      try {
        //console.log("[BGA-Content] Requesting domSnapshot...");
        const domSnapshot = await browser.webfuseSession.automation.see.domSnapshot({
          root: "root",
          crossFrame: true,
          webfuseIDs: true
        });

        //console.log("[BGA-Content] Snapshot acquired. Extracting #page-title...");
        const pageTitleCode = extractPageTitleCode(domSnapshot);

        if (pageTitleCode) {
          if (pageTitleCode === lastSourcePageTitleCode) {
            //console.log("[BGA-Content] Source #page-title unchanged; skipping send.");
            return;
          }

          lastSourcePageTitleCode = pageTitleCode;
          //console.log("[BGA-Content] SUCCESS: Match found. Sending code to background.");
          browser.runtime.sendMessage({
            type: "SOURCE_CODE_UPDATE",
            		target: "background",
            code: pageTitleCode
          }).catch(err => console.error("[BGA-Content] Error sending SOURCE_CODE_UPDATE:", err));
          broadcastSourceCodeFromContent(pageTitleCode);
        } else {
          //console.log("[BGA-Content] NOTICE: No matching 'page-title' element found in current snapshot.");
        }
      } catch (err) {
        console.error("[BGA-Content] Error during source tab loop:", err);
      }
    }, 1000);
  } else {
    // TARGET TAB: Replace the page-title every 1 second
    //console.log("[BGA-Content] Starting target tab interval (1s).");
    installSourceCodeBroadcastListener();
    installTargetActionButtonMirror();
    setInterval(async () => {
      try {
        //console.log("[BGA-Content] Requesting source code from background...");
        const response = await browser.runtime.sendMessage({
          type: "GET_SOURCE_CODE",
          target: "background",
          from: "content",
          sinceVersion: lastKnownSourceCodeVersion
        });

        const responseVersion = Number(response?.version);
        if (Number.isFinite(responseVersion)) {
          lastKnownSourceCodeVersion = Math.max(lastKnownSourceCodeVersion, responseVersion);
        }

        const hasBackgroundCode =
          response &&
          response.changed !== false &&
          Object.prototype.hasOwnProperty.call(response, "code") &&
          typeof response.code === "string" &&
          response.code.length > 0;
        if (!hasBackgroundCode) {
          if (response && response.changed === false) {
            // No update needed.
          } else {
            console.warn("[BGA-Content] WARNING: Received response from background but no changed code payload.", response);
          }
        }

        const sourceCode = (hasBackgroundCode ? response.code : null) ?? latestBroadcastPageTitleCode;

        if (sourceCode == null) {
          //console.log("[BGA-Content] Waiting for source tab to capture page-title code.");
          return;
        }

        if (sourceCode === lastAppliedTargetPageTitleCode) {
          return;
        }

        if (replacePageTitle(sourceCode)) {
          lastAppliedTargetPageTitleCode = sourceCode;
          if (latestHotseatPlayerName) {
            void unhideTargetPageTitleForMatchingParticipant(latestHotseatPlayerName);
          }
          //console.log("[BGA-Content] SUCCESS: Replaced #page-title with source code.");
        }
      } catch (err) {
        console.error("[BGA-Content] Error during target tab loop:", err);
      }
    }, 1000);
  }
})();