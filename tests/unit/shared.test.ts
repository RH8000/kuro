import { describe, expect, it } from 'vitest'
import { checkRating, checkTitle, isHiddenTag } from '@shared/content-filter'
import { naturalCompare, parseChapterName, safeFileName, titleKey } from '@shared/filenames'
import { dayKey, formatBytes, formatDuration, formatRelative, languageName, shiftDay } from '@shared/format'
import { splitId } from '@shared/ids'
import { catalogueAddress, OPDS_SERVERS, separateKey, serverOf } from '@shared/opds-servers'
import { DEFAULT_SETTINGS, HOME_SECTIONS, mergeSettings } from '@shared/settings'
import { normaliseSettings } from '@shared/settings-schema'
import { comboFromEvent, DEFAULT_SHORTCUTS, findConflicts, matchesShortcut, passesWebsite, WEB_SHORTCUTS, type KeyPress, type ShortcutId } from '@shared/shortcuts'
import { buildSpreads, spreadIndexOf } from '@shared/spreads'
import { BUILT_IN_THEMES, contrastRatio, resolveTheme, themeVariables } from '@shared/themes'
import { chooseTitle } from '@shared/titles'

describe('file names', () => {
  it('sorts pages naturally, folder by folder', () => {
    const files = ['c2/10.jpg', 'c10/1.jpg', 'c2/9.jpg', 'c2/cover.jpg', 'c1/002.png', 'c1/1.png']
    expect(files.sort(naturalCompare)).toEqual(['c1/1.png', 'c1/002.png', 'c2/9.jpg', 'c2/10.jpg', 'c2/cover.jpg', 'c10/1.jpg'])
  })

  it.each([
    ['Yotsuba v02 c013.5 [Group] (Digital).cbz', 'Yotsuba', '2', '13.5', null],
    ['Blue Box - Chapter 12 - Rainy Day.cbz', 'Blue Box', null, '12', 'Rainy Day'],
    ['One_Piece_1044.cbz', 'One Piece', null, '1044', null],
    ['Series.Name.v01.c007.zip', 'Series Name', '1', '7', null],
    ['Vol. 3 Ch. 21.5', '', '3', '21.5', null],
    ['Berserk Volume 41.cbr', 'Berserk', '41', null, null],
    ['第12話', '', null, '12', null],
    ['よつばと 第3巻.cbz', 'よつばと', '3', null, null],
    ['20th Century Boys 05.cbz', '20th Century Boys', null, '5', null],
    ['Monster #18 (2001).cbr', 'Monster', null, '18', null],
    ['Akira (1984).cbz', 'Akira', null, null, null],
    ['Tokyo 2020.pdf', 'Tokyo 2020', null, null, null],
    ['A Silent Voice.pdf', 'A Silent Voice', null, null, null]
  ])('reads %s', (name, series, volume, number, title) => {
    expect(parseChapterName(name)).toEqual({ series, volume, number, title })
  })

  it('produces safe Windows names', () => {
    expect(safeFileName('Re:Zero / "Arc" <1>?*')).toBe('Re Zero Arc 1')
    expect(safeFileName('con')).toBe('con_')
    expect(safeFileName('..')).toBe('untitled')
    expect(safeFileName('Name. ')).toBe('Name')
  })

  it('compares titles loosely', () => {
    expect(titleKey('Pokémon: Adventures!')).toBe(titleKey('pokemon adventures'))
    expect(titleKey('進撃の巨人')).toBe('進撃の巨人')
  })
})

describe('formatting', () => {
  it('formats sizes and durations', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(734_003_200)).toBe('700 MB')
    expect(formatDuration(42_000)).toBe('42s')
    expect(formatDuration(3_600_000)).toBe('1h')
    expect(formatDuration(3_720_000)).toBe('1h 2m')
  })

  it('describes past times', () => {
    const now = 1_700_000_000_000
    expect(formatRelative(now - 10_000, now)).toBe('just now')
    expect(formatRelative(now - 3_600_000, now)).toBe('1 hour ago')
    expect(formatRelative(now - 3 * 86_400_000, now)).toBe('3 days ago')
  })

  it('steps over daylight-saving changes and month ends', () => {
    expect(shiftDay('2026-03-28', 2)).toBe('2026-03-30')
    expect(shiftDay('2024-03-01', -1)).toBe('2024-02-29')
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  it('names provider-specific languages', () => {
    expect(languageName('es-la')).toBe('Spanish (Latin America)')
    expect(languageName('nl')).toBe('Dutch')
  })
})

describe('ids', () => {
  it('only splits on the first colon', () => {
    expect(splitId('opds-1:https://host.test/feed')).toEqual({ sourceId: 'opds-1', key: 'https://host.test/feed' })
  })
})

describe('addresses of comic servers', () => {
  it('completes what someone types', () => {
    expect(catalogueAddress('komga', ' 192.168.1.20 ')).toBe('http://192.168.1.20:25600/opds/v1.2/catalog')
    expect(catalogueAddress('komga', 'nas.local:8081/komga/')).toBe('http://nas.local:8081/komga/opds/v1.2/catalog')
    expect(catalogueAddress('stump', '[fd00::5]')).toBe('http://[fd00::5]:10801/opds/v1.2/catalog')
    // A name on the internet most likely has a certificate, and then the usual port.
    expect(catalogueAddress('codex', 'comics.example.com')).toBe('https://comics.example.com/opds/v1.2/')
    expect(catalogueAddress('calibre', 'https://books.example.com:8443')).toBe('https://books.example.com:8443/opds')
    expect(catalogueAddress('kavita', 'nas')).toBe('http://nas:5000/api/opds/{key}')
  })

  it('leaves an address alone that already leads to a catalogue', () => {
    expect(catalogueAddress('komga', 'http://nas:25600/opds/v1.2/series/12')).toBe('http://nas:25600/opds/v1.2/series/12')
    expect(catalogueAddress('kavita', 'http://nas:5000/api/opds/{key}')).toBe('http://nas:5000/api/opds/{key}')
    expect(catalogueAddress('kavita', 'http://nas:5000/api/opds/')).toBe('http://nas:5000/api/opds/{key}')
    expect(catalogueAddress('other', ' http://nas/feeds/comics?all=1 ')).toBe('http://nas/feeds/comics?all=1')
  })

  it('recognises each server by its own address', () => {
    for (const { id, port, path } of OPDS_SERVERS) if (port) expect(serverOf(`http://nas:${port}${path}`)).toBe(id)
    expect(serverOf('http://nas:5000/api/opds/0a1b2c3d-4e5f')).toBe('kavita')
    expect(serverOf('https://books.example.com/opds')).toBe('other')
    expect(serverOf('192.168.1.20')).toBe('other')
  })

  it('takes the key out of an address, wherever it is', () => {
    expect(separateKey('http://nas:5000/api/opds/0a1b2c3d-4e5f')).toEqual({ address: 'http://nas:5000/api/opds/{key}', key: '0a1b2c3d-4e5f' })
    expect(separateKey('http://nas:10801/opds/stump_abc_def/v1.2/catalog')).toEqual({ address: 'http://nas:10801/opds/{key}/v1.2/catalog', key: 'stump_abc_def' })
    expect(separateKey('https://a.test/opds?lang=en&apikey=s%26cret')).toEqual({ address: 'https://a.test/opds?lang=en&apikey={key}', key: 's&cret' })
    for (const plain of ['http://nas:25600/opds/v1.2/catalog', 'http://nas:5000/api/opds/{key}', 'https://a.test/opds?key={key}', 'http://nas/api/opds/v1.2']) {
      expect(separateKey(plain)).toEqual({ address: plain, key: null })
    }
  })

  it('stays calm while an address is still being typed', () => {
    for (const typed of ['', 'h', 'http:', 'http://', 'http://[', '%', 'nas/%zz', 'http://nas/%', '://', 'ftp://nas']) {
      for (const { id } of OPDS_SERVERS) expect(() => [catalogueAddress(id, typed), serverOf(typed), separateKey(typed)]).not.toThrow()
    }
  })
})

describe('titles', () => {
  const titles = [
    { lang: 'ja-ro', title: 'Haimiya-senpai wa Kowakute Kawaii' },
    { lang: 'ja', title: '灰宮先輩は怖くてかわいい' },
    { lang: 'en', title: 'Haimiya Is Scary Cute' }
  ]
  it('follows the preference and falls back sensibly', () => {
    expect(chooseTitle(titles, 'english', 'ja')).toBe('Haimiya Is Scary Cute')
    expect(chooseTitle(titles, 'romanised', 'ja')).toBe('Haimiya-senpai wa Kowakute Kawaii')
    expect(chooseTitle(titles, 'original', 'ja')).toBe('灰宮先輩は怖くてかわいい')
    expect(chooseTitle([{ lang: 'ko', title: '나' }], 'english', 'ko')).toBe('나')
  })
})

describe('content filter', () => {
  it('never allows adult ratings', () => {
    expect(checkRating('erotica', 'teen')).toBe('adult')
    expect(checkRating('pornographic', 'teen')).toBe('adult')
    expect(checkRating('suggestive', 'safe')).toBe('needs-teen')
    expect(checkRating('suggestive', 'teen')).toBe('allowed')
    expect(checkRating('safe', 'safe')).toBe('allowed')
  })

  it('keeps restricted themes out even when a title is rated as safe', () => {
    const title = (tag: string) => ({ contentRating: 'safe' as const, tags: [{ name: 'Romance' }, { name: tag }] })
    for (const tag of ['Sexual Violence', 'loli', 'Shota', 'INCEST']) expect(checkTitle(title(tag), 'teen')).toBe('restricted')
    expect(checkTitle(title('Comedy'), 'safe')).toBe('allowed')
    expect(checkTitle({ contentRating: 'suggestive', tags: [] }, 'safe')).toBe('needs-teen')
    expect(isHiddenTag('Gore', false)).toBe(false)
    expect(isHiddenTag('Gore', true)).toBe(true)
  })
})

describe('settings', () => {
  it('fills in anything missing or invalid without losing the rest', () => {
    const settings = normaliseSettings({
      reader: { mode: 'webtoon', zoom: 900, pageGap: 'wide' },
      appearance: { accent: 'javascript:alert(1)', artwork: { opacity: 40, unknown: true } },
      nonsense: { a: 1 }
    })
    expect(settings.reader.mode).toBe('webtoon')
    expect(settings.reader.zoom).toBe(1)
    expect(settings.reader.pageGap).toBe(12)
    expect(settings.appearance.accent).toBeNull()
    expect(settings.appearance.artwork).toEqual({ asset: null, opacity: 40, blur: 12 })
    expect(settings).not.toHaveProperty('nonsense')
  })

  it('returns the defaults for an empty or corrupt store', () => {
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(normaliseSettings('broken')).toEqual(DEFAULT_SETTINGS)
  })

  it('puts new rows on Home where they belong, and leaves the others where someone put them', () => {
    const order = (sections: { id: string; visible: boolean }[]) => normaliseSettings({ home: { sections } }).home.sections.map(({ id }) => id)
    const usual = HOME_SECTIONS.map(({ id }) => id)
    const before = usual.filter((id) => id !== 'official')
    expect(usual.indexOf('official')).toBe(usual.indexOf('recentlyUpdated') + 1)
    expect(order(before.map((id) => ({ id, visible: true })))).toEqual(usual)
    const own = before.toReversed()
    const result = order(own.map((id) => ({ id, visible: id !== 'recentlyUpdated' })))
    expect(result.filter((id) => id !== 'official')).toEqual(own)
    expect(result.indexOf('official')).toBe(result.indexOf('recentlyUpdated') + 1)
    expect(normaliseSettings({ home: { sections: [{ id: 'official', visible: false }] } }).home.sections).toContainEqual({ id: 'official', visible: false })
  })

  it('merges nested options without mutating the original', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { integrations: { discord: { ...DEFAULT_SETTINGS.integrations.discord, enabled: true } } })
    expect(next.integrations.discord.enabled).toBe(true)
    expect(next.integrations.anilist).toEqual(DEFAULT_SETTINGS.integrations.anilist)
    expect(DEFAULT_SETTINGS.integrations.discord.enabled).toBe(false)
  })
})

describe('shortcuts', () => {
  it('leave everything that could be typed to a website, but always offer a way around it', () => {
    for (const combo of ['Ctrl+N', 'Ctrl+F', 'Alt+ArrowLeft', 'F11', 'Escape']) expect(passesWebsite(combo), combo).toBe(true)
    for (const combo of ['N', 'F', 'Space', 'Shift+N', 'ArrowRight', 'Home']) expect(passesWebsite(combo), combo).toBe(false)
    for (const id of ['nextChapter', 'previousChapter', 'search', 'favourite', 'fullscreen', 'exit', 'back'] satisfies ShortcutId[]) {
      expect(DEFAULT_SHORTCUTS[id].some(passesWebsite), id).toBe(true)
    }
  })

  const press = (key: string, code: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
    key,
    code,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...modifiers
  })

  it('recognises the default combinations', () => {
    expect(matchesShortcut(press('f', 'KeyF', { ctrlKey: true }), DEFAULT_SHORTCUTS.search)).toBe(true)
    expect(matchesShortcut(press('f', 'KeyF'), DEFAULT_SHORTCUTS.search)).toBe(false)
    expect(matchesShortcut(press(' ', 'Space', { shiftKey: true }), DEFAULT_SHORTCUTS.previousPage)).toBe(true)
    expect(matchesShortcut(press(',', 'Comma', { ctrlKey: true }), DEFAULT_SHORTCUTS.settings)).toBe(true)
    expect(matchesShortcut(press('+', 'Equal', { shiftKey: true }), DEFAULT_SHORTCUTS.zoomIn)).toBe(true)
    expect(matchesShortcut(press('=', 'Equal'), DEFAULT_SHORTCUTS.zoomIn)).toBe(true)
    expect(matchesShortcut(press('0', 'Digit0'), DEFAULT_SHORTCUTS.zoomReset)).toBe(true)
  })

  it('leave browsers the keys they need for themselves', () => {
    const taken = ['Ctrl+N', 'Ctrl+T', 'Ctrl+W', 'Ctrl+P', 'Ctrl+F', 'Ctrl+D', 'Ctrl+L', 'Ctrl+Plus', 'Ctrl+Minus', 'Ctrl+0']
    expect(Object.values(WEB_SHORTCUTS).flat().filter((combo) => taken.includes(combo))).toEqual([])
  })

  it('ignores lone modifiers and normalises digits', () => {
    expect(comboFromEvent(press('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull()
    expect(comboFromEvent(press('!', 'Digit1', { shiftKey: true }))).toBe('Shift+1')
  })

  it('ships without conflicts and detects new ones', () => {
    for (const [id, combos] of Object.entries(DEFAULT_SHORTCUTS)) {
      for (const combo of combos) {
        expect(findConflicts(DEFAULT_SHORTCUTS, id as keyof typeof DEFAULT_SHORTCUTS, combo)).toEqual([])
      }
    }
    for (const [id, combos] of Object.entries(WEB_SHORTCUTS)) {
      for (const combo of combos) expect(findConflicts(WEB_SHORTCUTS, id as ShortcutId, combo), combo).toEqual([])
    }
    expect(findConflicts(DEFAULT_SHORTCUTS, 'nextChapter', 'P').map((entry) => entry.id)).toEqual(['previousChapter'])
  })
})

describe('page spreads', () => {
  const tall = { width: 1000, height: 1500 }
  const wide = { width: 2000, height: 1500 }
  const pages = (spreads: ReturnType<typeof buildSpreads>) =>
    spreads.map((spread) => spread.slots.map((slot) => (slot.part === 'whole' ? slot.page : `${slot.page}${slot.part[0]}`)))
  const base = { layout: 'double', coverAlone: true, widePages: 'spread', rightToLeft: true } as const

  it('keeps the cover and wide pages by themselves', () => {
    expect(pages(buildSpreads([tall, tall, tall, wide, tall, tall], base))).toEqual([[0], [1, 2], [3], [4, 5]])
    expect(pages(buildSpreads([tall, tall, wide, tall], base))).toEqual([[0], [1], [2], [3]])
  })

  it('can pair from the first page', () => {
    expect(pages(buildSpreads([tall, tall, tall], { ...base, coverAlone: false }))).toEqual([[0, 1], [2]])
  })

  it('splits wide pages in reading order', () => {
    const options = { ...base, layout: 'single', widePages: 'split' } as const
    expect(pages(buildSpreads([tall, wide], options))).toEqual([[0], ['1r'], ['1l']])
    expect(pages(buildSpreads([tall, wide], { ...options, rightToLeft: false }))).toEqual([[0], ['1l'], ['1r']])
  })

  it('treats pages of unknown size as normal and finds the spread for a page', () => {
    const spreads = buildSpreads([null, null, null, null], base)
    expect(pages(spreads)).toEqual([[0], [1, 2], [3]])
    expect(spreadIndexOf(spreads, 2)).toBe(1)
    expect(spreadIndexOf(spreads, 99)).toBe(0)
  })
})

describe('themes', () => {
  it.each(BUILT_IN_THEMES.map((theme) => [theme.name, theme] as const))('%s is readable', (_name, theme) => {
    const variables = themeVariables(theme)
    expect(contrastRatio(theme.colors.text, theme.colors.background)).toBeGreaterThan(12)
    expect(contrastRatio(theme.colors.textMuted, theme.colors.background)).toBeGreaterThan(4.5)
    expect(contrastRatio(variables['--k-accent-text']!, theme.colors.background)).toBeGreaterThan(4.5)
    expect(contrastRatio(variables['--k-on-accent']!, theme.colors.accent)).toBeGreaterThan(3.9)
  })

  it('rebuilds surfaces around a custom background', () => {
    const light = resolveTheme(BUILT_IN_THEMES[0]!, '#FF0000', '#FFFFFF')
    expect(light.scheme).toBe('light')
    expect(light.colors.accent).toBe('#FF0000')
    expect(contrastRatio(light.colors.text, light.colors.background)).toBeGreaterThan(12)
  })
})
