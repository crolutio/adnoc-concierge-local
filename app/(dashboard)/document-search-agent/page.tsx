"use client"

import { useEffect, useRef, useState } from "react"
import { ExternalLink, FileText, Loader2, Mic, Sparkles } from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import type { ConversationMessage } from "@/lib/types"
import { gatewayFetch, gatewayUrl } from "@/lib/local-voice/gateway-client"

type LocalRuntimeEvent = {
  eventId?: string
  type?: string
  status?: "active" | "ended"
  state?: LocalSessionState
  message?: { id?: string; role?: "user" | "assistant"; text?: string }
  tool?: { name?: string; args?: Record<string, unknown> }
  result?: Record<string, unknown>
  speech?: {
    chunkId: string
    mode: "audio-base64" | "browser-fallback"
    text?: string
    audioBase64?: string
    mimeType?: string
  }
}

type LocalSessionState = "idle" | "listening" | "transcribing" | "thinking" | "speaking"

export default function DocumentSearchAgentPage() {
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [textInput, setTextInput] = useState("")
  const [localVoiceActive, setLocalVoiceActive] = useState(false)
  const [localCallId, setLocalCallId] = useState<string | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [sessionState, setSessionState] = useState<LocalSessionState>("idle")
  const [liveTranscript, setLiveTranscript] = useState("")

  const scrollRef = useRef<HTMLDivElement>(null)
  const seenEventIdsRef = useRef<Set<string>>(new Set())
  const assistantTextByIdRef = useRef<Map<string, string>>(new Map())
  const assistantMessageIndexByIdRef = useRef<Map<string, number>>(new Map())
  const localVoiceActiveRef = useRef(localVoiceActive)
  const localCallIdRef = useRef<string | null>(localCallId)
  const messagesRef = useRef(messages)
  const eventSourceRef = useRef<EventSource | null>(null)
  const synthRef = useRef<SpeechSynthesis | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const speechChunkQueueRef = useRef<
    Array<{
      chunkId: string
      mode: "audio-base64" | "browser-fallback"
      text?: string
      audioBase64?: string
      mimeType?: string
    }>
  >([])
  const speechLoopActiveRef = useRef(false)
  const playbackGenerationRef = useRef(0)
  const lastTranscriptPartialRef = useRef("")

  // PDF viewer: reference document to verify agent answers
  const PDF_PATH = "/adnoc-report.pdf"

  useEffect(() => {
    localVoiceActiveRef.current = localVoiceActive
  }, [localVoiceActive])

  useEffect(() => {
    localCallIdRef.current = localCallId
  }, [localCallId])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      synthRef.current = window.speechSynthesis
    }
  }, [])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages])

  useEffect(() => {
    if (!localCallId || !localVoiceActive) return

    const source = new EventSource(gatewayUrl(`/session/${encodeURIComponent(localCallId)}/stream`))
    eventSourceRef.current = source

    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as LocalRuntimeEvent
        ingestRuntimeEvent(payload)

        if (payload.status === "ended") {
          void stopLocalVoiceSession("remote")
        }
      } catch (err) {
        console.error("Failed to parse local voice stream event:", err)
      }
    }

    source.onerror = () => {
      if (localVoiceActiveRef.current) {
        console.warn("Local voice stream disconnected.")
      }
    }

    return () => {
      source.close()
      if (eventSourceRef.current === source) {
        eventSourceRef.current = null
      }
    }
  }, [localCallId, localVoiceActive])

  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
        eventSourceRef.current = null
      }
      stopAssistantPlayback()
      if (localVoiceActiveRef.current) {
        void stopLocalVoiceSession()
      }
    }
  }, [])

  function nowLabel() {
    return new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  }

  function appendSystemMessage(text: string) {
    const cleaned = text.trim()
    if (!cleaned) return
    setMessages((prev) => [...prev, { role: "system", text: cleaned, timestamp: nowLabel() }])
  }

  async function emitSessionSignal(params: {
    state?: LocalSessionState
    eventType?:
      | "assistant.speaking.started"
      | "assistant.speaking.completed"
      | "session.idle"
      | "user.transcript.partial"
      | "user.transcript.final"
      | "assistant.speech.chunk.played"
    text?: string
    chunkId?: string
  }) {
    if (!localCallIdRef.current) return
    await gatewayFetch(`/session/${encodeURIComponent(localCallIdRef.current)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...params,
      }),
    }).catch(() => {
      // Keep client flow resilient even if signal enqueue fails.
    })
  }

  function upsertAssistantMessage(messageId: string, text: string, replaceFullText = false) {
    const cleaned = text.trim()
    if (!cleaned) return

    const previous = assistantTextByIdRef.current.get(messageId) ?? ""
    const nextText = replaceFullText ? cleaned : previous ? `${previous} ${cleaned}` : cleaned
    assistantTextByIdRef.current.set(messageId, nextText)

    setMessages((prev) => {
      const next = [...prev]
      const existingIndex = assistantMessageIndexByIdRef.current.get(messageId)
      if (typeof existingIndex === "number" && next[existingIndex]) {
        next[existingIndex] = { ...next[existingIndex], text: nextText, timestamp: nowLabel() }
        return next
      }
      next.push({ role: "agent", text: nextText, timestamp: nowLabel() })
      assistantMessageIndexByIdRef.current.set(messageId, next.length - 1)
      return next
    })
  }

  function stopAssistantPlayback() {
    playbackGenerationRef.current += 1
    speechChunkQueueRef.current = []
    speechLoopActiveRef.current = false
    if (synthRef.current) {
      synthRef.current.cancel()
    }
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ""
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
  }

  function base64ToBlob(base64: string, mimeType: string) {
    const binary = window.atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new Blob([bytes], { type: mimeType })
  }

  async function playSpeechChunk(chunk: {
    mode: "audio-base64" | "browser-fallback"
    text?: string
    audioBase64?: string
    mimeType?: string
  }) {
    if (chunk.mode === "audio-base64" && chunk.audioBase64) {
      const blob = base64ToBlob(chunk.audioBase64, chunk.mimeType || "audio/mpeg")
      const url = URL.createObjectURL(blob)
      try {
        const audio = new Audio(url)
        audioRef.current = audio
        audioUrlRef.current = url
        await audio.play()
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve()
          audio.onerror = () => resolve()
        })
        return
      } finally {
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current)
          audioUrlRef.current = null
        }
      }
    }

    const cleaned = (chunk.text || "").trim()
    if (!cleaned) return
    await new Promise<void>((resolve) => {
      if (!synthRef.current || typeof window === "undefined") {
        resolve()
        return
      }
      const utterance = new SpeechSynthesisUtterance(cleaned)
      utterance.lang = "en-US"
      utterance.rate = 0.97
      utterance.pitch = 1
      utterance.volume = 1
      utterance.onend = () => resolve()
      utterance.onerror = () => resolve()
      synthRef.current.speak(utterance)
    })
  }

  async function startSpeechQueueLoop() {
    if (speechLoopActiveRef.current) return
    if (speechChunkQueueRef.current.length === 0) return
    if (!localVoiceActiveRef.current) return

    speechLoopActiveRef.current = true
    const generation = playbackGenerationRef.current

    try {
      while (
        speechLoopActiveRef.current &&
        generation === playbackGenerationRef.current &&
        speechChunkQueueRef.current.length > 0
      ) {
        const nextChunk = speechChunkQueueRef.current.shift()
        if (!nextChunk) continue
        try {
          await playSpeechChunk(nextChunk)
        } catch {
          // keep queue moving and acknowledge even if local playback fails
        }
        await emitSessionSignal({
          eventType: "assistant.speech.chunk.played",
          chunkId: nextChunk.chunkId,
        })
      }
    } finally {
      speechLoopActiveRef.current = false
    }
  }

  function queueAssistantSpeechChunk(chunk: {
    chunkId: string
    mode: "audio-base64" | "browser-fallback"
    text?: string
    audioBase64?: string
    mimeType?: string
  }) {
    speechChunkQueueRef.current.push(chunk)
    void startSpeechQueueLoop()
  }

  function handleAssistantCompleted(messageId: string, text: string) {
    upsertAssistantMessage(messageId, text, true)
  }

  function ingestRuntimeEvent(payload: LocalRuntimeEvent) {
    if (payload.eventId) {
      if (seenEventIdsRef.current.has(payload.eventId)) return
      seenEventIdsRef.current.add(payload.eventId)
    }

    if (payload.type === "session.state.changed" && payload.state) {
      setSessionState(payload.state)
      return
    }

    if (payload.type === "assistant.speaking.started") {
      setSessionState("speaking")
      return
    }

    if (payload.type === "assistant.speaking.completed" || payload.type === "session.idle") {
      setSessionState("idle")
      return
    }

    if (payload.type === "user.transcript.partial" && payload.message?.text) {
      setLiveTranscript(payload.message.text.trim())
      return
    }

    if (payload.type === "user.transcript.final" && payload.message?.text) {
      setLiveTranscript(payload.message.text.trim())
      return
    }

    if (payload.type === "user.message.received" && payload.message?.role === "user" && payload.message.text) {
      const text = payload.message.text.trim()
      if (!text) return
      setLiveTranscript("")
      lastTranscriptPartialRef.current = ""
      setMessages((prev) => {
        const alreadyExists = prev.some((m) => m.role === "customer" && m.text === text)
        if (alreadyExists) return prev
        return [...prev, { role: "customer", text, timestamp: nowLabel() }]
      })
      return
    }

    if (payload.type === "tool.call.started") {
      appendSystemMessage(`Tool call started: ${payload.tool?.name ?? "unknown_tool"}.`)
      return
    }

    if (payload.type === "tool.call.completed") {
      appendSystemMessage(`Tool call completed: ${payload.tool?.name ?? "unknown_tool"}.`)
      return
    }

    if (payload.type === "assistant.message.chunk" && payload.message?.id && payload.message.text) {
      upsertAssistantMessage(payload.message.id, payload.message.text, false)
      return
    }

    if (payload.type === "assistant.message.completed" && payload.message?.id && payload.message.text) {
      handleAssistantCompleted(payload.message.id, payload.message.text)
      return
    }

    if (payload.type === "assistant.speech.chunk.ready" && payload.speech?.chunkId) {
      queueAssistantSpeechChunk({
        chunkId: payload.speech.chunkId,
        mode: payload.speech.mode,
        text: payload.speech.text,
        audioBase64: payload.speech.audioBase64,
        mimeType: payload.speech.mimeType,
      })
    }
  }

  async function submitUserTurn(text: string) {
    const cleaned = text.trim()
    if (!cleaned) return
    if (!localVoiceActiveRef.current || !localCallIdRef.current) {
      appendSystemMessage("Start the local voice session before sending a message.")
      return
    }
    stopAssistantPlayback()
    setLiveTranscript("")
    lastTranscriptPartialRef.current = ""
    setSessionState("thinking")
    await emitSessionSignal({ state: "thinking" })

    const res = await gatewayFetch(`/session/${encodeURIComponent(localCallIdRef.current)}/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: cleaned,
        conversation: messagesRef.current.map((m) => ({
          role: m.role === "customer" ? "user" : m.role === "agent" ? "assistant" : "system",
          text: m.text,
        })),
      }),
    })

    if (!res.ok) {
      const errorText = await res.text()
      throw new Error(errorText || "Failed to submit local runtime message.")
    }
  }

  async function startLocalVoiceSession() {
    if (isStarting) return
    setIsStarting(true)
    try {
      const conversationHistory = messagesRef.current.map((m) => ({ role: m.role, text: m.text }))
      const res = await gatewayFetch("/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationHistory,
        }),
      })

      if (!res.ok) {
        const errText = await res.text()
        throw new Error(errText || "Failed to create local voice session")
      }

      const data = (await res.json()) as { callId?: string }
      if (!data.callId) throw new Error("Local voice response missing callId")

      seenEventIdsRef.current = new Set()
      assistantTextByIdRef.current = new Map()
      assistantMessageIndexByIdRef.current = new Map()
      setSessionState("idle")
      setLocalCallId(data.callId)
      setLocalVoiceActive(true)
    } finally {
      setIsStarting(false)
    }
  }

  async function stopLocalVoiceSession(source: "local" | "remote" = "local") {
    try {
      stopAssistantPlayback()
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
        eventSourceRef.current = null
      }
      if (source === "local" && localCallIdRef.current) {
        await gatewayFetch(`/session/${encodeURIComponent(localCallIdRef.current)}`, {
          method: "DELETE",
        })
      }
    } catch (err) {
      console.error("Failed to stop local voice session:", err)
    } finally {
      setSessionState("idle")
      setLiveTranscript("")
      lastTranscriptPartialRef.current = ""
      setLocalVoiceActive(false)
      setLocalCallId(null)
    }
  }

  async function toggleLocalVoice() {
    if (localVoiceActive) {
      await stopLocalVoiceSession()
      return
    }
    try {
      await startLocalVoiceSession()
    } catch (err) {
      console.error("Failed to start local voice session:", err)
      setMessages((prev) => [
        ...prev,
        {
          role: "system",
          text: "Could not start local document search voice session. Please try again.",
          timestamp: new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        },
      ])
    }
  }

  function addLocalUserMessage() {
    const text = textInput.trim()
    if (!text) return

    stopAssistantPlayback()
    void submitUserTurn(text).catch((err) => {
      const message = err instanceof Error ? err.message : "Failed to submit local runtime message."
      appendSystemMessage(message)
    })
    setTextInput("")
  }

  async function recordAudioSnippet(maxMs = 6000): Promise<{ base64: string; mimeType: string }> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.")
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm"
    const recorder = new MediaRecorder(stream, { mimeType })
    const chunks: BlobPart[] = []

    return new Promise((resolve, reject) => {
      let settled = false
      const timer = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop()
      }, maxMs)

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      recorder.onerror = () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        stream.getTracks().forEach((track) => track.stop())
        reject(new Error("Failed to record microphone audio."))
      }
      recorder.onstop = async () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        stream.getTracks().forEach((track) => track.stop())
        const blob = new Blob(chunks, { type: mimeType })
        if (!blob.size) {
          reject(new Error("No audio captured from microphone."))
          return
        }
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let binary = ""
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i])
        }
        resolve({ base64: window.btoa(binary), mimeType })
      }

      recorder.start()
      window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop()
      }, 1400)
    })
  }

  async function browserRecognizeOneShot(): Promise<string> {
    if (typeof window === "undefined") {
      throw new Error("Browser speech recognition is unavailable.")
    }

    const SpeechRecognitionCtor =
      (window as typeof window & { SpeechRecognition?: new () => any }).SpeechRecognition ||
      (window as typeof window & { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition

    if (!SpeechRecognitionCtor) {
      throw new Error("Speech recognition is not supported in this browser.")
    }

    return await new Promise<string>((resolve, reject) => {
      const recognition = new SpeechRecognitionCtor()
      recognition.lang = "en-US"
      recognition.interimResults = true
      recognition.continuous = false
      recognition.maxAlternatives = 1

      let finalTranscript = ""
      let completed = false
      const finish = (next: () => void) => {
        if (completed) return
        completed = true
        next()
      }

      recognition.onresult = (event: any) => {
        let interim = ""
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i]
          const value = result[0]?.transcript?.trim() || ""
          if (!value) continue
          if (result.isFinal) {
            finalTranscript = value
          } else {
            interim = value
          }
        }
        const partial = interim || finalTranscript
        if (partial && partial !== lastTranscriptPartialRef.current) {
          lastTranscriptPartialRef.current = partial
          setLiveTranscript(partial)
          void emitSessionSignal({ eventType: "user.transcript.partial", state: "listening", text: partial })
        }
      }

      recognition.onerror = (event: any) => {
        finish(() => reject(new Error(`Speech recognition failed: ${event.error}`)))
      }
      recognition.onend = () => {
        finish(() => {
          const cleaned = finalTranscript.trim()
          if (!cleaned) {
            reject(new Error("No speech transcript captured."))
            return
          }
          resolve(cleaned)
        })
      }

      recognition.start()
    })
  }

  async function captureVoiceInput() {
    if (sessionState !== "idle") return
    if (!localVoiceActiveRef.current || !localCallIdRef.current) {
      appendSystemMessage("Start the local voice session before capturing voice input.")
      return
    }

    let failed = false
    try {
      stopAssistantPlayback()
      setSessionState("listening")
      const capture = await recordAudioSnippet()
      const primary = await gatewayFetch(`/session/${encodeURIComponent(localCallIdRef.current)}/audio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: capture.base64,
          mimeType: capture.mimeType,
          conversation: messagesRef.current.map((m) => ({
            role: m.role === "customer" ? "user" : m.role === "agent" ? "assistant" : "system",
            text: m.text,
          })),
        }),
      })
      if (!primary.ok) {
        const text = await primary.text()
        throw new Error(text || "Gateway audio input failed.")
      }

      const payload = (await primary.json().catch(() => ({}))) as { mode?: string }
      if (payload.mode === "browser-fallback") {
        const transcript = await browserRecognizeOneShot()
        const fallback = await gatewayFetch(`/session/${encodeURIComponent(localCallIdRef.current)}/audio`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fallbackText: transcript,
            conversation: messagesRef.current.map((m) => ({
              role: m.role === "customer" ? "user" : m.role === "agent" ? "assistant" : "system",
              text: m.text,
            })),
          }),
        })
        if (!fallback.ok) {
          const text = await fallback.text()
          throw new Error(text || "Gateway fallback transcript failed.")
        }
      }
    } catch (err) {
      failed = true
      const message = err instanceof Error ? err.message : "Voice input failed."
      appendSystemMessage(message)
    } finally {
      if (failed) {
        await emitSessionSignal({ eventType: "session.idle", state: "idle" })
        setSessionState("idle")
      }
    }
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col gap-4 p-4 overflow-hidden">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Document Search Agent</h1>
          <p className="text-sm text-muted-foreground">
            Voice RAG demo for ADNOC document-grounded answers
          </p>
        </div>
      </div>

      <div className="flex flex-1 gap-4 min-h-0">
        {/* Left: Chat */}
      <Card className="flex flex-1 flex-col overflow-hidden min-w-0">
        <CardHeader className="flex-row items-center justify-between pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="h-4 w-4 text-primary" />
            Document Search Chat
          </CardTitle>
          <div className="flex items-center gap-2">
            {localVoiceActive && (
              <Badge variant="outline" className="border-emerald-500/50 text-emerald-400">
                Live
              </Badge>
            )}
          </div>
        </CardHeader>
        <Separator />

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
          {liveTranscript && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              Listening: {liveTranscript}
            </div>
          )}
          {messages.length === 0 && (
            <div className="flex h-full items-center justify-center">
              <div className="text-center space-y-3">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 ring-2 ring-primary/20">
                  <Mic className={cn("h-7 w-7 text-primary", localVoiceActive && "animate-pulse")} />
                </div>
                <div>
                  <p className="text-sm font-semibold">Document Search Agent is ready</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Start voice to stream transcript into this chat.
                  </p>
                </div>
              </div>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={cn("flex", msg.role === "customer" ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[80%] rounded-xl px-4 py-2.5",
                  msg.role === "customer"
                    ? "bg-primary text-primary-foreground rounded-br-sm"
                    : msg.role === "agent"
                    ? "bg-muted border border-border rounded-bl-sm"
                    : "bg-destructive/10 text-destructive border border-destructive/20"
                )}
              >
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
                    {msg.role === "customer" ? "You" : msg.role === "agent" ? "Document Agent" : "System"}
                  </span>
                  <span className="text-[10px] opacity-50">{msg.timestamp}</span>
                </div>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.text}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-border p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              addLocalUserMessage()
            }}
            className="flex gap-2"
          >
            <Input
              placeholder="Optional note in transcript..."
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              className="flex-1"
            />
            <Button type="submit" variant="outline" disabled={!textInput.trim()}>
              Add
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={() => {
                void captureVoiceInput()
              }}
              disabled={!localVoiceActive || sessionState !== "idle"}
              title="Capture one-shot voice input"
              className={cn(sessionState !== "idle" && "ring-2 ring-emerald-500/50")}
            >
              {sessionState === "idle" ? <Mic className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
            </Button>
            <Button
              type="button"
              size="icon"
              variant={localVoiceActive ? "default" : "outline"}
              onClick={toggleLocalVoice}
              disabled={isStarting || (sessionState !== "idle" && !localVoiceActive)}
              title="Start or stop local Document Search voice session"
              className={cn(localVoiceActive && "ring-2 ring-emerald-500/50")}
            >
              <Mic className="h-4 w-4" />
            </Button>
          </form>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {localVoiceActive
              ? `Local document-search session is live (${sessionState}).`
              : "Click the mic to start the local document-search voice session."}
          </p>
        </div>
      </Card>

        {/* Right: PDF viewer */}
        <Card className="flex flex-1 flex-col overflow-hidden min-w-0 w-full max-w-[50%]">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3 shrink-0">
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileText className="h-4 w-4 text-primary" />
              Reference document
            </CardTitle>
            <a
              href={PDF_PATH}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-foreground"
              title="Open PDF in new tab"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          </CardHeader>
          <Separator />
          <CardContent className="flex-1 min-h-0 p-0 flex flex-col relative">
            <object
              data={PDF_PATH}
              type="application/pdf"
              title="ADNOC Report"
              className="w-full flex-1 min-h-[60vh] border-0 rounded-b-lg bg-muted/30"
            >
              <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground min-h-[40vh]">
                <p>PDF cannot be displayed in this browser.</p>
                <a
                  href={PDF_PATH}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline hover:no-underline"
                >
                  Open PDF in new tab
                </a>
              </div>
            </object>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
