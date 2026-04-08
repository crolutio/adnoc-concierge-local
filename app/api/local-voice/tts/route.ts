import { NextResponse } from "next/server"

export const runtime = "nodejs"

const MAX_TTS_TEXT_LENGTH = 2500

function getTtsConfig() {
  const baseUrl = (process.env.LOCAL_TTS_BASE_URL ?? "").trim()
  const apiKey = (process.env.LOCAL_TTS_API_KEY ?? "").trim()
  const voice = (process.env.LOCAL_TTS_VOICE ?? "").trim()
  const path = (process.env.LOCAL_TTS_PATH ?? "/tts").trim() || "/tts"
  return { baseUrl, apiKey, voice, path }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    text?: unknown
    voice?: unknown
  }
  const text = typeof body.text === "string" ? body.text.trim() : ""
  const requestedVoice = typeof body.voice === "string" ? body.voice.trim() : ""

  if (!text) {
    return NextResponse.json({ error: "Missing text" }, { status: 400 })
  }
  if (text.length > MAX_TTS_TEXT_LENGTH) {
    return NextResponse.json(
      { error: `Text too long. Max ${MAX_TTS_TEXT_LENGTH} characters.` },
      { status: 400 }
    )
  }

  const { baseUrl, apiKey, voice, path } = getTtsConfig()
  if (!baseUrl) {
    return NextResponse.json({ mode: "browser-fallback" })
  }

  try {
    const ttsUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
    const upstream = await fetch(ttsUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        text,
        voice: requestedVoice || voice || undefined,
      }),
      cache: "no-store",
    })

    if (!upstream.ok) {
      return NextResponse.json({ mode: "browser-fallback" })
    }

    const contentType = upstream.headers.get("content-type") || "application/octet-stream"
    if (!contentType.toLowerCase().startsWith("audio/")) {
      return NextResponse.json({ mode: "browser-fallback" })
    }

    const audioBytes = await upstream.arrayBuffer()
    return new Response(audioBytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
      },
    })
  } catch {
    return NextResponse.json({ mode: "browser-fallback" })
  }
}
