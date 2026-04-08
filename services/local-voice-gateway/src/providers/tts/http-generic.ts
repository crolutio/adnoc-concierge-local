import { getGatewayConfig } from "../../config"
import { fetchWithTimeout } from "../../http-client"

export async function httpGenericTts(params: {
  text: string
}): Promise<{ audioBase64: string; mimeType: string }> {
  const cfg = getGatewayConfig()
  const { baseUrl, apiKey, path, voice } = cfg.tts
  if (!baseUrl) throw new Error("TTS provider is configured but LOCAL_TTS_BASE_URL is missing")

  const ttsUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
  const upstream = await fetchWithTimeout(
    ttsUrl,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        text: params.text,
        voice: voice || undefined,
      }),
      cache: "no-store",
    },
    cfg.runtime.ttsTimeoutMs
  )
  if (!upstream.ok) throw new Error(`TTS backend failed (${upstream.status})`)

  const contentType = upstream.headers.get("content-type") || "application/octet-stream"
  if (!contentType.toLowerCase().startsWith("audio/")) {
    throw new Error(`TTS backend returned non-audio content-type: ${contentType}`)
  }

  const bytes = Buffer.from(await upstream.arrayBuffer())
  return { audioBase64: bytes.toString("base64"), mimeType: contentType }
}
