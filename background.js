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
    if (message.content.includes("Overjoyed")) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(message.content);
            console.log("Sent to Wisej:", message.content);
        } else {
            console.warn("WebSocket not ready yet.");
        }
    }
});