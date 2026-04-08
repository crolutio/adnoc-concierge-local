"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.transcribeAudioBase64 = transcribeAudioBase64;
const config_1 = require("./config");
const http_generic_1 = require("./providers/asr/http-generic");
const nvidia_riva_http_1 = require("./providers/asr/nvidia-riva-http");
async function transcribeAudioBase64(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const { maxAudioBytes, allowedMimePrefixes, provider } = cfg.asr;
    if (provider === "browser-fallback") {
        (0, config_1.runtimeLog)("asr", "provider: browser-fallback");
        return { mode: "browser-fallback" };
    }
    (0, config_1.runtimeLog)("asr", "provider selected", { provider });
    const raw = params.audioBase64.trim();
    if (!raw)
        throw new Error("Missing audio payload");
    const mimeType = (params.mimeType?.trim() || "audio/webm").toLowerCase();
    if (!allowedMimePrefixes.some((prefix) => mimeType.startsWith(prefix))) {
        throw new Error("Unsupported audio content type");
    }
    const buffer = Buffer.from(raw, "base64");
    if (!buffer.length)
        throw new Error("Invalid audio payload");
    if (buffer.length > maxAudioBytes)
        throw new Error("Audio payload too large");
    try {
        const normalized = provider === "nvidia-riva-http"
            ? await (0, nvidia_riva_http_1.nvidiaRivaHttpAsr)({ audioBase64: raw, mimeType })
            : await (0, http_generic_1.httpGenericAsr)({ audioBase64: raw, mimeType });
        (0, config_1.runtimeLog)("asr", "backend transcript received", {
            provider,
            textLength: normalized.text.length,
            partialCount: normalized.partials?.length ?? 0,
        });
        return { mode: "text", text: normalized.text, partials: normalized.partials };
    }
    catch (error) {
        (0, config_1.runtimeLog)("asr", "provider failed, falling back to browser", {
            provider,
            reason: error instanceof Error ? error.message : "unknown",
        });
        return { mode: "browser-fallback" };
    }
}
