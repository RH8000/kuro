/**
 * Who is who. Nobody has to say: whoever comes gets a library as a guest, and can give it a name and a
 * password later on. Nothing that would let someone in is ever stored, only what it can be checked against.
 */

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { escapeLike, type Sql } from '@main/db/sql'
import { Semaphore } from '@main/net/limiter'
import { AppError } from '@shared/errors'
import type { Account, Invite, Person, SignedInDevice } from '@shared/web-api'
import { Attempts } from './limits'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** How long after somebody was last here their browser stays signed in. */
export const SESSION_LIFE = 180 * DAY
/** How long the library of a guest is kept: for a while if there is something in it, and hardly at all if not. */
const GUEST_LIFE = 180 * DAY
const UNUSED_LIFE = 2 * DAY
const MAX_DEVICES = 30
/** Costly enough to make guessing slow, even for someone who has the whole database. */
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
/** No letters that look like others. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

export interface User {
  id: string
  name: string | null
  role: Account['role']
  createdAt: number
  seenAt: number
  used: boolean
}

export interface Session {
  id: string
  user: User
  device: string
  createdAt: number
  seenAt: number
}

interface UserRow {
  id: string
  name: string | null
  password: string | null
  recovery: string | null
  role: Account['role']
  created_at: number
  seen_at: number
  used: number
}

interface InviteRow {
  code: string
  note: string
  created_at: number
  expires_at: number
  used_at: number | null
  used_name: string | null
  used_by: string | null
}

export interface AccountsOptions {
  sql: Sql
  access: 'open' | 'invite'
  /** How many guests may turn up in an hour, so that nobody can fill the disk with empty libraries. */
  guestsPerHour: number
  now?: () => number
}

const toUser = (row: UserRow): User => ({ id: row.id, name: row.name, role: row.role, createdAt: row.created_at, seenAt: row.seen_at, used: row.used === 1 })

/** As much about somebody as their own page has to know. */
export const toAccount = ({ id, name, role, createdAt }: User): Account => ({ id, name, role, createdAt })

const fingerprint = (secret: string): string => createHash('sha256').update(secret).digest('hex')

/** A code somebody can read out or write down, such as `K7QM-2XNP-9RTB`. */
function makeCode(groups: number): string {
  const limit = 256 - (256 % ALPHABET.length)
  let letters = ''
  while (letters.length < groups * 4) for (const byte of randomBytes(32)) if (byte < limit && letters.length < groups * 4) letters += ALPHABET[byte % ALPHABET.length]
  return letters.match(/.{4}/g)!.join('-')
}

/** People write codes in small letters, with spaces or without the dashes. */
const tidyCode = (code: string): string => code.toUpperCase().replace(/[^0-9A-Z]/g, '')

/** The same for every way of writing a name. */
const nameKey = (name: string): string => name.normalize('NFKC').toLowerCase()

/** Passwords that are tried first by anyone who tries. */
const COMMON = new Set(
  ['password', 'passwort', 'passw0rd', 'motdepasse', 'qwertyui', 'qwertyuiop', 'qwertzui', 'asdfghjk', 'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'starwars', 'dragonball', 'pokemon', 'onepiece', 'sasuke', 'naruto', 'letmein', 'welcome', 'trustno1', 'whatever', 'computer', 'internet', 'changeme', 'administrator', 'abcdefgh', 'abcd1234', 'a1b2c3d4', 'manga', 'mangareader', 'kuro'].map((word) => word.replace(/[\d\W_]+$/, ''))
)

function checkPassword(password: string, name: string | null): void {
  const plain = password.normalize('NFKC')
  const refuse = (reason: string): never => {
    throw new AppError('invalid', reason)
  }
  if ([...plain].length < 8) refuse('Choose a password with at least 8 characters.')
  if ([...plain].length > 200) refuse('That password is too long.')
  const small = plain.toLowerCase()
  if (name && small.includes(nameKey(name)) && small.length < name.length + 6) refuse('Choose a password that isn’t your name.')
  const isRow = [...small].every((letter, index, all) => index === 0 || Math.abs(letter.codePointAt(0)! - all[index - 1]!.codePointAt(0)!) <= 1)
  if (isRow || new Set(small).size < 4 || COMMON.has(small.replace(/[\d\W_]+$/, ''))) refuse('That password is among the first ones people try. Choose another one.')
}

function checkName(given: string): string {
  const name = given.trim().normalize('NFC')
  if (!/^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}_. -]{0,22}[\p{L}\p{M}\p{N}])?$/u.test(name) || [...name].length < 2) {
    throw new AppError('invalid', 'Choose a name with 2 to 24 letters, digits, dots or dashes.')
  }
  return name
}

const WRONG = 'That name and password don’t belong together.'

export class Accounts {
  private readonly sql: Sql
  private readonly now: () => number
  /** Each check takes some memory, so there are never many at once. */
  private readonly hashing = new Semaphore(2)
  private decoy: Promise<string> | null = null
  private readonly byAddress = new Attempts(20, 15 * MINUTE)
  private readonly byName = new Attempts(30, 15 * MINUTE)
  private readonly guests: Attempts
  private readonly guestsByAddress = new Attempts(30, 60 * MINUTE)

  constructor(private readonly options: AccountsOptions) {
    this.sql = options.sql
    this.now = options.now ?? Date.now
    this.guests = new Attempts(options.guestsPerHour, 60 * MINUTE)
  }

  // ─── Passwords ────────────────────────────────────────────────────────────

  private derive(password: string, salt: Buffer, { N, r, p, maxmem } = COST): Promise<Buffer> {
    return this.hashing.run(
      () => new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem }, (error, key) => (error ? reject(error) : resolve(key))))
    )
  }

  private async hash(password: string): Promise<string> {
    const salt = randomBytes(16)
    return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${(await this.derive(password, salt)).toString('base64')}`
  }

  private async matches(password: string, stored: string): Promise<boolean> {
    const [kind, N, r, p, salt, key] = stored.split('$')
    if (kind !== 'scrypt' || !salt || !key) return false
    const expected = Buffer.from(key, 'base64')
    const given = await this.derive(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p), maxmem: COST.maxmem })
    return given.length === expected.length && timingSafeEqual(given, expected)
  }

  // ─── Sessions ─────────────────────────────────────────────────────────────

  /** Who is behind a token, or null if it is no good any more. */
  session(token: string | null): Session | null {
    if (!token) return null
    const row = this.sql.get<UserRow & { session: string; device: string; started: number; last: number }>(
      `SELECT u.*, s.id AS session, s.device, s.created_at AS started, s.seen_at AS last
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      fingerprint(token)
    )
    if (!row) return null
    const now = this.now()
    if (now - row.last > SESSION_LIFE) {
      this.sql.run('DELETE FROM sessions WHERE id = ?', row.session)
      return null
    }
    // Writing it down on every request would be a lot of work for very little.
    if (now - row.last > 10 * MINUTE) {
      this.sql.run('UPDATE sessions SET seen_at = ? WHERE id = ?', now, row.session)
      this.sql.run('UPDATE users SET seen_at = ? WHERE id = ?', now, row.id)
    }
    return { id: row.session, user: toUser(row), device: row.device, createdAt: row.started, seenAt: now }
  }

  private open(userId: string, device: string): string {
    const token = randomBytes(32).toString('base64url')
    const now = this.now()
    this.sql.run('INSERT INTO sessions (token, id, user_id, device, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)', fingerprint(token), randomBytes(9).toString('hex'), userId, device.slice(0, 80), now, now)
    this.sql.run('DELETE FROM sessions WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ? ORDER BY seen_at DESC LIMIT ?)', userId, userId, MAX_DEVICES)
    return token
  }

  signOut({ id }: Session): void {
    this.sql.run('DELETE FROM sessions WHERE id = ?', id)
  }

  devices(current: Session): SignedInDevice[] {
    return this.sql
      .all<{ id: string; device: string; created_at: number; seen_at: number }>('SELECT id, device, created_at, seen_at FROM sessions WHERE user_id = ? ORDER BY seen_at DESC', current.user.id)
      .map((row) => ({ id: row.id, device: row.device, createdAt: row.created_at, seenAt: row.seen_at, isCurrent: row.id === current.id }))
  }

  /** Signs out one device, or all but the one somebody is using. */
  endDevice(current: Session, id: string | null): void {
    if (id) this.sql.run('DELETE FROM sessions WHERE user_id = ? AND id = ?', current.user.id, id)
    else this.sql.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', current.user.id, current.id)
  }

  // ─── Coming in ────────────────────────────────────────────────────────────

  private row(id: string): UserRow | undefined {
    return this.sql.get<UserRow>('SELECT * FROM users WHERE id = ?', id)
  }

  private named(name: string): UserRow | undefined {
    return this.sql.get<UserRow>('SELECT * FROM users WHERE name_key = ?', nameKey(name.trim()))
  }

  /** Lets somebody in who hasn't said who they are. */
  welcome(invite: string | null, device: string, address: string): { token: string; user: User } {
    const id = randomBytes(12).toString('hex')
    const now = this.now()
    const isInvited = this.options.access === 'invite'
    let code: string | null = null
    if (isInvited) {
      if (!this.byAddress.allows(address, now)) throw tooMany(this.byAddress.wait(address, now))
      code = invite ? tidyCode(invite) : null
      const known = code && this.sql.get('SELECT 1 FROM invites WHERE code = ? AND used_by IS NULL AND expires_at > ?', code, now)
      // Whoever sets the website up has nobody who could invite them.
      if (!known && !(invite && this.isAdminCode(invite))) {
        if (code) this.byAddress.note(address, now)
        throw new AppError('unauthorised', invite ? 'That invitation isn’t valid, or somebody has used it already.' : 'You need an invitation to read here.')
      }
    } else if (!this.guests.take('all', now) || !this.guestsByAddress.take(address, now)) {
      throw new AppError('rate-limited', 'Too many new visitors at once. Try again in a few minutes.')
    }
    return this.sql.transaction(() => {
      this.sql.run('INSERT INTO users (id, created_at, seen_at) VALUES (?, ?, ?)', id, now, now)
      if (code) this.sql.run('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?', id, now, code)
      return { token: this.open(id, device), user: toUser(this.row(id)!) }
    })
  }

  /** Gives the library of a guest a name and a password. */
  async claim(user: User, givenName: string, password: string): Promise<{ user: User; recovery: string }> {
    if (user.name !== null) throw new AppError('invalid', 'This account has a name already.')
    const name = checkName(givenName)
    checkPassword(password, name)
    if (this.named(name)) throw new AppError('invalid', 'Somebody has that name already. Choose another one.')
    const hash = await this.hash(password)
    const recovery = makeCode(5)
    try {
      this.sql.run('UPDATE users SET name = ?, name_key = ?, password = ?, recovery = ? WHERE id = ? AND name IS NULL', name, nameKey(name), hash, fingerprint(tidyCode(recovery)), user.id)
    } catch {
      // Somebody else took it in the meantime.
      throw new AppError('invalid', 'Somebody has that name already. Choose another one.')
    }
    return { user: toUser(this.row(user.id)!), recovery }
  }

  /** Slows down anyone who guesses, without telling them whether a name exists. */
  private async checked(name: string, address: string, check: (row: UserRow | undefined) => Promise<boolean>): Promise<UserRow> {
    const now = this.now()
    const key = nameKey(name.trim())
    for (const [attempts, whose] of [[this.byAddress, address], [this.byName, key]] as const) {
      if (!attempts.allows(whose, now)) throw tooMany(attempts.wait(whose, now))
    }
    const row = this.named(name)
    if (!(await check(row)) || !row) {
      this.byAddress.note(address, now)
      this.byName.note(key, now)
      throw new AppError('unauthorised', WRONG)
    }
    return row
  }

  private async hasPassword(row: UserRow | undefined, password: string): Promise<boolean> {
    // A name nobody has takes just as long as a wrong password.
    this.decoy ??= this.hash(randomBytes(12).toString('hex'))
    return (await this.matches(password, row?.password ?? (await this.decoy))) && row?.password != null
  }

  async signIn(name: string, password: string, device: string, address: string): Promise<{ token: string; user: User }> {
    const row = await this.checked(name, address, (known) => this.hasPassword(known, password))
    return { token: this.open(row.id, device), user: toUser(row) }
  }

  /** Sets a new password with the code from when the account was made. Everyone who was signed in is signed out. */
  async recover(name: string, recovery: string, password: string, device: string, address: string): Promise<{ token: string; user: User; recovery: string }> {
    const given = fingerprint(tidyCode(recovery))
    const row = await this.checked(name, address, async (known) => known?.recovery != null && timingSafeEqual(Buffer.from(known.recovery), Buffer.from(given))).catch((error: unknown) => {
      throw error instanceof AppError && error.message === WRONG ? new AppError('unauthorised', 'That name and recovery code don’t belong together.') : error
    })
    checkPassword(password, row.name)
    const hash = await this.hash(password)
    const next = makeCode(5)
    this.sql.run('UPDATE users SET password = ?, recovery = ? WHERE id = ?', hash, fingerprint(tidyCode(next)), row.id)
    this.sql.run('DELETE FROM sessions WHERE user_id = ?', row.id)
    return { token: this.open(row.id, device), user: toUser(row), recovery: next }
  }

  // ─── Changing things ──────────────────────────────────────────────────────

  /** Whoever finds a browser that is signed in still can't take the account over. */
  private async confirm(user: User, password: string, address: string): Promise<void> {
    if (user.name === null) throw new AppError('invalid', 'Give this library a name and a password first.')
    await this.checked(user.name, address, (row) => this.hasPassword(row, password)).catch((error: unknown) => {
      throw error instanceof AppError && error.message === WRONG ? new AppError('unauthorised', 'That isn’t your password.') : error
    })
  }

  async rename(user: User, givenName: string, password: string, address: string): Promise<User> {
    const name = checkName(givenName)
    await this.confirm(user, password, address)
    const other = this.named(name)
    if (other && other.id !== user.id) throw new AppError('invalid', 'Somebody has that name already. Choose another one.')
    this.sql.run('UPDATE users SET name = ?, name_key = ? WHERE id = ?', name, nameKey(name), user.id)
    return toUser(this.row(user.id)!)
  }

  async changePassword(current: Session, password: string, next: string, address: string): Promise<void> {
    checkPassword(next, current.user.name)
    await this.confirm(current.user, password, address)
    this.sql.run('UPDATE users SET password = ? WHERE id = ?', await this.hash(next), current.user.id)
    this.endDevice(current, null)
  }

  async newRecovery(user: User, password: string, address: string): Promise<string> {
    await this.confirm(user, password, address)
    const recovery = makeCode(5)
    this.sql.run('UPDATE users SET recovery = ? WHERE id = ?', fingerprint(tidyCode(recovery)), user.id)
    return recovery
  }

  /** Makes sure that somebody may delete an account. What is left of it is for others to clear away. */
  async confirmDelete(user: User, password: string | null, address: string): Promise<void> {
    if (user.name !== null) await this.confirm(user, password ?? '', address)
    if (user.role === 'admin' && this.admins() === 1 && this.sql.value<number>('SELECT COUNT(*) FROM users WHERE name IS NOT NULL')! > 1) {
      throw new AppError('invalid', 'You are the only one who runs this website. Let somebody else do that first.')
    }
  }

  remove(id: string): void {
    this.sql.run('DELETE FROM users WHERE id = ?', id)
  }

  /** Remembers that there is something in a library somebody would miss. */
  markUsed(id: string): void {
    this.sql.run('UPDATE users SET used = 1 WHERE id = ? AND used = 0', id)
  }

  // ─── Running the place ────────────────────────────────────────────────────

  private admins(): number {
    return this.sql.value<number>(`SELECT COUNT(*) FROM users WHERE role = 'admin'`) ?? 0
  }

  get needsAdmin(): boolean {
    return this.admins() === 0
  }

  /** A code that makes one account the one that runs the website. Only whoever can see the server's output has it. */
  issueAdminCode(): string {
    const code = makeCode(3)
    this.sql.run(`INSERT INTO facts (name, value) VALUES ('adminCode', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value`, fingerprint(tidyCode(code)))
    return code
  }

  private isAdminCode(code: string): boolean {
    const expected = this.sql.value<string>(`SELECT value FROM facts WHERE name = 'adminCode'`)
    return expected !== undefined && timingSafeEqual(Buffer.from(expected), Buffer.from(fingerprint(tidyCode(code))))
  }

  becomeAdmin(user: User, code: string, address: string): User {
    const now = this.now()
    if (user.name === null) throw new AppError('invalid', 'Give this library a name and a password first.')
    if (!this.byAddress.allows(address, now)) throw tooMany(this.byAddress.wait(address, now))
    if (!this.isAdminCode(code)) {
      this.byAddress.note(address, now)
      throw new AppError('unauthorised', 'That code isn’t valid. The server writes down a new one each time it starts without anybody to run it.')
    }
    this.sql.run(`DELETE FROM facts WHERE name = 'adminCode'`)
    this.sql.run(`UPDATE users SET role = 'admin' WHERE id = ?`, user.id)
    return toUser(this.row(user.id)!)
  }

  people(text: string, offset: number): { items: Person[]; total: number } {
    const like = `%${escapeLike(nameKey(text.trim()))}%`
    return {
      items: this.sql
        .all<UserRow>(`SELECT * FROM users WHERE name IS NOT NULL AND name_key LIKE ? ESCAPE '\\' ORDER BY role, name_key LIMIT 50 OFFSET ?`, like, offset)
        .map((row) => ({ id: row.id, name: row.name!, role: row.role, createdAt: row.created_at, seenAt: row.seen_at })),
      total: this.sql.value<number>(`SELECT COUNT(*) FROM users WHERE name IS NOT NULL AND name_key LIKE ? ESCAPE '\\'`, like) ?? 0
    }
  }

  setRole(id: string, role: Account['role']): void {
    const row = this.row(id)
    if (!row || row.name === null) throw new AppError('not-found', 'That account is gone.')
    if (row.role === 'admin' && role !== 'admin' && this.admins() === 1) throw new AppError('invalid', 'Somebody has to run this website.')
    this.sql.run('UPDATE users SET role = ? WHERE id = ?', role, id)
  }

  counts(): { accounts: number; guests: number; seenToday: number } {
    const count = (where: string, ...params: unknown[]) => this.sql.value<number>(`SELECT COUNT(*) FROM users WHERE ${where}`, ...params) ?? 0
    return { accounts: count('name IS NOT NULL'), guests: count('name IS NULL'), seenToday: count('seen_at > ?', this.now() - DAY) }
  }

  // ─── Invitations ──────────────────────────────────────────────────────────

  invites(): Invite[] {
    return this.sql
      .all<InviteRow>('SELECT i.*, u.name AS used_name FROM invites i LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC LIMIT 200')
      .map((row) => ({
        code: row.code.match(/.{4}/g)!.join('-'),
        note: row.note,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        usedBy: row.used_by && (row.used_name ?? 'A guest'),
        usedAt: row.used_by === null ? null : row.used_at
      }))
  }

  invite(by: User, note: string, days: number): void {
    const now = this.now()
    this.sql.run('DELETE FROM invites WHERE expires_at < ?', now - 30 * DAY)
    this.sql.run('INSERT INTO invites (code, note, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', tidyCode(makeCode(3)), note.trim(), by.id, now, now + days * DAY)
  }

  withdrawInvite(code: string): void {
    this.sql.run('DELETE FROM invites WHERE code = ?', tidyCode(code))
  }

  // ─── Cleaning up ──────────────────────────────────────────────────────────

  /** Guests who won't come back. Their libraries can go as well. */
  leftBehind(limit = 200): string[] {
    const now = this.now()
    return this.sql
      .all<{ id: string }>('SELECT id FROM users WHERE name IS NULL AND seen_at < CASE used WHEN 1 THEN ? ELSE ? END LIMIT ?', now - GUEST_LIFE, now - UNUSED_LIFE, limit)
      .map(({ id }) => id)
  }

  knows(id: string): boolean {
    return this.row(id) !== undefined
  }
}

function tooMany(ms: number): AppError {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE))
  return new AppError('rate-limited', `Too many attempts. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`)
}
