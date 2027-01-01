/** Where the server starts. Everything that can be decided about it comes from the environment; see docs/WEBSITE.md. */

import { join } from 'node:path'
import { log } from '@main/core/log'
import { startMedia } from '@main/media/client'
import { startWeb } from '@main/web/client'
import { readConfig } from './config'
import { startServer } from './server'

/** How long stopping may take before it is done the hard way. */
const SHUTDOWN_LIMIT = 15_000

process.on('uncaughtException', (error) => log.error('server', 'uncaught error', error))
process.on('unhandledRejection', (error) => log.error('server', 'unhandled rejection', error))

try {
  const server = await startServer(readConfig(process.env, join(import.meta.dirname, '../web')), {
    media: (scratch) => startMedia(new URL('./media-worker.js', import.meta.url), scratch),
    web: () => startWeb(new URL('./web-worker.js', import.meta.url)),
    prints: true
  })
  process.stdout.write(`\n  Kuro is ready at ${server.url}\n`)
  if (server.adminCode) process.stdout.write(`\n  Nobody runs this website yet. Open ${server.url}/setup and enter this code:\n\n      ${server.adminCode}\n`)
  process.stdout.write('\n')

  let isStopping = false
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (isStopping) return
      isStopping = true
      setTimeout(() => process.exit(1), SHUTDOWN_LIMIT).unref()
      server.stop().then(
        () => process.exit(0),
        (error: unknown) => {
          log.error('server', 'could not stop properly', error)
          process.exit(1)
        }
      )
    })
  }
} catch (error) {
  process.stderr.write(`Kuro could not start. ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
