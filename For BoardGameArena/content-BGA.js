const CONTROL_BANNER_ID = "bga-control-banner";

function ensureBanner() {
	let banner = document.getElementById(CONTROL_BANNER_ID);
	if (banner) {
		return banner;
	}

	banner = document.createElement("div");
	banner.id = CONTROL_BANNER_ID;
	banner.style.position = "fixed";
	banner.style.top = "12px";
	banner.style.right = "12px";
	banner.style.zIndex = "2147483647";
	banner.style.maxWidth = "min(86vw, 420px)";
	banner.style.padding = "8px 10px";
	banner.style.borderRadius = "10px";
	banner.style.border = "1px solid #4dd0e1";
	banner.style.background = "rgba(5, 20, 26, 0.92)";
	banner.style.color = "#e8eef5";
	banner.style.font = "600 13px/1.4 Segoe UI, Tahoma, sans-serif";
	banner.style.boxShadow = "0 6px 18px rgba(0, 0, 0, 0.35)";
	banner.style.pointerEvents = "none";
	banner.style.display = "none";

	document.documentElement.appendChild(banner);
	return banner;
}

function setParticipantBanner(participant) {
	const banner = ensureBanner();
	const name = typeof participant === "string" ? participant.trim() : "";

	if (!name) {
		banner.style.display = "none";
		banner.textContent = "";
		return;
	}

	banner.textContent = `Control owner: ${name}`;
	banner.style.display = "block";
}

chrome.runtime.onMessage.addListener((message) => {
	if (message?.action === "bga_control_changed") {
		setParticipantBanner(message.participant);
	}
});

chrome.runtime.sendMessage({ action: "bga_sync_control" }, (response) => {
	if (chrome.runtime.lastError) {
		return;
	}

	if (response?.ok) {
		setParticipantBanner(response.participant);
	}
});
