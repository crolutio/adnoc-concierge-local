import { randomUUID } from "crypto"

export type LocalVoiceSpeaker = "agent" | "customer" | "system"

export type LocalRuntimeEventType =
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
  | "assistant.speaking.completed"

export type LocalSessionState = "idle" | "listening" | "transcribing" | "thinking" | "speaking"

export interface LocalVoiceSession {
  callId: string
  status: "active" | "ended"
  state: LocalSessionState
  events: LocalRuntimeEvent[]
  nextUserMessageSeq: number
  nextAssistantMessageSeq: number
  createdAt: number
  updatedAt: number
}

export interface RuntimeMessagePayload {
  id: string
  role: "user" | "assistant"
  text: string
}

export interface RuntimeToolPayload {
  name: string
  args?: Record<string, unknown>
}

export interface LocalRuntimeEvent {
  eventId: string
  callId: string
  type: LocalRuntimeEventType
  status: "active" | "ended"
  state?: LocalSessionState
  delayMs: number
  message?: RuntimeMessagePayload
  tool?: RuntimeToolPayload
  result?: Record<string, unknown>
}

const sessions = new Map<string, LocalVoiceSession>()

export function createLocalVoiceSession(): LocalVoiceSession {
  const callId = randomUUID()
  const now = Date.now()
  const session: LocalVoiceSession = {
    callId,
    status: "active",
    state: "idle",
    events: [],
    nextUserMessageSeq: 1,
    nextAssistantMessageSeq: 1,
    createdAt: now,
    updatedAt: now,
  }
  sessions.set(callId, session)
  return session
}

export function getLocalVoiceSession(callId: string): LocalVoiceSession | null {
  return sessions.get(callId) ?? null
}

export function enqueueLocalRuntimeEvent(
  callId: string,
  event: Omit<LocalRuntimeEvent, "eventId" | "callId" | "status">
): LocalRuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session) return null
  const runtimeEvent: LocalRuntimeEvent = {
    eventId: randomUUID(),
    callId,
    status: session.status,
    ...event,
  }
  session.events.push(runtimeEvent)
  session.updatedAt = Date.now()
  return runtimeEvent
}

export function dequeueLocalRuntimeEvent(callId: string): LocalRuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session || session.events.length === 0) return null
  const next = session.events.shift() ?? null
  session.updatedAt = Date.now()
  return next
}

export function getLocalVoiceStatus(callId: string): "active" | "ended" {
  const session = sessions.get(callId)
  if (!session) return "ended"
  return session.status
}

export function getLocalVoiceState(callId: string): LocalSessionState {
  const session = sessions.get(callId)
  if (!session) return "idle"
  return session.state
}

export function stopLocalVoiceSession(callId: string): boolean {
  const session = sessions.get(callId)
  if (!session) return false
  session.status = "ended"
  session.state = "idle"
  session.updatedAt = Date.now()
  return true
}

export function setLocalVoiceSessionState(
  callId: string,
  state: LocalSessionState,
  delayMs = 0
): LocalRuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session) return null
  session.state = state
  session.updatedAt = Date.now()
  return enqueueLocalRuntimeEvent(callId, {
    type: "session.state.changed",
    state,
    delayMs,
  })
}

export function nextUserMessageId(callId: string): string | null {
  const session = sessions.get(callId)
  if (!session) return null
  const id = `user-${session.nextUserMessageSeq}`
  session.nextUserMessageSeq += 1
  session.updatedAt = Date.now()
  return id
}

export function nextAssistantMessageId(callId: string): string | null {
  const session = sessions.get(callId)
  if (!session) return null
  const id = `assistant-${session.nextAssistantMessageSeq}`
  session.nextAssistantMessageSeq += 1
  session.updatedAt = Date.now()
  return id
}
