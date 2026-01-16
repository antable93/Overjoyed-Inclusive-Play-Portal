console.log("VDO content script loaded");

if (location.href.startsWith("https://vdo.ninja/")) {
  browser.runtime.sendMessage({
    action: "vdo_here",
    url: location.href
  });
}


browser.runtime.onMessage.addListener((message) => {

if (typeof message === "string" && message === "unmute") {

  // Unmute all media elements
  const media = document.querySelectorAll("video, audio");

  media.forEach(m => {
    m.muted = false;
    m.volume = 0.5;

    // Required in some browsers
    m.play().catch(() => {});
  });

  console.log("[WebFuse] VDO.Ninja audio unmuted");

}


  // ---- VIEWPORT REQUEST ----
  if (message.action === "viewport") {
console.log("viewport received");

browser.runtime.sendMessage('width'+(window.innerWidth)+'|height'+(window.innerHeight));

}



});
