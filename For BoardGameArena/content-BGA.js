(async () => {
  const SOURCE_CODE_UPDATE_EVENT = "bga_source_code_update";
  const ACTION_BUTTON_CLICK_EVENT = "bga_action_button_click";
  const ACTION_BUTTON_RESULT_EVENT = "bga_action_button_result";
  const HOTSEAT_PLAYER_TURN_EVENT = "bga_hotseat_player_turn";
  const MOVE_NON_HOST_TABS = "MOVE_NON_HOST_TABS";
  const NAVIGATE_TARGET_URL_EVENT = "bga_navigate_target_url";
  const ACTION_BUTTON_SELECTOR = "#page-title #generalactions [wf-id], #page-title #generalactions a, #page-title #generalactions button, #page-title #generalactions .action-button";
  const PLAYER_TAB_STYLE_ID = "bga-player-tab-frame-style";
  const PLAYER_TAB_STYLE_TEXT = "#didomi-notice, .spectator-mode, #topbar, .replay_last_move_button { display:none!important; }";
  const HOTSEAT_VISIBILITY_STYLE_ID = "bga-hotseat-visibility-style";
  const HOTSEAT_HIDDEN_STYLE_TEXT = "#page-title #pagemaintitle_wrap, #pagemaintitle_wrap { display:none!important; }";
  const HOTSEAT_VISIBLE_STYLE_TEXT = "#page-title #pagemaintitle_wrap, #pagemaintitle_wrap { display:block!important; visibility:visible!important; opacity:1!important; }";
  const DEBUG_OVERLAY_ENABLED = false;
  const HOST_HOTSEAT_POLL_MS = 750;
  const SOURCE_SNAPSHOT_INTERVAL_MS = 1000;
  const TARGET_SYNC_INTERVAL_MS = 1500;
  const ACCESSIBLE_DOCUMENTS_CACHE_MS = 1500;
  function isPlayerTabUrl(urlValue = window.location.href) {
    try {
      const parsed = new URL(urlValue);
      return /^#player(?:$|[/?&=:-])/i.test(parsed.hash || "");
    } catch {
      return /#player(?:$|[/?&=:-])/i.test(String(urlValue));
    }
  }

  const isTarget = (() => {
    if (isPlayerTabUrl()) {
      return true;
    }

    try {
      return isPlayerTabUrl(window.top?.location?.href || "");
    } catch {
      return false;
    }
  })();
  const isTopLevelContext = (() => {
    try {
      return window.top === window.self;
    } catch {
      return true;
    }
  })();
  let lastSourcePageTitleCode = null;
  let latestBroadcastPageTitleCode = null;
  let lastKnownSourceCodeVersion = -1;
  let lastAppliedTargetPageTitleCode = null;
  let actionButtonMirrorInstalled = false;
  let actionButtonMirrorReattachTimer = null;
  let hotseatListenerInstalled = false;
  let hostMoveUiInstalled = false;
  let hostEndSessionButtonInstalled = false;
  let lastBroadcastHotseatPlayerName = null;
  let latestHotseatPlayerName = null;
  let targetHotseatVisibilityState = null;
  let lastResolvedTargetParticipantName = null;
  let lastHotseatCompareLogKey = "";
  let lastHotseatActionLogKey = "";
  let sourceSnapshotInFlight = false;
  let cachedAccessibleDocuments = null;
  let cachedAccessibleDocumentsExpiresAt = 0;
  console.log(`[BGA-Content] Initialization: ${isTarget ? "TARGET" : "SOURCE"} mode active. top=${isTopLevelContext}`);

  function hasLocalPageTitleScope() {
    return Boolean(document.querySelector("#page-title, #pagemaintitle_wrap"));
  }

  function hasLocalHotseatScope() {
    return Boolean(document.querySelector("#hotseat_mask, #hotseat_mask_player_name"));
  }

  const debugState = {
    mode: isTarget ? "target" : "host",
    isTopLevelContext,
    hostHotseatRaw: "",
    hostHotseatCanonical: "",
    targetParticipantRaw: "",
    targetParticipantCanonical: "",
    receivedHotseatRaw: "",
    lastMatch: null,
    lastDecision: "",
    actionTargetCapturedCount: 0,
    actionTargetBroadcastCount: 0,
    actionHostReceivedCount: 0,
    actionAnyClickCount: 0,
    actionLastWfId: "",
    actionLastLabel: "",
    actionLastClickId: "",
    updatedAt: ""
  };

  let debugOverlayElement = null;
  let debugRelayListenerInstalled = false;

  function relayDebugPatchToTop(patch) {
    if (isTopLevelContext) {
      return;
    }

    try {
      window.top.postMessage({
        __bgaDebugPatch: patch
      }, "*");
    } catch {
      // Best effort relay.
    }
  }

  function installDebugRelayListener() {
    if (!isTopLevelContext || debugRelayListenerInstalled) {
      return;
    }

    window.addEventListener("message", (event) => {
      const data = event?.data;
      if (!data || typeof data !== "object" || !data.__bgaDebugPatch || typeof data.__bgaDebugPatch !== "object") {
        return;
      }

      updateDebugOverlay(data.__bgaDebugPatch);
    });

    debugRelayListenerInstalled = true;
  }

  function updateDebugOverlay(patch = {}) {
    if (!DEBUG_OVERLAY_ENABLED) {
      return;
    }

    Object.assign(debugState, patch, {
      updatedAt: new Date().toLocaleTimeString()
    });

    if (!isTopLevelContext) {
      relayDebugPatchToTop(patch);
      return;
    }

    if (!debugOverlayElement) {
      const overlay = document.createElement("div");
      overlay.id = "bga-hotseat-debug-overlay";
      overlay.style.cssText = [
        "position:fixed",
        "left:10px",
        "bottom:10px",
        "z-index:2147483647",
        "max-width:40vw",
        "padding:8px 10px",
        "border:1px solid #2563eb",
        "border-radius:8px",
        "background:rgba(15,23,42,0.92)",
        "color:#dbeafe",
        "font:11px/1.35 Consolas,monospace",
        "white-space:pre-wrap",
        "pointer-events:none"
      ].join(";");
      document.documentElement.appendChild(overlay);
      debugOverlayElement = overlay;
    }

    debugOverlayElement.textContent = [
      `[BGA Debug] mode=${debugState.mode} top=${debugState.isTopLevelContext}`,
      `host hotseat: ${debugState.hostHotseatRaw || "(none)"}`,
      `host canon: ${debugState.hostHotseatCanonical || "(none)"}`,
      `recv hotseat: ${debugState.receivedHotseatRaw || "(none)"}`,
      `target player: ${debugState.targetParticipantRaw || "(none)"}`,
      `target canon: ${debugState.targetParticipantCanonical || "(none)"}`,
      `match: ${debugState.lastMatch === null ? "(unknown)" : String(debugState.lastMatch)}`,
      `decision: ${debugState.lastDecision || "(none)"}`,
      `action captured: ${debugState.actionTargetCapturedCount}`,
      `action broadcast: ${debugState.actionTargetBroadcastCount}`,
      `action host recv: ${debugState.actionHostReceivedCount}`,
      `action any-click: ${debugState.actionAnyClickCount}`,
      `action wf-id: ${debugState.actionLastWfId || "(none)"}`,
      `action label: ${debugState.actionLastLabel || "(none)"}`,
      `action clickId: ${debugState.actionLastClickId || "(none)"}`,
      `updated: ${debugState.updatedAt}`
    ].join("\n");
  }

  installDebugRelayListener();
  updateDebugOverlay();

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

    const compact = (value) => value.replace(/[\s'"._-]+/g, "");
    const leftCompact = compact(left);
    const rightCompact = compact(right);

    return left === right || (leftCompact.length > 0 && leftCompact === rightCompact);
  }

  function getHotseatActivePlayerName() {
    const getNodeText = (node) => {
      if (!node) {
        return "";
      }

      const innerText = typeof node.innerText === "string" ? node.innerText : "";
      const textContent = typeof node.textContent === "string" ? node.textContent : "";
      return (innerText || textContent).replace(/\s+/g, " ").trim();
    };

    const docs = getAccessibleDocuments(document);
    for (const currentDocument of docs) {
      const nameSelectors = [
        "#hotseat_mask #hotseat_mask_player_name .playername",
        "#hotseat_mask_player_name .playername",
        "#hotseat_mask #hotseat_mask_player_name",
        "#hotseat_mask_player_name"
      ];

      for (const selector of nameSelectors) {
        const candidate = currentDocument.querySelector(selector);
        const candidateName = getNodeText(candidate);
        if (!candidateName) {
          continue;
        }

        if (selector.includes("#hotseat_mask")) {
          const maskNode = currentDocument.querySelector("#hotseat_mask");
          const style = maskNode?.getAttribute("style") || "";
          const hiddenByStyle = /display\s*:\s*none/i.test(style);
          if (hiddenByStyle) {
            continue;
          }
        }

        if (candidateName) {
          updateDebugOverlay({
            hostHotseatRaw: candidateName,
            hostHotseatCanonical: canonicalizePlayerName(candidateName)
          });
          console.log("[BGA-Content][Debug] Host hotseat active player detected:", {
            rawName: candidateName,
            normalizedName: normalizePlayerName(candidateName),
            canonicalName: canonicalizePlayerName(candidateName),
            selector
          });
          return candidateName;
        }
      }
    }

    updateDebugOverlay({
      hostHotseatRaw: "",
      hostHotseatCanonical: ""
    });
    return null;
  }

  function getCurrentTargetParticipantNameFromDom() {
    const targetNameSelectors = [
      "#connected_username",
      "#header_username",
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

  function getParticipantClientIndex(record) {
    if (!record || typeof record !== "object") {
      return null;
    }

    const numericCandidateFields = [
      "clientIndex",
      "client_index",
      "ownerClientIndex",
      "participantIndex",
      "index"
    ];

    for (const field of numericCandidateFields) {
      const numericValue = Number(record[field]);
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

  async function getCurrentClientIndex() {
    const session = browser?.webfuseSession;
    if (typeof session?.getParticipants !== "function") {
      return null;
    }

    try {
      const participants = await session.getParticipants();
      if (!Array.isArray(participants)) {
        return null;
      }

      const selfParticipant = participants.find((participant) => isSelfParticipant(participant)) || null;
      return getParticipantClientIndex(selfParticipant);
    } catch {
      return null;
    }
  }

  async function getCurrentTargetParticipantName() {
    const session = browser?.webfuseSession;
    if (typeof session?.getParticipants === "function") {
      try {
        const participants = await session.getParticipants();
        if (Array.isArray(participants)) {
          const selfParticipant = participants.find((participant) => isSelfParticipant(participant));
          const selfName = extractParticipantDisplayName(selfParticipant);
          if (selfName) {
            lastResolvedTargetParticipantName = selfName;
            return selfName;
          }
        }
      } catch (err) {
        console.warn("[BGA-Content] WARNING: Failed to resolve participant name from webfuseSession.getParticipants.", err);
      }
    }

    const domName = getCurrentTargetParticipantNameFromDom();
    if (domName) {
      lastResolvedTargetParticipantName = domName;
      return domName;
    }

    return lastResolvedTargetParticipantName;
  }

  function setTargetPageMainTitleWrapVisible(isVisible) {
    const applyVisibilityStyleToDocument = (targetDocument) => {
      if (!targetDocument) {
        return;
      }

      let styleElement = targetDocument.getElementById(HOTSEAT_VISIBILITY_STYLE_ID);
      if (!styleElement) {
        styleElement = targetDocument.createElement("style");
        styleElement.id = HOTSEAT_VISIBILITY_STYLE_ID;
        (targetDocument.head || targetDocument.documentElement).appendChild(styleElement);
      }

      const nextStyleText = isVisible ? HOTSEAT_VISIBLE_STYLE_TEXT : HOTSEAT_HIDDEN_STYLE_TEXT;
      if (styleElement.textContent !== nextStyleText) {
        styleElement.textContent = nextStyleText;
      }
    };

    if (isTopLevelContext) {
      const documents = getAccessibleDocuments(document);
      for (const currentDocument of documents) {
        applyVisibilityStyleToDocument(currentDocument);
      }
      return documents.length > 0;
    }

    applyVisibilityStyleToDocument(document);
    return true;
  }

  async function unhideTargetPageTitleForMatchingParticipant(hotseatPlayerName, allowHide = true) {
    const myName = await getCurrentTargetParticipantName();

    const hasAnyPageTitle = getAccessibleDocuments(document).some((doc) => doc.querySelector("#page-title"));
    if (!hasAnyPageTitle) {
      updateDebugOverlay({
        targetParticipantRaw: myName || "",
        targetParticipantCanonical: canonicalizePlayerName(myName),
        lastDecision: "no-page-title"
      });
      return false;
    }

    const isMatch = arePlayerNamesEquivalent(hotseatPlayerName, myName);
    const hotseatCanonical = canonicalizePlayerName(hotseatPlayerName);
    const targetCanonical = canonicalizePlayerName(myName);
    const compareLogKey = `${hotseatCanonical}|${targetCanonical}|${isMatch ? "1" : "0"}`;
    if (compareLogKey !== lastHotseatCompareLogKey) {
      lastHotseatCompareLogKey = compareLogKey;
      console.log("[BGA-Content][Debug] Hotseat turn compare:", {
        hotseatPlayerName,
        targetParticipantName: myName,
        hotseatNormalized: normalizePlayerName(hotseatPlayerName),
        targetNormalized: normalizePlayerName(myName),
        hotseatCanonical,
        targetCanonical,
        isMatch
      });
    }
    if (!isMatch) {
      if (allowHide) {
        targetHotseatVisibilityState = "hide";
        setTargetPageMainTitleWrapVisible(false);
      }
      updateDebugOverlay({
        receivedHotseatRaw: hotseatPlayerName,
        targetParticipantRaw: myName || "",
        targetParticipantCanonical: targetCanonical,
        lastMatch: false,
        lastDecision: allowHide ? "hide-not-your-turn" : "hold-visibility-not-your-turn"
      });
      if (allowHide) {
        const hideActionLogKey = `hide:${compareLogKey}`;
        if (hideActionLogKey !== lastHotseatActionLogKey) {
          lastHotseatActionLogKey = hideActionLogKey;
          console.log("[BGA-Content] Hotseat mismatch; hid #pagemaintitle_wrap.", {
            hotseatPlayerName,
            participantName: myName
          });
        }
      }
      return false;
    }

    if (allowHide) {
      targetHotseatVisibilityState = "show";
    }
    setTargetPageMainTitleWrapVisible(true);
    updateDebugOverlay({
      receivedHotseatRaw: hotseatPlayerName,
      targetParticipantRaw: myName || "",
      targetParticipantCanonical: targetCanonical,
      lastMatch: true,
      lastDecision: "show-your-turn"
    });
    const showActionLogKey = `show:${compareLogKey}`;
    if (showActionLogKey !== lastHotseatActionLogKey) {
      lastHotseatActionLogKey = showActionLogKey;
      console.log("[BGA-Content] Hotseat match; unhid #pagemaintitle_wrap for participant:", myName);
    }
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

    console.log("[BGA-Content][Debug] Received hotseat turn broadcast:", {
      hotseatPlayerName,
      normalizedName: normalizePlayerName(hotseatPlayerName),
      canonicalName: canonicalizePlayerName(hotseatPlayerName),
      payloadTs: payload.ts || null
    });
    updateDebugOverlay({
      receivedHotseatRaw: hotseatPlayerName
    });

    latestHotseatPlayerName = hotseatPlayerName;
    void unhideTargetPageTitleForMatchingParticipant(hotseatPlayerName, true);
    return true;
  }

  function handleNavigateTargetUrlBroadcast(message) {
    const payload = parseSessionMessage(message);
    if (!payload || typeof payload !== "object" || payload.event_type !== NAVIGATE_TARGET_URL_EVENT) {
      return false;
    }

    if (!isTarget) {
      return true;
    }

    const targetUrl = typeof payload.targetUrl === "string" ? payload.targetUrl : "";
    if (!targetUrl) {
      return true;
    }

    const normalizedTargetUrl = ensurePlayerHash(targetUrl);
    const excludedClientIndex = Number(payload.excludeClientIndex);
    const targetClientIndexes = Array.isArray(payload.targetClientIndexes)
      ? payload.targetClientIndexes.map((value) => Number(value)).filter((value) => Number.isFinite(value))
      : null;

    void (async () => {
      const session = browser?.webfuseSession;
      if (typeof session?.relocate !== "function") {
        console.warn("[BGA-Content] relocate unavailable; cannot apply target navigation broadcast.");
        return;
      }

      const selfClientIndex = await getCurrentClientIndex();
      if (Number.isFinite(excludedClientIndex) && Number.isFinite(selfClientIndex) && excludedClientIndex === selfClientIndex) {
        return;
      }

      if (Array.isArray(targetClientIndexes) && targetClientIndexes.length && Number.isFinite(selfClientIndex)) {
        if (!targetClientIndexes.includes(selfClientIndex)) {
          return;
        }
      }

      if (window.location.href !== normalizedTargetUrl) {
        console.log("[BGA-Content] Applying broadcast target navigation:", {
          normalizedTargetUrl,
          selfClientIndex,
          excludedClientIndex
        });

        try {
          await session.relocate(normalizedTargetUrl, false);
        } catch (err) {
          console.warn("[BGA-Content] relocate failed for broadcast target navigation:", err);
        }
      }
    })();

    return true;
  }

  function installHostHotseatListener() {
    if (isTarget || hotseatListenerInstalled) {
      return;
    }

    const observedHotseatNodes = new WeakSet();
    let publishQueued = false;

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

    const queuePublish = () => {
      if (publishQueued) {
        return;
      }

      publishQueued = true;
      setTimeout(() => {
        publishQueued = false;
        publishCurrentHotseatState();
      }, 50);
    };

    const observer = new MutationObserver(() => {
      queuePublish();
    });

    const observeHotseatNode = (node, options) => {
      if (!(node instanceof Node) || observedHotseatNodes.has(node)) {
        return;
      }

      observer.observe(node, options);
      observedHotseatNodes.add(node);
    };

    const attachHotseatObservers = () => {
      const hotseatMask = document.querySelector("#hotseat_mask");
      const hotseatNameContainer = document.querySelector("#hotseat_mask_player_name");

      observeHotseatNode(hotseatMask, {
        attributes: true,
        attributeFilter: ["style", "class", "hidden"]
      });

      observeHotseatNode(hotseatNameContainer, {
        subtree: true,
        childList: true,
        characterData: true
      });
    };

    attachHotseatObservers();

    setInterval(() => {
      attachHotseatObservers();
      publishCurrentHotseatState();
    }, HOST_HOTSEAT_POLL_MS);

    hotseatListenerInstalled = true;
    publishCurrentHotseatState();
    console.log("[BGA-Content] Host hotseat listener installed.");
  }

  function buildDefaultPlayerTargetUrl() {
    try {
      const url = new URL(window.location.href);
      url.hash = "#player";
      return url.toString();
    } catch {
      return window.location.href;
    }
  }

  function isValidHttpUrl(urlValue) {
    try {
      const parsed = new URL(urlValue);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function ensurePlayerHash(urlValue) {
    try {
      const parsed = new URL(urlValue);
      if (!parsed.hash || parsed.hash === "#") {
        parsed.hash = "#player";
      }
      return parsed.toString();
    } catch {
      return urlValue;
    }
  }

  function installHostMoveTabsUi() {
    if (isTarget || hostMoveUiInstalled || isPlayerTabUrl()) {
      return;
    }

    const root = document.createElement("div");
    root.id = "bga-host-tab-mover-ui";
    root.style.cssText = [
      "position:fixed",
      "bottom:10px",
      "left:50%",
      "transform:translateX(-50%)",
      "z-index:2147483647",
      "display:flex",
      "align-items:center",
      "gap:8px",
      "padding:8px 10px",
      "background:#111827",
      "border:1px solid #374151",
      "border-radius:10px",
      "box-shadow:0 8px 24px rgba(0,0,0,0.25)",
      "font:12px/1.2 system-ui,Segoe UI,sans-serif",
      "color:#f9fafb"
    ].join(";");

    const controls = document.createElement("div");
    controls.style.cssText = "display:flex; align-items:center; gap:8px;";

    const toggleButton = document.createElement("button");
    toggleButton.type = "button";
    toggleButton.textContent = "Hide";
    toggleButton.style.cssText = [
      "padding:6px 8px",
      "border-radius:6px",
      "border:1px solid #6b7280",
      "background:#1f2937",
      "color:#f3f4f6",
      "cursor:pointer"
    ].join(";");

    let isCollapsed = false;
    const applyCollapsedState = () => {
      controls.style.display = isCollapsed ? "none" : "flex";
      toggleButton.textContent = isCollapsed ? "Show" : "Hide";
      root.style.padding = isCollapsed ? "6px 8px" : "8px 10px";
    };

    const label = document.createElement("span");
    label.textContent = "Move non-host tabs:";

    const input = document.createElement("input");
    input.type = "text";
    input.value = ensurePlayerHash(window.location.href);
    input.placeholder = "https://...#player";
    input.style.cssText = [
      "min-width:520px",
      "max-width:60vw",
      "padding:6px 8px",
      "border-radius:6px",
      "border:1px solid #6b7280",
      "background:#0b1220",
      "color:#f3f4f6"
    ].join(";");

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Move";
    button.style.cssText = [
      "padding:6px 10px",
      "border-radius:6px",
      "border:1px solid #2563eb",
      "background:#2563eb",
      "color:white",
      "cursor:pointer"
    ].join(";");

    const homeButton = document.createElement("button");
    homeButton.type = "button";
    homeButton.textContent = "Home";
    homeButton.style.cssText = [
      "padding:6px 10px",
      "border-radius:6px",
      "border:1px solid #6b7280",
      "background:#1f2937",
      "color:#f3f4f6",
      "cursor:pointer"
    ].join(";");

    const status = document.createElement("span");
    status.style.cssText = "max-width:36vw; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#93c5fd;";

    const setStatus = (text, isError = false) => {
      status.textContent = text;
      status.style.color = isError ? "#fca5a5" : "#93c5fd";
    };

    button.addEventListener("click", async () => {
      const rawTargetUrl = input.value.trim();
      const targetUrl = ensurePlayerHash(rawTargetUrl);
      input.value = targetUrl;

      if (!isValidHttpUrl(targetUrl)) {
        setStatus("Invalid URL", true);
        return;
      }

      button.disabled = true;
      setStatus("Moving...");

      try {
        const response = await browser.runtime.sendMessage({
          type: MOVE_NON_HOST_TABS,
          targetUrl
        });

        if (!response) {
          setStatus("Failed: no response from background worker", true);
          return;
        }

        if (typeof response !== "object") {
          setStatus("Failed: invalid background response (non-object)", true);
          console.warn("[BGA-Content] Move non-host tabs received malformed response:", response);
          return;
        }

        if (response.ok !== true) {
          const firstDetailedError = response?.details?.failed?.[0]?.error;
          const explicitError = typeof response?.error === "string" ? response.error : "";
          const fallbackDetails = JSON.stringify(response);
          setStatus(`Failed: ${explicitError || firstDetailedError || "background returned failure without error details"}`, true);
          console.warn("[BGA-Content] Move non-host tabs failed:", response);
          if (!explicitError && !firstDetailedError) {
            console.warn("[BGA-Content] Failure details payload:", fallbackDetails);
          }
          return;
        }

        if (response.dispatched === true) {
          const dispatchedCount = Number.isFinite(Number(response.nonHostTotal)) ? Number(response.nonHostTotal) : 0;
          setStatus(`Dispatched to ${dispatchedCount} non-host tabs`);
          console.log("[BGA-Content] Move non-host tabs dispatched:", response);
          return;
        }

        const movedCount = Array.isArray(response.moved) ? response.moved.length : 0;
        const failedCount = Array.isArray(response.failed) ? response.failed.length : 0;
        setStatus(`Done. moved=${movedCount}, failed=${failedCount}`);
        console.log("[BGA-Content] Move non-host tabs result:", response);
      } catch (err) {
        setStatus(`Failed: ${err instanceof Error ? err.message : String(err)}`, true);
      } finally {
        button.disabled = false;
      }
    });

    homeButton.addEventListener("click", async () => {
      const homeUrl = "https://en.boardgamearena.com/";
      homeButton.disabled = true;
      setStatus("Navigating host to home...");

      try {
        const session = browser?.webfuseSession;
        if (typeof session?.relocate === "function") {
          await session.relocate(homeUrl, false);
        } else {
          window.location.assign(homeUrl);
        }
      } catch (err) {
        setStatus(`Failed: ${err instanceof Error ? err.message : String(err)}`, true);
      } finally {
        homeButton.disabled = false;
      }
    });

    const syncInputToCurrentPlayerUrl = () => {
      const playerUrl = ensurePlayerHash(window.location.href);
      if (input.value !== playerUrl) {
        input.value = playerUrl;
      }
    };

    syncInputToCurrentPlayerUrl();
    const syncInterval = setInterval(syncInputToCurrentPlayerUrl, 250);
    window.addEventListener("pagehide", () => {
      clearInterval(syncInterval);
    }, { once: true });

    window.addEventListener("hashchange", () => {
      syncInputToCurrentPlayerUrl();
    });

    toggleButton.addEventListener("click", () => {
      isCollapsed = !isCollapsed;
      applyCollapsedState();
    });

    controls.append(label, input, homeButton, button, status);
    root.append(toggleButton, controls);
    applyCollapsedState();
    document.documentElement.appendChild(root);

    window.addEventListener("hashchange", () => {
      if (!isPlayerTabUrl()) {
        return;
      }

      root.remove();
      hostMoveUiInstalled = false;
      console.log("[BGA-Content] Removed host move-tabs UI on #player tab.");
    });

    hostMoveUiInstalled = true;
    console.log("[BGA-Content] Host move-tabs UI installed.");
  }

  function installHostEndSessionButton() {
    if (isTarget || hostEndSessionButtonInstalled) {
      return;
    }

    const endSessionButton = document.createElement("button");
    endSessionButton.type = "button";
    endSessionButton.id = "bga-host-end-session-button";
    endSessionButton.textContent = "End Session";
    endSessionButton.style.cssText = [
      "position:fixed",
      "right:10px",
      "bottom:10px",
      "z-index:2147483647",
      "padding:10px 14px",
      "border-radius:10px",
      "border:1px solid #b91c1c",
      "background:#dc2626",
      "box-shadow:0 8px 24px rgba(0,0,0,0.25)",
      "font:12px/1.2 system-ui,Segoe UI,sans-serif",
      "color:#ffffff",
      "cursor:pointer"
    ].join(";");

    endSessionButton.addEventListener("click", () => {
      const session = browser?.webfuseSession;
      if (typeof session?.end !== "function") {
        console.warn("[BGA-Content] end unavailable; cannot end session from host button.");
        return;
      }

      try {
        session.end();
      } catch (err) {
        console.error("[BGA-Content] Failed to end session from host button:", err);
      }
    });

    document.documentElement.appendChild(endSessionButton);
    hostEndSessionButtonInstalled = true;
    console.log("[BGA-Content] Host end-session button installed.");
  }

  function normalizeActionLabel(label) {
    if (typeof label !== "string") {
      return "";
    }

    return label.replace(/\s+/g, " ").trim().toLowerCase();
  }

  function getActionButtons(rootDocument = document) {
    return Array.from(rootDocument.querySelectorAll(ACTION_BUTTON_SELECTOR));
  }

  function getActionClickPayloadFromElement(actionButtonElement) {
    if (!(actionButtonElement instanceof Element)) {
      return null;
    }

    const ownerDocument = actionButtonElement.ownerDocument || document;
    const actionButtons = getActionButtons(ownerDocument);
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

    // If direct targeting failed, retry a few times while re-resolving the element.
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await delay(120 * attempt);
      actionElement = findHostActionElement(actionPayload);
      if (!actionElement) {
        continue;
      }

      const retryTargets = buildAutomationTargets(selector, actionElement, actionPayload);
      for (const clickTarget of retryTargets) {
        try {
          await callActClick(act, clickTarget, clickOptions);
          console.log("[BGA-Content] Mirrored action click via automation.act.click (retry):", {
            clickTarget,
            clickOptions,
            attempt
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
            attempt,
            error: err instanceof Error ? err.message : String(err)
          });
        }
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
      const clickId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      session.broadcastMessage(JSON.stringify({
        event_type: ACTION_BUTTON_CLICK_EVENT,
        clickId,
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

    const onActionClick = (event) => {
      let actionButton = event.target instanceof Element
        ? event.target.closest(ACTION_BUTTON_SELECTOR)
        : null;

      if (!actionButton && typeof event.composedPath === "function") {
        const path = event.composedPath();
        actionButton = path.find((node) => (
          node instanceof Element &&
          typeof node.matches === "function" &&
          node.matches(ACTION_BUTTON_SELECTOR)
        )) || null;
      }

      if (!actionButton) {
        return;
      }

      const actionPayload = getActionClickPayloadFromElement(actionButton);
      if (!actionPayload) {
        console.log("[BGA-Content] ACTION_BUTTON_CLICK_EVENT capture skipped (no payload):", {
          tagName: actionButton.tagName,
          wfId: actionButton.getAttribute("wf-id") || null,
          text: (actionButton.textContent || "").trim()
        });
        return;
      }
      console.log("[BGA-Content] ACTION_BUTTON_CLICK_EVENT captured on target:", actionPayload);
      broadcastActionButtonClick(actionPayload);
    };

    const attachMirrorListeners = () => {
      const docs = getAccessibleDocuments(document);
      let attachedCount = 0;

      for (const currentDocument of docs) {
        if (currentDocument.__bgaActionMirrorListenerAttached === true) {
          continue;
        }

        currentDocument.addEventListener("click", onActionClick, true);
        currentDocument.__bgaActionMirrorListenerAttached = true;
        attachedCount += 1;
      }

      return {
        attachedCount,
        totalDocs: docs.length
      };
    };

    const initialAttach = attachMirrorListeners();
    actionButtonMirrorReattachTimer = setInterval(() => {
      attachMirrorListeners();
    }, 2000);

    window.addEventListener("pagehide", () => {
      if (actionButtonMirrorReattachTimer) {
        clearInterval(actionButtonMirrorReattachTimer);
        actionButtonMirrorReattachTimer = null;
      }
    }, { once: true });

    actionButtonMirrorInstalled = true;
    console.log("[BGA-Content] Target action button mirroring installed.", initialAttach);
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

      if (handleNavigateTargetUrlBroadcast(message)) {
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

  function createPageTitleElement(code, ownerDocument = document) {
    const template = ownerDocument.createElement("template");
    template.innerHTML = (typeof code === "string" ? code : "").trim();

    const pageTitle = template.content.querySelector("#page-title");
    if (!pageTitle) {
      return null;
    }

    return pageTitle.cloneNode(true);
  }

  function getAccessibleDocuments(rootDocument = document) {
    const shouldUseCache = rootDocument === document;
    const now = Date.now();
    if (shouldUseCache && cachedAccessibleDocuments && cachedAccessibleDocumentsExpiresAt > now) {
      return cachedAccessibleDocuments;
    }

    const discoveredDocuments = [];
    const visitedDocuments = new Set();

    const visitDocument = (currentDocument) => {
      if (!currentDocument || visitedDocuments.has(currentDocument)) {
        return;
      }

      visitedDocuments.add(currentDocument);
      discoveredDocuments.push(currentDocument);

      const frameElements = currentDocument.querySelectorAll("iframe, frame");
      for (const frameElement of frameElements) {
        try {
          const childDocument = frameElement.contentDocument;
          if (childDocument) {
            visitDocument(childDocument);
          }
        } catch {
          // Cross-origin frames are intentionally skipped.
        }
      }
    };

    visitDocument(rootDocument);

    if (shouldUseCache) {
      cachedAccessibleDocuments = discoveredDocuments;
      cachedAccessibleDocumentsExpiresAt = now + ACCESSIBLE_DOCUMENTS_CACHE_MS;
    }

    return discoveredDocuments;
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
    if (!createPageTitleElement(code)) {
      console.warn("[BGA-Content] WARNING: Received code did not contain a #page-title element.");
      return false;
    }

    let replacedCount = 0;
    const documents = getAccessibleDocuments(document);

    for (const currentDocument of documents) {
      const pageTitles = Array.from(currentDocument.querySelectorAll("#page-title"));
      if (!pageTitles.length) {
        continue;
      }

      const replacementPageTitle = createPageTitleElement(code, currentDocument);
      if (!replacementPageTitle) {
        continue;
      }

      pageTitles.forEach((pageTitleElement, index) => {
        const nextElement = index === 0 ? replacementPageTitle : replacementPageTitle.cloneNode(true);
        pageTitleElement.replaceWith(nextElement);
        replacedCount += 1;
      });
    }

    if (!replacedCount) {
      console.warn("[BGA-Content] WARNING: Could not find existing #page-title to replace in accessible documents.", {
        searchedDocuments: documents.length
      });
      return false;
    }

    return true;
  }

  function injectPlayerTabFrameStyles() {
    const applyStyleToDocument = (targetDocument) => {
      if (!targetDocument) {
        return;
      }

      let styleElement = targetDocument.getElementById(PLAYER_TAB_STYLE_ID);
      if (!styleElement) {
        styleElement = targetDocument.createElement("style");
        styleElement.id = PLAYER_TAB_STYLE_ID;
        (targetDocument.head || targetDocument.documentElement).appendChild(styleElement);
      }

      if (styleElement.textContent !== PLAYER_TAB_STYLE_TEXT) {
        styleElement.textContent = PLAYER_TAB_STYLE_TEXT;
      }
    };

    if (isTopLevelContext) {
      const documents = getAccessibleDocuments(document);
      for (const currentDocument of documents) {
        applyStyleToDocument(currentDocument);
      }
      return;
    }

    applyStyleToDocument(document);
  }

  if (!isTarget) {
    // SOURCE TAB: Grab the page-title code every 5 seconds
    //console.log("[BGA-Content] Starting source tab interval (5s).");
    installSourceCodeBroadcastListener();

    if (isTopLevelContext || hasLocalHotseatScope()) {
      installHostHotseatListener();
    } else {
      console.log("[BGA-Content] Skipping host hotseat listener in nested frame without local hotseat scope.");
    }

    if (isTopLevelContext) {
      installHostMoveTabsUi();
      installHostEndSessionButton();
    } else {
      console.log("[BGA-Content] Skipping host controls in nested frame.");
    }

    if (!isTopLevelContext) {
      return;
    }

    setInterval(async () => {
      if (sourceSnapshotInFlight) {
        return;
      }

      sourceSnapshotInFlight = true;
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
      } finally {
        sourceSnapshotInFlight = false;
      }
    }, SOURCE_SNAPSHOT_INTERVAL_MS);
  } else {
    injectPlayerTabFrameStyles();

    if (!isTopLevelContext && !hasLocalPageTitleScope()) {
      console.log("[BGA-Content] Skipping target loop in nested frame without local page-title scope.");
      return;
    }

    // TARGET TAB: Replace the page-title every 1 second
    //console.log("[BGA-Content] Starting target tab interval (1s).");
    installSourceCodeBroadcastListener();
    installTargetActionButtonMirror();
    setTargetPageMainTitleWrapVisible(false);
    setInterval(() => {
      injectPlayerTabFrameStyles();
    }, 2000);
    setInterval(async () => {
      try {
        const currentParticipantName = await getCurrentTargetParticipantName();
        if (currentParticipantName) {
          updateDebugOverlay({
            targetParticipantRaw: currentParticipantName,
            targetParticipantCanonical: canonicalizePlayerName(currentParticipantName)
          });
        }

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
            void unhideTargetPageTitleForMatchingParticipant(latestHotseatPlayerName, true);
          } else if (targetHotseatVisibilityState === "hide") {
            setTargetPageMainTitleWrapVisible(false);
          } else if (targetHotseatVisibilityState === "show") {
            setTargetPageMainTitleWrapVisible(true);
          }
          //console.log("[BGA-Content] SUCCESS: Replaced #page-title with source code.");
        }
      } catch (err) {
        console.error("[BGA-Content] Error during target tab loop:", err);
      }
    }, TARGET_SYNC_INTERVAL_MS);
  }
})();