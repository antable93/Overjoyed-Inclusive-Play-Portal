document.addEventListener("DOMContentLoaded", () => {
  let currentUrl = window.location.href;
  // send current URL to background script
  browser.runtime.sendMessage({
    target: "background",
    action: "provide_current_url",
    from: "content",
    url: currentUrl
  });
});

console.log("Content script loaded:", Date.now());

browser.runtime.onMessage.addListener((message) => {
    console.log("Content script received message:", message);

    if (message.action === "follow_participant") {
        if (browser?.webfuseSession?.follow_participant) {
            console.log("Calling follow_participant(", message.index, ")");
            browser.webfuseSession.follow_participant(message.index);
        } else {
            console.warn("webfuseSession is not ready in content script yet");
        }
    }
});

