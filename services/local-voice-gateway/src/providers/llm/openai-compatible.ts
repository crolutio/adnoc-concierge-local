import { getGatewayConfig, runtimeLog } from "../../config"
import { fetchWithTimeout, readJsonPath, tryReadJson } from "../../http-client"

export async function openAiCompatibleChatCompletion(params: {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>
  temperature: number
}): Promise<{ content: string | null; status: number }> {
  const cfg = getGatewayConfig()
  const { baseUrl, apiKey, model, contract } = cfg.llm
  if (!baseUrl || !model) {
    return { content: null, status: 0 }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }
  if (apiKey) {
    const scheme = contract.authScheme.trim()
    headers[contract.authHeader] = scheme ? `${scheme} ${apiKey}` : apiKey
  }

  const res = await fetchWithTimeout(
    `${baseUrl.replace(/\/+$/, "")}${contract.chatPath.startsWith("/") ? contract.chatPath : `/${contract.chatPath}`}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: params.temperature,
        messages: params.messages,
      }),
      cache: "no-store",
    },
    cfg.runtime.llmTimeoutMs
  )
  runtimeLog("llm", "openai-compatible request", {
    path: contract.chatPath,
    model,
    authHeader: contract.authHeader,
    hasOverrideResponsePath: Boolean(contract.responseTextPath),
  })

  if (!res.ok) {
    runtimeLog("llm", "openai-compatible non-200 response", { status: res.status, path: contract.chatPath })
    return { content: null, status: res.status }
  }
  const data = await tryReadJson(res)
  if (contract.responseTextPath) {
    const overridden = readJsonPath(data, contract.responseTextPath)
    const text = typeof overridden === "string" ? overridden.trim() : ""
    if (text) {
      runtimeLog("llm", "response text extracted via override path", { path: contract.responseTextPath })
      return { content: text, status: res.status }
    }
    runtimeLog("llm", "override response path did not match text", { path: contract.responseTextPath })
  }
  const choice = Array.isArray(data.choices) ? (data.choices[0] as Record<string, unknown>) : {}
  const msg = choice.message && typeof choice.message === "object" ? (choice.message as Record<string, unknown>) : {}
  const content = typeof msg.content === "string" ? msg.content.trim() : ""
  if (content) {
    runtimeLog("llm", "response text extracted via default path", { path: "choices.0.message.content" })
    return { content: content || null, status: res.status }
  }
  runtimeLog("llm", "missing response text in provider payload", {
    fallbackPathsTried: ["choices.0.message.content"],
    overridePath: contract.responseTextPath || null,
  })
  return { content: content || null, status: res.status }
}
