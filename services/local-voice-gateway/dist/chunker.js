"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.chunkAssistantTextForSpeech = chunkAssistantTextForSpeech;
const config_1 = require("./config");
function splitSentences(text) {
    return text
        .split(/(?<=[.!?])\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
}
function splitClauses(text) {
    return text
        .split(/(?<=[,;:])\s+|\s+\-\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
}
function normalizeChunk(chunk) {
    return chunk.replace(/\s+/g, " ").trim();
}
function chunkAssistantTextForSpeech(text, maxChunks = 3) {
    const cleaned = normalizeChunk(text);
    if (!cleaned)
        return [];
    const mode = (0, config_1.getGatewayConfig)().tts.chunkMode;
    const primary = mode === "clause" ? splitClauses(cleaned) : splitSentences(cleaned);
    const chunks = primary.length > 0 ? primary : splitSentences(cleaned);
    if (chunks.length <= maxChunks)
        return chunks;
    // Merge tail segments to avoid tiny awkward speech fragments.
    const merged = [];
    const headCount = Math.max(1, maxChunks - 1);
    for (let i = 0; i < chunks.length; i += 1) {
        if (i < headCount) {
            merged.push(chunks[i]);
            continue;
        }
        const rest = chunks.slice(i).join(" ").trim();
        if (rest)
            merged.push(rest);
        break;
    }
    return merged.filter(Boolean).slice(0, maxChunks);
}
