"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runTurn = runTurn;
const runtime_1 = require("./runtime");
const session_store_1 = require("./session-store");
const tts_1 = require("./tts");
const chunker_1 = require("./chunker");
const config_1 = require("./config");
const http_client_1 = require("./http-client");
const trace_1 = require("./trace");
function getToolBaseUrl() {
    return (0, config_1.getGatewayConfig)().app.toolBaseUrl;
}
async function runTurn(params) {
    (0, session_store_1.resetSpeechQueue)(params.callId);
    (0, config_1.runtimeLog)("orchestrator", "turn started", { callId: params.callId, userTextLength: params.userText.length });
    const userMessageId = (0, session_store_1.nextUserMessageId)(params.callId);
    const assistantMessageId = (0, session_store_1.nextAssistantMessageId)(params.callId);
    if (!userMessageId || !assistantMessageId) {
        throw new Error("Session not found for turn orchestration");
    }
    (0, session_store_1.enqueueEvent)(params.callId, {
        type: "user.message.received",
        delayMs: 120,
        message: { id: userMessageId, role: "user", text: params.userText },
    });
    (0, session_store_1.setSessionState)(params.callId, "thinking", 0);
    const decisionStartedAt = Date.now();
    const decision = await (0, runtime_1.decideNextAction)({
        systemPrompt: "You are a helpful document-search assistant. Answer clearly and briefly, use only provided tool results when tools are used, and avoid inventing facts.",
        conversation: params.conversation,
        latestUserMessage: params.userText,
    });
    if (params.traceContext) {
        (0, trace_1.recordTurnStageDuration)(params.callId, params.traceContext.turnId, "decision", Date.now() - decisionStartedAt);
        (0, trace_1.recordTurnDecision)(params.callId, params.traceContext.turnId, decision.action === "tool" ? "tool" : "respond", decision.action === "tool" ? decision.toolName : undefined);
    }
    let toolData;
    if (decision.action === "tool" && decision.toolName === "search_documents") {
        (0, config_1.runtimeLog)("orchestrator", "tool call started", { callId: params.callId, toolName: "search_documents" });
        (0, session_store_1.enqueueEvent)(params.callId, {
            type: "tool.call.started",
            delayMs: 260,
            tool: { name: "search_documents", args: { query: decision.args.query } },
        });
        const toolStartedAt = Date.now();
        const toolRes = await (0, http_client_1.fetchWithTimeout)(`${getToolBaseUrl().replace(/\/+$/, "")}/api/local-voice/tools/search-documents`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: decision.args.query }),
            cache: "no-store",
        }, 12000);
        if (!toolRes.ok)
            throw new Error("search_documents tool failed");
        const payload = await (0, http_client_1.tryReadJson)(toolRes);
        toolData = payload;
        if (params.traceContext) {
            (0, trace_1.recordTurnStageDuration)(params.callId, params.traceContext.turnId, "toolCall", Date.now() - toolStartedAt);
        }
        (0, config_1.runtimeLog)("orchestrator", "tool call completed", {
            callId: params.callId,
            toolName: "search_documents",
            resultCount: Array.isArray(toolData.results) ? toolData.results.length : 0,
        });
        (0, session_store_1.enqueueEvent)(params.callId, {
            type: "tool.call.completed",
            delayMs: 350,
            tool: { name: "search_documents" },
            result: { results: toolData.results ?? [] },
        });
    }
    const responseStartedAt = Date.now();
    const finalAnswer = await (0, runtime_1.generateAssistantText)({
        systemPrompt: "You are a helpful document-search assistant. Answer clearly and briefly, use only the provided tool results, and do not invent facts.",
        conversation: params.conversation,
        latestUserMessage: params.userText,
        toolResults: { results: toolData?.results ?? [] },
        responseMode: decision.action === "tool" ? "tool_grounded" : "direct",
    });
    (0, config_1.runtimeLog)("orchestrator", "assistant text generated", {
        callId: params.callId,
        responseMode: decision.action === "tool" ? "tool_grounded" : "direct",
        textLength: finalAnswer.length,
    });
    if (params.traceContext) {
        (0, trace_1.recordTurnStageDuration)(params.callId, params.traceContext.turnId, "responseGeneration", Date.now() - responseStartedAt);
    }
    const chunkingStartedAt = Date.now();
    const chunks = (0, chunker_1.chunkAssistantTextForSpeech)(finalAnswer, 3);
    if (params.traceContext) {
        (0, trace_1.recordTurnStageDuration)(params.callId, params.traceContext.turnId, "chunking", Date.now() - chunkingStartedAt);
    }
    if (chunks.length > 0) {
        (0, session_store_1.setSessionState)(params.callId, "speaking", 0);
        (0, session_store_1.beginSpeaking)(params.callId);
        (0, session_store_1.enqueueEvent)(params.callId, {
            type: "assistant.speaking.started",
            delayMs: 0,
            state: "speaking",
        });
    }
    (0, config_1.runtimeLog)("orchestrator", "assistant chunks prepared", {
        callId: params.callId,
        chunkCount: chunks.length,
        chunkMode: (0, config_1.getGatewayConfig)().tts.chunkMode,
    });
    const ttsStartedAt = Date.now();
    let audioChunkCount = 0;
    let fallbackChunkCount = 0;
    for (const chunk of chunks) {
        const chunkId = (0, session_store_1.nextSpeechChunkId)(params.callId) ?? `speech-fallback-${Date.now()}`;
        const speech = await (0, tts_1.synthesizeSpeechChunk)({ text: chunk, chunkId });
        if (speech.mode === "audio-base64") {
            audioChunkCount += 1;
        }
        else {
            fallbackChunkCount += 1;
            if (params.traceContext) {
                (0, trace_1.recordTurnFallback)(params.callId, params.traceContext.turnId);
            }
        }
        (0, session_store_1.registerSpeechChunk)(params.callId, chunkId);
        (0, session_store_1.enqueueEvent)(params.callId, {
            type: "assistant.message.chunk",
            delayMs: 320,
            message: { id: assistantMessageId, role: "assistant", text: chunk },
        });
        (0, session_store_1.enqueueEvent)(params.callId, {
            type: "assistant.speech.chunk.ready",
            delayMs: 0,
            state: "speaking",
            speech: {
                chunkId,
                mode: speech.mode,
                text: speech.text,
                audioBase64: speech.audioBase64,
                mimeType: speech.mimeType,
            },
        });
    }
    (0, session_store_1.enqueueEvent)(params.callId, {
        type: "assistant.message.completed",
        delayMs: 260,
        message: { id: assistantMessageId, role: "assistant", text: finalAnswer },
    });
    if (params.traceContext) {
        (0, trace_1.recordTurnStageDuration)(params.callId, params.traceContext.turnId, "ttsSynthesis", Date.now() - ttsStartedAt);
    }
    return { chunkCount: chunks.length, audioChunkCount, fallbackChunkCount };
}
