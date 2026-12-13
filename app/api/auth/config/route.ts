import { NextResponse } from 'next/server'
import { openRegistration } from '@/server/services/invitations'

export const dynamic = 'force-dynamic'

/** Público: qué opciones de acceso hay (se decide en el servidor, no al compilar). */
export function GET() {
  return NextResponse.json({ openRegistration: openRegistration(), google: !!process.env.GOOGLE_CLIENT_ID })
}
