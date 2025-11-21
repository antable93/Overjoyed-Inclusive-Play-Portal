// Open WebSocket once
const socket = new WebSocket("ws://localhost:5001/ws/");

socket.onopen = () => {
    console.log("Connected to Wisej WebSocket server");
};

socket.onmessage = (event) => {
    console.log("Message from Wisej:", event.data);
};

// Listen for Webfuse messages
browser.webfuseSession.on.addListener((message) => {
     // Only call includes if msg is a string
if (socket.readyState === WebSocket.OPEN) {
    if (message.content.includes("Overjoyed")) {
        
            socket.send(message.content);
            console.log("Sent to Wisej:", message.content);
        
    }} else {
            console.warn("WebSocket not ready yet.");
        }
});

let participantNames = [];  // list of all names
let myName = null;          // your own name from the session
let activeParticipantName = browser.webfuseSession.env.first_turn; // currently selected participant


//STEP 1 --- Listen for messages from content script
browser.runtime.onMessage.addListener(message => {
    console.log("Message received in background script: ", message);
    if (message.action === "popup_ready") {
        //call step 2
        logParticipants();
    }
});

//STEP 2 --- get participants and log their names
async function logParticipants() {
    try {
        const participants = await browser.webfuseSession.getParticipants();

        console.log("Participants:", participants);

        // Extract all participant names
        participantNames = participants.map(p => p.name);

        // Find the one marked as `self`
        const me = participants.find(p => p.self === true);
        myName = me ? me.name : null;

        console.log("Participant names:", participantNames);
        console.log("My name:", myName);

    } catch (err) {
        console.error("Error getting participants:", err);
    }
    //call step 3
    updatePopupStatus();
    populatePopup();
}

//STEP 3 --- update popup content and display status
function updatePopupStatus() {
    if (myName === activeParticipantName) {
webfuseSession.openTab("https://extensions.webfuse.com/s14dP2p61I0Smqi0DbZgFwJg/extensions/f4839368-b7b9-4ffa-90f0-9848241df264/1763253568/new_tab_html/newtab.html");
        browser.browserAction.openPopup();
    } else {
               browser.browserAction.closePopup();
    }
}
function populatePopup() {
browser.tabs.sendMessage(null, {
        action: "participant_list",
        participants: participantNames,
    });
}

//Listen for the next active participant broadcast to trigger steps 1-3 again
browser.runtime.onMessage.addListener(message => {
    console.log("Message received in background script: ", message);
    if (message.action === "turn_change") {
        console.log("Active participant changed to: ", message.name);
        setActiveParticipantName(message.name)
    }
});
//Listen for the next active participant broadcast to trigger steps 1-3 again (boradcast)
browser.webfuseSession.on.addListener((message) => {
    console.log('Broadcasted Message:', message);
    if (message.action === "turn_change") {
        console.log("Active participant changed to: ", message.name);
        setActiveParticipantName(message.name)
    }
});

function setActiveParticipantName(newName) {
    activeParticipantName = newName;
    logParticipants();
}