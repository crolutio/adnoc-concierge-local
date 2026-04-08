"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchWithTimeout = fetchWithTimeout;
exports.tryReadJson = tryReadJson;
exports.readJsonPath = readJsonPath;
async function fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    }
    finally {
        clearTimeout(timer);
    }
}
async function tryReadJson(response) {
    try {
        const payload = await response.json();
        return payload && typeof payload === "object" ? payload : {};
    }
    catch {
        return {};
    }
}
function readJsonPath(payload, path) {
    const rawPath = path.trim();
    if (!rawPath)
        return undefined;
    const segments = rawPath.split(".").map((part) => part.trim()).filter(Boolean);
    let cursor = payload;
    for (const segment of segments) {
        if (Array.isArray(cursor)) {
            const index = Number(segment);
            if (!Number.isInteger(index) || index < 0 || index >= cursor.length)
                return undefined;
            cursor = cursor[index];
            continue;
        }
        if (!cursor || typeof cursor !== "object")
            return undefined;
        cursor = cursor[segment];
    }
    return cursor;
}
