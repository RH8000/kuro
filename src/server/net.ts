/**
 * Requests to the outside. Websites decide which addresses Kuro is sent to, so none of them may lead
 * into the network the server is in. That is checked for every connection, after the name has become
 * an address, because a name can stand for anything and can change what it stands for at any time.
 */

import { lookup as findAddress, type LookupAddress, type LookupOptions } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Agent, buildConnector, fetch } from 'undici'
import { AppError } from '@shared/errors'
import type { FetchLike } from '@main/net/http'

const INTERNAL = new BlockList()
const SUBNETS: [address: string, bits: number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['::', 127],
  // Ways of writing the old kind of address as one of the new kind, which could stand for any of the above.
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8]
]
for (const [address, bits] of SUBNETS) INTERNAL.addSubnet(address, bits, address.includes(':') ? 'ipv6' : 'ipv4')

/** Addresses nobody outside could have meant: this computer, its network, and ranges that lead nowhere. */
export function isInternal(address: string): boolean {
  const plain = address.replace(/%.*$/, '')
  const kind = isIP(plain)
  if (kind === 0) return true
  // `::ffff:127.0.0.1` counts as the address inside it.
  return INTERNAL.check(plain, kind === 6 ? 'ipv6' : 'ipv4')
}

const refused = (host: string): AppError => new AppError('blocked', `${host} leads into a private network, so Kuro doesn’t go there.`)

/** Finds the address behind a name, as long as every one of them is outside. */
function outsideOnly(allowed: ReadonlySet<string>): LookupFunction {
  return (host, options, callback) => {
    const all: LookupOptions & { all: true } = { ...options, all: true }
    findAddress(host, all, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error, '', 0)
      if (!allowed.has(host) && addresses.some(({ address }) => isInternal(address))) return callback(refused(host) as NodeJS.ErrnoException, '', 0)
      if (options.all) return (callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, addresses)
      const [first] = addresses
      return callback(null, first?.address ?? '', first?.family ?? 0)
    })
  }
}

export interface Outside {
  fetch: FetchLike
  close(): Promise<void>
}

/** `allowedHosts` are inside all the same, such as the stand-ins of the tests. */
export function openOutside(allowedHosts: readonly string[] = []): Outside {
  const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()))
  const connect = buildConnector({ lookup: outsideOnly(allowed), timeout: 15_000 })
  const agent = new Agent({
    // A host that is an address already is never looked up, and a redirect can lead to one of those as well.
    connect: (options, callback) => {
      const host = options.hostname.replace(/^\[|\]$/g, '')
      if (isIP(host) && !allowed.has(host) && isInternal(host)) return callback(refused(host), null)
      return connect(options, callback)
    },
    connections: 32,
    keepAliveTimeout: 20_000
  })
  return {
    fetch: async (url, init) => {
      try {
        return (await fetch(url, { ...(init as object), dispatcher: agent })) as unknown as Response
      } catch (error) {
        throw reasonFor(error)
      }
    },
    close: () => agent.close()
  }
}

/** What went wrong is often a few layers down. */
function reasonFor(error: unknown): unknown {
  for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) if (cause instanceof AppError) return cause
  return error
}
