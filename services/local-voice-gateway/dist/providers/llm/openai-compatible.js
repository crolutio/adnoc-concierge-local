"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.openAiCompatibleChatCompletion = openAiCompatibleChatCompletion;
const config_1 = require("../../config");
const http_client_1 = require("../../http-client");
async function openAiCompatibleChatCompletion(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const { baseUrl, apiKey, model, contract } = cfg.llm;
    if (!baseUrl || !model) {
        return { content: null, status: 0 };
    }
    const headers = {
        "Content-Type": "application/json",
    };
    if (apiKey) {
        const scheme = contract.authScheme.trim();
        headers[contract.authHeader] = scheme ? `${scheme} ${apiKey}` : apiKey;
    }
    const res = await (0, http_client_1.fetchWithTimeout)(`${baseUrl.replace(/\/+$/, "")}${contract.chatPath.startsWith("/") ? contract.chatPath : `/${contract.chatPath}`}`, {
        method: "POST",
        headers,
        body: JSON.stringify({
            model,
            temperature: params.temperature,
            messages: params.messages,
        }),
        cache: "no-store",
    }, cfg.runtime.llmTimeoutMs);
    (0, config_1.runtimeLog)("llm", "openai-compatible request", {
        path: contract.chatPath,
        model,
        authHeader: contract.authHeader,
        hasOverrideResponsePath: Boolean(contract.responseTextPath),
    });
    if (!res.ok) {
        (0, config_1.runtimeLog)("llm", "openai-compatible non-200 response", { status: res.status, path: contract.chatPath });
        return { content: null, status: res.status };
    }
    const data = await (0, http_client_1.tryReadJson)(res);
    if (contract.responseTextPath) {
        const overridden = (0, http_client_1.readJsonPath)(data, contract.responseTextPath);
        const text = typeof overridden === "string" ? overridden.trim() : "";
        if (text) {
            (0, config_1.runtimeLog)("llm", "response text extracted via override path", { path: contract.responseTextPath });
            return { content: text, status: res.status };
        }
        (0, config_1.runtimeLog)("llm", "override response path did not match text", { path: contract.responseTextPath });
    }
    const choice = Array.isArray(data.choices) ? data.choices[0] : {};
    const msg = choice.message && typeof choice.message === "object" ? choice.message : {};
    const content = typeof msg.content === "string" ? msg.content.trim() : "";
    if (content) {
        (0, config_1.runtimeLog)("llm", "response text extracted via default path", { path: "choices.0.message.content" });
        return { content: content || null, status: res.status };
    }
    (0, config_1.runtimeLog)("llm", "missing response text in provider payload", {
        fallbackPathsTried: ["choices.0.message.content"],
        overridePath: contract.responseTextPath || null,
    });
    return { content: content || null, status: res.status };
}
