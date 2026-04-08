const DEFAULT_GATEWAY_BASE_URL = "http://localhost:8787"

function getGatewayBaseUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_LOCAL_VOICE_GATEWAY_URL ?? "").trim()
  return configured || DEFAULT_GATEWAY_BASE_URL
}

function joinUrl(base: string, path: string): string {
  const cleanBase = base.replace(/\/+$/, "")
  const cleanPath = path.startsWith("/") ? path : `/${path}`
  return `${cleanBase}${cleanPath}`
}

export function gatewayUrl(path: string): string {
  return joinUrl(getGatewayBaseUrl(), path)
}

export async function gatewayFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(gatewayUrl(path), init)
}
