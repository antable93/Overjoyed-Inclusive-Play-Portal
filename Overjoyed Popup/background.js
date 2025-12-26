let participantNames = [];  // list of all names
let myName = "Anthony DeVergillo";          // your own name from the session
let selectedPlayers = [];   // names chosen by host

const SOCKET_CONFIGS = [
    { name: "socket1", url: "ws://localhost:50001/ws/50001/" },
    { name: "socket2", url: "ws://localhost:50002/ws/50002/" },
    { name: "socket3", url: "ws://localhost:50003/ws/50003/" },
    { name: "socket4", url: "ws://localhost:50004/ws/50004/" }
];

const RECONNECT_DELAY = 2000;

const sockets = {};
const connected = {};
const reconnectTimers = {};

function connectWebSocket(name, url) {
    // Prevent duplicate connections
    if (
        sockets[name] &&
        (sockets[name].readyState === WebSocket.OPEN ||
         sockets[name].readyState === WebSocket.CONNECTING)
    ) {
        return;
    }

    console.log(`[${name}] Connecting…`);
    connected[name] = false;

    const socket = new WebSocket(url);
    sockets[name] = socket;

    socket.addEventListener("open", () => {
        console.log(`[${name}] Connected`);
        connected[name] = true;

        // Clear pending reconnect timer
        if (reconnectTimers[name]) {
            clearTimeout(reconnectTimers[name]);
            reconnectTimers[name] = null;
        }
    });

    socket.addEventListener("message", (event) => {
        // handle messages
    });

    socket.addEventListener("error", (err) => {
        // DO NOT call close() here
        console.warn(`[${name}] WebSocket error (waiting for close)`);
    });

    socket.addEventListener("close", () => {
        if (connected[name]) {
            console.warn(`[${name}] Disconnected`);
        }

        connected[name] = false;

        // Prevent reconnect stacking
        if (reconnectTimers[name]) return;

        reconnectTimers[name] = setTimeout(() => {
            reconnectTimers[name] = null;
            connectWebSocket(name, url);
        }, RECONNECT_DELAY);
    });
}


SOCKET_CONFIGS.forEach(cfg => {
    connected[cfg.name] = false;
    connectWebSocket(cfg.name, cfg.url);
});


  // wait 30 seconds
    setTimeout(() => { logParticipants(); browser.webfuseSession.toggleHuddleMode(); }, 15000);        

    function sendSafe(name, message) {
    const socket = sockets[name];
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(message);
    }
}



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
        if (typeof message === "string" && message.includes("Overjoyed")) {

            const parts = message.split("|");
            const playerNum = parts[0];
            const restOfMessage = parts[1];
          
            if(playerNum === '1'){
if (connected.socket1) {
                   console.log("Sent to Wisej Player 1:", restOfMessage);
                   sendSafe('socket1', restOfMessage);
}
            }
            if(playerNum === '2'){
                if (connected.socket2) {
                console.log("Sent to Wisej Player 2:", restOfMessage);
                     sendSafe('socket2', restOfMessage);
            }
            }
            if(playerNum === '3'){
                if (connected.socket3) {
                console.log("Sent to Wisej Player 3:", restOfMessage);
                        sendSafe('socket3', restOfMessage);
            }
            }
            if(playerNum === '4'){
                if (connected.socket4) {
                console.log("Sent to Wisej Player 4:", restOfMessage);
                        sendSafe('socket4', restOfMessage);
            }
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
        }, 20000); // 20 second delay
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
    if (typeof message === "string" && message.includes("popup_ready")) {
        //call step 2
        logParticipants();
    }

 // OVERJOYED FORWARD
        if (typeof message === "string" && message.includes("Overjoyed")) {

            const parts = message.split("|");
            const playerNum = parts[0];
            const restOfMessage = parts[1];
          
            if(playerNum === '1'){
if (connected.socket1) {
                   console.log("Sent to Wisej Player 1:", restOfMessage);
                   sendSafe('socket1', restOfMessage);
}
            }
            if(playerNum === '2'){
                if (connected.socket2) {
                console.log("Sent to Wisej Player 2:", restOfMessage);
                     sendSafe('socket2', restOfMessage);
            }
            }
            if(playerNum === '3'){
                if (connected.socket3) {
                console.log("Sent to Wisej Player 3:", restOfMessage);
                        sendSafe('socket3', restOfMessage);
            }
            }
            if(playerNum === '4'){
                if (connected.socket4) {
                console.log("Sent to Wisej Player 4:", restOfMessage);
                        sendSafe('socket4', restOfMessage);
            }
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
        browser.runtime.sendMessage("set_player_number|" + name + "|" + playerNumber);
        console.log("Sent player number message for", name, "as Player", playerNumber);
    }, 500);
    });


}

async function setActiveParticipantName(newName) {
    activeParticipantName = newName;   

}