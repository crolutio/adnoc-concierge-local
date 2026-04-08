import { NextResponse } from "next/server"
import {
  createLocalVoiceSession,
  enqueueLocalRuntimeEvent,
  getLocalVoiceState,
  getLocalVoiceSession,
  getLocalVoiceStatus,
  setLocalVoiceSessionState,
  stopLocalVoiceSession,
} from "@/lib/local-voice/live-sessions"

export const runtime = "nodejs"

function extractLastMessage(
  raw: unknown
): string {
  if (!Array.isArray(raw)) return ""
  const filtered = raw.filter(
    (row): row is { role?: string; text?: string } =>
      Boolean(row) && typeof row === "object"
  )
  const last = filtered[filtered.length - 1]
  const text = typeof last?.text === "string" ? last.text.trim() : ""
  return text
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    conversationHistory?: Array<{ role?: string; text?: string }>
  }

  const session = createLocalVoiceSession()
  const hasConversationHistory = Boolean(extractLastMessage(body.conversationHistory))
  enqueueLocalRuntimeEvent(session.callId, {
    type: "session.started",
    delayMs: 100,
    state: "idle",
  })
  setLocalVoiceSessionState(session.callId, "idle", 0)
  if (hasConversationHistory) {
    enqueueLocalRuntimeEvent(session.callId, {
      type: "session.idle",
      delayMs: 100,
      state: "idle",
    })
  }

  return NextResponse.json({
    callId: session.callId,
    status: session.status,
    state: session.state,
  })
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const callId = searchParams.get("callId")

  if (!callId) {
    return NextResponse.json({ error: "Missing callId" }, { status: 400 })
  }

  const session = getLocalVoiceSession(callId)
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 })
  }

  return NextResponse.json({
    callId,
    status: getLocalVoiceStatus(callId),
    state: getLocalVoiceState(callId),
  })
}

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    callId?: unknown
    state?: unknown
    eventType?: unknown
    text?: unknown
  }
  const callId = typeof body.callId === "string" ? body.callId.trim() : ""
  if (!callId) {
    return NextResponse.json({ error: "Missing callId" }, { status: 400 })
  }

  const session = getLocalVoiceSession(callId)
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 })
  }
  if (session.status !== "active") {
    return NextResponse.json({ error: "Session is not active" }, { status: 409 })
  }

  const stateRaw = typeof body.state === "string" ? body.state.trim() : ""
  if (stateRaw) {
    const allowedStates = new Set(["idle", "listening", "transcribing", "thinking", "speaking"])
    if (!allowedStates.has(stateRaw)) {
      return NextResponse.json({ error: "Invalid state" }, { status: 400 })
    }
    setLocalVoiceSessionState(
      callId,
      stateRaw as "idle" | "listening" | "transcribing" | "thinking" | "speaking",
      0
    )
  }

  const eventType = typeof body.eventType === "string" ? body.eventType.trim() : ""
  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (eventType) {
    const allowedEventTypes = new Set([
      "assistant.speaking.started",
      "assistant.speaking.completed",
      "session.idle",
      "user.transcript.partial",
      "user.transcript.final",
    ])
    if (!allowedEventTypes.has(eventType)) {
      return NextResponse.json({ error: "Invalid eventType" }, { status: 400 })
    }

    if ((eventType === "user.transcript.partial" || eventType === "user.transcript.final") && !text) {
      return NextResponse.json({ error: "Missing transcript text" }, { status: 400 })
    }

    enqueueLocalRuntimeEvent(callId, {
      type: eventType as
        | "assistant.speaking.started"
        | "assistant.speaking.completed"
        | "session.idle"
        | "user.transcript.partial"
        | "user.transcript.final",
      delayMs: 0,
      state: getLocalVoiceState(callId),
      message:
        eventType === "user.transcript.partial" || eventType === "user.transcript.final"
          ? {
              id: "user-live",
              role: "user",
              text,
            }
          : undefined,
    })
  }

  return NextResponse.json({
    ok: true,
    callId,
    status: getLocalVoiceStatus(callId),
    state: getLocalVoiceState(callId),
  })
}

export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url)
  const callId = searchParams.get("callId")

  if (!callId) {
    return NextResponse.json({ error: "Missing callId" }, { status: 400 })
  }

  stopLocalVoiceSession(callId)
  enqueueLocalRuntimeEvent(callId, { type: "session.ended", delayMs: 0, state: "idle" })
  return NextResponse.json({ ok: true })
}
