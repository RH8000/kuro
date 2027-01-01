import type { ExternalIds, LibraryStatus, TrackerId } from '@shared/types'

/** What a list service knows about one series, in Kuro's own terms. */
export interface RemoteEntry {
  remoteId: number
  ids: ExternalIds
  titles: string[]
  status: LibraryStatus
  /** Chapters read. */
  progress: number
  /** Out of ten, or null when unrated. */
  score: number | null
  adult: boolean
}

export interface RemoteChange {
  status?: LibraryStatus
  progress?: number
  score?: number
}

export interface Account {
  username: string
  avatar: string | null
  expiresAt: number | null
}

/** One list service. Implementations translate; the rules about what to sync live in sync.ts. */
export interface TrackerClient {
  readonly id: TrackerId
  readonly name: string
  readonly redirectUrl: string
  isConfigured(): boolean
  account(): Promise<Account | null>
  /** Runs the sign-in and returns once the account is stored. */
  connect(clientSecret: string | null, signal: AbortSignal): Promise<Account>
  disconnect(): Promise<void>
  list(): Promise<RemoteEntry[]>
  entry(remoteId: number): Promise<Pick<RemoteEntry, 'status' | 'progress' | 'score'> | null>
  update(remoteId: number, change: RemoteChange): Promise<void>
}
