/** Webcomics that their creators put online for free, ready to become a source with one click. */

export interface Suggestion {
  name: string
  by: string
  /** Where Kuro starts to look around. */
  address: string
  description: string
  /** Who it is for, because websites don't say so in a way that Kuro could read. */
  rating: 'everyone' | 'teen'
}

export const SUGGESTIONS: readonly Suggestion[] = [
  {
    name: 'Gunnerkrigg Court',
    by: 'Tom Siddell',
    address: 'https://www.gunnerkrigg.com/',
    description: 'A girl called Antimony starts at a boarding school that lies between science and magic.',
    rating: 'everyone'
  },
  {
    name: 'Freefall',
    by: 'Mark Stanley',
    address: 'http://freefall.purrsia.com/',
    description: 'A dishonest alien captain, a wolf who is his engineer and a cheerful robot share an old spaceship.',
    rating: 'everyone'
  },
  {
    name: 'The Order of the Stick',
    by: 'Rich Burlew',
    address: 'https://www.giantitp.com/comics/oots.html',
    description: 'Stick figures on a fantasy quest, which begins as a joke about dice games and grows into an epic.',
    rating: 'teen'
  },
  {
    name: 'Girl Genius',
    by: 'Phil and Kaja Foglio',
    address: 'https://www.girlgeniusonline.com/comic.php',
    description: 'Adventure, romance and mad science in a Europe full of clanking machines.',
    rating: 'teen'
  },
  {
    name: 'xkcd',
    by: 'Randall Munroe',
    address: 'https://xkcd.com/',
    description: 'Stick figures on maths, science and everyday life.',
    rating: 'teen'
  },
  {
    name: 'Questionable Content',
    by: 'Jeph Jacques',
    address: 'https://questionablecontent.net/',
    description: 'Friends, coffee shops and talkative robots in a small town.',
    rating: 'teen'
  },
  {
    name: 'El Goonish Shive',
    by: 'Dan Shive',
    address: 'https://www.egscomics.com/',
    description: 'A group of teenagers for whom magic and transformations are part of growing up.',
    rating: 'teen'
  },
  {
    name: 'Sandra and Woo',
    by: 'Oliver Knörzer and Puri Andini',
    address: 'https://www.sandraandwoo.com/',
    description: 'A girl and her pet raccoon, who is a lot cleverer than he lets on.',
    rating: 'teen'
  },
  {
    name: 'Schlock Mercenary',
    by: 'Howard Tayler',
    address: 'https://www.schlockmercenary.com/',
    description: 'A crew of mercenaries in space. Finished, after twenty years of daily strips.',
    rating: 'teen'
  }
]
