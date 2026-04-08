export type LocalTtsResponse =
  | { mode: "browser-fallback" }
  | { mode: "audio"; blob: Blob; contentType: string }

export async function requestLocalTtsAudio(text: string): Promise<LocalTtsResponse> {
  const cleaned = text.trim()
  if (!cleaned) return { mode: "browser-fallback" }

  try {
    const res = await fetch("/api/local-voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: cleaned }),
    })

    if (!res.ok) return { mode: "browser-fallback" }

    const contentType = res.headers.get("content-type") || ""
    if (contentType.toLowerCase().startsWith("audio/")) {
      const blob = await res.blob()
      return { mode: "audio", blob, contentType }
    }

    const data = (await res.json().catch(() => ({}))) as { mode?: string }
    if (data.mode === "browser-fallback") return { mode: "browser-fallback" }
    return { mode: "browser-fallback" }
  } catch {
    return { mode: "browser-fallback" }
  }
}
