/**
 * Passwords and access tokens. They are encrypted with a key that Windows ties to the signed-in
 * user (DPAPI, through Electron's safeStorage) before they reach the database, and they are never
 * sent to the interface or written to a backup.
 */

import { AppError } from '@shared/errors'
import type { DbClient } from '../db/database'

export interface Cipher {
  available(): Promise<boolean>
  encrypt(text: string): Promise<Uint8Array>
  decrypt(data: Uint8Array): Promise<string>
}

export class CredentialStore {
  constructor(
    private readonly db: DbClient,
    private readonly cipher: Cipher
  ) {}

  available(): Promise<boolean> {
    return this.cipher.available()
  }

  async get(name: string): Promise<string | null> {
    const stored = await this.db.system.credential(name)
    if (!stored) return null
    try {
      return await this.cipher.decrypt(stored)
    } catch {
      // Happens after moving the data folder to another computer or Windows account.
      return null
    }
  }

  async set(name: string, value: string): Promise<void> {
    if (!(await this.cipher.available())) {
      throw new AppError('unavailable', 'Windows cannot protect passwords right now, so Kuro did not store it.')
    }
    await this.db.system.saveCredential(name, await this.cipher.encrypt(value))
  }

  async delete(name: string): Promise<void> {
    await this.db.system.deleteCredential(name)
  }

  async has(name: string): Promise<boolean> {
    return (await this.db.system.credentialNames()).includes(name)
  }

  async getJson<T>(name: string): Promise<T | null> {
    const text = await this.get(name)
    if (text === null) return null
    try {
      return JSON.parse(text) as T
    } catch {
      return null
    }
  }

  setJson(name: string, value: unknown): Promise<void> {
    return this.set(name, JSON.stringify(value))
  }
}
