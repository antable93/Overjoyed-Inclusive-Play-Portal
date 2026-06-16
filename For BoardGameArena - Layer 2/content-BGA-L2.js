(() => {
	const TARGET_URL = "https://boardgamearena.com/13/flipseven?table=869098162";

	function getSessionApi() {
		if (typeof browser !== "undefined" && browser.webfuseSession) {
			return browser.webfuseSession;
		}

		if (typeof webfuseSession !== "undefined") {
			return webfuseSession;
		}

		return null;
	}

	function followSelf(session, selfIndex) {
		if (typeof selfIndex !== "number") {
			return;
		}

		if (typeof session.followParticipant === "function") {
			session.followParticipant(selfIndex);
			return;
		}

		if (typeof session.follow_participant === "function") {
			session.follow_participant(selfIndex);
		}
	}

	async function onParticipantJoined(session) {
		try {
			const participants = await session.getParticipants();
			const me = Array.isArray(participants)
				? participants.find((p) => p && p.self)
				: null;

			if (me && typeof me.clientIndex === "number") {
				followSelf(session, me.clientIndex);
			}

			await session.openTab(TARGET_URL);
		} catch (error) {
			console.error("[BGA-L2] participant_joined automation failed:", error);
		}
	}

	const session = getSessionApi();
	if (!session || typeof session.on !== "function") {
		return;
	}

	if (session.__bgaL2ParticipantJoinedHookInstalled) {
		return;
	}

	session.__bgaL2ParticipantJoinedHookInstalled = true;
	session.on("participant_joined", () => {
		onParticipantJoined(session);
	});
})();
