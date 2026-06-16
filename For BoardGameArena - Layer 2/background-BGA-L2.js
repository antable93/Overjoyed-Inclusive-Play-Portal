(() => {
	const TARGET_URL = "https://boardgamearena.com/13/flipseven?table=869098162";
	const LOG_PREFIX = "[BGA-L2 background]";
	const handledParticipantIndexes = new Set();

	function log(...args) {
		console.log(LOG_PREFIX, ...args);
	}

	function warn(...args) {
		console.warn(LOG_PREFIX, ...args);
	}

	function error(...args) {
		console.error(LOG_PREFIX, ...args);
	}

	function safeHasFunction(target, propertyName) {
		try {
			return typeof target?.[propertyName] === "function";
		} catch (caughtError) {
			error(`Failed to inspect session.${propertyName}`, caughtError);
			return false;
		}
	}

	function getParticipantClientIndex(record) {
		if (typeof record?.clientIndex === "number") {
			return record.clientIndex;
		}

		if (typeof record?.client_index === "number") {
			return record.client_index;
		}

		return null;
	}

	function getSessionApi() {
		log("Checking for Webfuse Session API", {
			hasBrowser: typeof browser !== "undefined",
			hasChrome: typeof chrome !== "undefined"
		});

		if (typeof browser !== "undefined" && browser.webfuseSession) {
			log("Using browser.webfuseSession");
			return browser.webfuseSession;
		}

		if (typeof chrome !== "undefined" && chrome.webfuseSession) {
			log("Using chrome.webfuseSession");
			return chrome.webfuseSession;
		}

		warn("Webfuse Session API not found in background context");
		return null;
	}

	function followSelf(session, selfIndex) {
		if (typeof selfIndex !== "number") {
			warn("Skipping follow because selfIndex is invalid", selfIndex);
			return;
		}

		if (safeHasFunction(session, "followParticipant")) {
			log("Calling session.followParticipant", { selfIndex });
			session.followParticipant(selfIndex);
			return;
		}

		if (safeHasFunction(session, "follow_participant")) {
			log("Calling session.follow_participant", { selfIndex });
			session.follow_participant(selfIndex);
			return;
		}

		warn("No follow method exposed on session API", {
			hasFollowParticipant: safeHasFunction(session, "followParticipant"),
			hasFollowUnderscore: safeHasFunction(session, "follow_participant")
		});
	}

	async function triggerJoinAutomation(session, participant, source) {
		const clientIndex = getParticipantClientIndex(participant);
		if (clientIndex === null) {
			warn("Join automation skipped because participant has no numeric clientIndex", {
				source,
				participant
			});
			return;
		}

		if (handledParticipantIndexes.has(clientIndex)) {
			log("Join automation already handled for participant", {
				source,
				clientIndex
			});
			return;
		}

		handledParticipantIndexes.add(clientIndex);
		log("Triggering join automation", {
			source,
			clientIndex,
			participant
		});

		try {
			const participants = await session.getParticipants();
			log("Participants fetched for join automation", participants);

			const me = Array.isArray(participants)
				? participants.find((currentParticipant) => currentParticipant && currentParticipant.self)
				: null;

			log("Resolved self participant", me);

			const selfClientIndex = getParticipantClientIndex(me);
			if (selfClientIndex !== null) {
				followSelf(session, selfClientIndex);
			} else {
				warn("Could not resolve self participant from participants list");
			}

			log("Opening target tab", TARGET_URL);
			await session.openTab(TARGET_URL);
			log("Target tab open requested successfully", TARGET_URL);
		} catch (caughtError) {
			handledParticipantIndexes.delete(clientIndex);
			error("Join automation failed", { source, clientIndex, caughtError });
		}
	}

	function scheduleParticipantRefresh(session, joinedClientIndex) {
		(async () => {
			try {
				const participants = await session.getParticipants();
				if (!Array.isArray(participants)) {
					warn("Participant refresh returned non-array payload", participants);
					return;
				}

				if (typeof joinedClientIndex === "number") {
					const joinedParticipant = participants.find(
						(participant) => getParticipantClientIndex(participant) === joinedClientIndex
					);

					if (!joinedParticipant) {
						warn("Joined participant was not present in refreshed list yet", joinedClientIndex);
					}

					await triggerJoinAutomation(
						session,
						joinedParticipant || { clientIndex: joinedClientIndex },
						"event_refresh"
					);
					return;
				}

				warn("Join refresh ran without a valid clientIndex", joinedClientIndex);
			} catch (caughtError) {
				error("Error refreshing participants after join", caughtError);
			}
		})();
	}

	function handleParticipantJoinedMessage(session, message) {
		if (!message || message.event_type !== "participant_joined") {
			return false;
		}

		const joinedClientIndex = getParticipantClientIndex(message);
		log("participant_joined received", {
			message,
			joinedClientIndex
		});

		scheduleParticipantRefresh(session, joinedClientIndex);
		return true;
	}

	try {
		log("Background worker booted");
		const session = getSessionApi();
		log("Session API lookup completed", { hasSession: Boolean(session) });

		const hasOnFunction = safeHasFunction(session, "on");
		const hasOnAddListener = safeHasFunction(session?.on, "addListener");
		if (!session || (!hasOnFunction && !hasOnAddListener)) {
			warn("Session API unavailable or missing .on handler", {
				hasSession: Boolean(session),
				hasOnFunction,
				hasOnAddListener
			});
			return;
		}

		log("Session API detected", {
			hasGetParticipants: safeHasFunction(session, "getParticipants"),
			hasOpenTab: safeHasFunction(session, "openTab"),
			hasFollowParticipant: safeHasFunction(session, "followParticipant"),
			hasFollowUnderscore: safeHasFunction(session, "follow_participant")
		});

		if (!safeHasFunction(session, "getParticipants") || !safeHasFunction(session, "openTab")) {
			warn("Required session methods are missing; join automation cannot run");
			return;
		}

		if (globalThis.__bgaL2ParticipantJoinBackgroundHookInstalled) {
			log("participant_joined listener already registered, skipping duplicate install");
			return;
		}

		globalThis.__bgaL2ParticipantJoinBackgroundHookInstalled = true;
		log("Registering participant listener (VG-style)");

		if (hasOnAddListener) {
			session.on.addListener((message) => {
				void handleParticipantJoinedMessage(session, message);
			});
			log("Registered browser.webfuseSession.on.addListener handler");
			return;
		}

		if (hasOnFunction) {
			session.on("participant_joined", (_session, event) => {
				void triggerJoinAutomation(session, event, "participant_joined");
			});
			log("Registered session.on('participant_joined') fallback handler");
		}
	} catch (caughtError) {
		error("Background worker initialization failed", caughtError);
	}
})();
