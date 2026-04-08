import {
  enqueueLocalRuntimeEvent,
  nextAssistantMessageId,
  nextUserMessageId,
  setLocalVoiceSessionState,
} from "@/lib/local-voice/live-sessions"
import { decideNextAction, generateAssistantText } from "@/lib/local-voice/runtime"

type SearchDocumentsResponse = {
  results?: Array<{
    id?: string
    title?: string
    snippet?: string
  }>
}

function chunkAssistantText(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)

  if (sentences.length <= 1) return [text]
  if (sentences.length === 2) return [sentences[0], sentences[1]]
  return [sentences[0], sentences.slice(1).join(" ")]
}

export async function runLocalVoiceTurn(params: {
  callId: string
  userText: string
  origin: string
  conversation?: Array<{ role: "user" | "assistant" | "system"; text: string }>
}): Promise<void> {
  const userMessageId = nextUserMessageId(params.callId)
  const assistantMessageId = nextAssistantMessageId(params.callId)
  if (!userMessageId || !assistantMessageId) {
    throw new Error("Session not found for turn orchestration")
  }

  enqueueLocalRuntimeEvent(params.callId, {
    type: "user.message.received",
    delayMs: 120,
    message: {
      id: userMessageId,
      role: "user",
      text: params.userText,
    },
  })
  setLocalVoiceSessionState(params.callId, "thinking", 0)

  const conversation = (params.conversation ?? []).map((m) => ({ role: m.role, text: m.text }))
  const decision = await decideNextAction({
    systemPrompt:
      "You are a helpful document-search assistant. Answer clearly and briefly, use only provided tool results when tools are used, and avoid inventing facts.",
    conversation,
    latestUserMessage: params.userText,
  })

  let toolData: SearchDocumentsResponse | undefined

  if (decision.action === "tool" && decision.toolName === "search_documents") {
    enqueueLocalRuntimeEvent(params.callId, {
      type: "tool.call.started",
      delayMs: 260,
      tool: {
        name: "search_documents",
        args: { query: decision.args.query },
      },
    })

    const toolRes = await fetch(`${params.origin}/api/local-voice/tools/search-documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: decision.args.query }),
      cache: "no-store",
    })
    if (!toolRes.ok) {
      throw new Error("search_documents tool failed")
    }

    toolData = (await toolRes.json()) as SearchDocumentsResponse
    enqueueLocalRuntimeEvent(params.callId, {
      type: "tool.call.completed",
      delayMs: 350,
      tool: { name: "search_documents" },
      result: { results: toolData.results ?? [] },
    })
  }

  const finalAnswer = await generateAssistantText({
    systemPrompt:
      "You are a helpful document-search assistant. Answer clearly and briefly, use only the provided tool results, and do not invent facts.",
    conversation,
    latestUserMessage: params.userText,
    toolResults: {
      results: toolData?.results ?? [],
    },
    responseMode: decision.action === "tool" ? "tool_grounded" : "direct",
  })
  const chunks = chunkAssistantText(finalAnswer).slice(0, 3)

  for (const chunk of chunks) {
    enqueueLocalRuntimeEvent(params.callId, {
      type: "assistant.message.chunk",
      delayMs: 320,
      message: {
        id: assistantMessageId,
        role: "assistant",
        text: chunk,
      },
    })
  }

  enqueueLocalRuntimeEvent(params.callId, {
    type: "assistant.message.completed",
    delayMs: 260,
    message: {
      id: assistantMessageId,
      role: "assistant",
      text: finalAnswer,
    },
  })

}
