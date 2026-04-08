export type SessionStatus = "active" | "ended"
export type SessionState = "idle" | "listening" | "transcribing" | "thinking" | "speaking"

export type RuntimeEventType =
  | "session.started"
  | "session.idle"
  | "session.ended"
  | "session.state.changed"
  | "user.transcript.partial"
  | "user.transcript.final"
  | "user.message.received"
  | "tool.call.started"
  | "tool.call.completed"
  | "assistant.message.chunk"
  | "assistant.message.completed"
  | "assistant.speaking.started"
  | "assistant.speech.chunk.ready"
  | "assistant.speaking.completed"

export interface RuntimeMessagePayload {
  id: string
  role: "user" | "assistant"
  text: string
}

export interface RuntimeToolPayload {
  name: string
  args?: Record<string, unknown>
}

export interface RuntimeEvent {
  eventId: string
  callId: string
  type: RuntimeEventType
  status: SessionStatus
  state?: SessionState
  delayMs: number
  message?: RuntimeMessagePayload
  tool?: RuntimeToolPayload
  result?: Record<string, unknown>
  speech?: {
    chunkId: string
    mode: "audio-base64" | "browser-fallback"
    text?: string
    audioBase64?: string
    mimeType?: string
  }
}

export interface SessionRecord {
  callId: string
  status: SessionStatus
  state: SessionState
  events: RuntimeEvent[]
  nextUserMessageSeq: number
  nextAssistantMessageSeq: number
  nextSpeechChunkSeq: number
  pendingSpeechChunkIds: Set<string>
  speakingActive: boolean
  createdAt: number
  updatedAt: number
}

export type RuntimeDecision =
  | { action: "respond" }
  | { action: "tool"; toolName: "search_documents"; args: { query: string } }
