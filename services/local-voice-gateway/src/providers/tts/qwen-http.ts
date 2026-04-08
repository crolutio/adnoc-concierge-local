import { getGatewayConfig, runtimeLog } from "../../config"
import { fetchWithTimeout, readJsonPath, tryReadJson } from "../../http-client"

function maybeString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function resolveJsonAudio(payload: Record<string, unknown>): { audioBase64: string; mimeType: string } | null {
  const directCandidates = [payload.audio_base64, payload.audio, payload.base64]
  for (const candidate of directCandidates) {
    const encoded = maybeString(candidate)
    if (encoded) {
      const mimeType = maybeString(payload.mime_type) || maybeString(payload.mimeType) || "audio/wav"
      return { audioBase64: encoded, mimeType }
    }
  }

  const data = payload.data
  if (data && typeof data === "object") {
    const nested = data as Record<string, unknown>
    const encoded = maybeString(nested.audio_base64) || maybeString(nested.audio) || maybeString(nested.base64)
    if (encoded) {
      const mimeType = maybeString(nested.mime_type) || maybeString(nested.mimeType) || "audio/wav"
      return { audioBase64: encoded, mimeType }
    }
  }
  return null
}

export async function qwenHttpTts(params: {
  text: string
}): Promise<{ audioBase64: string; mimeType: string }> {
  const cfg = getGatewayConfig()
  const { baseUrl, apiKey, path, voice, format, sampleRate, contract } = cfg.tts
  if (!baseUrl || !path) {
    throw new Error("Qwen TTS provider missing LOCAL_TTS_BASE_URL or LOCAL_TTS_PATH")
  }

  const requestPayload: Record<string, unknown> = {
    [contract.textField]: params.text,
  }
  if (voice) requestPayload[contract.voiceField] = voice
  if (format) requestPayload[contract.formatField] = format
  if (sampleRate) requestPayload[contract.sampleRateField] = sampleRate

  const ttsUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
  runtimeLog("tts", "qwen-http request", {
    path,
    textField: contract.textField,
    voiceField: contract.voiceField,
    formatField: contract.formatField,
    sampleRateField: contract.sampleRateField,
    textLength: params.text.length,
    hasOverrideAudioPath: Boolean(contract.responseAudioPath),
    hasOverrideMimePath: Boolean(contract.responseMimePath),
  })
  const upstream = await fetchWithTimeout(
    ttsUrl,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(requestPayload),
      cache: "no-store",
    },
    cfg.runtime.ttsTimeoutMs
  )
  if (!upstream.ok) {
    throw new Error(`Qwen TTS backend failed (${upstream.status})`)
  }

  const contentType = upstream.headers.get("content-type") || ""
  if (contentType.toLowerCase().startsWith("audio/")) {
    runtimeLog("tts", "qwen-http response mode: binary-audio", { contentType })
    const bytes = Buffer.from(await upstream.arrayBuffer())
    if (!bytes.length) {
      throw new Error("Qwen TTS returned empty audio payload")
    }
    return { audioBase64: bytes.toString("base64"), mimeType: contentType }
  }

  const payload = await tryReadJson(upstream)
  if (contract.responseAudioPath) {
    const audioValue = readJsonPath(payload, contract.responseAudioPath)
    const audioBase64 = maybeString(audioValue)
    const mimeFromPath = contract.responseMimePath ? maybeString(readJsonPath(payload, contract.responseMimePath)) : ""
    if (audioBase64) {
      runtimeLog("tts", "qwen-http response audio extracted via override path", {
        audioPath: contract.responseAudioPath,
        mimePath: contract.responseMimePath || null,
      })
      return {
        audioBase64,
        mimeType: mimeFromPath || "audio/wav",
      }
    }
    runtimeLog("tts", "override audio path did not match JSON response", {
      audioPath: contract.responseAudioPath,
    })
  }
  const normalized = resolveJsonAudio(payload)
  if (!normalized || !normalized.audioBase64) {
    throw new Error(
      "TTS response was JSON but no audio field matched configured paths; set LOCAL_TTS_RESPONSE_AUDIO_PATH"
    )
  }
  runtimeLog("tts", "qwen-http response audio extracted via default JSON paths", {
    paths: ["audio_base64", "audio", "base64", "data.audio_base64"],
  })
  return normalized
}
