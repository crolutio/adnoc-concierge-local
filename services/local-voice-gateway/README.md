# Local Voice Gateway

Small local runtime gateway for the `document-search-agent` path.  
It owns session lifecycle, SSE runtime events, ASR/LLM/TTS provider calls, and tool orchestration.

## Run

1. Copy `.env.example` to `.env` and set providers/URLs.
2. Install deps in this folder.
3. Start the service:

```bash
npm run dev
```

Gateway runs on `http://localhost:8787` by default.

## Profiles

Set `LOCAL_GATEWAY_PROFILE` to preload sane provider defaults:

- `mock-dev` -> LLM `mock`, ASR `browser-fallback`, TTS `browser-fallback`
- `real-basic` -> LLM `openai-compatible`, ASR `nvidia-riva-http`, TTS `qwen-http`

For `real-basic`, contract defaults are also preloaded (and still overridable):

- LLM: `/chat/completions`, `Authorization`, `Bearer`
- ASR fields: `audio`, `language`, `model`
- TTS fields: `text`, `voice`, `format`, `sample_rate`

Explicit env vars still win when set.

## Provider setup patterns

### 1) Mock-only (fastest bring-up)

- `LOCAL_LLM_PROVIDER=mock`
- `LOCAL_ASR_PROVIDER=browser-fallback`
- `LOCAL_TTS_PROVIDER=browser-fallback`

### 2) OpenAI-compatible LLM + browser ASR/TTS fallback

- `LOCAL_LLM_PROVIDER=openai-compatible`
- Set `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`
- Keep:
  - `LOCAL_ASR_PROVIDER=browser-fallback`
  - `LOCAL_TTS_PROVIDER=browser-fallback`

### 3) NVIDIA Riva ASR + OpenAI-compatible LLM + Qwen TTS

- `LOCAL_ASR_PROVIDER=nvidia-riva-http`
- `LOCAL_LLM_PROVIDER=openai-compatible`
- `LOCAL_TTS_PROVIDER=qwen-http`
- Set base URLs and paths:
  - `LOCAL_ASR_BASE_URL`, `LOCAL_ASR_PATH`
  - `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`
  - `LOCAL_TTS_BASE_URL`, `LOCAL_TTS_PATH`

## Quick diagnostics sequence

1. `GET /capabilities`
2. `POST /test/llm`
3. `POST /test/asr` (send `audioBase64`, optional `mimeType`)
4. `POST /test/tts` (send optional `text`)
5. `POST /test/e2e-turn` with `{ "text": "Find the emergency shutdown procedure" }`
6. Open the page and run full session flow

### Example test payloads

`POST /test/llm`

```json
{ "prompt": "Find the emergency shutdown procedure" }
```

`POST /test/asr`

```json
{ "audioBase64": "<base64-audio>", "mimeType": "audio/webm" }
```

`POST /test/tts`

```json
{ "text": "This is a TTS smoke test." }
```

`POST /test/e2e-turn`

```json
{ "text": "Find the emergency shutdown procedure" }
```

Typical success indicators:
- `/test/llm`: returns decision + non-empty response preview
- `/test/asr`: returns mode `text` (or explicit fallback mode)
- `/test/tts`: `mode` is `audio-base64` or `browser-fallback` with text
- `/test/e2e-turn`: returns trace + chunk summary

Common failure hints:
- missing transcript in ASR response -> adjust `LOCAL_ASR_RESPONSE_TEXT_PATH`
- missing LLM text content -> adjust `LOCAL_LLM_RESPONSE_TEXT_PATH`
- TTS JSON without audio field match -> adjust `LOCAL_TTS_RESPONSE_AUDIO_PATH`

## Turn tracing

- `GET /session/:id/traces` returns all in-memory traces for a session.
- `GET /session/:id/traces/:turnId` returns one turn trace.

Each trace includes input mode, providers used, decision/tool usage, stage durations (ASR/decision/tool/response/chunking/TTS), and final status.

## First real-stack bring-up

1. Set `LOCAL_GATEWAY_PROFILE=real-basic`
2. Fill base URLs and model/voice values
3. Hit `GET /capabilities`
4. Hit `POST /test/llm`
5. Hit `POST /test/asr`
6. Hit `POST /test/tts`
7. Hit `POST /test/e2e-turn`
8. Then open the page

Practical fallback strategy:
- if ASR is unstable first, keep `LOCAL_ASR_PROVIDER=browser-fallback` temporarily
- if TTS is unstable first, keep `LOCAL_TTS_PROVIDER=browser-fallback` temporarily
- stabilize LLM path first, then ASR/TTS

## Contract overrides

Use env contract knobs when backend payload shape differs:

- LLM: chat path, auth header/scheme, optional response text path
- ASR: form field names, optional response text/partials paths
- TTS: request field names, optional response audio/mime paths

These overrides let you adapt per-machine endpoints without code edits.
