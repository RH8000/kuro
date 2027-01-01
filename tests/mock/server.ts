/** A tiny web server for the tests. It records every request so they can be checked afterwards. */

import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { onCleanup } from '../helpers'

export interface MockRequest {
  /** When it arrived. */
  at: number
  method: string
  /** The address exactly as it was sent, without the server. */
  target: string
  path: string
  query: URLSearchParams
  headers: IncomingHttpHeaders
  body: string
}

export interface MockReply {
  status?: number
  headers?: Record<string, string>
  /** Objects are sent as JSON. */
  body?: string | Uint8Array | object
  delayMs?: number
  /** Sends the body in five pieces with this much time between them. */
  dripMs?: number
  /** Closes the connection halfway through instead of finishing. */
  cut?: boolean
}

export interface MockServer {
  url: string
  requests: MockRequest[]
  /** Requests whose path contains the text. */
  to(path: string): MockRequest[]
}

export async function startServer(
  handler: (request: MockRequest) => MockReply | null | Promise<MockReply | null>
): Promise<MockServer> {
  const requests: MockRequest[] = []
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming as AsyncIterable<Buffer>) chunks.push(chunk)
    const url = new URL(incoming.url ?? '/', 'http://mock')
    const request: MockRequest = {
      at: Date.now(),
      method: incoming.method ?? 'GET',
      target: incoming.url ?? '/',
      path: decodeURIComponent(url.pathname),
      query: url.searchParams,
      headers: incoming.headers,
      body: Buffer.concat(chunks).toString('utf8')
    }
    requests.push(request)
    const reply: MockReply = (await handler(request)) ?? { status: 404, body: { result: 'error' } }
    if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs))
    const isRaw = typeof reply.body === 'string' || reply.body instanceof Uint8Array
    const body = isRaw ? Buffer.from(reply.body as string) : Buffer.from(JSON.stringify(reply.body ?? {}))
    response.writeHead(reply.status ?? 200, {
      'Content-Type': isRaw ? 'application/octet-stream' : 'application/json',
      'Content-Length': body.length,
      ...reply.headers
    })
    if (reply.cut) {
      response.write(body.subarray(0, Math.ceil(body.length / 2)))
      setTimeout(() => response.destroy(), 20)
    } else if (reply.dripMs) {
      const size = Math.ceil(body.length / 5)
      for (let from = 0; from < body.length; from += size) {
        response.write(body.subarray(from, from + size))
        await new Promise((resolve) => setTimeout(resolve, reply.dripMs))
      }
      response.end()
    } else response.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onCleanup(() => {
    server.closeAllConnections()
    server.close()
  })
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    to: (path) => requests.filter((request) => request.path.includes(path))
  }
}
