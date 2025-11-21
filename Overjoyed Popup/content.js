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

