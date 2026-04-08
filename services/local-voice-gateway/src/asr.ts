import { getGatewayConfig, runtimeLog } from "./config"
import { httpGenericAsr } from "./providers/asr/http-generic"
import { nvidiaRivaHttpAsr } from "./providers/asr/nvidia-riva-http"

export async function transcribeAudioBase64(params: {
  audioBase64: string
  mimeType?: string
}): Promise<{ mode: "text"; text: string; partials?: string[] } | { mode: "browser-fallback" }> {
  const cfg = getGatewayConfig()
  const { maxAudioBytes, allowedMimePrefixes, provider } = cfg.asr
  if (provider === "browser-fallback") {
    runtimeLog("asr", "provider: browser-fallback")
    return { mode: "browser-fallback" }
  }
  runtimeLog("asr", "provider selected", { provider })

  const raw = params.audioBase64.trim()
  if (!raw) throw new Error("Missing audio payload")

  const mimeType = (params.mimeType?.trim() || "audio/webm").toLowerCase()
  if (!allowedMimePrefixes.some((prefix) => mimeType.startsWith(prefix))) {
    throw new Error("Unsupported audio content type")
  }

  const buffer = Buffer.from(raw, "base64")
  if (!buffer.length) throw new Error("Invalid audio payload")
  if (buffer.length > maxAudioBytes) throw new Error("Audio payload too large")
  try {
    const normalized =
      provider === "nvidia-riva-http"
        ? await nvidiaRivaHttpAsr({ audioBase64: raw, mimeType })
        : await httpGenericAsr({ audioBase64: raw, mimeType })
    runtimeLog("asr", "backend transcript received", {
      provider,
      textLength: normalized.text.length,
      partialCount: normalized.partials?.length ?? 0,
    })
    return { mode: "text", text: normalized.text, partials: normalized.partials }
  } catch (error) {
    runtimeLog("asr", "provider failed, falling back to browser", {
      provider,
      reason: error instanceof Error ? error.message : "unknown",
    })
    return { mode: "browser-fallback" }
  }
}
