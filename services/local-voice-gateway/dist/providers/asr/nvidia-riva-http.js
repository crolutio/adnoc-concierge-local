"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.nvidiaRivaHttpAsr = nvidiaRivaHttpAsr;
const config_1 = require("../../config");
const http_client_1 = require("../../http-client");
function firstString(value) {
    return typeof value === "string" ? value.trim() : "";
}
function pickTranscript(payload) {
    const directCandidates = [payload.text, payload.transcript, payload.result];
    for (const candidate of directCandidates) {
        const text = firstString(candidate);
        if (text)
            return { text };
    }
    const alternativesPath = payload.results;
    if (Array.isArray(alternativesPath) && alternativesPath.length > 0) {
        const first = alternativesPath[0];
        if (first && typeof first === "object") {
            const alt = first.alternatives;
            if (Array.isArray(alt) && alt.length > 0) {
                const transcript = firstString(alt[0]?.transcript);
                if (transcript)
                    return { text: transcript };
            }
        }
    }
    const hypotheses = payload.hypotheses;
    if (Array.isArray(hypotheses) && hypotheses.length > 0) {
        const transcript = firstString(hypotheses[0]?.transcript);
        if (transcript)
            return { text: transcript };
    }
    const partials = Array.isArray(payload.partials)
        ? payload.partials.map((item) => firstString(item)).filter(Boolean)
        : undefined;
    if (partials && partials.length > 0) {
        return { text: partials[partials.length - 1], partials };
    }
    return { text: "" };
}
async function nvidiaRivaHttpAsr(params) {
    const cfg = (0, config_1.getGatewayConfig)();
    const { baseUrl, apiKey, path, language, model, contract } = cfg.asr;
    if (!baseUrl || !path) {
        throw new Error("Riva ASR provider missing LOCAL_ASR_BASE_URL or LOCAL_ASR_PATH");
    }
    const buffer = Buffer.from(params.audioBase64, "base64");
    (0, config_1.runtimeLog)("asr", "nvidia-riva-http request", {
        path,
        mimeType: params.mimeType,
        bytes: buffer.length,
        audioField: contract.audioField,
        languageField: contract.languageField,
        modelField: contract.modelField,
        hasOverrideTextPath: Boolean(contract.responseTextPath),
        hasOverridePartialsPath: Boolean(contract.responsePartialsPath),
    });
    const form = new FormData();
    form.append(contract.audioField, new Blob([buffer], { type: params.mimeType }), "utterance.webm");
    if (language)
        form.append(contract.languageField, language);
    if (model)
        form.append(contract.modelField, model);
    const asrUrl = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
    const upstream = await (0, http_client_1.fetchWithTimeout)(asrUrl, {
        method: "POST",
        headers: {
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: form,
        cache: "no-store",
    }, cfg.runtime.asrTimeoutMs);
    if (!upstream.ok) {
        throw new Error(`Riva ASR backend failed (${upstream.status})`);
    }
    const payload = await (0, http_client_1.tryReadJson)(upstream);
    if (contract.responseTextPath) {
        const textOverride = (0, http_client_1.readJsonPath)(payload, contract.responseTextPath);
        const text = firstString(textOverride);
        const partialsOverride = contract.responsePartialsPath
            ? (0, http_client_1.readJsonPath)(payload, contract.responsePartialsPath)
            : undefined;
        const partials = Array.isArray(partialsOverride)
            ? partialsOverride.map((item) => firstString(item)).filter(Boolean)
            : undefined;
        if (text) {
            (0, config_1.runtimeLog)("asr", "transcript extracted via override path", { path: contract.responseTextPath });
            return { text, partials };
        }
        (0, config_1.runtimeLog)("asr", "override transcript path did not match", { path: contract.responseTextPath });
    }
    const normalized = pickTranscript(payload);
    if (!normalized.text) {
        throw new Error("missing transcript in ASR response; set LOCAL_ASR_RESPONSE_TEXT_PATH if your Riva payload uses a custom field");
    }
    (0, config_1.runtimeLog)("asr", "transcript extracted via default candidate paths", {
        paths: ["text", "transcript", "result", "results.0.alternatives.0.transcript", "hypotheses.0.transcript"],
    });
    return normalized;
}
