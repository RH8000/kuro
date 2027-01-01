/** MyAnimeList through its official API (https://myanimelist.net/apiconfig/references/api/v2). */

import { randomBytes } from 'node:crypto'
import { HTTP_USER_AGENT, MAL_REDIRECT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import type { LibraryStatus } from '@shared/types'
import { HttpClient, type FetchLike } from '../net/http'
import { RateLimiter } from '../net/limiter'
import type { CredentialStore } from '../services/credentials'
import { waitForSignIn } from './oauth'
import type { Account, RemoteChange, RemoteEntry, TrackerClient } from './tracker'

/** MyAnimeList happens to use the same names for its lists. */
const STATUSES: LibraryStatus[] = ['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped']
const CREDENTIAL = 'tracker:myanimelist'

interface StoredAccount extends Account {
  accessToken: string
  refreshToken: string
  tokenExpiresAt: number
  clientSecret: string | null
}

interface TokenReply {
  access_token: string
  refresh_token: string
  expires_in: number
}

interface ListStatus {
  status: string
  score: number
  num_chapters_read: number
}

interface ListPage {
  data: {
    node: {
      id: number
      title: string
      nsfw?: string
      alternative_titles?: { synonyms?: string[]; en?: string; ja?: string }
    }
    list_status: ListStatus
  }[]
  paging?: { next?: string }
}

export interface MyAnimeListOptions {
  fetch: FetchLike
  timeoutMs: () => number
  credentials: CredentialStore
  clientId: () => string
  openBrowser: (url: string) => Promise<void>
  api?: string
  auth?: string
  port?: number
}

export class MyAnimeListClient implements TrackerClient {
  readonly id = 'myanimelist' as const
  readonly name = 'MyAnimeList'
  readonly redirectUrl = MAL_REDIRECT

  private readonly http: HttpClient
  private readonly api: string
  private readonly auth: string
  private renewing: Promise<StoredAccount> | null = null

  constructor(private readonly options: MyAnimeListOptions) {
    this.api = options.api ?? 'https://api.myanimelist.net/v2'
    this.auth = options.auth ?? 'https://myanimelist.net/v1/oauth2'
    this.http = new HttpClient({
      name: 'MyAnimeList',
      fetch: options.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: options.timeoutMs,
      limiter: new RateLimiter(3, 1000)
    })
  }

  isConfigured(): boolean {
    return this.options.clientId() !== ''
  }

  private stored(): Promise<StoredAccount | null> {
    return this.options.credentials.getJson<StoredAccount>(CREDENTIAL)
  }

  async account(): Promise<Account | null> {
    const account = await this.stored()
    return account && { username: account.username, avatar: account.avatar, expiresAt: account.expiresAt }
  }

  async connect(clientSecret: string | null, signal: AbortSignal): Promise<Account> {
    const state = randomBytes(16).toString('hex')
    // MyAnimeList only supports the "plain" method, where the challenge is the verifier itself.
    const verifier = randomBytes(64).toString('base64url')
    const address = new URL(`${this.auth}/authorize`)
    address.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.options.clientId(),
      code_challenge: verifier,
      code_challenge_method: 'plain',
      redirect_uri: this.redirectUrl,
      state
    }).toString()
    const reply = waitForSignIn({ path: '/myanimelist', state, serviceName: this.name, signal, port: this.options.port })
    await this.options.openBrowser(address.toString())
    const params = await reply
    if (params.get('state') !== state) throw new AppError('unauthorised', 'The sign-in reply did not match. Please try again.')
    const tokens = await this.requestToken({
      grant_type: 'authorization_code',
      code: params.get('code') ?? '',
      code_verifier: verifier,
      redirect_uri: this.redirectUrl,
      ...(clientSecret ? { client_secret: clientSecret } : {})
    })
    const user = await this.http.json<{ name: string; picture?: string }>(`${this.api}/users/@me`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    })
    const account = this.toAccount(tokens, { username: user.name, avatar: user.picture ?? null, clientSecret })
    await this.options.credentials.setJson(CREDENTIAL, account)
    return account
  }

  private toAccount(
    tokens: TokenReply,
    person: Pick<StoredAccount, 'username' | 'avatar' | 'clientSecret'>
  ): StoredAccount {
    return {
      ...person,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      tokenExpiresAt: Date.now() + tokens.expires_in * 1000,
      // Each renewal extends the sign-in by another month.
      expiresAt: Date.now() + 30 * 86_400_000
    }
  }

  private requestToken(fields: Record<string, string>): Promise<TokenReply> {
    return this.http.json<TokenReply>(`${this.auth}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.options.clientId(), ...fields }).toString(),
      retries: 0
    })
  }

  disconnect(): Promise<void> {
    return this.options.credentials.delete(CREDENTIAL)
  }

  private async session(): Promise<StoredAccount> {
    const account = await this.stored()
    if (!account) throw new AppError('unauthorised', 'Connect your MyAnimeList account first.')
    if (account.tokenExpiresAt - 60_000 > Date.now()) return account
    this.renewing ??= this.requestToken({
      grant_type: 'refresh_token',
      refresh_token: account.refreshToken,
      ...(account.clientSecret ? { client_secret: account.clientSecret } : {})
    })
      .then(async (tokens) => {
        const renewed = this.toAccount(tokens, account)
        await this.options.credentials.setJson(CREDENTIAL, renewed)
        return renewed
      })
      .catch((error: unknown) => {
        if (error instanceof AppError && (error.code === 'invalid' || error.code === 'unauthorised')) {
          throw new AppError('unauthorised', 'Your MyAnimeList sign-in has expired. Connect again to keep syncing.')
        }
        throw error
      })
      .finally(() => (this.renewing = null))
    return this.renewing
  }

  private async request<T>(url: string, init: { method?: string; body?: string } = {}): Promise<T> {
    const { accessToken } = await this.session()
    return this.http.json<T>(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {})
      }
    })
  }

  async list(): Promise<RemoteEntry[]> {
    const entries: RemoteEntry[] = []
    let next: string | undefined = `${this.api}/users/@me/mangalist?fields=list_status,alternative_titles,nsfw&limit=1000`
    while (next && entries.length < 20_000) {
      const page: ListPage = await this.request<ListPage>(next)
      for (const { node, list_status: status } of page.data) {
        const { en, ja, synonyms = [] } = node.alternative_titles ?? {}
        entries.push({
          remoteId: node.id,
          ids: { mal: node.id },
          titles: [en, node.title, ja, ...synonyms].filter((name): name is string => !!name),
          ...fromStatus(status),
          adult: node.nsfw === 'black'
        })
      }
      // Only ever follow links that stay on the API.
      next = page.paging?.next?.startsWith(this.api) ? page.paging.next : undefined
    }
    return entries
  }

  async entry(remoteId: number): Promise<Pick<RemoteEntry, 'status' | 'progress' | 'score'> | null> {
    const reply = await this.request<{ my_list_status?: ListStatus }>(`${this.api}/manga/${remoteId}?fields=my_list_status`)
    return reply.my_list_status ? fromStatus(reply.my_list_status) : null
  }

  async update(remoteId: number, change: RemoteChange): Promise<void> {
    const fields = new URLSearchParams()
    if (change.status) fields.set('status', change.status)
    if (change.progress !== undefined) fields.set('num_chapters_read', String(change.progress))
    if (change.score !== undefined) fields.set('score', String(Math.round(change.score)))
    await this.request(`${this.api}/manga/${remoteId}/my_list_status`, { method: 'PATCH', body: fields.toString() })
  }
}

function fromStatus(entry: ListStatus): Pick<RemoteEntry, 'status' | 'progress' | 'score'> {
  return {
    status: STATUSES.find((status) => status === entry.status) ?? 'reading',
    progress: entry.num_chapters_read,
    score: entry.score || null
  }
}
