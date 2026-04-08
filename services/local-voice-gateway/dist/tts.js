"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.synthesizeSpeechChunk = synthesizeSpeechChunk;
const config_1 = require("./config");
const http_generic_1 = require("./providers/tts/http-generic");
const qwen_http_1 = require("./providers/tts/qwen-http");
async function synthesizeSpeechChunk(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const cleaned = params.text.replace(/\s+/g, " ").trim();
    if (!cleaned) {
        return { chunkId: params.chunkId, mode: "browser-fallback", text: "" };
    }
    if (cleaned.length > cfg.tts.maxTextLength) {
        const truncated = cleaned.slice(0, cfg.tts.maxTextLength).trim();
        (0, config_1.runtimeLog)("tts", "text truncated for synthesis", { chunkId: params.chunkId, originalLength: cleaned.length });
        return { chunkId: params.chunkId, mode: "browser-fallback", text: truncated };
    }
    if (cfg.tts.provider === "browser-fallback") {
        (0, config_1.runtimeLog)("tts", "provider: browser-fallback", { chunkId: params.chunkId });
        return { chunkId: params.chunkId, mode: "browser-fallback", text: cleaned };
    }
    (0, config_1.runtimeLog)("tts", "provider selected", { chunkId: params.chunkId, provider: cfg.tts.provider });
    try {
        const payload = cfg.tts.provider === "qwen-http"
            ? await (0, qwen_http_1.qwenHttpTts)({ text: cleaned })
            : await (0, http_generic_1.httpGenericTts)({ text: cleaned });
        (0, config_1.runtimeLog)("tts", "backend audio synthesized", {
            chunkId: params.chunkId,
            provider: cfg.tts.provider,
            base64Length: payload.audioBase64.length,
            contentType: payload.mimeType,
        });
        return {
            chunkId: params.chunkId,
            mode: "audio-base64",
            audioBase64: payload.audioBase64,
            mimeType: payload.mimeType,
        };
    }
    catch (error) {
        (0, config_1.runtimeLog)("tts", "fallback mode: browser (tts failed)", {
            chunkId: params.chunkId,
            reason: error instanceof Error ? error.message : "unknown",
        });
        return { chunkId: params.chunkId, mode: "browser-fallback", text: cleaned };
    }
}
