import { randomUUID } from "crypto"
import type { RuntimeEvent, RuntimeEventType, SessionRecord, SessionState, SessionStatus } from "./types"

const sessions = new Map<string, SessionRecord>()

export function createSession(): SessionRecord {
  const callId = randomUUID()
  const now = Date.now()
  const session: SessionRecord = {
    callId,
    status: "active",
    state: "idle",
    events: [],
    nextUserMessageSeq: 1,
    nextAssistantMessageSeq: 1,
    nextSpeechChunkSeq: 1,
    pendingSpeechChunkIds: new Set<string>(),
    speakingActive: false,
    createdAt: now,
    updatedAt: now,
  }
  sessions.set(callId, session)
  return session
}

export function getSession(callId: string): SessionRecord | null {
  return sessions.get(callId) ?? null
}

export function getSessionStatus(callId: string): SessionStatus {
  return sessions.get(callId)?.status ?? "ended"
}

export function getSessionState(callId: string): SessionState {
  return sessions.get(callId)?.state ?? "idle"
}

export function enqueueEvent(
  callId: string,
  event: Omit<RuntimeEvent, "eventId" | "callId" | "status">
): RuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session) return null
  const runtimeEvent: RuntimeEvent = {
    eventId: randomUUID(),
    callId,
    status: session.status,
    ...event,
  }
  session.events.push(runtimeEvent)
  session.updatedAt = Date.now()
  return runtimeEvent
}

export function dequeueEvent(callId: string): RuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session || session.events.length === 0) return null
  const event = session.events.shift() ?? null
  session.updatedAt = Date.now()
  return event
}

export function setSessionState(callId: string, state: SessionState, delayMs = 0): RuntimeEvent | null {
  const session = sessions.get(callId)
  if (!session) return null
  session.state = state
  session.updatedAt = Date.now()
  return enqueueEvent(callId, {
    type: "session.state.changed",
    state,
    delayMs,
  })
}

export function stopSession(callId: string): boolean {
  const session = sessions.get(callId)
  if (!session) return false
  session.status = "ended"
  session.state = "idle"
  session.pendingSpeechChunkIds.clear()
  session.speakingActive = false
  session.updatedAt = Date.now()
  return true
}

export function nextUserMessageId(callId: string): string | null {
  const session = sessions.get(callId)
  if (!session) return null
  const id = `user-${session.nextUserMessageSeq}`
  session.nextUserMessageSeq += 1
  return id
}

export function nextAssistantMessageId(callId: string): string | null {
  const session = sessions.get(callId)
  if (!session) return null
  const id = `assistant-${session.nextAssistantMessageSeq}`
  session.nextAssistantMessageSeq += 1
  return id
}

export function nextSpeechChunkId(callId: string): string | null {
  const session = sessions.get(callId)
  if (!session) return null
  const id = `speech-${session.nextSpeechChunkSeq}`
  session.nextSpeechChunkSeq += 1
  session.updatedAt = Date.now()
  return id
}

export function resetSpeechQueue(callId: string) {
  const session = sessions.get(callId)
  if (!session) return
  session.pendingSpeechChunkIds.clear()
  session.speakingActive = false
  session.updatedAt = Date.now()
}

export function beginSpeaking(callId: string) {
  const session = sessions.get(callId)
  if (!session) return
  session.speakingActive = true
  session.pendingSpeechChunkIds.clear()
  session.updatedAt = Date.now()
}

export function registerSpeechChunk(callId: string, chunkId: string) {
  const session = sessions.get(callId)
  if (!session) return
  session.pendingSpeechChunkIds.add(chunkId)
  session.updatedAt = Date.now()
}

export function markSpeechChunkPlayed(callId: string, chunkId: string): { remaining: number; speakingActive: boolean } | null {
  const session = sessions.get(callId)
  if (!session) return null
  session.pendingSpeechChunkIds.delete(chunkId)
  const remaining = session.pendingSpeechChunkIds.size
  if (remaining === 0) {
    session.speakingActive = false
    session.state = "idle"
  }
  session.updatedAt = Date.now()
  return { remaining, speakingActive: session.speakingActive }
}

export function enqueueStateEvent(
  callId: string,
  eventType: RuntimeEventType,
  delayMs = 0,
  text?: string
): RuntimeEvent | null {
  if (eventType === "user.transcript.partial" || eventType === "user.transcript.final") {
    if (!text?.trim()) return null
    return enqueueEvent(callId, {
      type: eventType,
      delayMs,
      state: getSessionState(callId),
      message: {
        id: "user-live",
        role: "user",
        text: text.trim(),
      },
    })
  }
  return enqueueEvent(callId, {
    type: eventType,
    delayMs,
    state: getSessionState(callId),
  })
}
