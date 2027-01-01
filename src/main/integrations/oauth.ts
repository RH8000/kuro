/**
 * Receives the answer after someone signs in to AniList or MyAnimeList in their own browser.
 * A tiny web server listens on this computer only, only while a sign-in is in progress, and only
 * accepts the reply to the request Kuro itself started.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { OAUTH_PORT } from '@shared/app-info'
import { AppError } from '@shared/errors'

const TIMEOUT = 5 * 60_000

export interface SignInRequest {
  /** Path the service redirects to, such as `/anilist`. */
  path: string
  /** Random value that must come back unchanged. */
  state: string
  serviceName: string
  signal: AbortSignal
  port?: number
}

/** Resolves with the parameters the service sent back. */
export function waitForSignIn(request: SignInRequest): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const finish = (outcome: () => void) => {
      clearTimeout(timer)
      request.signal.removeEventListener('abort', onAbort)
      server.close()
      server.closeIdleConnections()
      outcome()
    }
    const onAbort = () => finish(() => reject(new AppError('cancelled', 'Cancelled.')))
    const timer = setTimeout(
      () => finish(() => reject(new AppError('unavailable', 'The sign-in took too long. Please try again.'))),
      TIMEOUT
    )

    const accept = (params: URLSearchParams, response: ServerResponse) => {
      const returned = params.get('state')
      if (returned !== null && returned !== request.state) {
        send(response, 400, page('That didn’t match', 'This reply does not belong to the sign-in Kuro started. Please try again.'))
        return
      }
      const denied = params.get('error')
      if (denied) {
        send(response, 200, page('Not connected', `You can close this tab and return to Kuro.`))
        finish(() => reject(new AppError('unauthorised', `${request.serviceName} did not grant access.`)))
        return
      }
      if (!params.get('code') && !params.get('access_token')) {
        send(response, 400, page('Something is missing', 'The reply was incomplete. Please try again from Kuro.'))
        return
      }
      send(response, 200, page('You’re connected', `${request.serviceName} is linked. You can close this tab and return to Kuro.`))
      finish(() => resolve(params))
    }

    const server = createServer((incoming, response) => {
      // Requests addressed to any other name are not from the sign-in page.
      if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(incoming.headers.host ?? '')) {
        send(response, 403, '')
        return
      }
      const url = new URL(incoming.url ?? '/', 'http://127.0.0.1')
      if (incoming.method === 'GET' && url.pathname === request.path) {
        // Tokens returned after a "#" never reach a server, so the page has to pass them on.
        if (url.search) accept(url.searchParams, response)
        else send(response, 200, relayPage(request.path))
      } else if (incoming.method === 'POST' && url.pathname === `${request.path}/token`) {
        const origin = incoming.headers.origin
        if (origin && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) {
          send(response, 403, '')
          return
        }
        readBody(incoming).then(
          (body) => accept(new URLSearchParams(body), response),
          () => send(response, 400, '')
        )
      } else {
        send(response, 404, '')
      }
    })
    server.on('error', (error: NodeJS.ErrnoException) => {
      const busy = error.code === 'EADDRINUSE'
      finish(() =>
        reject(
          new AppError(
            'unavailable',
            busy ? 'Another app is using the port Kuro needs for sign-in. Close it and try again.' : 'Kuro could not listen for the sign-in.',
            { cause: error }
          )
        )
      )
    })
    if (request.signal.aborted) {
      onAbort()
      return
    }
    request.signal.addEventListener('abort', onAbort, { once: true })
    server.listen(request.port ?? OAUTH_PORT, '127.0.0.1')
  })
}

function readBody(incoming: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    incoming.setEncoding('utf8')
    incoming.on('data', (chunk: string) => {
      body += chunk
      if (body.length > 16_384) incoming.destroy(new Error('too large'))
    })
    incoming.on('end', () => resolve(body))
    incoming.on('error', reject)
  })
}

function send(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
    Connection: 'close'
  })
  response.end(body)
}

const STYLE = `
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0D0D10; color: #fff;
    font: 15px/1.6 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; }
  main { text-align: center; padding: 48px; max-width: 420px; }
  .mark { font-size: 56px; line-height: 1; font-weight: 700; }
  .dots { display: flex; gap: 8px; justify-content: center; margin: 14px 0 28px; }
  .dots i { width: 7px; height: 7px; border-radius: 50%; background: #8B5CF6; }
  h1 { font-size: 21px; margin: 0 0 8px; } p { margin: 0; color: #A1A1AA; }`

function page(title: string, text: string): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Kuro</title><style>${STYLE}</style>
<main><div class="mark">黒</div><div class="dots"><i></i><i></i><i></i><i></i></div><h1>${title}</h1><p>${text}</p></main></html>`
}

function relayPage(path: string): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Kuro</title><style>${STYLE}</style>
<main><div class="mark">黒</div><div class="dots"><i></i><i></i><i></i><i></i></div><h1>Finishing up…</h1></main>
<script>
  const reply = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  fetch(${JSON.stringify(`${path}/token`)}, { method: 'POST', body: reply })
    .then((response) => response.text())
    .then((html) => { document.open(); document.write(html); document.close(); });
</script></html>`
}
