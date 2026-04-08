"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const http_1 = require("http");
const crypto_1 = require("crypto");
const orchestrator_1 = require("./orchestrator");
const asr_1 = require("./asr");
const tts_1 = require("./tts");
const runtime_1 = require("./runtime");
const config_1 = require("./config");
const session_store_1 = require("./session-store");
const trace_1 = require("./trace");
const PORT = Number(process.env.LOCAL_VOICE_GATEWAY_PORT || 8787);
function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.end(JSON.stringify(payload));
}
function parseBody(req) {
    return new Promise((resolve) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        req.on("end", () => {
            if (chunks.length === 0) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            }
            catch {
                resolve({});
            }
        });
    });
}
function smokeFailure(input) {
    return {
        ok: false,
        provider: input.provider,
        configured: input.configured,
        requestAttempted: input.requestAttempted,
        fallbackUsed: input.fallbackUsed,
        errorStage: input.errorStage,
        message: input.message,
    };
}
async function handleTestAsr(req, res) {
    const cfg = (0, config_1.getGatewayConfig)();
    const configured = (0, config_1.isAsrConfigured)(cfg);
    const body = (await parseBody(req));
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    const mimeType = typeof body.mimeType === "string" && body.mimeType.trim() ? body.mimeType.trim() : "audio/webm";
    if (!audioBase64) {
        return sendJson(res, 400, smokeFailure({
            provider: cfg.asr.provider,
            configured,
            requestAttempted: false,
            fallbackUsed: false,
            errorStage: "input-validation",
            message: "Missing audioBase64. Provide a short one-shot sample in request body.",
        }));
    }
    try {
        const result = await (0, asr_1.transcribeAudioBase64)({ audioBase64, mimeType });
        const fallbackUsed = result.mode === "browser-fallback";
        return sendJson(res, 200, {
            ok: true,
            provider: cfg.asr.provider,
            configured,
            requestAttempted: true,
            fallbackUsed,
            errorStage: fallbackUsed ? "asr-provider" : null,
            message: fallbackUsed && cfg.asr.provider !== "browser-fallback"
                ? "ASR provider did not produce transcript; check contract paths or backend response shape."
                : null,
            result,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "ASR smoke test failed";
        return sendJson(res, 500, smokeFailure({
            provider: cfg.asr.provider,
            configured,
            requestAttempted: true,
            fallbackUsed: false,
            errorStage: "asr-provider",
            message,
        }));
    }
}
async function handleTestLlm(req, res) {
    const cfg = (0, config_1.getGatewayConfig)();
    const configured = (0, config_1.isLlmConfigured)(cfg);
    const body = (await parseBody(req));
    const prompt = typeof body.prompt === "string" && body.prompt.trim() ? body.prompt.trim() : "Find the shutdown procedure.";
    try {
        const decision = await (0, runtime_1.decideNextAction)({
            systemPrompt: "You are a helpful document-search assistant. Return concise behavior and only select the allowed tool when needed.",
            conversation: [],
            latestUserMessage: prompt,
        });
        const response = await (0, runtime_1.generateAssistantText)({
            systemPrompt: "You are a helpful document-search assistant. Answer briefly and do not invent tool results.",
            conversation: [],
            latestUserMessage: prompt,
            toolResults: { results: [] },
            responseMode: "direct",
        });
        const fallbackUsed = cfg.llm.provider === "mock" || !configured;
        return sendJson(res, 200, {
            ok: true,
            provider: cfg.llm.provider,
            configured,
            requestAttempted: cfg.llm.provider === "openai-compatible" && configured,
            fallbackUsed,
            errorStage: fallbackUsed ? "llm-provider" : null,
            message: fallbackUsed && cfg.llm.provider === "openai-compatible"
                ? "LLM path fell back; verify model endpoint and LOCAL_LLM_RESPONSE_TEXT_PATH if response shape is non-standard."
                : null,
            prompt,
            decision,
            responsePreview: response.slice(0, 500),
            responseLength: response.length,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "LLM smoke test failed";
        return sendJson(res, 500, smokeFailure({
            provider: cfg.llm.provider,
            configured,
            requestAttempted: true,
            fallbackUsed: true,
            errorStage: "llm-provider",
            message,
        }));
    }
}
async function handleTestTts(req, res) {
    const cfg = (0, config_1.getGatewayConfig)();
    const configured = (0, config_1.isTtsConfigured)(cfg);
    const body = (await parseBody(req));
    const text = typeof body.text === "string" && body.text.trim()
        ? body.text.trim()
        : "This is a local voice gateway TTS smoke test.";
    try {
        const result = await (0, tts_1.synthesizeSpeechChunk)({ text, chunkId: "test-chunk" });
        const fallbackUsed = result.mode === "browser-fallback";
        return sendJson(res, 200, {
            ok: true,
            provider: cfg.tts.provider,
            configured,
            requestAttempted: true,
            fallbackUsed,
            errorStage: fallbackUsed ? "tts-provider" : null,
            message: fallbackUsed && cfg.tts.provider !== "browser-fallback"
                ? "TTS provider fell back to browser mode; check configured audio response paths and backend content-type."
                : null,
            mode: result.mode,
            hasAudio: Boolean(result.audioBase64),
            audioBase64Length: result.audioBase64?.length ?? 0,
            mimeType: result.mimeType || null,
            fallbackText: result.text || null,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "TTS smoke test failed";
        return sendJson(res, 500, smokeFailure({
            provider: cfg.tts.provider,
            configured,
            requestAttempted: true,
            fallbackUsed: true,
            errorStage: "tts-provider",
            message,
        }));
    }
}
async function handleTestE2eTurn(req, res) {
    const body = (await parseBody(req));
    const text = typeof body.text === "string" && body.text.trim()
        ? body.text.trim()
        : "Find the emergency shutdown procedure.";
    const cfg = (0, config_1.getGatewayConfig)();
    const session = (0, session_store_1.createSession)();
    const turnId = (0, crypto_1.randomUUID)();
    (0, trace_1.startTurnTrace)({
        turnId,
        sessionId: session.callId,
        inputMode: "text",
        asrProviderUsed: cfg.asr.provider,
        llmProviderUsed: cfg.llm.provider,
        ttsProviderUsed: cfg.tts.provider,
    });
    try {
        const summary = await (0, orchestrator_1.runTurn)({
            callId: session.callId,
            userText: text,
            conversation: [],
            traceContext: { turnId, inputMode: "text" },
        });
        if (summary.fallbackChunkCount > 0) {
            (0, trace_1.recordTurnFallback)(session.callId, turnId);
            (0, trace_1.completeTurnTrace)(session.callId, turnId, "fallback-used");
        }
        else {
            (0, trace_1.completeTurnTrace)(session.callId, turnId, "success");
        }
        const trace = (0, trace_1.getSessionTrace)(session.callId, turnId);
        (0, session_store_1.stopSession)(session.callId);
        (0, trace_1.clearSessionTraces)(session.callId);
        return sendJson(res, 200, {
            ok: true,
            sessionId: session.callId,
            turnId,
            inputText: text,
            summary,
            trace,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "E2E turn failed";
        (0, trace_1.completeTurnTrace)(session.callId, turnId, "failed", message);
        const trace = (0, trace_1.getSessionTrace)(session.callId, turnId);
        (0, session_store_1.stopSession)(session.callId);
        (0, trace_1.clearSessionTraces)(session.callId);
        return sendJson(res, 500, smokeFailure({
            provider: `${cfg.asr.provider}/${cfg.llm.provider}/${cfg.tts.provider}`,
            configured: (0, config_1.isAsrConfigured)(cfg) && (0, config_1.isLlmConfigured)(cfg) && (0, config_1.isTtsConfigured)(cfg),
            requestAttempted: true,
            fallbackUsed: false,
            errorStage: "e2e-turn",
            message,
        }));
    }
}
function handleListSessionTraces(res, callId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session)
        return sendJson(res, 404, { error: "Session not found" });
    return sendJson(res, 200, { callId, traces: (0, trace_1.listSessionTraces)(callId) });
}
function handleGetSessionTrace(res, callId, turnId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session)
        return sendJson(res, 404, { error: "Session not found" });
    const trace = (0, trace_1.getSessionTrace)(callId, turnId);
    if (!trace)
        return sendJson(res, 404, { error: "Turn trace not found" });
    return sendJson(res, 200, { callId, turnId, trace });
}
async function handleStartSession(req, res) {
    const body = (await parseBody(req));
    const hasConversationHistory = Array.isArray(body.conversationHistory) && body.conversationHistory.length > 0;
    const session = (0, session_store_1.createSession)();
    (0, config_1.runtimeLog)("server", "session created", { callId: session.callId });
    (0, session_store_1.enqueueEvent)(session.callId, { type: "session.started", delayMs: 60, state: "idle" });
    (0, session_store_1.setSessionState)(session.callId, "idle", 0);
    if (hasConversationHistory) {
        (0, session_store_1.enqueueEvent)(session.callId, { type: "session.idle", delayMs: 50, state: "idle" });
    }
    sendJson(res, 200, { callId: session.callId, status: session.status, state: session.state });
}
async function handlePatchSession(req, res, callId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session)
        return sendJson(res, 404, { error: "Session not found" });
    if (session.status !== "active")
        return sendJson(res, 409, { error: "Session is not active" });
    const body = (await parseBody(req));
    const stateRaw = typeof body.state === "string" ? body.state.trim() : "";
    if (stateRaw) {
        const allowed = new Set(["idle", "listening", "transcribing", "thinking", "speaking"]);
        if (!allowed.has(stateRaw))
            return sendJson(res, 400, { error: "Invalid state" });
        (0, session_store_1.setSessionState)(callId, stateRaw, 0);
    }
    const eventType = typeof body.eventType === "string" ? body.eventType.trim() : "";
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const chunkId = typeof body.chunkId === "string" ? body.chunkId.trim() : "";
    if (eventType) {
        const allowedEvents = new Set([
            "assistant.speaking.started",
            "assistant.speaking.completed",
            "session.idle",
            "user.transcript.partial",
            "user.transcript.final",
        ]);
        const isSpeechChunkPlayed = eventType === "assistant.speech.chunk.played";
        if (!allowedEvents.has(eventType) && !isSpeechChunkPlayed) {
            return sendJson(res, 400, { error: "Invalid eventType" });
        }
        if (isSpeechChunkPlayed && !chunkId) {
            return sendJson(res, 400, { error: "Missing chunkId" });
        }
        if ((eventType === "user.transcript.partial" || eventType === "user.transcript.final") && !text) {
            return sendJson(res, 400, { error: "Missing transcript text" });
        }
        if (isSpeechChunkPlayed) {
            const result = (0, session_store_1.markSpeechChunkPlayed)(callId, chunkId);
            if (result && result.remaining === 0) {
                (0, session_store_1.enqueueEvent)(callId, {
                    type: "assistant.speaking.completed",
                    delayMs: 0,
                    state: "idle",
                });
                (0, session_store_1.enqueueEvent)(callId, {
                    type: "session.idle",
                    delayMs: 0,
                    state: "idle",
                });
            }
        }
        else {
            (0, session_store_1.enqueueStateEvent)(callId, eventType, 0, text || undefined);
        }
    }
    sendJson(res, 200, { ok: true, callId, status: (0, session_store_1.getSessionStatus)(callId), state: (0, session_store_1.getSessionState)(callId) });
}
async function handleSubmitMessage(req, res, callId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session)
        return sendJson(res, 404, { error: "Session not found" });
    if (session.status !== "active")
        return sendJson(res, 409, { error: "Session is not active" });
    const body = (await parseBody(req));
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text)
        return sendJson(res, 400, { error: "Missing text" });
    const conversation = Array.isArray(body.conversation)
        ? body.conversation
            .filter((row) => Boolean(row) &&
            typeof row === "object" &&
            (row.role === "user" ||
                row.role === "assistant" ||
                row.role === "system") &&
            typeof row.text === "string")
            .map((row) => ({ role: row.role, text: row.text.trim() }))
            .filter((row) => row.text.length > 0)
        : [];
    const cfg = (0, config_1.getGatewayConfig)();
    const turnId = (0, crypto_1.randomUUID)();
    (0, trace_1.startTurnTrace)({
        turnId,
        sessionId: callId,
        inputMode: "text",
        asrProviderUsed: cfg.asr.provider,
        llmProviderUsed: cfg.llm.provider,
        ttsProviderUsed: cfg.tts.provider,
    });
    try {
        (0, config_1.runtimeLog)("server", "typed turn received", { callId, textLength: text.length });
        const summary = await (0, orchestrator_1.runTurn)({
            callId,
            userText: text,
            conversation,
            traceContext: { turnId, inputMode: "text" },
        });
        if (summary.fallbackChunkCount > 0) {
            (0, trace_1.recordTurnFallback)(callId, turnId);
            (0, trace_1.completeTurnTrace)(callId, turnId, "fallback-used");
        }
        else {
            (0, trace_1.completeTurnTrace)(callId, turnId, "success");
        }
        sendJson(res, 200, { ok: true, callId, status: (0, session_store_1.getSessionStatus)(callId), state: (0, session_store_1.getSessionState)(callId) });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Failed to process turn";
        (0, trace_1.completeTurnTrace)(callId, turnId, "failed", message);
        sendJson(res, 500, { error: message });
    }
}
async function handleSubmitAudio(req, res, callId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session)
        return sendJson(res, 404, { error: "Session not found" });
    if (session.status !== "active")
        return sendJson(res, 409, { error: "Session is not active" });
    const body = (await parseBody(req));
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "";
    const fallbackText = typeof body.fallbackText === "string" ? body.fallbackText.trim() : "";
    const conversation = Array.isArray(body.conversation)
        ? body.conversation
            .filter((row) => Boolean(row) &&
            typeof row === "object" &&
            (row.role === "user" ||
                row.role === "assistant" ||
                row.role === "system") &&
            typeof row.text === "string")
            .map((row) => ({ role: row.role, text: row.text.trim() }))
            .filter((row) => row.text.length > 0)
        : [];
    const cfg = (0, config_1.getGatewayConfig)();
    const turnId = (0, crypto_1.randomUUID)();
    (0, trace_1.startTurnTrace)({
        turnId,
        sessionId: callId,
        inputMode: "audio",
        asrProviderUsed: cfg.asr.provider,
        llmProviderUsed: cfg.llm.provider,
        ttsProviderUsed: cfg.tts.provider,
    });
    try {
        (0, config_1.runtimeLog)("server", "audio turn received", {
            callId,
            hasAudio: Boolean(audioBase64),
            hasFallbackText: Boolean(fallbackText),
            mimeType: mimeType || "audio/webm",
        });
        (0, session_store_1.resetSpeechQueue)(callId);
        (0, session_store_1.setSessionState)(callId, "listening", 0);
        (0, session_store_1.enqueueEvent)(callId, {
            type: "user.transcript.partial",
            delayMs: 0,
            state: "listening",
            message: { id: "user-live", role: "user", text: "Listening..." },
        });
        (0, session_store_1.setSessionState)(callId, "transcribing", 0);
        let transcript = "";
        if (audioBase64) {
            const asrStartedAt = Date.now();
            const transcribed = await (0, asr_1.transcribeAudioBase64)({ audioBase64, mimeType: mimeType || "audio/webm" });
            (0, trace_1.recordTurnStageDuration)(callId, turnId, "asr", Date.now() - asrStartedAt);
            if (transcribed.mode === "browser-fallback") {
                (0, config_1.runtimeLog)("server", "audio turn switched to browser fallback", { callId });
                (0, trace_1.recordTurnFallback)(callId, turnId);
                if (!fallbackText) {
                    (0, trace_1.completeTurnTrace)(callId, turnId, "fallback-used");
                    return sendJson(res, 200, { mode: "browser-fallback" });
                }
                transcript = fallbackText;
            }
            else {
                if (Array.isArray(transcribed.partials) && transcribed.partials.length > 0) {
                    for (const partial of transcribed.partials.slice(0, 3)) {
                        (0, session_store_1.enqueueEvent)(callId, {
                            type: "user.transcript.partial",
                            delayMs: 0,
                            state: "transcribing",
                            message: { id: "user-live", role: "user", text: partial },
                        });
                    }
                }
                transcript = transcribed.text;
                (0, config_1.runtimeLog)("server", "asr result obtained", { callId, textLength: transcript.length });
            }
        }
        else if (fallbackText) {
            transcript = fallbackText;
            (0, trace_1.recordTurnFallback)(callId, turnId);
        }
        else {
            (0, trace_1.completeTurnTrace)(callId, turnId, "failed", "Missing audio payload.");
            return sendJson(res, 400, { error: "Missing audio payload." });
        }
        transcript = transcript.trim();
        if (!transcript) {
            (0, trace_1.completeTurnTrace)(callId, turnId, "failed", "No transcript produced.");
            return sendJson(res, 400, { error: "No transcript produced." });
        }
        (0, session_store_1.enqueueEvent)(callId, {
            type: "user.transcript.final",
            delayMs: 0,
            state: "transcribing",
            message: { id: "user-live", role: "user", text: transcript },
        });
        const summary = await (0, orchestrator_1.runTurn)({
            callId,
            userText: transcript,
            conversation,
            traceContext: { turnId, inputMode: "audio" },
        });
        if (summary.fallbackChunkCount > 0) {
            (0, trace_1.recordTurnFallback)(callId, turnId);
        }
        (0, trace_1.completeTurnTrace)(callId, turnId, summary.fallbackChunkCount > 0 ? "fallback-used" : "success");
        return sendJson(res, 200, {
            ok: true,
            callId,
            status: (0, session_store_1.getSessionStatus)(callId),
            state: (0, session_store_1.getSessionState)(callId),
            text: transcript,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Failed to process audio turn";
        (0, trace_1.completeTurnTrace)(callId, turnId, "failed", message);
        return sendJson(res, 500, { error: message });
    }
}
function handleStream(req, res, callId) {
    const session = (0, session_store_1.getSession)(callId);
    if (!session) {
        sendJson(res, 404, { error: "Session not found" });
        return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.flushHeaders?.();
    const writeEvent = (payload) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    writeEvent({
        type: "stream.connected",
        callId,
        status: (0, session_store_1.getSessionStatus)(callId),
        state: (0, session_store_1.getSessionState)(callId),
    });
    let closed = false;
    let processing = false;
    const heartbeat = setInterval(() => {
        if (closed || processing)
            return;
        const current = (0, session_store_1.getSession)(callId);
        if (!current) {
            writeEvent({ type: "session.ended", callId, status: "ended" });
            cleanup();
            return;
        }
        if (current.status === "ended") {
            writeEvent({ type: "session.ended", callId, status: "ended", state: "idle" });
            cleanup();
            return;
        }
        const nextEvent = (0, session_store_1.dequeueEvent)(callId);
        if (!nextEvent) {
            writeEvent({ type: "stream.heartbeat", callId, status: current.status, state: current.state });
            return;
        }
        processing = true;
        setTimeout(() => {
            if (closed)
                return;
            writeEvent({ ...nextEvent, status: (0, session_store_1.getSessionStatus)(callId), state: (0, session_store_1.getSessionState)(callId) });
            processing = false;
        }, nextEvent.delayMs);
    }, 250);
    const cleanup = () => {
        if (closed)
            return;
        closed = true;
        clearInterval(heartbeat);
        (0, config_1.runtimeLog)("server", "stream closed", { callId });
        res.end();
    };
    req.on("close", cleanup);
}
const server = (0, http_1.createServer)(async (req, res) => {
    const method = req.method || "GET";
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;
    if (method === "OPTIONS") {
        res.statusCode = 204;
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
        res.end();
        return;
    }
    if (method === "POST" && pathname === "/session")
        return handleStartSession(req, res);
    if (method === "POST" && pathname === "/test/asr")
        return handleTestAsr(req, res);
    if (method === "POST" && pathname === "/test/llm")
        return handleTestLlm(req, res);
    if (method === "POST" && pathname === "/test/tts")
        return handleTestTts(req, res);
    if (method === "POST" && pathname === "/test/e2e-turn")
        return handleTestE2eTurn(req, res);
    if (method === "GET" && pathname === "/capabilities") {
        const cfg = (0, config_1.getGatewayConfig)();
        return sendJson(res, 200, {
            profile: cfg.profile,
            llmProvider: cfg.llm.provider,
            asrProvider: cfg.asr.provider,
            ttsProvider: cfg.tts.provider,
            llmConfigured: (0, config_1.isLlmConfigured)(cfg),
            asrConfigured: (0, config_1.isAsrConfigured)(cfg),
            ttsConfigured: (0, config_1.isTtsConfigured)(cfg),
            toolBaseUrlConfigured: Boolean(cfg.app.toolBaseUrl),
            providerContracts: (0, config_1.providerContractExpectations)(cfg),
            recommendedTestOrder: ["/capabilities", "/test/llm", "/test/asr", "/test/tts", "/test/e2e-turn"],
            supportedLlmProviders: config_1.SUPPORTED_LLM_PROVIDERS,
            supportedAsrProviders: config_1.SUPPORTED_ASR_PROVIDERS,
            supportedTtsProviders: config_1.SUPPORTED_TTS_PROVIDERS,
        });
    }
    const tracesMatch = pathname.match(/^\/session\/([^/]+)\/traces$/);
    if (method === "GET" && tracesMatch) {
        return handleListSessionTraces(res, decodeURIComponent(tracesMatch[1]));
    }
    const traceMatch = pathname.match(/^\/session\/([^/]+)\/traces\/([^/]+)$/);
    if (method === "GET" && traceMatch) {
        return handleGetSessionTrace(res, decodeURIComponent(traceMatch[1]), decodeURIComponent(traceMatch[2]));
    }
    const streamMatch = pathname.match(/^\/session\/([^/]+)\/stream$/);
    if (method === "GET" && streamMatch)
        return handleStream(req, res, decodeURIComponent(streamMatch[1]));
    const messageMatch = pathname.match(/^\/session\/([^/]+)\/message$/);
    if (method === "POST" && messageMatch) {
        return handleSubmitMessage(req, res, decodeURIComponent(messageMatch[1]));
    }
    const audioMatch = pathname.match(/^\/session\/([^/]+)\/audio$/);
    if (method === "POST" && audioMatch) {
        return handleSubmitAudio(req, res, decodeURIComponent(audioMatch[1]));
    }
    const sessionMatch = pathname.match(/^\/session\/([^/]+)$/);
    if (sessionMatch) {
        const callId = decodeURIComponent(sessionMatch[1]);
        if (method === "GET") {
            const session = (0, session_store_1.getSession)(callId);
            if (!session)
                return sendJson(res, 404, { error: "Session not found" });
            return sendJson(res, 200, { callId, status: session.status, state: session.state });
        }
        if (method === "PATCH")
            return handlePatchSession(req, res, callId);
        if (method === "DELETE") {
            const ok = (0, session_store_1.stopSession)(callId);
            if (!ok)
                return sendJson(res, 404, { error: "Session not found" });
            (0, trace_1.clearSessionTraces)(callId);
            (0, config_1.runtimeLog)("server", "session stopped", { callId });
            (0, session_store_1.enqueueEvent)(callId, { type: "session.ended", delayMs: 0, state: "idle" });
            return sendJson(res, 200, { ok: true });
        }
    }
    sendJson(res, 404, { error: "Not found" });
});
server.listen(PORT, () => {
    const cfg = (0, config_1.getGatewayConfig)();
    const startupSummary = {
        profile: cfg.profile,
        llmProvider: cfg.llm.provider,
        asrProvider: cfg.asr.provider,
        ttsProvider: cfg.tts.provider,
        llmConfigured: (0, config_1.isLlmConfigured)(cfg),
        asrConfigured: (0, config_1.isAsrConfigured)(cfg),
        ttsConfigured: (0, config_1.isTtsConfigured)(cfg),
        toolBaseUrlConfigured: Boolean(cfg.app.toolBaseUrl),
        runtimeLoggingEnabled: cfg.runtime.logging,
    };
    (0, config_1.runtimeLog)("server", "runtime configuration loaded", {
        ...startupSummary,
        ttsChunkMode: cfg.tts.chunkMode,
        toolBaseUrl: cfg.app.toolBaseUrl,
    });
    // eslint-disable-next-line no-console
    console.log(`[local-voice-gateway] listening on http://localhost:${PORT}`);
    // eslint-disable-next-line no-console
    console.log(`[local-voice-gateway] startup summary ${JSON.stringify(startupSummary)}`);
});
