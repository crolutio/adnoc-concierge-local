import {
  dequeueLocalRuntimeEvent,
  getLocalVoiceSession,
  getLocalVoiceState,
  getLocalVoiceStatus,
} from "@/lib/local-voice/live-sessions"

export const runtime = "nodejs"

const encoder = new TextEncoder()

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function encodeSse(data: Record<string, unknown>): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(data)}\n\n`)
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const callId = searchParams.get("callId")

  if (!callId) {
    return new Response("Missing callId", { status: 400 })
  }

  const session = getLocalVoiceSession(callId)
  if (!session) {
    return new Response("Session not found", { status: 404 })
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encodeSse({
          type: "stream.connected",
          callId,
          status: getLocalVoiceStatus(callId),
          state: getLocalVoiceState(callId),
        })
      )

      while (!req.signal.aborted) {
        const current = getLocalVoiceSession(callId)
        if (!current) {
          controller.enqueue(encodeSse({ type: "session.ended", callId, status: "ended" }))
          break
        }

        if (current.status === "ended") {
          controller.enqueue(encodeSse({ type: "session.ended", callId, status: "ended" }))
          break
        }

        const nextEvent = dequeueLocalRuntimeEvent(callId)
        if (!nextEvent) {
          controller.enqueue(
            encodeSse({
              type: "stream.heartbeat",
              callId,
              status: current.status,
              state: getLocalVoiceState(callId),
            })
          )
          await sleep(1500)
          continue
        }

        await sleep(nextEvent.delayMs)
        if (req.signal.aborted) break

        controller.enqueue(encodeSse({ ...nextEvent, status: getLocalVoiceStatus(callId) }))
      }

      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  })
}
