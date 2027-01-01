/** Facts about the application itself. Nothing user-specific belongs here. */

export const APP_NAME = 'Kuro'
export const APP_NAME_JA = '黒'
export const APP_TAGLINE = 'Your manga. Your world.'
export const APP_VERSION = '1.0.0'
export const APP_DEVELOPER = 'RH8'
export const APP_ID = 'com.rh8.kuro'

/** How Kuro introduces itself to every service it contacts. MangaDex requires an honest, non-browser name. */
export const HTTP_USER_AGENT = `${APP_NAME}/${APP_VERSION}`

/**
 * HTTPS folder holding `latest.yml` and the installer produced by `npm run dist`.
 * Leave empty to ship a build that never contacts an update server.
 */
export const UPDATE_FEED_URL: string = ''

/** Custom schemes: one serves the interface, the other serves every image in the app. */
export const APP_SCHEME = 'kuro-app'
export const APP_HOST = 'kuro'
export const IMAGE_SCHEME = 'kuro-img'

/** Loopback port used only while an AniList or MyAnimeList sign-in is in progress. */
export const OAUTH_PORT = 43217
export const ANILIST_REDIRECT = `http://127.0.0.1:${OAUTH_PORT}/anilist`
export const MAL_REDIRECT = `http://127.0.0.1:${OAUTH_PORT}/myanimelist`
