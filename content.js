const JOIN_TAB_CHECK_INTERVAL_MS = 2000;

let joinTabCheckTimer = null;

function requestJoinTabCheck() {
	browser.runtime.sendMessage({ action: "check_join_tab" }).catch(() => undefined);
}

function ensureJoinTabCheckLoop() {
	if (joinTabCheckTimer !== null) {
		return;
	}

	joinTabCheckTimer = window.setInterval(() => {
		if (!document.hidden) {
			requestJoinTabCheck();
		}
	}, JOIN_TAB_CHECK_INTERVAL_MS);
}

requestJoinTabCheck();
ensureJoinTabCheckLoop();

document.addEventListener("visibilitychange", () => {
	if (!document.hidden) {
		requestJoinTabCheck();
	}
});
