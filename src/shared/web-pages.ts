/**
 * What the addresses of the website's pages begin with. The server knows by this list what is a page
 * and what would have to be a file, and the website finds its way by the same names.
 */
export const PAGE_PATHS = [
  'discover',
  'search',
  'library',
  'favourites',
  'history',
  'statistics',
  'sources',
  'collections',
  'settings',
  'profile',
  'manga',
  'read',
  'admin',
  'setup',
  'join',
  'sign-in'
] as const

export type PagePath = (typeof PAGE_PATHS)[number]
