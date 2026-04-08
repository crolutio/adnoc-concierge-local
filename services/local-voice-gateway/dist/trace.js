"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startTurnTrace = startTurnTrace;
exports.recordTurnStageDuration = recordTurnStageDuration;
exports.recordTurnDecision = recordTurnDecision;
exports.recordTurnFallback = recordTurnFallback;
exports.completeTurnTrace = completeTurnTrace;
exports.listSessionTraces = listSessionTraces;
exports.getSessionTrace = getSessionTrace;
exports.clearSessionTraces = clearSessionTraces;
const tracesBySession = new Map();
function startTurnTrace(input) {
    const trace = {
        turnId: input.turnId,
        sessionId: input.sessionId,
        inputMode: input.inputMode,
        asrProviderUsed: input.asrProviderUsed,
        llmProviderUsed: input.llmProviderUsed,
        ttsProviderUsed: input.ttsProviderUsed,
        decision: "unknown",
        durationsMs: {},
        fallbackUsed: false,
        status: "success",
        startedAt: Date.now(),
    };
    const existing = tracesBySession.get(input.sessionId) ?? [];
    existing.push(trace);
    tracesBySession.set(input.sessionId, existing.slice(-100));
    return trace;
}
function getMutableTrace(sessionId, turnId) {
    const list = tracesBySession.get(sessionId);
    if (!list)
        return null;
    const row = list.find((item) => item.turnId === turnId);
    return row ?? null;
}
function recordTurnStageDuration(sessionId, turnId, stage, durationMs) {
    const trace = getMutableTrace(sessionId, turnId);
    if (!trace)
        return;
    trace.durationsMs[stage] = Math.max(0, Math.round(durationMs));
}
function recordTurnDecision(sessionId, turnId, decision, toolName) {
    const trace = getMutableTrace(sessionId, turnId);
    if (!trace)
        return;
    trace.decision = decision;
    trace.toolName = toolName;
}
function recordTurnFallback(sessionId, turnId) {
    const trace = getMutableTrace(sessionId, turnId);
    if (!trace)
        return;
    trace.fallbackUsed = true;
}
function completeTurnTrace(sessionId, turnId, status, errorSummary) {
    const trace = getMutableTrace(sessionId, turnId);
    if (!trace)
        return;
    trace.status = status;
    trace.completedAt = Date.now();
    trace.errorSummary = errorSummary?.trim() || undefined;
}
function listSessionTraces(sessionId) {
    return [...(tracesBySession.get(sessionId) ?? [])];
}
function getSessionTrace(sessionId, turnId) {
    return listSessionTraces(sessionId).find((item) => item.turnId === turnId) ?? null;
}
function clearSessionTraces(sessionId) {
    tracesBySession.delete(sessionId);
}
