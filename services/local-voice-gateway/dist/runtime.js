"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decideNextAction = decideNextAction;
exports.generateAssistantText = generateAssistantText;
const config_1 = require("./config");
const openai_compatible_1 = require("./providers/llm/openai-compatible");
const DEFAULT_SYSTEM_PROMPT = "You are a helpful document-search assistant. Answer clearly and briefly, use only the provided tool results, and do not invent facts.";
const TOOL_ALLOWLIST = new Set(["search_documents"]);
function shouldUseToolHeuristic(message) {
    const q = message.toLowerCase().trim();
    if (!q)
        return false;
    const noTool = [/^hi\b/, /^hello\b/, /^hey\b/, /^thanks?\b/, /^ok\b/, /^great\b/, /^what can you do\??$/];
    if (noTool.some((re) => re.test(q)))
        return false;
    const tool = [/\bfind\b/, /\bsearch\b/, /\blook for\b/, /\bshow me\b/, /\bwhere does it mention\b/, /\bwhat does the document say\b/];
    return tool.some((re) => re.test(q));
}
function extractJsonObject(text) {
    const trimmed = text.trim();
    try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === "object" ? parsed : null;
    }
    catch {
        const start = trimmed.indexOf("{");
        const end = trimmed.lastIndexOf("}");
        if (start === -1 || end <= start)
            return null;
        try {
            const parsed = JSON.parse(trimmed.slice(start, end + 1));
            return parsed && typeof parsed === "object" ? parsed : null;
        }
        catch {
            return null;
        }
    }
}
function validateDecision(raw, latestUserMessage) {
    const action = typeof raw.action === "string" ? raw.action : "";
    if (action === "respond")
        return { action: "respond" };
    if (action !== "tool")
        return null;
    const toolName = typeof raw.toolName === "string" ? raw.toolName : "";
    if (!TOOL_ALLOWLIST.has(toolName))
        return null;
    const args = raw.args && typeof raw.args === "object" ? raw.args : {};
    const query = typeof args.query === "string" && args.query.trim() ? args.query.trim() : latestUserMessage.trim();
    if (!query)
        return null;
    return { action: "tool", toolName: "search_documents", args: { query } };
}
async function decideNextAction(input) {
    const cfg = (0, config_1.getGatewayConfig)();
    if (cfg.llm.provider === "mock") {
        (0, config_1.runtimeLog)("runtime", "decision provider: mock");
        return shouldUseToolHeuristic(input.latestUserMessage)
            ? { action: "tool", toolName: "search_documents", args: { query: input.latestUserMessage } }
            : { action: "respond" };
    }
    (0, config_1.runtimeLog)("runtime", "decision provider: openai-compatible");
    try {
        const completion = await (0, openai_compatible_1.openAiCompatibleChatCompletion)({
            temperature: 0,
            messages: [
                {
                    role: "system",
                    content: "Return JSON only. Allowed outputs are {\"action\":\"respond\"} or {\"action\":\"tool\",\"toolName\":\"search_documents\",\"args\":{\"query\":\"...\"}}.",
                },
                ...input.conversation.map((m) => ({ role: m.role, content: m.text })),
                { role: "user", content: `Latest user message: ${input.latestUserMessage}` },
            ],
        });
        if (!completion.content) {
            throw new Error("LLM response missing choices[0].message.content and no LOCAL_LLM_RESPONSE_TEXT_PATH override matched");
        }
        const parsed = extractJsonObject(completion.content);
        if (!parsed)
            throw new Error("invalid json");
        const decision = validateDecision(parsed, input.latestUserMessage);
        if (!decision)
            throw new Error("invalid decision");
        (0, config_1.runtimeLog)("runtime", "decision mode: openai-compatible", { action: decision.action });
        return decision;
    }
    catch (error) {
        (0, config_1.runtimeLog)("runtime", "decision fallback: mock-heuristic (llm failed)", {
            reason: error instanceof Error ? error.message : "unknown",
        });
        return shouldUseToolHeuristic(input.latestUserMessage)
            ? { action: "tool", toolName: "search_documents", args: { query: input.latestUserMessage } }
            : { action: "respond" };
    }
}
function buildToolGroundedMockResponse(input) {
    const rows = Array.isArray(input.toolResults?.results) ? input.toolResults.results : [];
    if (rows.length === 0)
        return "I could not find a matching section in the available tool results for your request.";
    const first = rows[0];
    const title = first?.title?.trim() || "the provided document";
    const snippet = first?.snippet?.trim() || "No snippet was available.";
    const extra = rows.length > 1 ? ` I also found ${rows.length - 1} additional related result(s).` : "";
    return `I found a relevant section in ${title}. ${snippet}${extra}`;
}
function buildDirectMockResponse(latestUserMessage) {
    const q = latestUserMessage.toLowerCase().trim();
    if (!q)
        return "How can I help with your document search?";
    if (q.includes("hi") || q.includes("hello") || q.includes("hey"))
        return "Hi. I can help you search the document and summarize relevant sections.";
    if (q.includes("thank"))
        return "You are welcome. Ask me to search for any section when ready.";
    if (q.includes("what can you do"))
        return "I can search the available document tool results and provide concise, grounded answers.";
    return "I can help with document search. Ask me to find or search for a topic.";
}
async function generateAssistantText(input) {
    const cfg = (0, config_1.getGatewayConfig)();
    const fallback = input.responseMode === "tool_grounded"
        ? buildToolGroundedMockResponse(input)
        : buildDirectMockResponse(input.latestUserMessage);
    if (cfg.llm.provider === "mock") {
        (0, config_1.runtimeLog)("runtime", "response provider: mock", { responseMode: input.responseMode });
        return fallback;
    }
    (0, config_1.runtimeLog)("runtime", "response provider: openai-compatible", { responseMode: input.responseMode });
    try {
        const completion = await (0, openai_compatible_1.openAiCompatibleChatCompletion)({
            temperature: 0.2,
            messages: [
                { role: "system", content: input.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT },
                ...input.conversation.map((m) => ({ role: m.role, content: m.text })),
                {
                    role: "user",
                    content: input.responseMode === "tool_grounded"
                        ? `Latest user request: ${input.latestUserMessage}\n\nTool results JSON:\n${JSON.stringify(input.toolResults ?? { results: [] })}`
                        : `Latest user request: ${input.latestUserMessage}\n\nRespond briefly and helpfully. If there are no tool results, do not invent any.`,
                },
            ],
        });
        const content = (completion.content ?? "").trim();
        if (!content) {
            (0, config_1.runtimeLog)("runtime", "response fallback: mock (empty llm content)");
            return fallback;
        }
        (0, config_1.runtimeLog)("runtime", "response mode: openai-compatible", { responseMode: input.responseMode });
        return content;
    }
    catch (error) {
        (0, config_1.runtimeLog)("runtime", "response fallback: mock (llm failed)", {
            reason: error instanceof Error ? error.message : "unknown",
            responseMode: input.responseMode,
        });
        return fallback;
    }
}
