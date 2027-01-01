/** AniList through its GraphQL API (https://docs.anilist.co). Sign-in uses the implicit grant. */

import { randomBytes } from 'node:crypto'
import { ANILIST_REDIRECT, HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import type { LibraryStatus } from '@shared/types'
import { HttpClient, type FetchLike } from '../net/http'
import { sniffImage } from '../net/images'
import { RateLimiter } from '../net/limiter'
import type { CredentialStore } from '../services/credentials'
import type { ImageData } from '../sources/types'
import { waitForSignIn } from './oauth'
import type { Account, RemoteChange, RemoteEntry, TrackerClient } from './tracker'

type AniListStatus = 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'DROPPED' | 'PAUSED' | 'REPEATING'

const FROM_REMOTE: Record<AniListStatus, LibraryStatus> = {
  CURRENT: 'reading',
  REPEATING: 'reading',
  PLANNING: 'plan_to_read',
  COMPLETED: 'completed',
  PAUSED: 'on_hold',
  DROPPED: 'dropped'
}
const TO_REMOTE: Record<LibraryStatus, AniListStatus> = {
  reading: 'CURRENT',
  plan_to_read: 'PLANNING',
  completed: 'COMPLETED',
  on_hold: 'PAUSED',
  dropped: 'DROPPED'
}

const BANNER_HOST = 's4.anilist.co'
const CREDENTIAL = 'tracker:anilist'

interface StoredAccount extends Account {
  token: string
  userId: number
}

export interface AniListOptions {
  fetch: FetchLike
  timeoutMs: () => number
  credentials: CredentialStore
  clientId: () => string
  openBrowser: (url: string) => Promise<void>
  api?: string
  authorize?: string
  port?: number
}

export class AniListClient implements TrackerClient {
  readonly id = 'anilist' as const
  readonly name = 'AniList'
  readonly redirectUrl = ANILIST_REDIRECT

  private readonly http: HttpClient
  private readonly files: HttpClient
  private readonly api: string

  constructor(private readonly options: AniListOptions) {
    this.api = options.api ?? 'https://graphql.anilist.co'
    const shared = { name: 'AniList', fetch: options.fetch, userAgent: HTTP_USER_AGENT, timeoutMs: options.timeoutMs }
    // The documented limit is 90 a minute, but AniList has been running at 30 for a long time.
    this.http = new HttpClient({ ...shared, limiter: new RateLimiter(25, 60_000) })
    this.files = new HttpClient(shared)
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

  async connect(_clientSecret: string | null, signal: AbortSignal): Promise<Account> {
    const state = randomBytes(16).toString('hex')
    const address = new URL(this.options.authorize ?? 'https://anilist.co/api/v2/oauth/authorize')
    address.searchParams.set('client_id', this.options.clientId())
    address.searchParams.set('response_type', 'token')
    address.searchParams.set('state', state)
    const reply = waitForSignIn({ path: '/anilist', state, serviceName: this.name, signal, port: this.options.port })
    await this.options.openBrowser(address.toString())
    const params = await reply
    const token = params.get('access_token')
    if (!token) throw new AppError('unauthorised', 'AniList did not return an access token.')
    const seconds = Number(params.get('expires_in')) || 31_536_000
    const { Viewer } = await this.query<{ Viewer: { id: number; name: string; avatar: { medium: string | null } | null } }>(
      'query { Viewer { id name avatar { medium } } }',
      {},
      token
    )
    const account: StoredAccount = {
      token,
      userId: Viewer.id,
      username: Viewer.name,
      avatar: Viewer.avatar?.medium ?? null,
      expiresAt: Date.now() + seconds * 1000
    }
    await this.options.credentials.setJson(CREDENTIAL, account)
    return account
  }

  disconnect(): Promise<void> {
    return this.options.credentials.delete(CREDENTIAL)
  }

  private async session(): Promise<StoredAccount> {
    const account = await this.stored()
    if (!account) throw new AppError('unauthorised', 'Connect your AniList account first.')
    if (account.expiresAt && account.expiresAt < Date.now()) {
      throw new AppError('unauthorised', 'Your AniList sign-in has expired. Connect again to keep syncing.')
    }
    return account
  }

  async list(): Promise<RemoteEntry[]> {
    const { userId, token } = await this.session()
    type Entry = {
      mediaId: number
      status: AniListStatus
      progress: number | null
      score: number | null
      media: {
        idMal: number | null
        isAdult: boolean
        title: { romaji: string | null; english: string | null; native: string | null }
        synonyms: string[]
      }
    }
    const { MediaListCollection } = await this.query<{
      MediaListCollection: { lists: { isCustomList: boolean; entries: Entry[] }[] }
    }>(
      `query ($userId: Int) {
        MediaListCollection(userId: $userId, type: MANGA) {
          lists { isCustomList entries {
            mediaId status progress score(format: POINT_10_DECIMAL)
            media { idMal isAdult title { romaji english native } synonyms }
          } }
        }
      }`,
      { userId },
      token
    )
    const entries = new Map<number, RemoteEntry>()
    for (const { entries: group } of MediaListCollection.lists) {
      for (const entry of group) {
        const { title, synonyms, idMal, isAdult } = entry.media
        entries.set(entry.mediaId, {
          remoteId: entry.mediaId,
          ids: { anilist: entry.mediaId, ...(idMal ? { mal: idMal } : {}) },
          titles: [title.english, title.romaji, title.native, ...synonyms].filter((name): name is string => !!name),
          status: FROM_REMOTE[entry.status] ?? 'reading',
          progress: entry.progress ?? 0,
          score: entry.score || null,
          adult: isAdult
        })
      }
    }
    return [...entries.values()]
  }

  async entry(remoteId: number): Promise<Pick<RemoteEntry, 'status' | 'progress' | 'score'> | null> {
    const { userId, token } = await this.session()
    try {
      const { MediaList } = await this.query<{
        MediaList: { status: AniListStatus; progress: number | null; score: number | null } | null
      }>(
        `query ($userId: Int, $mediaId: Int) {
          MediaList(userId: $userId, mediaId: $mediaId) { status progress score(format: POINT_10_DECIMAL) }
        }`,
        { userId, mediaId: remoteId },
        token
      )
      return (
        MediaList && {
          status: FROM_REMOTE[MediaList.status] ?? 'reading',
          progress: MediaList.progress ?? 0,
          score: MediaList.score || null
        }
      )
    } catch (error) {
      // AniList answers "not on your list" with a 404.
      if (error instanceof AppError && error.code === 'not-found') return null
      throw error
    }
  }

  async update(remoteId: number, change: RemoteChange): Promise<void> {
    const { token } = await this.session()
    await this.query(
      `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $scoreRaw: Int) {
        SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, scoreRaw: $scoreRaw) { id }
      }`,
      {
        mediaId: remoteId,
        status: change.status && TO_REMOTE[change.status],
        progress: change.progress,
        scoreRaw: change.score === undefined ? undefined : Math.round(change.score * 10)
      },
      token
    )
  }

  private async query<T>(query: string, variables: Record<string, unknown>, token?: string): Promise<T> {
    const reply = await this.http.json<{ data: T; errors?: { message: string; status?: number }[] }>(this.api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables })
    })
    const problem = reply.errors?.[0]
    if (problem) {
      throw new AppError(problem.status === 404 ? 'not-found' : 'invalid', `AniList answered: ${problem.message}`)
    }
    return reply.data
  }

  // ─── Banner artwork, which needs no account ───────────────────────────────

  async banners(ids: number[]): Promise<Map<number, string>> {
    const { Page } = await this.query<{ Page: { media: { id: number; bannerImage: string | null }[] } }>(
      'query ($ids: [Int]) { Page(perPage: 25) { media(id_in: $ids, type: MANGA) { id bannerImage } } }',
      { ids }
    )
    return new Map(
      Page.media
        .filter((media): media is { id: number; bannerImage: string } => !!media.bannerImage && AniListClient.isBanner(media.bannerImage))
        .map((media) => [media.id, media.bannerImage])
    )
  }

  static isBanner(address: string): boolean {
    try {
      const url = new URL(address)
      return url.protocol === 'https:' && url.hostname === BANNER_HOST && url.pathname.includes('/media/manga/banner/')
    } catch {
      return false
    }
  }

  async bannerImage(address: string): Promise<ImageData> {
    if (!AniListClient.isBanner(address)) throw new AppError('blocked', 'That is not a banner.')
    const { bytes, contentType } = await this.files.bytes(address)
    return { bytes, contentType: sniffImage(bytes) ?? contentType }
  }
}
