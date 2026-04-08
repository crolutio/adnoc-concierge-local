export type TtsChunkMode = "sentence" | "clause"
export type GatewayProfile = "mock-dev" | "real-basic"
export type LlmProvider = "mock" | "openai-compatible"
export type AsrProvider = "browser-fallback" | "http-generic" | "nvidia-riva-http"
export type TtsProvider = "browser-fallback" | "http-generic" | "qwen-http"

export type GatewayConfig = {
  profile: GatewayProfile
  llm: {
    provider: LlmProvider
    baseUrl: string
    apiKey: string
    model: string
    contract: {
      chatPath: string
      authHeader: string
      authScheme: string
      responseTextPath: string
    }
  }
  asr: {
    provider: AsrProvider
    baseUrl: string
    apiKey: string
    path: string
    language: string
    model: string
    maxAudioBytes: number
    allowedMimePrefixes: string[]
    contract: {
      audioField: string
      languageField: string
      modelField: string
      responseTextPath: string
      responsePartialsPath: string
    }
  }
  tts: {
    provider: TtsProvider
    baseUrl: string
    apiKey: string
    voice: string
    path: string
    format: string
    sampleRate: number
    maxTextLength: number
    chunkMode: TtsChunkMode
    contract: {
      textField: string
      voiceField: string
      formatField: string
      sampleRateField: string
      responseAudioPath: string
      responseMimePath: string
    }
  }
  app: {
    toolBaseUrl: string
  }
  runtime: {
    logging: boolean
    llmTimeoutMs: number
    asrTimeoutMs: number
    ttsTimeoutMs: number
  }
}

function parseProfile(raw: string): GatewayProfile {
  return raw === "real-basic" ? "real-basic" : "mock-dev"
}

function parseLlmProvider(raw: string): LlmProvider {
  return raw === "openai-compatible" ? "openai-compatible" : "mock"
}

function parseAsrProvider(raw: string): AsrProvider {
  if (raw === "http-generic") return "http-generic"
  if (raw === "nvidia-riva-http") return "nvidia-riva-http"
  return "browser-fallback"
}

function parseTtsProvider(raw: string): TtsProvider {
  if (raw === "http-generic") return "http-generic"
  if (raw === "qwen-http") return "qwen-http"
  return "browser-fallback"
}

export const SUPPORTED_LLM_PROVIDERS: LlmProvider[] = ["mock", "openai-compatible"]
export const SUPPORTED_ASR_PROVIDERS: AsrProvider[] = ["browser-fallback", "http-generic", "nvidia-riva-http"]
export const SUPPORTED_TTS_PROVIDERS: TtsProvider[] = ["browser-fallback", "http-generic", "qwen-http"]

const activeProfile = parseProfile((process.env.LOCAL_GATEWAY_PROFILE ?? "mock-dev").trim().toLowerCase())

function profileDefaults(profile: GatewayProfile): {
  llm: LlmProvider
  asr: AsrProvider
  tts: TtsProvider
  llmContract: {
    chatPath: string
    authHeader: string
    authScheme: string
  }
  asrContract: {
    audioField: string
    languageField: string
    modelField: string
  }
  ttsContract: {
    textField: string
    voiceField: string
    formatField: string
    sampleRateField: string
  }
} {
  if (profile === "real-basic") {
    return {
      llm: "openai-compatible",
      asr: "nvidia-riva-http",
      tts: "qwen-http",
      llmContract: {
        chatPath: "/chat/completions",
        authHeader: "Authorization",
        authScheme: "Bearer",
      },
      asrContract: {
        audioField: "audio",
        languageField: "language",
        modelField: "model",
      },
      ttsContract: {
        textField: "text",
        voiceField: "voice",
        formatField: "format",
        sampleRateField: "sample_rate",
      },
    }
  }
  return {
    llm: "mock",
    asr: "browser-fallback",
    tts: "browser-fallback",
    llmContract: {
      chatPath: "/chat/completions",
      authHeader: "Authorization",
      authScheme: "Bearer",
    },
    asrContract: {
      audioField: "audio",
      languageField: "language",
      modelField: "model",
    },
    ttsContract: {
      textField: "text",
      voiceField: "voice",
      formatField: "format",
      sampleRateField: "sample_rate",
    },
  }
}

const defaults = profileDefaults(activeProfile)

const cachedConfig: GatewayConfig = {
  profile: activeProfile,
  llm: {
    provider: parseLlmProvider((process.env.LOCAL_LLM_PROVIDER ?? defaults.llm).trim().toLowerCase()),
    baseUrl: (process.env.LOCAL_LLM_BASE_URL ?? "").trim(),
    apiKey: (process.env.LOCAL_LLM_API_KEY ?? "").trim(),
    model: (process.env.LOCAL_LLM_MODEL ?? "").trim(),
    contract: {
      chatPath: ((process.env.LOCAL_LLM_CHAT_PATH ?? defaults.llmContract.chatPath).trim() || defaults.llmContract.chatPath),
      authHeader:
        ((process.env.LOCAL_LLM_AUTH_HEADER ?? defaults.llmContract.authHeader).trim() || defaults.llmContract.authHeader),
      authScheme:
        ((process.env.LOCAL_LLM_AUTH_SCHEME ?? defaults.llmContract.authScheme).trim() || defaults.llmContract.authScheme),
      responseTextPath: (process.env.LOCAL_LLM_RESPONSE_TEXT_PATH ?? "").trim(),
    },
  },
  asr: {
    provider: parseAsrProvider((process.env.LOCAL_ASR_PROVIDER ?? defaults.asr).trim().toLowerCase()),
    baseUrl: (process.env.LOCAL_ASR_BASE_URL ?? "").trim(),
    apiKey: (process.env.LOCAL_ASR_API_KEY ?? "").trim(),
    path: ((process.env.LOCAL_ASR_PATH ?? "/asr").trim() || "/asr"),
    language: (process.env.LOCAL_ASR_LANGUAGE ?? "").trim(),
    model: (process.env.LOCAL_ASR_MODEL ?? "").trim(),
    maxAudioBytes: 8 * 1024 * 1024,
    allowedMimePrefixes: ["audio/webm", "audio/wav", "audio/mpeg", "audio/mp4", "audio/ogg"],
    contract: {
      audioField: ((process.env.LOCAL_ASR_AUDIO_FIELD ?? defaults.asrContract.audioField).trim() || defaults.asrContract.audioField),
      languageField:
        ((process.env.LOCAL_ASR_LANGUAGE_FIELD ?? defaults.asrContract.languageField).trim() ||
          defaults.asrContract.languageField),
      modelField: ((process.env.LOCAL_ASR_MODEL_FIELD ?? defaults.asrContract.modelField).trim() || defaults.asrContract.modelField),
      responseTextPath: (process.env.LOCAL_ASR_RESPONSE_TEXT_PATH ?? "").trim(),
      responsePartialsPath: (process.env.LOCAL_ASR_RESPONSE_PARTIALS_PATH ?? "").trim(),
    },
  },
  tts: {
    provider: parseTtsProvider((process.env.LOCAL_TTS_PROVIDER ?? defaults.tts).trim().toLowerCase()),
    baseUrl: (process.env.LOCAL_TTS_BASE_URL ?? "").trim(),
    apiKey: (process.env.LOCAL_TTS_API_KEY ?? "").trim(),
    voice: (process.env.LOCAL_TTS_VOICE ?? "").trim(),
    path: ((process.env.LOCAL_TTS_PATH ?? "/tts").trim() || "/tts"),
    format: (process.env.LOCAL_TTS_FORMAT ?? "").trim(),
    sampleRate: Number(process.env.LOCAL_TTS_SAMPLE_RATE ?? "0") || 0,
    maxTextLength: 800,
    chunkMode: ((process.env.LOCAL_TTS_CHUNK_MODE ?? "sentence").trim().toLowerCase() === "clause"
      ? "clause"
      : "sentence"),
    contract: {
      textField: ((process.env.LOCAL_TTS_TEXT_FIELD ?? defaults.ttsContract.textField).trim() || defaults.ttsContract.textField),
      voiceField: ((process.env.LOCAL_TTS_VOICE_FIELD ?? defaults.ttsContract.voiceField).trim() || defaults.ttsContract.voiceField),
      formatField: ((process.env.LOCAL_TTS_FORMAT_FIELD ?? defaults.ttsContract.formatField).trim() || defaults.ttsContract.formatField),
      sampleRateField:
        ((process.env.LOCAL_TTS_SAMPLE_RATE_FIELD ?? defaults.ttsContract.sampleRateField).trim() ||
          defaults.ttsContract.sampleRateField),
      responseAudioPath: (process.env.LOCAL_TTS_RESPONSE_AUDIO_PATH ?? "").trim(),
      responseMimePath: (process.env.LOCAL_TTS_RESPONSE_MIME_PATH ?? "").trim(),
    },
  },
  app: {
    toolBaseUrl: (process.env.NEXTJS_TOOL_BASE_URL ?? "http://localhost:3000").trim() || "http://localhost:3000",
  },
  runtime: {
    logging: (process.env.LOCAL_RUNTIME_LOGGING ?? "").trim().toLowerCase() === "true",
    llmTimeoutMs: 15000,
    asrTimeoutMs: 20000,
    ttsTimeoutMs: 15000,
  },
}

export function getGatewayConfig(): GatewayConfig {
  return cachedConfig
}

export function providerContractExpectations(cfg: GatewayConfig) {
  return {
    llm: {
      chatPath: cfg.llm.contract.chatPath,
      responseTextPath: cfg.llm.contract.responseTextPath || "choices.0.message.content",
      model: cfg.llm.model || null,
    },
    asr: {
      audioField: cfg.asr.contract.audioField,
      languageField: cfg.asr.contract.languageField,
      modelField: cfg.asr.contract.modelField,
      expectedTranscriptPaths: [
        cfg.asr.contract.responseTextPath || null,
        "text",
        "transcript",
        "result",
        "results.0.alternatives.0.transcript",
        "hypotheses.0.transcript",
      ].filter(Boolean),
      expectedPartialsPaths: [cfg.asr.contract.responsePartialsPath || null, "partials"].filter(Boolean),
    },
    tts: {
      textField: cfg.tts.contract.textField,
      voiceField: cfg.tts.contract.voiceField,
      formatField: cfg.tts.contract.formatField,
      sampleRateField: cfg.tts.contract.sampleRateField,
      binaryAudioSupported: true,
      jsonAudioPaths: [
        cfg.tts.contract.responseAudioPath || null,
        "audio_base64",
        "audio",
        "base64",
        "data.audio_base64",
      ].filter(Boolean),
      jsonMimePaths: [cfg.tts.contract.responseMimePath || null, "mime_type", "mimeType", "data.mime_type"].filter(Boolean),
    },
  }
}

export function isLlmConfigured(cfg: GatewayConfig): boolean {
  if (cfg.llm.provider === "mock") return true
  return Boolean(cfg.llm.baseUrl && cfg.llm.model)
}

export function isAsrConfigured(cfg: GatewayConfig): boolean {
  if (cfg.asr.provider === "browser-fallback") return true
  return Boolean(cfg.asr.baseUrl && cfg.asr.path)
}

export function isTtsConfigured(cfg: GatewayConfig): boolean {
  if (cfg.tts.provider === "browser-fallback") return true
  return Boolean(cfg.tts.baseUrl && cfg.tts.path)
}

export function runtimeLog(scope: string, message: string, meta?: Record<string, unknown>) {
  if (!cachedConfig.runtime.logging) return
  const stamp = new Date().toISOString()
  if (meta) {
    // eslint-disable-next-line no-console
    console.log(`[local-voice-gateway][${stamp}][${scope}] ${message}`, meta)
    return
  }
  // eslint-disable-next-line no-console
  console.log(`[local-voice-gateway][${stamp}][${scope}] ${message}`)
}
