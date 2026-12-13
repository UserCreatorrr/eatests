import fs from 'fs'
import { Readable } from 'stream'
import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/server/db/connection'
import { adminAuthorized } from '@/server/http/admin'
import { backupNow } from '@/server/services/backup'

export const dynamic = 'force-dynamic'

// Copia consistente y comprimida de la BD, en streaming. Solo con ADMIN_SECRET
// por cabecera (nunca por query string). También deja la copia en /data/backups.
export async function GET(req: NextRequest) {
  if (!adminAuthorized(req)) return new NextResponse('Forbidden', { status: 403 })
  const r = await backupNow(getDb(), { label: 'manual', upload: false })
  const stream = Readable.toWeb(fs.createReadStream(r.file)) as ReadableStream
  return new NextResponse(stream, { headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${r.file.split(/[\\/]/).pop()}"`, 'Content-Length': String(r.bytes) } })
}
