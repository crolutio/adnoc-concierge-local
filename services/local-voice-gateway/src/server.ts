import { createServer, type IncomingMessage, type ServerResponse } from "http"
import { randomUUID } from "crypto"
import { runTurn } from "./orchestrator"
import { transcribeAudioBase64 } from "./asr"
import { synthesizeSpeechChunk } from "./tts"
import { decideNextAction, generateAssistantText } from "./runtime"
import {
  getGatewayConfig,
  isAsrConfigured,
  isLlmConfigured,
  isTtsConfigured,
  providerContractExpectations,
  runtimeLog,
  SUPPORTED_ASR_PROVIDERS,
  SUPPORTED_LLM_PROVIDERS,
  SUPPORTED_TTS_PROVIDERS,
} from "./config"
import {
  createSession,
  dequeueEvent,
  enqueueEvent,
  enqueueStateEvent,
  getSession,
  getSessionState,
  getSessionStatus,
  markSpeechChunkPlayed,
  resetSpeechQueue,
  setSessionState,
  stopSession,
} from "./session-store"
import type { RuntimeEventType, SessionState } from "./types"
import {
  clearSessionTraces,
  completeTurnTrace,
  getSessionTrace,
  listSessionTraces,
  recordTurnFallback,
  recordTurnStageDuration,
  startTurnTrace,
} from "./trace"

const PORT = Number(process.env.LOCAL_VOICE_GATEWAY_PORT || 8787)

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.statusCode = statusCode
  res.setHeader("Content-Type", "application/json")
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
  res.end(JSON.stringify(payload))
}

function parseBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)))
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      } catch {
        resolve({})
      }
    })
  })
}

function smokeFailure(input: {
  provider: string
  configured: boolean
  requestAttempted: boolean
  fallbackUsed: boolean
  errorStage: string
  message: string
}) {
  return {
    ok: false,
    provider: input.provider,
    configured: input.configured,
    requestAttempted: input.requestAttempted,
    fallbackUsed: input.fallbackUsed,
    errorStage: input.errorStage,
    message: input.message,
  }
}

async function handleTestAsr(req: IncomingMessage, res: ServerResponse) {
  const cfg = getGatewayConfig()
  const configured = isAsrConfigured(cfg)
  const body = (await parseBody(req)) as { audioBase64?: unknown; mimeType?: unknown }
  const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : ""
  const mimeType = typeof body.mimeType === "string" && body.mimeType.trim() ? body.mimeType.trim() : "audio/webm"
  if (!audioBase64) {
    return sendJson(
      res,
      400,
      smokeFailure({
        provider: cfg.asr.provider,
        configured,
        requestAttempted: false,
        fallbackUsed: false,
        errorStage: "input-validation",
        message: "Missing audioBase64. Provide a short one-shot sample in request body.",
      })
    )
  }
  try {
    const result = await transcribeAudioBase64({ audioBase64, mimeType })
    const fallbackUsed = result.mode === "browser-fallback"
    return sendJson(res, 200, {
      ok: true,
      provider: cfg.asr.provider,
      configured,
      requestAttempted: true,
      fallbackUsed,
      errorStage: fallbackUsed ? "asr-provider" : null,
      message:
        fallbackUsed && cfg.asr.provider !== "browser-fallback"
          ? "ASR provider did not produce transcript; check contract paths or backend response shape."
          : null,
      result,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "ASR smoke test failed"
    return sendJson(
      res,
      500,
      smokeFailure({
        provider: cfg.asr.provider,
        configured,
        requestAttempted: true,
        fallbackUsed: false,
        errorStage: "asr-provider",
        message,
      })
    )
  }
}

async function handleTestLlm(req: IncomingMessage, res: ServerResponse) {
  const cfg = getGatewayConfig()
  const configured = isLlmConfigured(cfg)
  const body = (await parseBody(req)) as { prompt?: unknown }
  const prompt = typeof body.prompt === "string" && body.prompt.trim() ? body.prompt.trim() : "Find the shutdown procedure."
  try {
    const decision = await decideNextAction({
      systemPrompt:
        "You are a helpful document-search assistant. Return concise behavior and only select the allowed tool when needed.",
      conversation: [],
      latestUserMessage: prompt,
    })
    const response = await generateAssistantText({
      systemPrompt:
        "You are a helpful document-search assistant. Answer briefly and do not invent tool results.",
      conversation: [],
      latestUserMessage: prompt,
      toolResults: { results: [] },
      responseMode: "direct",
    })
    const fallbackUsed = cfg.llm.provider === "mock" || !configured
    return sendJson(res, 200, {
      ok: true,
      provider: cfg.llm.provider,
      configured,
      requestAttempted: cfg.llm.provider === "openai-compatible" && configured,
      fallbackUsed,
      errorStage: fallbackUsed ? "llm-provider" : null,
      message:
        fallbackUsed && cfg.llm.provider === "openai-compatible"
          ? "LLM path fell back; verify model endpoint and LOCAL_LLM_RESPONSE_TEXT_PATH if response shape is non-standard."
          : null,
      prompt,
      decision,
      responsePreview: response.slice(0, 500),
      responseLength: response.length,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "LLM smoke test failed"
    return sendJson(
      res,
      500,
      smokeFailure({
        provider: cfg.llm.provider,
        configured,
        requestAttempted: true,
        fallbackUsed: true,
        errorStage: "llm-provider",
        message,
      })
    )
  }
}

async function handleTestTts(req: IncomingMessage, res: ServerResponse) {
  const cfg = getGatewayConfig()
  const configured = isTtsConfigured(cfg)
  const body = (await parseBody(req)) as { text?: unknown }
  const text =
    typeof body.text === "string" && body.text.trim()
      ? body.text.trim()
      : "This is a local voice gateway TTS smoke test."
  try {
    const result = await synthesizeSpeechChunk({ text, chunkId: "test-chunk" })
    const fallbackUsed = result.mode === "browser-fallback"
    return sendJson(res, 200, {
      ok: true,
      provider: cfg.tts.provider,
      configured,
      requestAttempted: true,
      fallbackUsed,
      errorStage: fallbackUsed ? "tts-provider" : null,
      message:
        fallbackUsed && cfg.tts.provider !== "browser-fallback"
          ? "TTS provider fell back to browser mode; check configured audio response paths and backend content-type."
          : null,
      mode: result.mode,
      hasAudio: Boolean(result.audioBase64),
      audioBase64Length: result.audioBase64?.length ?? 0,
      mimeType: result.mimeType || null,
      fallbackText: result.text || null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "TTS smoke test failed"
    return sendJson(
      res,
      500,
      smokeFailure({
        provider: cfg.tts.provider,
        configured,
        requestAttempted: true,
        fallbackUsed: true,
        errorStage: "tts-provider",
        message,
      })
    )
  }
}

async function handleTestE2eTurn(req: IncomingMessage, res: ServerResponse) {
  const body = (await parseBody(req)) as { text?: unknown }
  const text =
    typeof body.text === "string" && body.text.trim()
      ? body.text.trim()
      : "Find the emergency shutdown procedure."

  const cfg = getGatewayConfig()
  const session = createSession()
  const turnId = randomUUID()
  startTurnTrace({
    turnId,
    sessionId: session.callId,
    inputMode: "text",
    asrProviderUsed: cfg.asr.provider,
    llmProviderUsed: cfg.llm.provider,
    ttsProviderUsed: cfg.tts.provider,
  })

  try {
    const summary = await runTurn({
      callId: session.callId,
      userText: text,
      conversation: [],
      traceContext: { turnId, inputMode: "text" },
    })
    if (summary.fallbackChunkCount > 0) {
      recordTurnFallback(session.callId, turnId)
      completeTurnTrace(session.callId, turnId, "fallback-used")
    } else {
      completeTurnTrace(session.callId, turnId, "success")
    }
    const trace = getSessionTrace(session.callId, turnId)
    stopSession(session.callId)
    clearSessionTraces(session.callId)
    return sendJson(res, 200, {
      ok: true,
      sessionId: session.callId,
      turnId,
      inputText: text,
      summary,
      trace,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "E2E turn failed"
    completeTurnTrace(session.callId, turnId, "failed", message)
    const trace = getSessionTrace(session.callId, turnId)
    stopSession(session.callId)
    clearSessionTraces(session.callId)
    return sendJson(
      res,
      500,
      smokeFailure({
        provider: `${cfg.asr.provider}/${cfg.llm.provider}/${cfg.tts.provider}`,
        configured: isAsrConfigured(cfg) && isLlmConfigured(cfg) && isTtsConfigured(cfg),
        requestAttempted: true,
        fallbackUsed: false,
        errorStage: "e2e-turn",
        message,
      })
    )
  }
}

function handleListSessionTraces(res: ServerResponse, callId: string) {
  const session = getSession(callId)
  if (!session) return sendJson(res, 404, { error: "Session not found" })
  return sendJson(res, 200, { callId, traces: listSessionTraces(callId) })
}

function handleGetSessionTrace(res: ServerResponse, callId: string, turnId: string) {
  const session = getSession(callId)
  if (!session) return sendJson(res, 404, { error: "Session not found" })
  const trace = getSessionTrace(callId, turnId)
  if (!trace) return sendJson(res, 404, { error: "Turn trace not found" })
  return sendJson(res, 200, { callId, turnId, trace })
}

async function handleStartSession(req: IncomingMessage, res: ServerResponse) {
  const body = (await parseBody(req)) as { conversationHistory?: unknown }
  const hasConversationHistory =
    Array.isArray(body.conversationHistory) && body.conversationHistory.length > 0

  const session = createSession()
  runtimeLog("server", "session created", { callId: session.callId })
  enqueueEvent(session.callId, { type: "session.started", delayMs: 60, state: "idle" })
  setSessionState(session.callId, "idle", 0)
  if (hasConversationHistory) {
    enqueueEvent(session.callId, { type: "session.idle", delayMs: 50, state: "idle" })
  }

  sendJson(res, 200, { callId: session.callId, status: session.status, state: session.state })
}

async function handlePatchSession(req: IncomingMessage, res: ServerResponse, callId: string) {
  const session = getSession(callId)
  if (!session) return sendJson(res, 404, { error: "Session not found" })
  if (session.status !== "active") return sendJson(res, 409, { error: "Session is not active" })

  const body = (await parseBody(req)) as {
    state?: unknown
    eventType?: unknown
    text?: unknown
    chunkId?: unknown
  }

  const stateRaw = typeof body.state === "string" ? body.state.trim() : ""
  if (stateRaw) {
    const allowed = new Set(["idle", "listening", "transcribing", "thinking", "speaking"])
    if (!allowed.has(stateRaw)) return sendJson(res, 400, { error: "Invalid state" })
    setSessionState(callId, stateRaw as SessionState, 0)
  }

  const eventType = typeof body.eventType === "string" ? body.eventType.trim() : ""
  const text = typeof body.text === "string" ? body.text.trim() : ""
  const chunkId = typeof body.chunkId === "string" ? body.chunkId.trim() : ""
  if (eventType) {
    const allowedEvents = new Set<RuntimeEventType>([
      "assistant.speaking.started",
      "assistant.speaking.completed",
      "session.idle",
      "user.transcript.partial",
      "user.transcript.final",
    ])
    const isSpeechChunkPlayed = eventType === "assistant.speech.chunk.played"
    if (!allowedEvents.has(eventType as RuntimeEventType) && !isSpeechChunkPlayed) {
      return sendJson(res, 400, { error: "Invalid eventType" })
    }
    if (isSpeechChunkPlayed && !chunkId) {
      return sendJson(res, 400, { error: "Missing chunkId" })
    }
    if ((eventType === "user.transcript.partial" || eventType === "user.transcript.final") && !text) {
      return sendJson(res, 400, { error: "Missing transcript text" })
    }
    if (isSpeechChunkPlayed) {
      const result = markSpeechChunkPlayed(callId, chunkId)
      if (result && result.remaining === 0) {
        enqueueEvent(callId, {
          type: "assistant.speaking.completed",
          delayMs: 0,
          state: "idle",
        })
        enqueueEvent(callId, {
          type: "session.idle",
          delayMs: 0,
          state: "idle",
        })
      }
    } else {
      enqueueStateEvent(callId, eventType as RuntimeEventType, 0, text || undefined)
    }
  }

  sendJson(res, 200, { ok: true, callId, status: getSessionStatus(callId), state: getSessionState(callId) })
}

async function handleSubmitMessage(req: IncomingMessage, res: ServerResponse, callId: string) {
  const session = getSession(callId)
  if (!session) return sendJson(res, 404, { error: "Session not found" })
  if (session.status !== "active") return sendJson(res, 409, { error: "Session is not active" })

  const body = (await parseBody(req)) as {
    text?: unknown
    conversation?: unknown
  }
  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (!text) return sendJson(res, 400, { error: "Missing text" })

  const conversation = Array.isArray(body.conversation)
    ? body.conversation
        .filter(
          (row): row is { role: "user" | "assistant" | "system"; text: string } =>
            Boolean(row) &&
            typeof row === "object" &&
            ((row as { role?: unknown }).role === "user" ||
              (row as { role?: unknown }).role === "assistant" ||
              (row as { role?: unknown }).role === "system") &&
            typeof (row as { text?: unknown }).text === "string"
        )
        .map((row) => ({ role: row.role, text: row.text.trim() }))
        .filter((row) => row.text.length > 0)
    : []

  const cfg = getGatewayConfig()
  const turnId = randomUUID()
  startTurnTrace({
    turnId,
    sessionId: callId,
    inputMode: "text",
    asrProviderUsed: cfg.asr.provider,
    llmProviderUsed: cfg.llm.provider,
    ttsProviderUsed: cfg.tts.provider,
  })

  try {
    runtimeLog("server", "typed turn received", { callId, textLength: text.length })
    const summary = await runTurn({
      callId,
      userText: text,
      conversation,
      traceContext: { turnId, inputMode: "text" },
    })
    if (summary.fallbackChunkCount > 0) {
      recordTurnFallback(callId, turnId)
      completeTurnTrace(callId, turnId, "fallback-used")
    } else {
      completeTurnTrace(callId, turnId, "success")
    }
    sendJson(res, 200, { ok: true, callId, status: getSessionStatus(callId), state: getSessionState(callId) })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to process turn"
    completeTurnTrace(callId, turnId, "failed", message)
    sendJson(res, 500, { error: message })
  }
}

async function handleSubmitAudio(req: IncomingMessage, res: ServerResponse, callId: string) {
  const session = getSession(callId)
  if (!session) return sendJson(res, 404, { error: "Session not found" })
  if (session.status !== "active") return sendJson(res, 409, { error: "Session is not active" })

  const body = (await parseBody(req)) as {
    audioBase64?: unknown
    mimeType?: unknown
    conversation?: unknown
    fallbackText?: unknown
  }

  const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : ""
  const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : ""
  const fallbackText = typeof body.fallbackText === "string" ? body.fallbackText.trim() : ""

  const conversation = Array.isArray(body.conversation)
    ? body.conversation
        .filter(
          (row): row is { role: "user" | "assistant" | "system"; text: string } =>
            Boolean(row) &&
            typeof row === "object" &&
            ((row as { role?: unknown }).role === "user" ||
              (row as { role?: unknown }).role === "assistant" ||
              (row as { role?: unknown }).role === "system") &&
            typeof (row as { text?: unknown }).text === "string"
        )
        .map((row) => ({ role: row.role, text: row.text.trim() }))
        .filter((row) => row.text.length > 0)
    : []

  const cfg = getGatewayConfig()
  const turnId = randomUUID()
  startTurnTrace({
    turnId,
    sessionId: callId,
    inputMode: "audio",
    asrProviderUsed: cfg.asr.provider,
    llmProviderUsed: cfg.llm.provider,
    ttsProviderUsed: cfg.tts.provider,
  })

  try {
    runtimeLog("server", "audio turn received", {
      callId,
      hasAudio: Boolean(audioBase64),
      hasFallbackText: Boolean(fallbackText),
      mimeType: mimeType || "audio/webm",
    })
    resetSpeechQueue(callId)
    setSessionState(callId, "listening", 0)
    enqueueEvent(callId, {
      type: "user.transcript.partial",
      delayMs: 0,
      state: "listening",
      message: { id: "user-live", role: "user", text: "Listening..." },
    })
    setSessionState(callId, "transcribing", 0)

    let transcript = ""
    if (audioBase64) {
      const asrStartedAt = Date.now()
      const transcribed = await transcribeAudioBase64({ audioBase64, mimeType: mimeType || "audio/webm" })
      recordTurnStageDuration(callId, turnId, "asr", Date.now() - asrStartedAt)
      if (transcribed.mode === "browser-fallback") {
        runtimeLog("server", "audio turn switched to browser fallback", { callId })
        recordTurnFallback(callId, turnId)
        if (!fallbackText) {
          completeTurnTrace(callId, turnId, "fallback-used")
          return sendJson(res, 200, { mode: "browser-fallback" })
        }
        transcript = fallbackText
      } else {
        if (Array.isArray(transcribed.partials) && transcribed.partials.length > 0) {
          for (const partial of transcribed.partials.slice(0, 3)) {
            enqueueEvent(callId, {
              type: "user.transcript.partial",
              delayMs: 0,
              state: "transcribing",
              message: { id: "user-live", role: "user", text: partial },
            })
          }
        }
        transcript = transcribed.text
        runtimeLog("server", "asr result obtained", { callId, textLength: transcript.length })
      }
    } else if (fallbackText) {
      transcript = fallbackText
      recordTurnFallback(callId, turnId)
    } else {
      completeTurnTrace(callId, turnId, "failed", "Missing audio payload.")
      return sendJson(res, 400, { error: "Missing audio payload." })
    }

    transcript = transcript.trim()
    if (!transcript) {
      completeTurnTrace(callId, turnId, "failed", "No transcript produced.")
      return sendJson(res, 400, { error: "No transcript produced." })
    }

    enqueueEvent(callId, {
      type: "user.transcript.final",
      delayMs: 0,
      state: "transcribing",
      message: { id: "user-live", role: "user", text: transcript },
    })

    const summary = await runTurn({
      callId,
      userText: transcript,
      conversation,
      traceContext: { turnId, inputMode: "audio" },
    })
    if (summary.fallbackChunkCount > 0) {
      recordTurnFallback(callId, turnId)
    }
    completeTurnTrace(callId, turnId, summary.fallbackChunkCount > 0 ? "fallback-used" : "success")
    return sendJson(res, 200, {
      ok: true,
      callId,
      status: getSessionStatus(callId),
      state: getSessionState(callId),
      text: transcript,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to process audio turn"
    completeTurnTrace(callId, turnId, "failed", message)
    return sendJson(res, 500, { error: message })
  }
}

function handleStream(req: IncomingMessage, res: ServerResponse, callId: string) {
  const session = getSession(callId)
  if (!session) {
    sendJson(res, 404, { error: "Session not found" })
    return
  }

  res.statusCode = 200
  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
  res.flushHeaders?.()

  const writeEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  writeEvent({
    type: "stream.connected",
    callId,
    status: getSessionStatus(callId),
    state: getSessionState(callId),
  })

  let closed = false
  let processing = false

  const heartbeat = setInterval(() => {
    if (closed || processing) return
    const current = getSession(callId)
    if (!current) {
      writeEvent({ type: "session.ended", callId, status: "ended" })
      cleanup()
      return
    }
    if (current.status === "ended") {
      writeEvent({ type: "session.ended", callId, status: "ended", state: "idle" })
      cleanup()
      return
    }
    const nextEvent = dequeueEvent(callId)
    if (!nextEvent) {
      writeEvent({ type: "stream.heartbeat", callId, status: current.status, state: current.state })
      return
    }
    processing = true
    setTimeout(() => {
      if (closed) return
      writeEvent({ ...nextEvent, status: getSessionStatus(callId), state: getSessionState(callId) })
      processing = false
    }, nextEvent.delayMs)
  }, 250)

  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    runtimeLog("server", "stream closed", { callId })
    res.end()
  }

  req.on("close", cleanup)
}

const server = createServer(async (req, res) => {
  const method = req.method || "GET"
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
  const pathname = url.pathname

  if (method === "OPTIONS") {
    res.statusCode = 204
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
    res.end()
    return
  }

  if (method === "POST" && pathname === "/session") return handleStartSession(req, res)
  if (method === "POST" && pathname === "/test/asr") return handleTestAsr(req, res)
  if (method === "POST" && pathname === "/test/llm") return handleTestLlm(req, res)
  if (method === "POST" && pathname === "/test/tts") return handleTestTts(req, res)
  if (method === "POST" && pathname === "/test/e2e-turn") return handleTestE2eTurn(req, res)
  if (method === "GET" && pathname === "/capabilities") {
    const cfg = getGatewayConfig()
    return sendJson(res, 200, {
      profile: cfg.profile,
      llmProvider: cfg.llm.provider,
      asrProvider: cfg.asr.provider,
      ttsProvider: cfg.tts.provider,
      llmConfigured: isLlmConfigured(cfg),
      asrConfigured: isAsrConfigured(cfg),
      ttsConfigured: isTtsConfigured(cfg),
      toolBaseUrlConfigured: Boolean(cfg.app.toolBaseUrl),
      providerContracts: providerContractExpectations(cfg),
      recommendedTestOrder: ["/capabilities", "/test/llm", "/test/asr", "/test/tts", "/test/e2e-turn"],
      supportedLlmProviders: SUPPORTED_LLM_PROVIDERS,
      supportedAsrProviders: SUPPORTED_ASR_PROVIDERS,
      supportedTtsProviders: SUPPORTED_TTS_PROVIDERS,
    })
  }

  const tracesMatch = pathname.match(/^\/session\/([^/]+)\/traces$/)
  if (method === "GET" && tracesMatch) {
    return handleListSessionTraces(res, decodeURIComponent(tracesMatch[1]))
  }

  const traceMatch = pathname.match(/^\/session\/([^/]+)\/traces\/([^/]+)$/)
  if (method === "GET" && traceMatch) {
    return handleGetSessionTrace(res, decodeURIComponent(traceMatch[1]), decodeURIComponent(traceMatch[2]))
  }

  const streamMatch = pathname.match(/^\/session\/([^/]+)\/stream$/)
  if (method === "GET" && streamMatch) return handleStream(req, res, decodeURIComponent(streamMatch[1]))

  const messageMatch = pathname.match(/^\/session\/([^/]+)\/message$/)
  if (method === "POST" && messageMatch) {
    return handleSubmitMessage(req, res, decodeURIComponent(messageMatch[1]))
  }

  const audioMatch = pathname.match(/^\/session\/([^/]+)\/audio$/)
  if (method === "POST" && audioMatch) {
    return handleSubmitAudio(req, res, decodeURIComponent(audioMatch[1]))
  }

  const sessionMatch = pathname.match(/^\/session\/([^/]+)$/)
  if (sessionMatch) {
    const callId = decodeURIComponent(sessionMatch[1])
    if (method === "GET") {
      const session = getSession(callId)
      if (!session) return sendJson(res, 404, { error: "Session not found" })
      return sendJson(res, 200, { callId, status: session.status, state: session.state })
    }
    if (method === "PATCH") return handlePatchSession(req, res, callId)
    if (method === "DELETE") {
      const ok = stopSession(callId)
      if (!ok) return sendJson(res, 404, { error: "Session not found" })
      clearSessionTraces(callId)
      runtimeLog("server", "session stopped", { callId })
      enqueueEvent(callId, { type: "session.ended", delayMs: 0, state: "idle" })
      return sendJson(res, 200, { ok: true })
    }
  }

  sendJson(res, 404, { error: "Not found" })
})

server.listen(PORT, () => {
  const cfg = getGatewayConfig()
  const startupSummary = {
    profile: cfg.profile,
    llmProvider: cfg.llm.provider,
    asrProvider: cfg.asr.provider,
    ttsProvider: cfg.tts.provider,
    llmConfigured: isLlmConfigured(cfg),
    asrConfigured: isAsrConfigured(cfg),
    ttsConfigured: isTtsConfigured(cfg),
    toolBaseUrlConfigured: Boolean(cfg.app.toolBaseUrl),
    runtimeLoggingEnabled: cfg.runtime.logging,
  }
  runtimeLog("server", "runtime configuration loaded", {
    ...startupSummary,
    ttsChunkMode: cfg.tts.chunkMode,
    toolBaseUrl: cfg.app.toolBaseUrl,
  })
  // eslint-disable-next-line no-console
  console.log(`[local-voice-gateway] listening on http://localhost:${PORT}`)
  // eslint-disable-next-line no-console
  console.log(`[local-voice-gateway] startup summary ${JSON.stringify(startupSummary)}`)
})
