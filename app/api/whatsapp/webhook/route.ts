import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/server/db/connection'
import { handleWebhook, webhookAuthorized } from '@/server/services/whatsapp'

export const dynamic = 'force-dynamic'

// Webhook de Evolution. Público, pero cada organización tiene su clave en la URL.
export async function POST(req: NextRequest) {
  const orgId = Number(req.nextUrl.searchParams.get('org'))
  const db = getDb()
  if (!orgId || !webhookAuthorized(db, orgId, req.nextUrl.searchParams.get('token'))) return new NextResponse('Forbidden', { status: 403 })
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > 2_000_000) return new NextResponse('Too large', { status: 413 })
  let event: unknown
  try { event = await req.json() } catch { return new NextResponse('Bad request', { status: 400 }) }
  return NextResponse.json(handleWebhook(db, orgId, event))
}
