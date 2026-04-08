import { NextResponse } from "next/server"

export const runtime = "nodejs"

export interface LocalDocumentSearchResult {
  id: string
  title: string
  snippet: string
}

function buildDeterministicResults(query: string): LocalDocumentSearchResult[] {
  const q = query.toLowerCase()
  if (q.includes("shutdown") || q.includes("emergency")) {
    return [
      {
        id: "doc-1",
        title: "Operations Manual",
        snippet: "The emergency shutdown procedure requires supervisor approval.",
      },
      {
        id: "doc-2",
        title: "Safety Playbook",
        snippet: "Use the emergency stop sequence and verify area clearance before restart.",
      },
    ]
  }

  if (q.includes("maintenance") || q.includes("inspection")) {
    return [
      {
        id: "doc-3",
        title: "Maintenance Handbook",
        snippet: "Daily equipment inspection includes valve integrity, pressure checks, and log sign-off.",
      },
    ]
  }

  return [
    {
      id: "doc-4",
      title: "General Operations Notes",
      snippet: "Follow approved operating procedures and escalate unresolved issues to the on-duty supervisor.",
    },
  ]
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { query?: unknown }
  const query = typeof body.query === "string" ? body.query.trim() : ""

  if (!query) {
    return NextResponse.json({ error: "Missing query" }, { status: 400 })
  }

  return NextResponse.json({
    results: buildDeterministicResults(query),
  })
}
