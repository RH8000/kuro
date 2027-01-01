import type { KuroBridge } from '@shared/ipc'

/** What the preload script of the app has put there. The website comes with one of its own; see `@bridge` in the build. */
export const bridge: KuroBridge = window.kuro
