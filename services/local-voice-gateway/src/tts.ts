import { getGatewayConfig, runtimeLog } from "./config"
import { httpGenericTts } from "./providers/tts/http-generic"
import { qwenHttpTts } from "./providers/tts/qwen-http"

export async function synthesizeSpeechChunk(params: {
  text: string
  chunkId: string
}): Promise<{
  chunkId: string
  mode: "audio-base64" | "browser-fallback"
  text?: string
  audioBase64?: string
  mimeType?: string
}> {
  const cfg = getGatewayConfig()
  const cleaned = params.text.replace(/\s+/g, " ").trim()
  if (!cleaned) {
    return { chunkId: params.chunkId, mode: "browser-fallback", text: "" }
  }
  if (cleaned.length > cfg.tts.maxTextLength) {
    const truncated = cleaned.slice(0, cfg.tts.maxTextLength).trim()
    runtimeLog("tts", "text truncated for synthesis", { chunkId: params.chunkId, originalLength: cleaned.length })
    return { chunkId: params.chunkId, mode: "browser-fallback", text: truncated }
  }

  if (cfg.tts.provider === "browser-fallback") {
    runtimeLog("tts", "provider: browser-fallback", { chunkId: params.chunkId })
    return { chunkId: params.chunkId, mode: "browser-fallback", text: cleaned }
  }
  runtimeLog("tts", "provider selected", { chunkId: params.chunkId, provider: cfg.tts.provider })

  try {
    const payload =
      cfg.tts.provider === "qwen-http"
        ? await qwenHttpTts({ text: cleaned })
        : await httpGenericTts({ text: cleaned })
    runtimeLog("tts", "backend audio synthesized", {
      chunkId: params.chunkId,
      provider: cfg.tts.provider,
      base64Length: payload.audioBase64.length,
      contentType: payload.mimeType,
    })
    return {
      chunkId: params.chunkId,
      mode: "audio-base64",
      audioBase64: payload.audioBase64,
      mimeType: payload.mimeType,
    }
  } catch (error) {
    runtimeLog("tts", "fallback mode: browser (tts failed)", {
      chunkId: params.chunkId,
      reason: error instanceof Error ? error.message : "unknown",
    })
    return { chunkId: params.chunkId, mode: "browser-fallback", text: cleaned }
  }
}
