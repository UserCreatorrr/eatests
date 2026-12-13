import { route } from '@/server/http/route'
import { connectWhatsApp, disconnectWhatsApp, evolutionAvailable, whatsappState } from '@/server/services/whatsapp'

export const dynamic = 'force-dynamic'

/** Estado de la conexión de WhatsApp de la organización. */
export const GET = route({}, async ({ ctx }) => ({ available: evolutionAvailable(), state: await whatsappState(ctx) }))

/** Crea la instancia y devuelve el QR para vincular el móvil. */
export const POST = route({ role: 'owner' }, ({ ctx }) => connectWhatsApp(ctx))

export const DELETE = route({ role: 'owner' }, async ({ ctx }) => { await disconnectWhatsApp(ctx); return { ok: true } })
