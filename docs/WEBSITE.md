# The Kuro website

The website is the same interface as the app, with a server behind it. People open an address and can read at once: in a browser on a computer, tablet or phone, without installing anything and without an account. It doesn't use Electron.

## Try it on your own computer

You need Node.js 22.13 or newer.

```powershell
npm.cmd ci
npm.cmd run build:web
npm.cmd run start:web
```

Open <http://127.0.0.1:8420>. The first minutes go into reading the sources, and titles appear as soon as they are found. Everything is kept in the folder `kuro-data`.

The server prints a code when it starts. Open `/setup` and enter it to become the person who runs the website. There is a new code at every start until somebody has done that.

## Put it on the internet

The website needs a server that is always on, because it holds libraries and looks at the sources in the background. GitHub Pages and other hosts for plain files can't run it. A small one is enough to begin with: one processor core, 1 GB of memory, and disk space for the cache.

**With Docker.** Point a domain at the server, then:

```sh
cp deploy/example.env deploy/.env     # and write the domain into it
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml logs kuro     # shows the code for /setup
```

Caddy gets the certificate and renews it. To update, run `git pull` and the second command again. The `Dockerfile` also works on hosts that build containers themselves and put HTTPS in front of them. Give those a permanent volume at `/data`, and set `KURO_PUBLIC_URL` and `KURO_PROXIES=1`.

**Without Docker.** Build it as above and start `node dist/server/index.js` as a service, either behind a web server of your own or with `KURO_TLS_CERT` and `KURO_TLS_KEY`.

Use **one** server for one website. Libraries are files next to it, and two servers can't share them.

### Before you let others in

Whoever runs a public copy decides what it passes on, and answers for it. The sources on the list are ones that allow programs like Kuro or carry an open licence, but MangaDex hosts translations by fans whose rights nobody can vouch for. To keep the website to yourself and people you know, set `KURO_ACCESS=invite`. Fill in `KURO_OPERATOR` and `KURO_CONTACT`, so that people can ask for a title to be taken out. **Administration → Left out** does that for everybody at once. MangaDex asks for no adverts and no paid services around its content.

### Settings

All of them are environment variables. The server doesn't start if one makes no sense, and says which.

| Variable | Default | Meaning |
| --- | --- | --- |
| `KURO_PUBLIC_URL` | the address below | Where people open the website. Has to be `https://` for everything but localhost. |
| `KURO_HOST`, `KURO_PORT` | `127.0.0.1`, `8420` | Where the server listens |
| `KURO_PROXIES` | `0` | How many servers in front of Kuro pass requests on. Needed to tell visitors apart. |
| `KURO_TLS_CERT`, `KURO_TLS_KEY` | – | Files of a certificate, for running without anything in front |
| `KURO_DATA_DIR` | `kuro-data` | Where everything is kept |
| `KURO_ACCESS` | `open` | `invite` only lets in people with an invitation |
| `KURO_REGISTRY_URL` | `sources.json` in this repository | The list of sources: an address, or a file while trying things out |
| `KURO_REGISTRY_MINUTES` | `5` | How often the list is read |
| `KURO_WEBHOOK_SECRET` | – | Lets GitHub tell the server about changes, see below |
| `KURO_LANGUAGES` | `en` | Languages whose chapters are looked at in advance, separated by commas. Others follow when somebody asks for them. |
| `KURO_INDEX_SIZE` | `2000` | How many of the most followed titles of a large source are kept ready. All others are found by searching. |
| `KURO_CACHE_MB` | `10240` | Room for pages and covers |
| `KURO_LIBRARY_MB` | `100` | How large one person's library may get, and their pictures as well |
| `KURO_OPEN_LIBRARIES` | `200` | How many people can read at the same time |
| `KURO_OPERATOR`, `KURO_CONTACT` | – | Who runs the website, and how to reach them |
| `KURO_ALLOWED_HOSTS` | – | Addresses inside the server's own network that may be read all the same, such as a comic server at home |

### Keep a copy

Save the data folder while the server is stopped. Only `accounts.db` and `people/` matter: Kuro can find out the rest again.

## Sources

[`sources.json`](../sources.json) in this repository says where the website reads from. To add a website, put its address on the list:

```json
{
  "version": 1,
  "sources": [
    "https://comics.example.org",
    { "url": "https://another.example.org/series", "permission": "CC BY 4.0, by its author", "rating": "teen" }
  ]
}
```

That is all. Within five minutes, Kuro reads the list again and looks at the website. If it is one Kuro has an adapter for, that is used. Otherwise Kuro explores it as far as `robots.txt` allows: feeds, interfaces and the way its pages are built. If it finds series, chapters and pages, and can open one as a sample, the titles join the catalogue. Kuro comes back regularly for new chapters. Removing an entry removes its titles, and libraries keep their place in them.

**Only add websites whose owners allow it,** and say why in `permission`. Everybody can see that on the page about the sources. Kuro can't tell whether a website may share its comics.

| Field | Meaning |
| --- | --- |
| `url` | The website, or a series or chapter on it. The only field that is needed. |
| `name` | What it is called, if Kuro should use another name |
| `permission` | Why it may be shown, in a sentence |
| `adapter` | A file next to the list, such as `adapters/example.json`, for a website Kuro can't find its way around by itself |
| `enabled` | `false` switches a source off and keeps the entry |
| `rating` | `teen` or `everyone`, for websites that don't say who they are for |
| `language`, `originalLanguage` | Language of the chapters, and of the comics when they came out first |
| `requestsPerSecond` | How fast Kuro may ask, up to 5 |
| `maxTitles` | How many titles are kept ready |

A mistake in one entry only affects that entry. If the whole file can't be read, everything stays as it was. **Administration → Sources** shows both, and for every source its status, its last good answer, titles, chapters, recent problems, the kind of adapter and how fast it answers.

### Websites that need an adapter

Some websites are put together by a script, or built in a way Kuro can't make out. They show up as **Needs an adapter**. You can describe such a website in a file in the folder `adapters` and name it in the entry. Adapters hold addresses and places on web pages, never code: [Source files](SOURCES.md) has the format. Websites that forbid programs, or want people to sign in, prove that they are human or confirm their age, can't be read at all. Kuro doesn't try to get around that.

### Changes at once

Without any setup, Kuro has a look every few minutes. To make changes count within seconds, choose **Settings → Webhooks → Add webhook** in the repository on GitHub. Enter `https://your-domain/api/hooks/github`, the content type `application/json` and the same secret as in `KURO_WEBHOOK_SECRET`, and only send the push event.

## How titles and chapters come together

- **One title, several sources.** Titles are joined if they link to the same entry elsewhere, or if their names and the people behind them agree. Coloured versions, other editions and other languages stay apart, and so does everything that contradicts itself. A chapter that two sources have is listed once.
- **Readable means tried.** A title only counts as available after Kuro has listed its chapters and opened one as a sample. Others say *Not readable* or how many of their chapters can be read.
- **When a source is down**, the same chapter comes from another one, if there is one. A source that keeps failing is left alone for a while and then tried again. Its titles say so until it is back, and nothing disappears from anybody's library.
- **Chapters of publishers.** Free chapters on MANGA Plus and MANGA MILLION open in a tab of their own, because these websites don't allow others to show them inside theirs. Kuro keeps the place, and goes on with the next chapter when you come back.

## What is different from the app

Downloads, files of your own, comic servers, tracker accounts, Discord, backups and updates need the app. So does adding websites just for yourself: here, the list decides for everybody. A library from the app can come along: export it there under **Settings → Backup and Restore**, and import it here under **Settings → Import and Export**.

On iPhones, Safari only lets a website fill the whole screen once it is on the Home Screen: **Share → Add to Home Screen**.

## Privacy and safety

- Visitors get a library without an account. It belongs to their browser and is deleted after half a year without a visit. A name and a password keep it and open it anywhere. Kuro asks for no e-mail address, so a recovery code takes the place of a reset mail.
- Passwords are stored as scrypt hashes. The session cookie can't be read by scripts and is only sent to this website. Repeated guesses are slowed down.
- Every library is a database of its own. Nothing in one can turn up in another.
- The server never follows a website into a private network, and doesn't run anything it finds there. Adult titles are never stored.
- There are no adverts, no trackers and no analytics. Sources see the server and not its visitors.