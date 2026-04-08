"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSession = createSession;
exports.getSession = getSession;
exports.getSessionStatus = getSessionStatus;
exports.getSessionState = getSessionState;
exports.enqueueEvent = enqueueEvent;
exports.dequeueEvent = dequeueEvent;
exports.setSessionState = setSessionState;
exports.stopSession = stopSession;
exports.nextUserMessageId = nextUserMessageId;
exports.nextAssistantMessageId = nextAssistantMessageId;
exports.nextSpeechChunkId = nextSpeechChunkId;
exports.resetSpeechQueue = resetSpeechQueue;
exports.beginSpeaking = beginSpeaking;
exports.registerSpeechChunk = registerSpeechChunk;
exports.markSpeechChunkPlayed = markSpeechChunkPlayed;
exports.enqueueStateEvent = enqueueStateEvent;
const crypto_1 = require("crypto");
const sessions = new Map();
function createSession() {
    const callId = (0, crypto_1.randomUUID)();
    const now = Date.now();
    const session = {
        callId,
        status: "active",
        state: "idle",
        events: [],
        nextUserMessageSeq: 1,
        nextAssistantMessageSeq: 1,
        nextSpeechChunkSeq: 1,
        pendingSpeechChunkIds: new Set(),
        speakingActive: false,
        createdAt: now,
        updatedAt: now,
    };
    sessions.set(callId, session);
    return session;
}
function getSession(callId) {
    return sessions.get(callId) ?? null;
}
function getSessionStatus(callId) {
    return sessions.get(callId)?.status ?? "ended";
}
function getSessionState(callId) {
    return sessions.get(callId)?.state ?? "idle";
}
function enqueueEvent(callId, event) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    const runtimeEvent = {
        eventId: (0, crypto_1.randomUUID)(),
        callId,
        status: session.status,
        ...event,
    };
    session.events.push(runtimeEvent);
    session.updatedAt = Date.now();
    return runtimeEvent;
}
function dequeueEvent(callId) {
    const session = sessions.get(callId);
    if (!session || session.events.length === 0)
        return null;
    const event = session.events.shift() ?? null;
    session.updatedAt = Date.now();
    return event;
}
function setSessionState(callId, state, delayMs = 0) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    session.state = state;
    session.updatedAt = Date.now();
    return enqueueEvent(callId, {
        type: "session.state.changed",
        state,
        delayMs,
    });
}
function stopSession(callId) {
    const session = sessions.get(callId);
    if (!session)
        return false;
    session.status = "ended";
    session.state = "idle";
    session.pendingSpeechChunkIds.clear();
    session.speakingActive = false;
    session.updatedAt = Date.now();
    return true;
}
function nextUserMessageId(callId) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    const id = `user-${session.nextUserMessageSeq}`;
    session.nextUserMessageSeq += 1;
    return id;
}
function nextAssistantMessageId(callId) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    const id = `assistant-${session.nextAssistantMessageSeq}`;
    session.nextAssistantMessageSeq += 1;
    return id;
}
function nextSpeechChunkId(callId) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    const id = `speech-${session.nextSpeechChunkSeq}`;
    session.nextSpeechChunkSeq += 1;
    session.updatedAt = Date.now();
    return id;
}
function resetSpeechQueue(callId) {
    const session = sessions.get(callId);
    if (!session)
        return;
    session.pendingSpeechChunkIds.clear();
    session.speakingActive = false;
    session.updatedAt = Date.now();
}
function beginSpeaking(callId) {
    const session = sessions.get(callId);
    if (!session)
        return;
    session.speakingActive = true;
    session.pendingSpeechChunkIds.clear();
    session.updatedAt = Date.now();
}
function registerSpeechChunk(callId, chunkId) {
    const session = sessions.get(callId);
    if (!session)
        return;
    session.pendingSpeechChunkIds.add(chunkId);
    session.updatedAt = Date.now();
}
function markSpeechChunkPlayed(callId, chunkId) {
    const session = sessions.get(callId);
    if (!session)
        return null;
    session.pendingSpeechChunkIds.delete(chunkId);
    const remaining = session.pendingSpeechChunkIds.size;
    if (remaining === 0) {
        session.speakingActive = false;
        session.state = "idle";
    }
    session.updatedAt = Date.now();
    return { remaining, speakingActive: session.speakingActive };
}
function enqueueStateEvent(callId, eventType, delayMs = 0, text) {
    if (eventType === "user.transcript.partial" || eventType === "user.transcript.final") {
        if (!text?.trim())
            return null;
        return enqueueEvent(callId, {
            type: eventType,
            delayMs,
            state: getSessionState(callId),
            message: {
                id: "user-live",
                role: "user",
                text: text.trim(),
            },
        });
    }
    return enqueueEvent(callId, {
        type: eventType,
        delayMs,
        state: getSessionState(callId),
    });
}
