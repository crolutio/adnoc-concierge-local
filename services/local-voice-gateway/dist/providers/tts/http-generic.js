"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.httpGenericTts = httpGenericTts;
const config_1 = require("../../config");
const http_client_1 = require("../../http-client");
async function httpGenericTts(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const { baseUrl, apiKey, path, voice } = cfg.tts;
    if (!baseUrl)
        throw new Error("TTS provider is configured but LOCAL_TTS_BASE_URL is missing");
    const ttsUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
    const upstream = await (0, http_client_1.fetchWithTimeout)(ttsUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
            text: params.text,
            voice: voice || undefined,
        }),
        cache: "no-store",
    }, cfg.runtime.ttsTimeoutMs);
    if (!upstream.ok)
        throw new Error(`TTS backend failed (${upstream.status})`);
    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    if (!contentType.toLowerCase().startsWith("audio/")) {
        throw new Error(`TTS backend returned non-audio content-type: ${contentType}`);
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    return { audioBase64: bytes.toString("base64"), mimeType: contentType };
}
