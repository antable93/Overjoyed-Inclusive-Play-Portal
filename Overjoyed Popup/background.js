let participantNames = [];  // list of all names
let myName = "Anthony DeVergillo";          // your own name from the session
let selectedPlayers = [];   // names chosen by host

// Open WebSocket once
const socket = new WebSocket("ws://localhost:50001/ws/50001/");

socket.onopen = () => {
    console.log("Connected to Wisej WebSocket server");
};

socket.onmessage = (event) => {
    console.log("Message from Wisej:", event.data);
};

  // wait 30 seconds
    setTimeout(() => { logParticipants(); browser.webfuseSession.toggleHuddleMode(); }, 15000);        


// -----------------------------
// WebFuse Events
// -----------------------------
browser.webfuseSession.on.addListener(async (message) => {

  // TURN CHANGE broadcasted
    if (typeof message === "string" && message.startsWith("turn_change ")) {
        console.log("turn broadcast received:", message);

        // Extract comma-separated names
        const namesStr = message.slice("turn_change ".length).trim();
        const namesArray = namesStr.split(",").map(n => n.trim()).filter(Boolean);

        // Update selected players
        selectedPlayers = namesArray;  
        console.log("Selected players updated:", selectedPlayers);

                  updatePopupStatus();

broadcastPlayerNumbers();
        
    }

// PAUSE PLAYERS broadcasted
    if (typeof message === "string" && message.startsWith("pause_players")) {
                          revokePopupStatus();
        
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

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

//STEP 1 --- Listen for messages from content script
browser.runtime.onMessage.addListener(async (message) => {
    console.log("Message received in background script: ", message);
    if (typeof message === "string" && message.includes("popup_ready")) {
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

 // TURN CHANGE from host (string format: "turn_change name1,name2,...")
    if (typeof message === "string" && message.startsWith("turn_change ")) {
        const namesStr = message.slice("turn_change ".length).trim();  // "name1,name2,name3"
        const namesArray = namesStr.split(",").map(n => n.trim()).filter(Boolean);

    
            selectedPlayers = namesArray;  // up to 4 names
            console.log("Selected players updated:", selectedPlayers);
        
    // Only host processes the runtime message to set selected players
        if (isHost()) {  updatePopupStatus(); broadcastPlayerNumbers(); }
    }

// PAUSE PLAYERS runtime
    if (typeof message === "string" && message.startsWith("pause_players")) {
                          revokePopupStatus();
        
    }

});

function isHost() {
    return myName && myName.toLowerCase() === "anthony devergillo";
}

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
console.log("Active players:", selectedPlayers);

    if (!myName || !selectedPlayers.length) return;

const shouldOpen = selectedPlayers.includes(myName);

console.log("closing");
       await browser.browserAction.closePopup();
await closeGoogleTab();
await sleep(200); // 100ms delay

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
await sleep(500); // 100ms delay
  
if (!myName.toLowerCase().includes("devergillo")) {
        try {
await browser.webfuseSession.openTab("https://vdo.ninja/?scene&room=overjoyed&password=overjoyed4inclusion&videobitrate=3000&scale=100");
            console.log("Tab opened successfully");
        } catch (err) {
            console.error("Failed to open tab:", err);
        }
}

       await browser.browserAction.openPopup();
    } 

}

async function revokePopupStatus() {
console.log("revoke");
       await browser.browserAction.closePopup();
await closeGoogleTab();
await sleep(200); // 100ms delay

try {
        await browser.webfuseSession.toggleHuddleMode();
        console.log("toggleHuddleMode() call completed");     
await sleep(100); // 100ms delay  
 await browser.webfuseSession.toggleHuddleMode();
        console.log("toggleHuddleMode() call completed");

    } catch (err) {
        console.error("toggleHuddleMode failed:", err);
    }
}


async function closeGoogleTab() {
    const tabs = await browser.webfuseSession.getTabs();

    const googleTab = tabs.find(t => t.url === "https://vdo.ninja/?scene&room=overjoyed&password=overjoyed4inclusion&videobitrate=3000&scale=100");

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

function populatePopup() {
  
    // Send the cleaned list to the popup
    browser.tabs.sendMessage(null, {
        action: "participant_list",
        participants: participantNames.map(p => p.name),
    });
}

function broadcastPlayerNumbers() {
    if (!selectedPlayers.length) return;

    const maxPlayers = 4;
    const playersToSend = selectedPlayers.slice(0, maxPlayers);

    playersToSend.forEach((name, index) => {
     
    // Only send to yourself if you are in selectedPlayers
    const myIndex = selectedPlayers.findIndex(name => name === myName);
    if (myIndex === -1) return; // I'm not a selected player

let playerNumber = index + 1;
       // Delay by 5 seconds
    setTimeout(() => {
        browser.runtime.sendMessage("set_player_number " + name + " " + playerNumber);
    }, 5000);
    });


}

async function setActiveParticipantName(newName) {
    activeParticipantName = newName;   

}