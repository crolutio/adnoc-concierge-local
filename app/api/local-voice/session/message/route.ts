import { NextResponse } from "next/server"
import { getLocalVoiceSession, getLocalVoiceStatus } from "@/lib/local-voice/live-sessions"
import { runLocalVoiceTurn } from "@/lib/local-voice/orchestrator"

export const runtime = "nodejs"

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    callId?: unknown
    text?: unknown
    conversation?: unknown
  }

  const callId = typeof body.callId === "string" ? body.callId.trim() : ""
  const text = typeof body.text === "string" ? body.text.trim() : ""
  const conversation = Array.isArray(body.conversation)
    ? body.conversation
        .filter(
          (row): row is { role: "user" | "assistant" | "system"; text: string } =>
            Boolean(row) &&
            typeof row === "object" &&
            (row as { role?: unknown }).role !== undefined &&
            (row as { text?: unknown }).text !== undefined &&
            ((row as { role?: unknown }).role === "user" ||
              (row as { role?: unknown }).role === "assistant" ||
              (row as { role?: unknown }).role === "system") &&
            typeof (row as { text?: unknown }).text === "string"
        )
        .map((row) => ({ role: row.role, text: row.text.trim() }))
        .filter((row) => row.text.length > 0)
    : []

  if (!callId) {
    return NextResponse.json({ error: "Missing callId" }, { status: 400 })
  }
  if (!text) {
    return NextResponse.json({ error: "Missing text" }, { status: 400 })
  }

  const session = getLocalVoiceSession(callId)
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 })
  }
  if (session.status !== "active") {
    return NextResponse.json({ error: "Session is not active" }, { status: 409 })
  }

  try {
    const origin = new URL(req.url).origin
    await runLocalVoiceTurn({ callId, userText: text, origin, conversation })

    return NextResponse.json({
      ok: true,
      callId,
      status: getLocalVoiceStatus(callId),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to process local turn"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
