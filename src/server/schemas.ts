/** What each request of the website is allowed to look like. Those it shares with the app are checked the same way there. */

import { z } from 'zod'
import { schemas } from '@main/ipc/schemas'
import { SHARED_CHANNELS, type ApiChannel, type ApiInput, type ApiRequest, type SharedChannel, type WebChannel, type WebContract } from '@shared/web-api'

const none = z.undefined().or(z.null()).transform(() => undefined)
const text = (max: number) => z.string().max(max)
const id = z.string().min(1).max(2000)
/** Checked properly where accounts are made. Here, only nonsense is kept out. */
const password = z.string().min(1).max(400)
const name = text(100)

const own: { [C in WebChannel]: z.ZodType<WebContract[C]['in']> } = {
  'web.hello': none,

  'account.start': z.object({ invite: text(80).nullable() }),
  'account.claim': z.object({ name, password }),
  'account.signIn': z.object({ name, password, bring: z.boolean() }),
  'account.recover': z.object({ name, recovery: text(80), password }),
  'account.rename': z.object({ name, password }),
  'account.changePassword': z.object({ password, next: password }),
  'account.newRecovery': z.object({ password }),
  'account.signOut': none,
  'account.devices': none,
  'account.endDevice': z.object({ id: text(80).nullable() }),
  'account.delete': z.object({ password: password.nullable() }),
  'account.becomeAdmin': z.object({ code: text(80) }),

  'catalogue.overview': none,
  'catalogue.availability': z.object({ ids: z.array(id).max(60) }),
  'catalogue.offers': z.object({ id }),

  'admin.overview': none,
  'admin.checkRegistry': none,
  'admin.examine': z.object({ id: text(200) }),
  'admin.people': z.object({ text: text(100), offset: z.number().int().min(0).max(1_000_000) }),
  'admin.setRole': z.object({ id: text(80), role: z.enum(['reader', 'admin']) }),
  'admin.deletePerson': z.object({ id: text(80) }),
  'admin.invites': none,
  'admin.invite': z.object({ note: text(200), days: z.number().int().min(1).max(365) }),
  'admin.withdrawInvite': z.object({ code: text(80) }),
  'admin.hidden': none,
  'admin.hide': z.object({ id, reason: text(500) }),
  'admin.show': z.object({ sourceId: text(200), key: id })
}

const shared = new Set<string>(SHARED_CHANNELS)

export const isShared = (channel: string): channel is SharedChannel => shared.has(channel)
export const isOwn = (channel: string): channel is WebChannel => Object.hasOwn(own, channel)

/** Checks what came with a request, or returns null if it isn't valid. */
export function readInput<C extends ApiChannel>(channel: C, input: unknown): { value: ApiInput<C> } | null {
  const schema: z.ZodType = isShared(channel) ? schemas[channel] : own[channel as WebChannel]
  const parsed = schema.safeParse(input)
  return parsed.success ? { value: parsed.data as ApiInput<C> } : null
}

const request = z.object({ input: z.unknown().optional(), files: z.array(z.string().regex(/^[\w-]{20,60}$/)).max(4).optional() })

export function readRequest(body: string): ApiRequest | null {
  try {
    const parsed = request.safeParse(JSON.parse(body))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
