import { decideNextAction, generateAssistantText } from "./runtime"
import {
  beginSpeaking,
  enqueueEvent,
  nextAssistantMessageId,
  nextSpeechChunkId,
  nextUserMessageId,
  registerSpeechChunk,
  resetSpeechQueue,
  setSessionState,
} from "./session-store"
import { synthesizeSpeechChunk } from "./tts"
import { chunkAssistantTextForSpeech } from "./chunker"
import { getGatewayConfig, runtimeLog } from "./config"
import { fetchWithTimeout, tryReadJson } from "./http-client"
import {
  recordTurnDecision,
  recordTurnFallback,
  recordTurnStageDuration,
  type TurnInputMode,
} from "./trace"

type SearchDocumentsResponse = {
  results?: Array<{
    id?: string
    title?: string
    snippet?: string
  }>
}

function getToolBaseUrl(): string {
  return getGatewayConfig().app.toolBaseUrl
}

export async function runTurn(params: {
  callId: string
  userText: string
  conversation: Array<{ role: "user" | "assistant" | "system"; text: string }>
  traceContext?: { turnId: string; inputMode: TurnInputMode }
}): Promise<{ chunkCount: number; audioChunkCount: number; fallbackChunkCount: number }> {
  resetSpeechQueue(params.callId)
  runtimeLog("orchestrator", "turn started", { callId: params.callId, userTextLength: params.userText.length })
  const userMessageId = nextUserMessageId(params.callId)
  const assistantMessageId = nextAssistantMessageId(params.callId)
  if (!userMessageId || !assistantMessageId) {
    throw new Error("Session not found for turn orchestration")
  }

  enqueueEvent(params.callId, {
    type: "user.message.received",
    delayMs: 120,
    message: { id: userMessageId, role: "user", text: params.userText },
  })
  setSessionState(params.callId, "thinking", 0)

  const decisionStartedAt = Date.now()
  const decision = await decideNextAction({
    systemPrompt:
      "You are a helpful document-search assistant. Answer clearly and briefly, use only provided tool results when tools are used, and avoid inventing facts.",
    conversation: params.conversation,
    latestUserMessage: params.userText,
  })
  if (params.traceContext) {
    recordTurnStageDuration(params.callId, params.traceContext.turnId, "decision", Date.now() - decisionStartedAt)
    recordTurnDecision(
      params.callId,
      params.traceContext.turnId,
      decision.action === "tool" ? "tool" : "respond",
      decision.action === "tool" ? decision.toolName : undefined
    )
  }

  let toolData: SearchDocumentsResponse | undefined

  if (decision.action === "tool" && decision.toolName === "search_documents") {
    runtimeLog("orchestrator", "tool call started", { callId: params.callId, toolName: "search_documents" })
    enqueueEvent(params.callId, {
      type: "tool.call.started",
      delayMs: 260,
      tool: { name: "search_documents", args: { query: decision.args.query } },
    })

    const toolStartedAt = Date.now()
    const toolRes = await fetchWithTimeout(
      `${getToolBaseUrl().replace(/\/+$/, "")}/api/local-voice/tools/search-documents`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: decision.args.query }),
        cache: "no-store",
      },
      12000
    )
    if (!toolRes.ok) throw new Error("search_documents tool failed")

    const payload = await tryReadJson(toolRes)
    toolData = payload as SearchDocumentsResponse
    if (params.traceContext) {
      recordTurnStageDuration(params.callId, params.traceContext.turnId, "toolCall", Date.now() - toolStartedAt)
    }
    runtimeLog("orchestrator", "tool call completed", {
      callId: params.callId,
      toolName: "search_documents",
      resultCount: Array.isArray(toolData.results) ? toolData.results.length : 0,
    })
    enqueueEvent(params.callId, {
      type: "tool.call.completed",
      delayMs: 350,
      tool: { name: "search_documents" },
      result: { results: toolData.results ?? [] },
    })
  }

  const responseStartedAt = Date.now()
  const finalAnswer = await generateAssistantText({
    systemPrompt:
      "You are a helpful document-search assistant. Answer clearly and briefly, use only the provided tool results, and do not invent facts.",
    conversation: params.conversation,
    latestUserMessage: params.userText,
    toolResults: { results: toolData?.results ?? [] },
    responseMode: decision.action === "tool" ? "tool_grounded" : "direct",
  })
  runtimeLog("orchestrator", "assistant text generated", {
    callId: params.callId,
    responseMode: decision.action === "tool" ? "tool_grounded" : "direct",
    textLength: finalAnswer.length,
  })
  if (params.traceContext) {
    recordTurnStageDuration(params.callId, params.traceContext.turnId, "responseGeneration", Date.now() - responseStartedAt)
  }

  const chunkingStartedAt = Date.now()
  const chunks = chunkAssistantTextForSpeech(finalAnswer, 3)
  if (params.traceContext) {
    recordTurnStageDuration(params.callId, params.traceContext.turnId, "chunking", Date.now() - chunkingStartedAt)
  }
  if (chunks.length > 0) {
    setSessionState(params.callId, "speaking", 0)
    beginSpeaking(params.callId)
    enqueueEvent(params.callId, {
      type: "assistant.speaking.started",
      delayMs: 0,
      state: "speaking",
    })
  }
  runtimeLog("orchestrator", "assistant chunks prepared", {
    callId: params.callId,
    chunkCount: chunks.length,
    chunkMode: getGatewayConfig().tts.chunkMode,
  })

  const ttsStartedAt = Date.now()
  let audioChunkCount = 0
  let fallbackChunkCount = 0
  for (const chunk of chunks) {
    const chunkId = nextSpeechChunkId(params.callId) ?? `speech-fallback-${Date.now()}`
    const speech = await synthesizeSpeechChunk({ text: chunk, chunkId })
    if (speech.mode === "audio-base64") {
      audioChunkCount += 1
    } else {
      fallbackChunkCount += 1
      if (params.traceContext) {
        recordTurnFallback(params.callId, params.traceContext.turnId)
      }
    }
    registerSpeechChunk(params.callId, chunkId)

    enqueueEvent(params.callId, {
      type: "assistant.message.chunk",
      delayMs: 320,
      message: { id: assistantMessageId, role: "assistant", text: chunk },
    })
    enqueueEvent(params.callId, {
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
    })
  }

  enqueueEvent(params.callId, {
    type: "assistant.message.completed",
    delayMs: 260,
    message: { id: assistantMessageId, role: "assistant", text: finalAnswer },
  })
  if (params.traceContext) {
    recordTurnStageDuration(params.callId, params.traceContext.turnId, "ttsSynthesis", Date.now() - ttsStartedAt)
  }
  return { chunkCount: chunks.length, audioChunkCount, fallbackChunkCount }
}
