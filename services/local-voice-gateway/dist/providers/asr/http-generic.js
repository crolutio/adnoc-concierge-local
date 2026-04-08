"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.httpGenericAsr = httpGenericAsr;
const config_1 = require("../../config");
const http_client_1 = require("../../http-client");
function normalizeAsrText(payload) {
    const maybePartials = Array.isArray(payload.partials)
        ? payload.partials.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
        : undefined;
    if (typeof payload.text === "string" && payload.text.trim()) {
        return { text: payload.text.trim(), partials: maybePartials };
    }
    if (typeof payload.transcript === "string" && payload.transcript.trim()) {
        return { text: payload.transcript.trim(), partials: maybePartials };
    }
    if (typeof payload.result === "string" && payload.result.trim()) {
        return { text: payload.result.trim(), partials: maybePartials };
    }
    return { text: "", partials: maybePartials };
}
async function httpGenericAsr(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const { baseUrl, apiKey, path } = cfg.asr;
    if (!baseUrl)
        throw new Error("ASR provider is configured but LOCAL_ASR_BASE_URL is missing");
    const buffer = Buffer.from(params.audioBase64, "base64");
    const form = new FormData();
    form.append("audio", new Blob([buffer], { type: params.mimeType }), "utterance.webm");
    const asrUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
    const upstream = await (0, http_client_1.fetchWithTimeout)(asrUrl, {
        method: "POST",
        headers: {
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: form,
        cache: "no-store",
    }, cfg.runtime.asrTimeoutMs);
    if (!upstream.ok)
        throw new Error(`ASR backend failed (${upstream.status})`);
    const payload = await (0, http_client_1.tryReadJson)(upstream);
    const normalized = normalizeAsrText(payload);
    if (!normalized.text)
        throw new Error("No transcript returned");
    return normalized;
}
