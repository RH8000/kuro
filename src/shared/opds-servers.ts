/** The comic servers people run at home, and where each of them keeps its OPDS catalogue. */

/** Stands in for a server's API key in every address that is shown or stored. */
export const KEY_PLACE = '{key}'

export type OpdsServerId = 'komga' | 'kavita' | 'calibre-web' | 'calibre' | 'codex' | 'stump' | 'other'

export interface OpdsServer {
  id: OpdsServerId
  name: string
  /** The port it uses unless someone changed it. */
  port: number | null
  /** Where its catalogue is. */
  path: string
  signIn: 'password' | 'key'
  /** What to type, in the server's own words. */
  hint: string
}

export const OPDS_SERVERS: readonly OpdsServer[] = [
  { id: 'komga', name: 'Komga', port: 25600, path: '/opds/v1.2/catalog', signIn: 'password', hint: 'Sign in with the email address and password you use in Komga.' },
  { id: 'kavita', name: 'Kavita', port: 5000, path: `/api/opds/${KEY_PLACE}`, signIn: 'key', hint: 'Turn on OPDS in Kavita’s server settings. Your account settings then show an OPDS address, which you can paste here, and your API key.' },
  { id: 'calibre-web', name: 'Calibre-Web', port: 8083, path: '/opds', signIn: 'password', hint: 'Sign in with your Calibre-Web account.' },
  { id: 'calibre', name: 'calibre', port: 8080, path: '/opds', signIn: 'password', hint: 'Start the Content server in calibre first. It only needs a username and password if you set them there.' },
  { id: 'codex', name: 'Codex', port: 9810, path: '/opds/v1.2/', signIn: 'password', hint: 'Sign in with your Codex account.' },
  { id: 'stump', name: 'Stump', port: 10801, path: '/opds/v1.2/catalog', signIn: 'password', hint: 'Sign in with your Stump account.' },
  { id: 'other', name: 'Something else', port: null, path: '', signIn: 'password', hint: 'Paste the full address of the OPDS 1.2 catalogue. Your server’s settings or help pages show it.' }
]

const AT_HOME = /^(?:[^./]+|\d{1,3}(?:\.\d{1,3}){3}|\[[^\]]*\]|[^/]+\.(?:local|lan|home|internal|arpa))(?=\/|$)/i

/** Completes an address typed without https:// or http://. Servers at home rarely offer the first. */
export function withScheme(address: string): string {
  if (/^[a-z][\w+.-]*:\/\//i.test(address)) return address
  return `${AT_HOME.test(address) || /^[^/]*:\d+(?=\/|$)/.test(address) ? 'http' : 'https'}://${address}`
}

/** The path of an address, with the place of the key readable. */
const pathOf = (url: URL): string => url.pathname.replace(/%7B/gi, '{').replace(/%7D/gi, '}').replace(/\/$/, '')

/** Which kind of server an address belongs to, judging by where the catalogue is. */
export function serverOf(address: string): OpdsServerId {
  const url = URL.parse(withScheme(address.trim()))
  if (!url) return 'other'
  const path = pathOf(url)
  if (/\/api\/opds(?:\/(?!v\d)[^/]+)?$/.test(path)) return 'kavita'
  const matches = OPDS_SERVERS.filter((server) => server.path && path.endsWith(server.path.replace(/\/$/, '')))
  return (matches.find((server) => server.port === Number(url.port)) ?? (matches.length === 1 ? matches[0] : undefined))?.id ?? 'other'
}

/**
 * Turns what someone typed into the address of the catalogue. “192.168.1.20” is enough for a known
 * server; an address that already leads to a catalogue is left alone.
 */
export function catalogueAddress(id: OpdsServerId, typed: string): string {
  const address = typed.trim()
  const server = OPDS_SERVERS.find((entry) => entry.id === id)!
  const url = URL.parse(withScheme(address))
  if (!url || !server.path) return address
  const path = pathOf(url)
  if (/\/opds(?:\/|$)/i.test(path)) {
    // It leads to the catalogue, but the key at the end is missing.
    if (server.signIn === 'key' && path.endsWith('/opds')) url.pathname = `${path}/${KEY_PLACE}`
    return readable(url)
  }
  if (server.port !== null && !url.port && url.protocol === 'http:') url.port = String(server.port)
  url.pathname = path + server.path
  return readable(url)
}

/** Takes an API key out of an address, so the two can be kept apart. */
export function separateKey(address: string): { address: string; key: string | null } {
  const url = URL.parse(address)
  if (!url) return { address, key: null }
  // Kavita puts it at the end, Stump in front of the version, and others in the query.
  const inPath = /\/api\/opds\/(?!v\d)([^/]{8,})/.exec(url.pathname) ?? /\/opds\/([^/]{8,})\/v\d/.exec(url.pathname)
  const place = encodeURIComponent(KEY_PLACE)
  if (inPath && inPath[1] !== place) {
    url.pathname = url.pathname.replace(`/${inPath[1]}`, () => `/${KEY_PLACE}`)
    return { address: readable(url), key: decodeURIComponent(inPath[1]!) }
  }
  for (const [name, value] of url.searchParams) {
    if (!/^(?:key|api_?key|token|auth_?token)$/i.test(name) || !value || value === KEY_PLACE) continue
    url.searchParams.set(name, KEY_PLACE)
    return { address: readable(url), key: value }
  }
  return { address: readable(url), key: null }
}

/** An address with its placeholders left as people can read them. */
const readable = (url: URL): string => url.toString().replace(/%7B(\w+)%7D/gi, '{$1}')
