let participants = [];
let activeParticipant = null;

function normalizeName(name) {
  return typeof name === "string" ? name.trim().toLowerCase() : "";
}

function getParticipantClientIndex(participant) {
  if (!participant || typeof participant !== "object") {
    return null;
  }

  const rawIndex = participant.client_index ?? participant.clientIndex;
  return Number.isInteger(rawIndex) ? rawIndex : null;
}

async function getHostTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((tab) => {
    if (!tab.id) {
      return false;
    }

    const url = tab.url || "";
    if (!url || url.startsWith("chrome://") || url.startsWith("chrome-extension://")) {
      return false;
    }

    return true;
  });
}

async function broadcastControlState(participant) {
  const hostTabs = await getHostTabs();

  await Promise.all(hostTabs.map(async (tab) => {
    try {
      await chrome.tabs.sendMessage(tab.id, {
        action: "bga_control_changed",
        participant: participant || null
      });
    } catch (_err) {
      // Ignore tabs without receiving content script.
    }
  }));

  return hostTabs.length;
}

async function notifyParticipantList() {
  try {
    await chrome.runtime.sendMessage({
      action: "participant_list",
      participants: participants.map((participant) => ({
        name: participant.name,
        clientIndex: participant.clientIndex
      })),
      activeParticipant
    });
  } catch (_err) {
    // No active page listener is fine.
  }
}

async function refreshParticipants() {
  if (!browser.webfuseSession || typeof browser.webfuseSession.getParticipants !== "function") {
    participants = [];
    return;
  }

  try {
    const liveParticipants = await browser.webfuseSession.getParticipants();
    participants = liveParticipants
      .map((participant) => ({
        name: typeof participant?.name === "string" ? participant.name.trim() : "",
        clientIndex: getParticipantClientIndex(participant)
      }))
      .filter((participant) => participant.name.length > 0 && participant.clientIndex !== null);

    const hasActiveParticipant = participants.some(
      (participant) => normalizeName(participant.name) === normalizeName(activeParticipant)
    );

    if (!hasActiveParticipant) {
      activeParticipant = null;
      await broadcastControlState(null);
    }

    await notifyParticipantList();
  } catch (err) {
    console.error("Failed to refresh participants:", err);
  }
}

function isParticipantEvent(message, eventType) {
  return Boolean(message && typeof message === "object" && message.event_type === eventType);
}

if (browser.webfuseSession && browser.webfuseSession.on && typeof browser.webfuseSession.on.addListener === "function") {
  browser.webfuseSession.on.addListener(async (message) => {
    if (isParticipantEvent(message, "participant_joined") || isParticipantEvent(message, "participant_left")) {
      await refreshParticipants();
    }
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message === "popup_ready" || message?.action === "bga_get_state") {
      await refreshParticipants();
      sendResponse({
        ok: true,
        action: "participant_list",
        participants: participants.map((participant) => ({
          name: participant.name,
          clientIndex: participant.clientIndex
        })),
        activeParticipant
      });
      return;
    }

    if (message?.action === "bga_sync_control") {
      sendResponse({ ok: true, participant: activeParticipant });
      return;
    }

    if (message?.action === "bga_transfer_control") {
      await refreshParticipants();

      const requestedClientIndex = Number.isInteger(message.clientIndex)
        ? message.clientIndex
        : null;

      const requestedName = typeof message.name === "string" ? message.name.trim() : "";

      const participant = participants.find((candidate) => (
        (requestedClientIndex !== null && candidate.clientIndex === requestedClientIndex) ||
        (requestedClientIndex === null && normalizeName(candidate.name) === normalizeName(requestedName))
      ));

      if (!participant) {
        sendResponse({ ok: false, error: "Participant is not currently in session." });
        return;
      }

      if (!browser.webfuseSession || typeof browser.webfuseSession.transferTabControl !== "function") {
        sendResponse({ ok: false, error: "transferTabControl is not available in this session." });
        return;
      }

      browser.webfuseSession.transferTabControl(participant.clientIndex);

      activeParticipant = participant.name;
      const updatedTabs = await broadcastControlState(activeParticipant);

      sendResponse({
        ok: true,
        participants: participants.map((entry) => ({
          name: entry.name,
          clientIndex: entry.clientIndex
        })),
        activeParticipant,
        updatedTabs
      });
      return;
    }

    if (message?.action === "bga_sync_participants") {
      await refreshParticipants();
      sendResponse({
        ok: true,
        participants: participants.map((participant) => ({
          name: participant.name,
          clientIndex: participant.clientIndex
        }))
      });
      return;
    }

    sendResponse({ ok: false, error: "Unknown action." });
  })().catch((error) => {
    sendResponse({ ok: false, error: error?.message || "Unexpected error." });
  });

  return true;
});

refreshParticipants();
