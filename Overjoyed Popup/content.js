browser.runtime.onMessage.addListener(msg => {

  console.log("[WebFuse] VDO.Ninja audio unmuted");

  if (msg.action !== "unmute-vdo") return;

  // Unmute all media elements
  const media = document.querySelectorAll("video, audio");

  media.forEach(m => {
    m.muted = false;
    m.volume = 1.0;

    // Required in some browsers
    m.play().catch(() => {});
  });

});
