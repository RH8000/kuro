# Developing Kuro

## Reproduce the Windows build

Use Windows x64, Node.js 24 LTS and npm. The tested toolchain uses Node 24.24.0, Electron 45.8.3, React 19.3.1, TypeScript 7.1.2, Vite 8.4.6, Electron Vite 6.0.0 and Electron Builder 26.18.0. Node is only needed for development. On the original build machine the Node folder is `%LOCALAPPDATA%\Programs\node-v24.24.0-win-x64`. Add it to the current PowerShell session if necessary:

```powershell
$env:PATH = "$env:LOCALAPPDATA\Programs\node-v24.24.0-win-x64;$env:PATH"
```

Extract the source to a short writable path. In the directory containing `package.json`:

```powershell
npm.cmd ci
npm.cmd run dev
```

Use the lockfile. The first build needs network access to fetch dependencies, Electron and NSIS tooling. Electron is downloaded the first time you run or package the app. The tested x64 packages include prebuilt SQLite and Sharp bindings, so keep optional platform packages enabled. `.npmrc` switches install scripts off: no package needs them, and npm would otherwise try to compile SQLite. Use `npm.cmd` in PowerShell without changing the machine's script policy. Development uses `%APPDATA%\Kuro (development)`. To isolate a trial, set `KURO_DATA_DIR` to an empty, writable absolute directory before launch; this also overrides portable storage. Remove it from the environment when finished.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:e2e
npm.cmd audit
npm.cmd audit --omit=dev
npm.cmd run dist
```

`dist` builds the main process, three workers, preload and UI, collects notices, then produces `release/win-unpacked`, the NSIS installer and the portable executable. `dist:dir` skips the installers. `npm.cmd run start` previews a built app. `npm.cmd run brand` rebuilds the icon and installer bitmaps from `src/shared/logo.ts` and `scripts/brand/build-brand.mjs`. `node scripts/schema.mjs` regenerates the SQL reference with Node 24. After updating test results, `node scripts/deliver.mjs` produces the source ZIP, verifies its entries and writes the release checksums.

`npm.cmd run test:release` is an opt-in Windows check. Install the freshly built setup with its desktop shortcut first. Run on an unlocked test desktop, leave other Kuro instances closed, keep the test window in focus and allow access to MangaDex, xkcd, MANGA Plus and MANGA MILLION. The test uses disposable profiles, real online data, a copy of the portable launcher and `127.0.0.1:49248` for Playwright. It does not install or uninstall anything. The live checks depend on the sample title retaining chapters and the expected English metadata, and on the first and latest chapters of One Piece being free. Regular `test:e2e` uses local fixture servers instead, but its windows need the focus as well. Set `KURO_TEST_TMP` to an existing writable folder to change the test profile parent.

### Release maintenance

- Keep `package.json`, the lockfile and `src/shared/app-info.ts` in agreement. Preserve the `appId` when updating an existing installation. The builder configuration uses Electron's local distribution, ASAR, checks on the packaged application, hardened fuses and unpack rules for native binaries and WASM.
- The manifest pins patched transitive versions of `tar`, `minimatch` and `semver`. The first two overrides cross major versions used by build tools. Repeat packaging and installation tests when changing them. `node-gyp` does not work with this version of `tar`, so native packages cannot be compiled here. The licence collector uses Vite's bundle information as well as the production dependency tree. Check `THIRD-PARTY-LICENSES.txt` and the Electron notices before redistribution.
- The supplied executables are unsigned. For a public release, configure a trusted Windows signing certificate using Electron Builder's signing environment, keep secrets out of source control and verify Authenticode signatures. No signing identity, repository or publishing account is included.
- The portable executable must unpack to a new folder on every launch. With a shared folder, opening it a second time deletes files the first window is using. Electron Builder 26.18 only does this with `unpackDirName: true`, although its documentation says `false`. A release check covers it, so rerun that when upgrading the builder.
- Windows' Auto HDR goes by file name and takes any `Kuro.exe` for a game. On a PC with an HDR screen the greys then turn light and the purple turns pink, while screenshots taken inside the app still look right. The installer opts out for its own copy in `build/installer.nsh` and keeps a choice you have made in Windows. The portable version is packaged in a separate pass that names its program `Kuro-App.exe`, because it has a new folder every time. `win-unpacked/Kuro.exe` has neither. Avoiding DirectComposition also restores the colours, but halved the frame rate on a 240 Hz screen. The release checks compare the screen with the page.
- `UPDATE_FEED_URL` in `src/shared/app-info.ts` is empty. To deploy updates, configure a controlled HTTPS generic publish location in the builder settings and the same URL in the application, generate metadata and publish the signed NSIS executable, block map and `latest.yml`. Also remove the line in `build/installer.nsh` that deletes `%LOCALAPPDATA%\kuro-updater`: the installer keeps a copy of itself there so that later updates download only what changed. Test an upgrade from the previous signed release before enabling the feed. Replace portable executables manually.

## The website

The website shares its interface and most of its services with the app. [WEBSITE.md](WEBSITE.md) is for whoever runs it; this is for whoever changes it.

```powershell
npm.cmd run dev:server    # builds the server and starts it on 8420
npm.cmd run dev:web       # the pages on 5173, with changes at once
npm.cmd run build:web     # dist/server and dist/web
npm.cmd run test:web      # the built website in Microsoft Edge, with stand-ins for every source
```

- `__WEB__` is set while building, and `isWeb` in `lib/platform.ts` holds it. Use `__WEB__` itself around imports that only one of them should contain. Code for the website alone is in `src/web` (`@web`).
- `src/shared/web-api.ts` is the contract between pages and server. The pages ask for the same things as in the app, through `src/web/bridge.ts` instead of the preload script.
- To everybody's library, the shared catalogue is one more source, called `kuro` (`catalogue/source.ts`). Names of titles and chapters are kept in libraries, so they must never change: see `catalogue/refs.ts`.
- The server's own network is out of bounds for every request, redirects included (`net.ts`). Don't fetch anything a visitor names.
- `readOnly` data such as the catalogue can be rebuilt; `accounts.db` and `people/` can't. Their migrations follow the same rules as those of the app.

| Path | Responsibility |
| --- | --- |
| `src/server/app.ts`, `http.ts`, `site.ts` | Requests, limits, headers and the files of the website. |
| `src/server/accounts.ts`, `libraries.ts`, `moving.ts` | Guests, accounts and invitations; one library per person; bringing one over from the app. |
| `src/server/registry/` | Reading `sources.json`, examining websites, and looking at them again. |
| `src/server/sources/` | The adapters in use, and how well their websites answer. |
| `src/server/catalogue/` | Lists of titles, matching and merging, looking at chapters, search, pages and covers. |
| `src/web/` | What only the website has: signing in, administration, addresses and history, news from the server, phones. |

### The reader

`src/shared/reader-frame.ts` works out where controls and pages go, and is tested without a browser. Controls never lie on a page: where there is no margin, the page moves or shrinks first and the controls fade in after that. Everything that belongs to the controls carries `data-hud`, which `tests/web/reader.test.ts` uses to look at every frame.

## Code map

| Path | Responsibility |
| --- | --- |
| `src/main/index.ts`, `window.ts`, `shell.ts` | Single-instance startup, Windows title bar and tray, recovery, secure credential storage, desktop actions and shutdown. |
| `src/main/site.ts` | The websites of publishers inside the window: a locked-down view of their own, its place, keys, fullscreen and cookies. |
| `src/main/kernel.ts`, `services/` | Service wiring, import, media, reader, settings, updates, storage, queue, notifications and backups. |
| `src/main/db/` | SQLite connections and repositories, migrations, and a worker interface. |
| `src/main/media/` | Archive limits, RAR/ZIP, PDFium, ComicInfo, image decoding and resizing in a media worker. |
| `src/main/net/`, `sources/` | HTTP timeouts, limits, retries, Basic and Digest sign-in, validation, catalogue and chapter adapters. |
| `src/main/web/` | Websites people add as sources: finding out how they work, the format of source files, and reading pages in a web worker. |
| `src/main/protocols.ts`, `ipc/`, `src/preload/` | `kuro-app` UI, `kuro-img` images, origin and input validation and the isolated renderer bridge. |
| `src/shared/` | Domain types, IPC allowlist, content filters, reading algorithms, shortcuts, themes, settings and brand geometry. |
| `src/renderer/src/` | React views, dialogs, reader, shared controls, title bar and sidebar. Zustand tracks navigation, TanStack Query coordinates reads and invalidation, TanStack Virtual handles long lists. |
| `tests/` | Vitest unit and integration suites, file builders, local HTTP and RPC fixtures, Electron end-to-end and release checks. |

### Storage

`docs/schema.sql` is the SQL reference for a fresh database. `src/main/db/migrations.ts` is authoritative. Append migrations with a new version number and retain earlier SQL. `PRAGMA user_version` prevents downgrade writes. Normal operation uses SQLite WAL and foreign keys. Close Kuro before manipulating data externally. Prefer the application's backup command over copying a live database.

`manga` holds provider metadata, user overrides and library membership. A global ID is `sourceId:key`. A browsed title can exist without library membership; stale unowned entries are pruned. `chapters` holds translations, local file references, read flags, zero-based page positions and fractional offsets. Its `access` says where a chapter can be read, and `manga.continue_gap` how many chapters someone would skip by going on (see [Publishers' websites](#publishers-websites)). `history`, `page_bookmarks` and `reading_sessions` have separate roles. `collections` and `collection_items` implement membership. `downloads` persists queue state and completed paths. Other tables store sources, tracker links, protected sign-ins, watched folders, notifications, website bookmarks, goal awards, provider cache and JSON preferences. The profile is one of those preferences. Until it has a name, the app shows the profile maker instead of Home, so every new data folder starts there.

The default data directory contains `kuro.db`, `launch.json`, `browser/`, `assets/`, `covers/`, `cache/`, `backups/`, `logs/` and, when used, `downloads/` and `library/`. The ordinary page cache defaults to 1 GiB. Whole books fetched via OPDS, downloads, imported files and retained covers are separate. `Settings → Storage` clears fetched data. Ids and addresses of OPDS series start with `{server}`, so a library survives its server moving. A recognised API key in an address goes to protected storage and is stored as `{key}`. A server that hides a token elsewhere could still leave it in exports, backups or logs, so treat those as sensitive.

### Source contracts and privacy

`SourceAdapter` in `src/main/sources/types.ts` describes the capabilities of a source. Build in only comics that their creators or publishers put online themselves, or that come with permission, and where a provider says what other programs may do, keep to it. Register the adapter in `registry.ts`, extend the source type, provide attribution and URL validation, and test content ratings, connection failure, pagination, rate limits, redirects, external-only chapters and offline behaviour. Keep provider secrets and filesystem access out of the renderer. Browser destinations are defined separately in `src/shared/websites.ts`; the presence of a web link does not grant access to the site's content.

A source with a handful of known comics uses `collection.ts` and leaves out the `popular` capability. Its comics then appear in the Free comics rows and on its card in Sources. Implement `grows` for chapters that gain pages after they are published, and `credit` when the works need different credit lines.

MangaDex uses its [documented API](https://api.mangadex.org/docs/), a default four evenly spaced API starts per second and an additional server lookup quota. Image requests use the supplied chapter server. Volunteer node reports include image URL, success, bytes, duration and cache hit. `HTTP_USER_AGENT` in `src/shared/app-info.ts` is `Kuro/1.0.0`, taken from the app's name and version. Keep it free of personal details and never let it pose as a browser. Respect source and group removal requests, retain attribution, avoid hotlinking and review provider terms before release. Pepper&Carrot uses [the author's API](https://www.peppercarrot.com/en/documentation/130_API.html).

Sorted by relevance, MangaDex puts what fans have drawn before the original and leaves out Attack on Titan when someone searches for “titan”. So the first page of a search also asks for the most followed series with that text in a title, and `rank` in `mangadex.ts` puts famous ones first, then a title that is exactly the text, then the rest by followers. The lists of famous series, short names and titles written as one word are in `src/shared/titles.ts`. What the content filter hides comes from the same answer. Searches don’t ask for ratings: these take about a second for a page, and no card shows them. `rate` adds them where they are needed.

Gaia and Scarlet are read through the public WordPress interface of their website. Their licences do not allow altered versions, so never crop or recompose those pages. The National Diet Library's scans come from [its IIIF service](https://dl.ndl.go.jp/ja/help_iiif). Before adding a book to `ndl.ts`, look at every page, check that its creators are out of copyright outside Japan too, and set the crop from the scans. Kuro confirms the library's public domain mark each time it loads a book.

`src/shared/opds-servers.ts` holds the address patterns of known comic servers and `opds-feed.ts` the liberties they take with the standard. These follow the servers' published source code; the tests use stand-ins, so check against a real server when changing them. Suwayomi and LANraragi are not listed in the dialog because of what they mostly carry.

### Publishers' websites

MANGA Plus and MANGA MILLION both belong to Shueisha. Their terms let anyone link to them (Article 5) and don't limit what they are viewed with, but forbid altering, copying or passing on what they show (Article 7). So `SiteView` in `src/main/site.ts` shows them just as they are, in a `WebContentsView` below Kuro's bar. Keep these rules when changing it:

- Put nothing into their pages and take nothing out: no scripts or styles, no blocked requests, no reading of pages or pictures, no calls to their private interfaces. Their adverts, credits and questions about cookies or age stay.
- Use only the address and title of a page. `src/shared/publishers.ts` tells from them which chapter is open and whether it can be read: a closed chapter keeps its address, but not its title.
- The view is sandboxed and has no preload script. It may only go to the exact hosts in `PUBLISHERS`, over HTTPS. It can't download anything, and of all permissions it only has fullscreen and writing to the clipboard. Links to other websites open in the browser, and only after a click.
- Cookies are kept in the session `persist:publishers`, and in memory during private reading. The user agent is Chromium's with `Kuro/1.0.0` in it.
- While the website has the keyboard, Kuro only hears combinations with Ctrl or Alt, function keys and Escape (`passesWebsite` in `shortcuts.ts`).
- The view lies above Kuro's page. Whatever has to be seen goes into the bar, a line below it or a panel beside it. Dialogs and menus hide the view for a moment.
- Read the terms before adding another publisher. VIZ, for one, forbids showing its website inside something else, so its chapters open in the browser.

`chapters.access` is `pages` for Kuro's own reader, `site` for a publisher's website, `closed` if it isn't free there now, and `browser` for anywhere else. `settleAccess` works it out after every look at a series. MANGA Plus keeps the first three and the latest three chapters open, or only the first three once a series has ended, but MangaDex goes on listing the others. `summariseProgress` counts the closed chapters between the last one read and the next one, and everything that offers to go on asks first if there are any.

MangaDex doesn't know MANGA MILLION, so `src/main/sources/mangamillion.ts` has a table of links: each series with its ID on MangaDex and the numbers of its chapter pages, which go up in threes. It was put together on 31 December 2026 and leaves out series with themes that Kuro never shows, as well as those that their English publisher rates for adults. To update it, compare it with the chapter lists on the website.

`tests/mock/publishers.ts` imitates both websites. In the desktop tests every address is answered by the local server, under `/websites/{host}{path}`, and Playwright sees the website as a second window. Its own key presses skip `before-input-event`, so use `press` from `desktop.mjs`.

### Sources people add

`SourceMaker` in `services/source-maker.ts` takes an address or a source file, tries the result out with the same `WebSource` that reads it later, and stores the file as JSON in the `sources` table. [SOURCES.md](SOURCES.md) describes the format; `web/format.ts` is authoritative. The ID of a source is `web-` and the `id` in its file, so adding a website again reconnects its series.

| File | Responsibility |
| --- | --- |
| `web/explore.ts` | Visits an unknown website and writes a source file for it. Every guess is tried out before it is kept. |
| `web/survey.ts` | Sorts the links on a page by what their addresses have in common, and judges which are chapters or series. |
| `web/finders.ts` | Finds titles, names of chapters and the pictures that are pages, for everything a file leaves out. |
| `web/engine.ts` | Follows a source file on one page. It runs in the web worker, where `client.ts` limits time and memory. |
| `web/visitor.ts` | Fetches pages: `robots.txt`, pace, redirects, refusals and private addresses. |
| `web/order.ts`, `bundles.ts` | Settle the order and numbers of chapters, and put single strips together. |
| `sources/web.ts` | `WebSource`, the adapter that joins all of this. |

Keep these rules when changing it:

- Selectors and regular expressions can come from strangers. Run them only in the worker, and never run anything found on a page.
- Read only what every visitor sees, with GET requests and under Kuro's own name. Keep `robots.txt`, the pace and the 45 visits per look. A website on the internet must not lead Kuro to an address inside someone's own network, and that includes redirects and pictures. Don't work around bot checks, sign-in or age pages: `GATE` in `visitor.ts` recognises redirects to them. Websites in `websites.ts` and those for adults are refused as addresses and as files.
- The website's order and names of chapters win. `settleNumbers` drops numbers that would mix them up or hide one chapter behind another.
- Pictures that the list and every opened chapter share are decoration, and groups whose pictures each lead elsewhere are menus. A picture that stays when the page is turned shows that the page is a list.
- `originalLanguage` decides which way a comic is read. `explore.ts` sets it for comics made for the web: those with a website of their own, unless it calls them manga, and those that come out one strip at a time. All others open the usual way.
- `ReaderService` takes a series for a long strip when its first pages look like one, and stores that, whatever source it is from.
- Chapters that can grow have to report `pageCount`, because the reader trusts the stored count for pages in the cache.
- Web sources must not implement `shelf` or list `popular`. Otherwise Discover would take one for its main source.
- With `continues`, the pages of a chapter are found one by one. They are written down every 20 pages, and `reader:finding` tells the reader how many there are so far.

`src/shared/suggestions.ts` lists the webcomics under **Ready to add**. Before adding one, check that its creator runs the website, that `robots.txt` lets Kuro in and that the whole comic can be found and read. Rate it as well, because websites don't say who they are for in a way that Kuro could read. New sources for teens are refused while the content filter only shows titles for all ages.

`tests/mock/websites.ts` has handmade websites in the usual shapes. Add one there when a real website turns out to work differently, instead of copying its pages.

### Isolation

The renderer uses sandboxing, context isolation, disabled Node integration and a restricted content policy. The network session is separate. Do not disable these protections to handle errors. Clipboard and file actions pass through the preload and IPC handlers. Custom `KURO_STAND_IN` provider endpoints are honoured only in unpackaged development. Test data is excluded from release builds.

## Optional integrations

Normal reading needs none of these. Open **Settings → Integrations**. Setup instructions and fields are available there. Register your own application with each provider; no shared client credentials are embedded.

| Integration | Configuration |
| --- | --- |
| [Discord](https://discord.com/developers/applications) | Create an application named Kuro. Upload the exported icon as the Rich Presence asset `kuro`. Paste the numeric Application ID, run the Discord desktop client, enable activity and test. Choose whether to include title, chapter and elapsed time. |
| [AniList](https://anilist.co/settings/developer) | Create a client whose redirect is `http://127.0.0.1:43217/anilist`. Paste the numeric client ID, select Connect and approve in the browser. Public-client token flow; no client secret required. |
| [MyAnimeList](https://myanimelist.net/apiconfig) | Create an app of type `other`. Register `http://127.0.0.1:43217/myanimelist`, enter its client ID and use Connect. The client supports the provider's PKCE flow and token refresh. |

The loopback listener is temporary. If authentication stalls, check the exact path, port 43217, browser access to localhost and service registration. Windows secure storage must be available. Provider credentials are machine/user specific, including for portable installs. After moving computers, reconnect. Discord uses local RPC. List import matches linked provider IDs or titles and reports unmatched entries. Choose which progress, status and rating fields to sync. Progress is advanced, never automatically reduced. Changes made while offline can be queued. Live accounts and a published app-update server are outside the automated test environment.
