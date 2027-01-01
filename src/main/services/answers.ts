/** What sources have answered, kept so that the same question isn't asked again right away. */

import type { SourceAdapter } from '../sources/types'

export interface Answers {
  cached(name: string): Promise<{ body: unknown; fetchedAt: number } | null>
  cache(name: string, body: unknown): Promise<void>
}

const MOST = 40

/** Keeps the latest of them in memory, for sources that answer so quickly that nothing has to be written down. */
export class RecentAnswers implements Answers {
  private readonly known = new Map<string, { body: unknown; fetchedAt: number }>()

  async cached(name: string): Promise<{ body: unknown; fetchedAt: number } | null> {
    return this.known.get(name) ?? null
  }

  async cache(name: string, body: unknown): Promise<void> {
    this.known.delete(name)
    this.known.set(name, { body, fetchedAt: Date.now() })
    while (this.known.size > MOST) this.known.delete(this.known.keys().next().value!)
  }
}

/** How long an answer is good for. Some sources are so quick to ask that there is no use in holding on to one. */
export const lifeOf = (usual: number, adapter: Pick<SourceAdapter, 'staleAfter'>): number => Math.min(usual, adapter.staleAfter ?? Infinity)
