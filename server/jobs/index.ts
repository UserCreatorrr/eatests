// Trabajos del planificador. Se añaden aquí; `scheduler.ts` garantiza que
// cada uno corra una vez por periodo.
import { cleanupRateLimits } from '@/server/http/ratelimit'
import { cleanupSessions } from '@/server/services/auth'
import { backupNow } from '@/server/services/backup'
import { sendDueReports } from '@/server/services/daily-report'
import { generateAllOrgs } from '@/server/services/notifications'
import { cleanupOutbox, processOutbox } from '@/server/services/outbox'
import { purgeDeletedOrgs } from '@/server/services/privacy'
import { cleanupTokens } from '@/server/services/tokens'
import { cleanupRuns, dailyAt, everyMinutes, type Job } from './scheduler'

export const JOBS: Job[] = [
  { name: 'outbox', period: everyMinutes(1), run: async db => { const r = await processOutbox(db); return r.sent || r.failed ? `${r.sent} enviados, ${r.failed} fallidos` : undefined } },
  { name: 'daily-report', period: everyMinutes(5), run: db => sendDueReports(db) },
  { name: 'alerts', period: (now) => { const p = everyMinutes(60)(now); return p }, run: db => generateAllOrgs(db) },
  { name: 'backup', period: dailyAt(3), run: async db => { const r = await backupNow(db); return `${r.file} ${(r.bytes / 1e6).toFixed(1)} MB${r.uploaded ? ', subida' : r.uploadError ? `, fallo al subir: ${r.uploadError}` : ', sin bucket'}` } },
  { name: 'cleanup', period: dailyAt(4), run: db => `sesiones ${cleanupSessions(db)}, tokens ${cleanupTokens(db)}, bandeja ${cleanupOutbox(db)}, límites ${cleanupRateLimits()}, historial ${cleanupRuns(db)}, cuentas borradas ${purgeDeletedOrgs(db)}` },
]
