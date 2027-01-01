import type { KuroBridge } from '../shared/ipc'

declare global {
  interface Window {
    /** Provided by the preload script. */
    readonly kuro: KuroBridge
  }
}
