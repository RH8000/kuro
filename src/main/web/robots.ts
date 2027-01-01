/** `robots.txt`: where a website asks programs to stay away, and how much time to leave between visits. */

export interface RobotRules {
  /** `path` is everything after the name of the website. */
  allows(path: string): boolean
  /** Seconds between two requests. */
  delay: number | null
}

interface Rule {
  allow: boolean
  pattern: string
}

const MAX_RULES = 3000

export const NO_RULES: RobotRules = { allows: () => true, delay: null }

/** Follows the standard (RFC 9309): the rules for this program, or else those for everyone. */
export function parseRobots(text: string, program: string): RobotRules {
  const groups: { programs: string[]; rules: Rule[]; delay: number | null }[] = []
  let current: (typeof groups)[number] | null = null
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const [, field = '', value = ''] = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line) ?? []
    const content = value.trim()
    if (/^user-agent$/i.test(field)) {
      // Several names in a row share the rules that follow them.
      if (!current || current.rules.length > 0 || current.delay !== null) groups.push((current = { programs: [], rules: [], delay: null }))
      current.programs.push(content.toLowerCase())
    } else if (current && /^(?:dis)?allow$/i.test(field)) {
      if (content && current.rules.length < MAX_RULES) current.rules.push({ allow: /^allow$/i.test(field), pattern: content })
      // An empty one still ends the list of names.
      else if (!content) current.delay ??= null
    } else if (current && /^crawl-delay$/i.test(field) && Number(content) > 0) current.delay = Number(content)
  }
  const own = groups.filter(({ programs }) => programs.some((name) => name.split('/')[0] === program.toLowerCase()))
  const chosen = own.length ? own : groups.filter(({ programs }) => programs.includes('*'))
  const rules = chosen.flatMap((group) => group.rules)
  return {
    delay: chosen.map((group) => group.delay).find((delay) => delay !== null) ?? null,
    allows: (path) => {
      let best: Rule | null = null
      for (const rule of rules) {
        if (!covers(rule.pattern, path)) continue
        // The most exact rule counts, and permission wins a tie.
        if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule
      }
      return best?.allow ?? true
    }
  }
}

/** `*` stands for anything, and `$` for the end of the address. */
function covers(pattern: string, path: string): boolean {
  const toEnd = pattern.endsWith('$')
  const pieces = (toEnd ? pattern.slice(0, -1) : pattern).split('*')
  if (!path.startsWith(pieces[0]!)) return false
  let position = pieces[0]!.length
  for (const [index, piece] of pieces.entries()) {
    if (index === 0) continue
    if (toEnd && index === pieces.length - 1) return path.length - piece.length >= position && path.endsWith(piece)
    const found = path.indexOf(piece, position)
    if (found < 0) return false
    position = found + piece.length
  }
  return !toEnd || position === path.length
}
