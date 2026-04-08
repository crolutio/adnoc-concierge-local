const DEFAULT_SYSTEM_PROMPT =
  "You are a helpful document-search assistant. Answer clearly and briefly, use only the provided tool results, and do not invent facts."

type RuntimeConversationMessage = {
  role: "system" | "user" | "assistant"
  text: string
}

type ToolResultRow = {
  id?: string
  title?: string
  snippet?: string
}

type RuntimeInput = {
  systemPrompt?: string
  conversation: RuntimeConversationMessage[]
  latestUserMessage: string
  toolResults?: {
    results?: ToolResultRow[]
  }
  responseMode: "direct" | "tool_grounded"
}

type RuntimeDecision =
  | { action: "respond" }
  | { action: "tool"; toolName: "search_documents"; args: { query: string } }

type DecisionInput = {
  systemPrompt?: string
  conversation: RuntimeConversationMessage[]
  latestUserMessage: string
}

const TOOL_ALLOWLIST = new Set(["search_documents"])

function buildToolGroundedMockResponse(input: RuntimeInput): string {
  const rows = Array.isArray(input.toolResults?.results) ? input.toolResults.results : []
  if (rows.length === 0) {
    return "I could not find a matching section in the available tool results for your request."
  }

  const first = rows[0]
  const title = first?.title?.trim() || "the provided document"
  const snippet = first?.snippet?.trim() || "No snippet was available."
  const extra = rows.length > 1 ? ` I also found ${rows.length - 1} additional related result(s).` : ""

  return `I found a relevant section in ${title}. ${snippet}${extra}`
}

function buildDirectMockResponse(latestUserMessage: string): string {
  const q = latestUserMessage.toLowerCase().trim()
  if (!q) return "How can I help with your document search?"
  if (q.includes("hi") || q.includes("hello") || q.includes("hey")) {
    return "Hi. I can help you search the document and summarize relevant sections."
  }
  if (q.includes("thank")) {
    return "You are welcome. Ask me to search for any section when ready."
  }
  if (q.includes("what can you do")) {
    return "I can search the available document tool results and provide concise, grounded answers."
  }
  return "I can help with document search. Ask me to find or search for a topic."
}

function getRuntimeConfig() {
  const baseUrl = (process.env.LOCAL_LLM_BASE_URL ?? "").trim()
  const model = (process.env.LOCAL_LLM_MODEL ?? "").trim()
  const apiKey = (process.env.LOCAL_LLM_API_KEY ?? "").trim()
  return { baseUrl, model, apiKey }
}

function shouldUseToolHeuristic(latestUserMessage: string): boolean {
  const q = latestUserMessage.toLowerCase().trim()
  if (!q) return false

  const noToolPatterns = [
    /^hi\b/,
    /^hello\b/,
    /^hey\b/,
    /^thanks?\b/,
    /^ok\b/,
    /^great\b/,
    /^what can you do\??$/,
  ]
  if (noToolPatterns.some((re) => re.test(q))) return false

  const toolPatterns = [
    /\bfind\b/,
    /\bsearch\b/,
    /\blook for\b/,
    /\bshow me\b/,
    /\bwhere does it mention\b/,
    /\bwhat does the document say\b/,
  ]
  return toolPatterns.some((re) => re.test(q))
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  try {
    const parsed = JSON.parse(trimmed) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null
  } catch {
    const start = trimmed.indexOf("{")
    const end = trimmed.lastIndexOf("}")
    if (start === -1 || end <= start) return null
    const candidate = trimmed.slice(start, end + 1)
    try {
      const parsed = JSON.parse(candidate) as unknown
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
}

function validateDecision(raw: Record<string, unknown>, latestUserMessage: string): RuntimeDecision | null {
  const action = typeof raw.action === "string" ? raw.action : ""
  if (action === "respond") return { action: "respond" }
  if (action !== "tool") return null

  const toolName = typeof raw.toolName === "string" ? raw.toolName : ""
  if (!TOOL_ALLOWLIST.has(toolName)) return null

  const args = raw.args && typeof raw.args === "object" ? (raw.args as Record<string, unknown>) : {}
  const query =
    typeof args.query === "string" && args.query.trim() ? args.query.trim() : latestUserMessage.trim()
  if (!query) return null

  return {
    action: "tool",
    toolName: "search_documents",
    args: { query },
  }
}

export async function decideNextAction(input: DecisionInput): Promise<RuntimeDecision> {
  const { baseUrl, model, apiKey } = getRuntimeConfig()

  if (!baseUrl || !model) {
    return shouldUseToolHeuristic(input.latestUserMessage)
      ? { action: "tool", toolName: "search_documents", args: { query: input.latestUserMessage } }
      : { action: "respond" }
  }

  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "Return JSON only. Decide whether to respond directly or call a tool. Allowed actions: {\"action\":\"respond\"} or {\"action\":\"tool\",\"toolName\":\"search_documents\",\"args\":{\"query\":\"...\"}}. Never output other tools.",
          },
          ...input.conversation.map((m) => ({ role: m.role, content: m.text })),
          {
            role: "user",
            content: `Latest user message: ${input.latestUserMessage}`,
          },
        ],
      }),
      cache: "no-store",
    })

    if (!res.ok) throw new Error("Local decision endpoint error")
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = data.choices?.[0]?.message?.content ?? ""
    const parsed = extractJsonObject(content)
    if (!parsed) throw new Error("Invalid JSON decision")
    const validated = validateDecision(parsed, input.latestUserMessage)
    if (!validated) throw new Error("Invalid decision payload")
    return validated
  } catch {
    return shouldUseToolHeuristic(input.latestUserMessage)
      ? { action: "tool", toolName: "search_documents", args: { query: input.latestUserMessage } }
      : { action: "respond" }
  }
}

export async function generateAssistantText(input: RuntimeInput): Promise<string> {
  const { baseUrl, model, apiKey } = getRuntimeConfig()
  const fallback =
    input.responseMode === "tool_grounded"
      ? buildToolGroundedMockResponse(input)
      : buildDirectMockResponse(input.latestUserMessage)

  // Mock mode by default unless endpoint + model are configured.
  if (!baseUrl || !model) {
    return fallback
  }

  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content: input.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT,
          },
          ...input.conversation.map((m) => ({ role: m.role, content: m.text })),
          {
            role: "user",
            content:
              input.responseMode === "tool_grounded"
                ? `Latest user request: ${input.latestUserMessage}\n\nTool results JSON:\n${JSON.stringify(input.toolResults ?? { results: [] })}`
                : `Latest user request: ${input.latestUserMessage}\n\nRespond briefly and helpfully. If there are no tool results, do not invent any.`,
          },
        ],
      }),
      cache: "no-store",
    })

    if (!res.ok) return fallback
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = data.choices?.[0]?.message?.content?.trim()
    return text || fallback
  } catch {
    return fallback
  }
}
