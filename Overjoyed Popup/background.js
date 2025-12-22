let participantNames = [];  // list of all names
let myName = null;          // your own name from the session
let lastOpenedFor = null;
let activeParticipantName = null;

// Open WebSocket once
const socket = new WebSocket("ws://localhost:50001/ws/50001/");

socket.onopen = () => {
    console.log("Connected to Wisej WebSocket server");
};

socket.onmessage = (event) => {
    console.log("Message from Wisej:", event.data);
};

  // wait 30 seconds
    setTimeout(() => { logParticipants(); }, 30000);

browser.runtime.onMessage.addListener(async (message) => {
    if (message.action === "turn_change") {
        await setActiveParticipantName(message.name);
        updatePopupStatus();
    }
});
        


// -----------------------------
// WebFuse Events
// -----------------------------
browser.webfuseSession.on.addListener(async (message) => {

    // TURN CHANGE
    if (message.action === "turn_change") {
console.log("turn");
    lastOpenedFor = null;               // Reset for new turn
       await setActiveParticipantName(message.name);
    updatePopupStatus();
    }

    // OVERJOYED FORWARD
    if (socket.readyState === WebSocket.OPEN) {
        if (typeof message === "string" && message.includes("Overjoyed")) {
            socket.send(message);
            console.log("Sent to Wisej:", message);
        }
    }

// PARTICIPANT JOINED
if (message.event_type === "participant_joined") {

        // wait 30 seconds before fetching participants
        setTimeout(() => {
            const participantsPromise = browser.webfuseSession.getParticipants();
            participantsPromise.then(participants => {
                // Normalize: event.clientIndex -> client_index
                const p = participants.find(x => x.client_index === message.clientIndex);

                if (p && !participantNames.some(x => x.client_index === p.client_index)) {
                    participantNames.push({
                        name: p.name,
                        client_index: p.client_index
                    });
                }

                console.log("JOINED:", participantNames);
                populatePopup();
            });
        }, 30000); // 10 second delay
    }

    // PARTICIPANT LEFT
    if (message.event_type === "participant_left") {
        // Compare event.clientIndex to stored client_index
        participantNames = participantNames.filter(
            x => x.client_index !== message.clientIndex
        );

        console.log("LEFT:", participantNames);
        populatePopup();
        return;
    }

});

//STEP 1 --- Listen for messages from content script
browser.runtime.onMessage.addListener(message => {
    console.log("Message received in background script: ", message);
    if (message.action === "popup_ready") {
        //call step 2
        logParticipants();
    }

// OVERJOYED FORWARD
    if (socket.readyState === WebSocket.OPEN) {
        if (typeof message === "string" && message.includes("Overjoyed")) {
            socket.send(message);
            console.log("Sent to Wisej:", message);
        }
    }

});

//STEP 2 --- get participants and log their names
async function logParticipants() {
    try {
        const participants = await browser.webfuseSession.getParticipants();
        console.log("Fetched participants:", participants);

        // ALWAYS store objects, never strings
        participantNames = participants.map(p => ({
            name: p.name,
            client_index: p.client_index
        }));

console.log(participantNames);

        const me = participants.find(p => p.self === true);
        myName = me ? me.name : null;

    } catch (err) {
        console.error("Error getting participants:", err);
    }

    populatePopup();
}


//STEP 3 --- update popup content and display status
async function updatePopupStatus() {
console.log("Name "+myName);
console.log(activeParticipantName);

    if (!myName || !activeParticipantName) return;

    const shouldOpen = myName === activeParticipantName;

console.log("closing");
await closeGoogleTab();
        browser.browserAction.closePopup();
await sleep(1000); // 100ms delay

try {
        await browser.webfuseSession.toggleHuddleMode();
        console.log("toggleHuddleMode() call completed");     
await sleep(100); // 100ms delay  
 await browser.webfuseSession.toggleHuddleMode();
        console.log("toggleHuddleMode() call completed");

    } catch (err) {
        console.error("toggleHuddleMode failed:", err);
    }

    if (shouldOpen) {
await sleep(2000); // 100ms delay
        // Prevent duplicate tab opens
        if (lastOpenedFor === myName) {
            console.log("Tab already opened for this turn, skipping");
            return;
        }

        lastOpenedFor = myName;
if (!myName.toLowerCase().includes("devergillo")) {
        try {
await tryOpenTab("https://extensions.webfuse.com/s13frpOhAfs9QGOGHW8cgGi2w/extensions/cde694fc-cfbb-4579-8db2-a593d65f8b20/1765233629/new_tab_html/newtab.html");
            console.log("Tab opened successfully");
        } catch (err) {
            console.error("Failed to open tab:", err);
        }
}

        browser.browserAction.openPopup();
    } 

}

async function closeGoogleTab() {
    const tabs = await browser.webfuseSession.getTabs();

    const googleTab = tabs.find(t => t.url === "https://extensions.webfuse.com/s13frpOhAfs9QGOGHW8cgGi2w/extensions/cde694fc-cfbb-4579-8db2-a593d65f8b20/1765233629/new_tab_html/newtab.html");

    if (!googleTab) {
        console.log("Google tab not found");
        return;
    }

    console.log("Closing Google tab with SSID:", googleTab.ssid);

    try {
        await browser.webfuseSession.closeTab(googleTab.ssid);
        console.log("Google tab closed");
    } catch (err) {
        console.error("Failed to close Google tab:", err);
    }
}


async function tryOpenTab(url) {
    const tabs = await browser.webfuseSession.getTabs();

    const alreadyOpen = tabs.some(
t => t.url === url);

    if (!alreadyOpen) {
        console.log("Opening tab:", url);
        await browser.webfuseSession.openTab(url);
    } else {
        console.log("Tab already open:", url);
    }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function populatePopup() {
  
    // Send the cleaned list to the popup
    browser.tabs.sendMessage(null, {
        action: "participant_list",
        participants: participantNames.map(p => p.name),
    });
}


async function setActiveParticipantName(newName) {
    activeParticipantName = newName;   

}