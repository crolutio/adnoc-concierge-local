export type AsrState = "idle" | "listening" | "transcribing"

type AsrRouteResponse =
  | { text: string }
  | { mode: "browser-fallback" }
  | { error: string }

function getSpeechRecognitionCtor():
  | (new () => SpeechRecognition)
  | null {
  if (typeof window === "undefined") return null
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognition
    webkitSpeechRecognition?: new () => SpeechRecognition
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

function supportsBrowserSpeechRecognition(): boolean {
  return Boolean(getSpeechRecognitionCtor())
}

async function captureOneShotAudioBlob(maxMs = 5000): Promise<Blob> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone recording is unavailable in this browser.")
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const recorder = new MediaRecorder(stream)
  const chunks: BlobPart[] = []

  return new Promise<Blob>((resolve, reject) => {
    let finished = false

    const cleanup = () => {
      for (const track of stream.getTracks()) {
        track.stop()
      }
    }

    const timeout = window.setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop()
    }, maxMs)

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data)
    }

    recorder.onerror = () => {
      if (finished) return
      finished = true
      window.clearTimeout(timeout)
      cleanup()
      reject(new Error("Audio recording failed."))
    }

    recorder.onstop = () => {
      if (finished) return
      finished = true
      window.clearTimeout(timeout)
      cleanup()
      const blob = new Blob(chunks, { type: "audio/webm" })
      if (blob.size === 0) {
        reject(new Error("No audio captured."))
      } else {
        resolve(blob)
      }
    }

    recorder.start()
  })
}

async function transcribeWithLocalBackend(): Promise<string> {
  const audioBlob = await captureOneShotAudioBlob()
  const form = new FormData()
  form.append("audio", audioBlob, "utterance.webm")

  const res = await fetch("/api/local-voice/asr", {
    method: "POST",
    body: form,
  })

  const data = (await res.json().catch(() => ({}))) as AsrRouteResponse
  if (!res.ok) {
    throw new Error("ASR route failed.")
  }

  if ("text" in data && typeof data.text === "string" && data.text.trim()) {
    return data.text.trim()
  }

  if ("mode" in data && data.mode === "browser-fallback") {
    throw new Error("LOCAL_ASR_BACKEND_UNAVAILABLE")
  }

  throw new Error("No ASR transcript returned.")
}

export async function requestOneShotTranscript(options?: {
  onPartialTranscript?: (text: string) => void
}): Promise<string> {
  const preferBackend = process.env.NEXT_PUBLIC_LOCAL_ASR_MODE === "backend"

  if (!preferBackend && supportsBrowserSpeechRecognition()) {
    return new Promise<string>((resolve, reject) => {
      const Ctor = getSpeechRecognitionCtor()
      if (!Ctor) {
        reject(new Error("Browser speech recognition is not available."))
        return
      }

      const recognition = new Ctor()
      recognition.lang = "en-US"
      recognition.continuous = false
      recognition.interimResults = true
      recognition.maxAlternatives = 1

      let settled = false
      let lastInterim = ""

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let interim = ""
        let finalText = ""

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0]?.transcript?.trim() ?? ""
          if (!t) continue
          if (event.results[i].isFinal) finalText += `${finalText ? " " : ""}${t}`
          else interim += `${interim ? " " : ""}${t}`
        }

        if (interim && interim !== lastInterim) {
          lastInterim = interim
          options?.onPartialTranscript?.(interim)
        }

        if (finalText && !settled) {
          settled = true
          recognition.stop()
          resolve(finalText.trim())
        }
      }

      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        if (settled) return
        settled = true
        reject(new Error(event.error || "Speech recognition failed."))
      }

      recognition.onend = () => {
        if (!settled) {
          settled = true
          reject(new Error("Speech recognition ended without transcript."))
        }
      }

      recognition.start()
    })
  }

  try {
    return await transcribeWithLocalBackend()
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    if (message === "LOCAL_ASR_BACKEND_UNAVAILABLE" && supportsBrowserSpeechRecognition()) {
      return transcribeWithBrowserSpeechRecognition()
    }
    throw error
  }
}
