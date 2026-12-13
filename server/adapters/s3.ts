// Subida mínima a un bucket compatible con S3 (Backblaze B2, Cloudflare R2,
// AWS) firmada con SigV4. Sin dependencias: solo hace falta PUT y DELETE.
import { createHash, createHmac } from 'crypto'

export interface S3Config { endpoint: string; region: string; bucket: string; accessKey: string; secretKey: string; prefix: string }

export function s3Config(): S3Config | null {
  const e = process.env
  if (!e.BACKUP_S3_ENDPOINT || !e.BACKUP_S3_BUCKET || !e.BACKUP_S3_ACCESS_KEY || !e.BACKUP_S3_SECRET_KEY) return null
  return {
    endpoint: e.BACKUP_S3_ENDPOINT.replace(/\/$/, ''),
    region: e.BACKUP_S3_REGION || 'auto',
    bucket: e.BACKUP_S3_BUCKET,
    accessKey: e.BACKUP_S3_ACCESS_KEY,
    secretKey: e.BACKUP_S3_SECRET_KEY,
    prefix: (e.BACKUP_S3_PREFIX || 'marginbite/').replace(/^\//, ''),
  }
}

const sha256 = (d: Buffer | string) => createHash('sha256').update(d).digest('hex')
const hmac = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest()

export function signRequest(cfg: S3Config, method: string, key: string, body: Buffer, now = new Date()) {
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`)
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const payloadHash = sha256(body)
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate }
  const signed = Object.keys(headers).sort()
  const canonical = [method, url.pathname, '', ...signed.map(h => `${h}:${headers[h]}`), '', signed.join(';'), payloadHash].join('\n')
  const scope = `${day}/${cfg.region}/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')
  const kSign = hmac(hmac(hmac(hmac(`AWS4${cfg.secretKey}`, day), cfg.region), 's3'), 'aws4_request')
  const signature = createHmac('sha256', kSign).update(toSign).digest('hex')
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}`
  return { url: url.toString(), headers }
}

export async function s3Put(cfg: S3Config, key: string, body: Buffer, contentType = 'application/octet-stream'): Promise<void> {
  const { url, headers } = signRequest(cfg, 'PUT', key, body)
  const res = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': contentType }, body: new Uint8Array(body) })
  if (!res.ok) throw new Error(`S3 ${res.status}: ${(await res.text()).slice(0, 200)}`)
}
