export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function tryReadJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload = await response.json()
    return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function readJsonPath(payload: unknown, path: string): unknown {
  const rawPath = path.trim()
  if (!rawPath) return undefined
  const segments = rawPath.split(".").map((part) => part.trim()).filter(Boolean)
  let cursor: unknown = payload
  for (const segment of segments) {
    if (Array.isArray(cursor)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= cursor.length) return undefined
      cursor = cursor[index]
      continue
    }
    if (!cursor || typeof cursor !== "object") return undefined
    cursor = (cursor as Record<string, unknown>)[segment]
  }
  return cursor
}
