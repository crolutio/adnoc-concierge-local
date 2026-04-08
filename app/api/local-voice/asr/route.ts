import { NextResponse } from "next/server"

export const runtime = "nodejs"

function getAsrConfig() {
  const baseUrl = (process.env.LOCAL_ASR_BASE_URL ?? "").trim()
  const apiKey = (process.env.LOCAL_ASR_API_KEY ?? "").trim()
  const path = (process.env.LOCAL_ASR_PATH ?? "/asr").trim() || "/asr"
  return { baseUrl, apiKey, path }
}

function normalizeAsrText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return ""
  const row = payload as Record<string, unknown>
  const candidates = [row.text, row.transcript, row.result]
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

export async function POST(req: Request) {
  const { baseUrl, apiKey, path } = getAsrConfig()
  if (!baseUrl) {
    return NextResponse.json({ mode: "browser-fallback" })
  }

  const form = await req.formData().catch(() => null)
  const audio = form?.get("audio")
  if (!(audio instanceof File)) {
    return NextResponse.json({ error: "Missing audio file." }, { status: 400 })
  }
  if (audio.size === 0) {
    return NextResponse.json({ error: "Empty audio file." }, { status: 400 })
  }

  try {
    const upstreamForm = new FormData()
    upstreamForm.append("audio", audio, audio.name || "utterance.webm")

    const asrUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
    const upstream = await fetch(asrUrl, {
      method: "POST",
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: upstreamForm,
      cache: "no-store",
    })

    if (!upstream.ok) {
      return NextResponse.json({ error: "ASR backend failed." }, { status: 502 })
    }

    const payload = await upstream.json().catch(() => ({}))
    const text = normalizeAsrText(payload)
    if (!text) {
      return NextResponse.json({ error: "ASR backend returned no transcript." }, { status: 502 })
    }

    return NextResponse.json({ text })
  } catch {
    return NextResponse.json({ error: "ASR backend request failed." }, { status: 502 })
  }
}
