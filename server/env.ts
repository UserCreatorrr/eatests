// Comprobación del entorno al arrancar. En producción, sin lo imprescindible
// la app no arranca (mejor caerse en el deploy que fallar con un cliente
// dentro). Lo opcional solo avisa de qué función queda apagada.
import { z } from 'zod'

const DEV = 'dev-secret-change-me-in-production'
const secret = z.string().min(24, 'demasiado corto (mínimo 24 caracteres)').refine(v => v !== DEV, 'es el valor de desarrollo')

const required = z.object({
  JWT_SECRET: secret,
  APP_SECRET: secret,
  ADMIN_SECRET: secret,
  DB_PATH: z.string().min(1),
  NEXT_PUBLIC_APP_URL: z.string().url(),
})

const OPTIONAL: { keys: string[]; feature: string }[] = [
  { keys: ['OPENAI_API_KEY'], feature: 'IA (escaneo, asistente, voz, importación inteligente)' },
  { keys: ['RESEND_API_KEY', 'EMAIL_FROM'], feature: 'correo del sistema (recuperar contraseña, invitaciones, informes)' },
  { keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], feature: 'login con Google y envío por Gmail' },
  { keys: ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'], feature: 'notificaciones push' },
  { keys: ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY', 'BACKUP_S3_SECRET_KEY'], feature: 'copias fuera del servidor' },
  { keys: ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY'], feature: 'WhatsApp por Evolution' },
]

export interface EnvReport { ok: boolean; errors: string[]; disabled: string[] }

export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const errors: string[] = []
  if (env.NODE_ENV === 'production') {
    const r = required.safeParse(env)
    if (!r.success) for (const i of r.error.issues) errors.push(`${i.path.join('.')}: ${i.message}`)
  }
  const disabled = OPTIONAL.filter(o => o.keys.some(k => !env[k])).map(o => `${o.feature} (falta ${o.keys.filter(k => !env[k]).join(', ')})`)
  return { ok: errors.length === 0, errors, disabled }
}

/** Para mostrar en el panel de administración qué está encendido. */
export function features(env: NodeJS.ProcessEnv = process.env) {
  return OPTIONAL.map(o => ({ feature: o.feature, on: o.keys.every(k => !!env[k]) }))
}
