import { getGatewayConfig, type TtsChunkMode } from "./config"

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function splitClauses(text: string): string[] {
  return text
    .split(/(?<=[,;:])\s+|\s+\-\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function normalizeChunk(chunk: string): string {
  return chunk.replace(/\s+/g, " ").trim()
}

export function chunkAssistantTextForSpeech(text: string, maxChunks = 3): string[] {
  const cleaned = normalizeChunk(text)
  if (!cleaned) return []
  const mode: TtsChunkMode = getGatewayConfig().tts.chunkMode
  const primary = mode === "clause" ? splitClauses(cleaned) : splitSentences(cleaned)
  const chunks = primary.length > 0 ? primary : splitSentences(cleaned)
  if (chunks.length <= maxChunks) return chunks

  // Merge tail segments to avoid tiny awkward speech fragments.
  const merged: string[] = []
  const headCount = Math.max(1, maxChunks - 1)
  for (let i = 0; i < chunks.length; i += 1) {
    if (i < headCount) {
      merged.push(chunks[i])
      continue
    }
    const rest = chunks.slice(i).join(" ").trim()
    if (rest) merged.push(rest)
    break
  }
  return merged.filter(Boolean).slice(0, maxChunks)
}
