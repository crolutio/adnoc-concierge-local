export type TurnStage = "asr" | "decision" | "toolCall" | "responseGeneration" | "chunking" | "ttsSynthesis"
export type TurnStatus = "success" | "fallback-used" | "failed"
export type TurnInputMode = "text" | "audio"

export type TurnTrace = {
  turnId: string
  sessionId: string
  inputMode: TurnInputMode
  asrProviderUsed: string
  llmProviderUsed: string
  ttsProviderUsed: string
  decision: "respond" | "tool" | "unknown"
  toolName?: string
  durationsMs: Partial<Record<TurnStage, number>>
  fallbackUsed: boolean
  status: TurnStatus
  errorSummary?: string
  startedAt: number
  completedAt?: number
}

const tracesBySession = new Map<string, TurnTrace[]>()

export function startTurnTrace(input: {
  turnId: string
  sessionId: string
  inputMode: TurnInputMode
  asrProviderUsed: string
  llmProviderUsed: string
  ttsProviderUsed: string
}): TurnTrace {
  const trace: TurnTrace = {
    turnId: input.turnId,
    sessionId: input.sessionId,
    inputMode: input.inputMode,
    asrProviderUsed: input.asrProviderUsed,
    llmProviderUsed: input.llmProviderUsed,
    ttsProviderUsed: input.ttsProviderUsed,
    decision: "unknown",
    durationsMs: {},
    fallbackUsed: false,
    status: "success",
    startedAt: Date.now(),
  }
  const existing = tracesBySession.get(input.sessionId) ?? []
  existing.push(trace)
  tracesBySession.set(input.sessionId, existing.slice(-100))
  return trace
}

function getMutableTrace(sessionId: string, turnId: string): TurnTrace | null {
  const list = tracesBySession.get(sessionId)
  if (!list) return null
  const row = list.find((item) => item.turnId === turnId)
  return row ?? null
}

export function recordTurnStageDuration(sessionId: string, turnId: string, stage: TurnStage, durationMs: number) {
  const trace = getMutableTrace(sessionId, turnId)
  if (!trace) return
  trace.durationsMs[stage] = Math.max(0, Math.round(durationMs))
}

export function recordTurnDecision(
  sessionId: string,
  turnId: string,
  decision: "respond" | "tool",
  toolName?: string
) {
  const trace = getMutableTrace(sessionId, turnId)
  if (!trace) return
  trace.decision = decision
  trace.toolName = toolName
}

export function recordTurnFallback(sessionId: string, turnId: string) {
  const trace = getMutableTrace(sessionId, turnId)
  if (!trace) return
  trace.fallbackUsed = true
}

export function completeTurnTrace(
  sessionId: string,
  turnId: string,
  status: TurnStatus,
  errorSummary?: string
) {
  const trace = getMutableTrace(sessionId, turnId)
  if (!trace) return
  trace.status = status
  trace.completedAt = Date.now()
  trace.errorSummary = errorSummary?.trim() || undefined
}

export function listSessionTraces(sessionId: string): TurnTrace[] {
  return [...(tracesBySession.get(sessionId) ?? [])]
}

export function getSessionTrace(sessionId: string, turnId: string): TurnTrace | null {
  return listSessionTraces(sessionId).find((item) => item.turnId === turnId) ?? null
}

export function clearSessionTraces(sessionId: string) {
  tracesBySession.delete(sessionId)
}
