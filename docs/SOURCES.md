# Source files

Kuro usually works out a website from its address alone: choose **Sources → Add a source** and paste it. A source file is for the rest: websites Kuro misunderstands, and websites that answer with data instead of pages. It is also how sources are shared.

A file holds addresses and places on web pages, never code. Kuro only uses it to read what the website shows every visitor. Files for websites that stay in the browser, and for those of the publishers, are refused, just like their addresses.

**The easiest way to start** is to add the website, choose **Save as a file…** in the menu on its card and change what is wrong.

**To try a file**, drop it on the Kuro window, or choose **Add a source → A source file**. The preview shows what works, and nothing is added until you choose **Add source**. After changing the file, drop it again. As long as its `id` stays the same, it replaces the source and everything you read from it stays as it is.

## A small file

```json
{
  "kind": "kuro-source",
  "version": 1,
  "id": "example-comics",
  "name": "Example Comics",
  "site": "https://comics.example.com/",
  "browse": { "url": "/comics?page={page}" },
  "series": { "address": "/comic/*" },
  "chapters": { "address": "{series}/*" }
}
```

This says where the list of series is and what the addresses of series and chapters look like. Kuro looks for everything else by itself: titles, covers, descriptions, names and dates of chapters, their order, and which pictures are pages.

If it gets something wrong, say where that is:

```json
{
  "kind": "kuro-source",
  "version": 1,
  "id": "example-comics",
  "name": "Example Comics",
  "site": "https://comics.example.com/",
  "language": "en",
  "browse": { "url": "/comics?page={page}", "items": ".grid .card", "link": "h3 a", "title": "h3", "cover": "img@data-src" },
  "search": { "url": "/search?q={query}" },
  "series": {
    "address": "/comic/*",
    "title": "h1",
    "cover": "img.cover",
    "description": ".description",
    "authors": "a[href^='/author/']",
    "tags": "a[href^='/genre/']"
  },
  "chapters": { "address": "{series}/*", "items": ".chapter-list li", "link": "a", "name": "a", "date": "time", "order": "newest-first" },
  "pages": { "items": ".reading-content img" }
}
```

## Rules: where something is

On a web page, a rule is a CSS selector. `@name` at the end reads an attribute, as in `img@data-src`. Inside a list, rules start at the entry, and `@name` alone reads an attribute of the entry itself.

In a JSON reply, a rule is a path such as `data.title`. `*` stands for every entry, as in `chapters.*.id`, and `@key` at the end reads the name of an entry instead of its value.

Without an attribute, Kuro takes what makes sense: the address of a link, the real address of a picture even if a script loads it later, and otherwise the text.

A rule can also be:

- **An object**, to change what was found. `match` is a regular expression that keeps its first group, or the whole match if it has none. Whatever doesn’t match is left out. `make` writes the result, with `$0` for the whole match and `$1` for the first group: `{ "from": "a@href", "match": "id=(\\d+)", "make": "/series/$1" }`.
- **A list**. The first rule that finds something counts: `["h1.title", "h1"]`.

## Addresses

Addresses start with `https://`, or with `/` for the website in `site`. Those that say what a series or chapter looks like can have wild parts:

| Part | Stands for |
| --- | --- |
| `*` | One part of the address, as in `/comic/*` |
| `**` | Any number of parts |
| `{number}` | A number |
| `{series}` | The address of the series |
| `{id}` | The last part of that address, or the last value after its question mark |

## Everything a file can say

Only `kind`, `version`, `id`, `name` and `site` are always needed, together with at least one of `titles`, `browse`, `search` and `series.address`.

| Entry | Meaning |
| --- | --- |
| `kind`, `version` | Always `"kuro-source"` and `1` |
| `id` | Small letters, digits and single dashes. Keep it when you improve a file. |
| `name` | What the source is called |
| `site` | The front page of the website |
| `description`, `credit`, `madeBy` | A sentence about the source, a line shown at the end of chapters, and who made the file |
| `language` | Language of the chapters, such as `en` or `pt-br` |
| `originalLanguage` | Language the comics were first published in, such as `ja`. It decides which way they are read. |
| `rating` | `"everyone"` or `"teen"`. Without it, series count as unrated. A new source for teens can only be added with the Teen content filter. |
| `longStrip` | `true` if chapters are one long strip. Without it, Kuro goes by genres such as Webtoon and by the shape of the first pages. |
| `requestsPerSecond` | From 0.1 to 5, if the website asks for a certain pace |
| `example` | Address of a series to try the source with |
| `titles` | For websites with a few known comics: a list of `title`, `address` (the page with the chapters) and, if you like, `cover`, `description` and `authors` |

### `browse` and `search`

| Entry | Meaning |
| --- | --- |
| `url` | Address of the list. `{page}` counts up, and `{query}` is what someone searches for. |
| `firstPage` | Number of the first page, if it isn’t 1 |
| `within` | The part of the page that holds the list |
| `items` | Each entry. Without it, every link that looks like `series.address` is one. |
| `link`, `title`, `cover` | Rules inside an entry |
| `next` | Link to the rest of the list, if its pages have no numbers |

If everything is on one page, Kuro can search it without `search`.

### `series`

`address` says what the address of a series looks like. `title`, `cover`, `description`, `authors`, `artists`, `tags`, `status` and `year` are rules. `page` is a rule for the page people should see, if the series is read from a JSON reply.

### `chapters`

| Entry | Meaning |
| --- | --- |
| `url` | Address of the list, if it isn’t on the page of the series. It can use `{series}` and `{id}`. |
| `address` | What the address of a chapter looks like |
| `within`, `items`, `link`, `next` | As in `browse` |
| `name` | What a chapter is called. Kuro reads its number and volume from that. |
| `number`, `volume`, `date` | Rules, if the name doesn’t say |
| `order` | `"newest-first"` or `"oldest-first"`, if Kuro can’t tell from numbers and dates |
| `together`, `starts` | See “One picture to a page” |

### `pages`

| Entry | Meaning |
| --- | --- |
| `url` | Address of the pictures, if they aren’t on the page of the chapter. It can use `{chapter}` and `{id}`, the last part of the chapter’s address. |
| `within`, `items` | The part of the page that holds the pictures, and each picture |
| `links` | Links to every page of the chapter, if there is one picture on each |
| `continues`, `next` | See “One picture to a page” |

`items` and `within` count exactly as written. If they find nothing, Kuro doesn’t look elsewhere.

## One picture to a page

Many webcomics have a page of their own for every strip. There are three ways to turn them into chapters:

- **The website lists every page.** `"together": 25` puts 25 at a time together, and `"together": "name"` those with names like “The Red Hall 1” and “The Red Hall 2”.
- **It lists every page and says where chapters begin.** `starts` is a selector for the links to the first pages.
- **It only lists the first page of each chapter.** With `"continues": true` in `pages`, Kuro turns pages until the next chapter begins. `next` is a rule for the link to the following page, if Kuro doesn’t find it.

A website about a single comic looks like this:

```json
{
  "kind": "kuro-source",
  "version": 1,
  "id": "teapot-and-fox",
  "name": "Teapot & Fox",
  "site": "https://fox.example.com/",
  "language": "en",
  "originalLanguage": "en",
  "titles": [{ "title": "Teapot & Fox", "address": "https://fox.example.com/archive", "authors": ["Ines Falk Berger"] }],
  "chapters": { "address": "/strip/{number}", "together": 25 },
  "pages": { "items": "#comic img" }
}
```

## Websites that answer with JSON

Say a website answers like this:

| Address | Reply |
| --- | --- |
| `/api/series?page=1` | `{ "series": [{ "slug": "night-ferry", "name": "Night Ferry", "art": "/art/night-ferry.jpg" }] }` |
| `/api/series/night-ferry` | `{ "data": { "name": "Night Ferry", "writer": "Ines Falk", "state": "finished" } }` |
| `/api/series/night-ferry/chapters` | `{ "chapters": [{ "id": "night-ferry.3", "number": 3, "name": "Part 3", "published": "2026-03-10" }] }` |
| `/api/chapters/night-ferry.3` | `{ "pages": [{ "file": "/scans/night-ferry.3/1.jpg" }] }` |

Then this file describes it:

```json
{
  "kind": "kuro-source",
  "version": 1,
  "id": "paper-boat",
  "name": "Paper Boat",
  "site": "https://boat.example.com/",
  "language": "en",
  "browse": {
    "url": "/api/series?page={page}",
    "items": "series.*",
    "link": { "from": "slug", "make": "/api/series/$0" },
    "title": "name",
    "cover": "art"
  },
  "series": { "address": "/api/series/*", "title": "data.name", "authors": "data.writer", "status": "data.state" },
  "chapters": {
    "url": "{series}/chapters",
    "address": "/api/chapters/*",
    "items": "chapters.*",
    "link": { "from": "id", "make": "/api/chapters/$0" },
    "number": "number",
    "name": "name",
    "date": "published"
  },
  "pages": { "items": "pages.*.file" }
}
```

## Limits

- Kuro reads up to 40 web pages for a list of chapters, and up to 400 for one chapter.
- Pages that need a script, a sign-in, an age check or a form sent with POST can’t be described.
- A chapter that is only a list of links to single strips can’t be read as one.
- A file can have up to 200,000 characters.
