# 黒 Kuro

**Your manga. Your world.** · Website and Windows app · v1.0.0 · RH8

Kuro is a manga reader that runs as a website or as an app for Windows. Both look and work alike.

- **The website** needs nothing but a browser, on a computer, tablet or phone. Its server puts the titles of several sources into one catalogue and only calls readable what it has really opened. New sources come from one file, [`sources.json`](sources.json): add an address, and Kuro does the rest. [How to run it](docs/WEBSITE.md).
- **The app** is described below. It keeps everything on your PC, and also reads your own files and comic servers.

## The app for Windows

Kuro is a desktop reader with a local SQLite library. No Kuro account is required. Its reader works with local comics, MangaDex-hosted chapters, six free comics, comic servers such as Komga, Kavita or calibre, and websites you add yourself. Free chapters of famous series such as One Piece, Jujutsu Kaisen and Dandadan open on their publisher’s own website, inside Kuro’s window. A separate set of browser links lets you look up titles on other sites.

## Install or run

| File | Use |
| --- | --- |
| `Kuro-Setup.exe` | The best choice for most people. Run the per-user Windows installer, choose the destination and launch **Kuro** from the desktop or Start menu. On the test PC it opened in about two seconds, and in under five the first time. |
| `Kuro-Portable.exe` | Place the executable in a writable folder and run it. It unpacks itself on every start, which took about 15 seconds on the test PC. The logo disappears a few seconds before the window opens. Keep the adjacent `Kuro Data` folder when you move it. |
| `win-unpacked/Kuro.exe` | Unpacked application for local testing. Requires the entire `win-unpacked` folder. |
| `Kuro-Source.zip` | Source, assets, locked dependency manifest, documentation, tests and SQLite schema. |

The target is Windows 10/11 x64. Testing used Windows 11 Pro. These builds are unsigned, so Windows may show an unknown-publisher warning. Only use a copy from a trusted source. The release folder includes SHA-256 checksums; `Get-FileHash .\Kuro-Setup.exe` prints the local hash. Keep Windows security features enabled.

On HDR screens, Windows 11 brightens games by itself and mistakes `Kuro.exe` for one, which would make the dark interface grey and pink. The installer therefore switches Auto HDR off for Kuro. You can change that in Windows under **Settings → System → Display → Graphics**.

Installed and portable libraries are separate, each with a profile of its own. The installed version uses `%APPDATA%\Kuro`. Use **Settings → Storage** to locate data, downloads and library files. Uninstall the installed version through **Settings → Apps** in Windows. Its data is retained. For a portable copy, close Kuro before replacing or deleting the executable. There is no update server configured in this build.

## First read

1. The first time it opens, Kuro asks you to make a profile. Only a name is needed. Add a picture, a colour and favourite genres if you like, then choose **Start reading**. If you are moving from another computer, choose **Restore a backup** instead.
2. Press **Ctrl+I** and paste `https://mangadex.org/title/c4ca02fb-8378-433b-8049-fbbea5d25cba`. Choose **Find manga**. You can also drop a link onto the window.
3. Check the title, author and language. For this example, the English title is **Haimiya Is Scary Cute** by Kamiyama Sumu. If you enter a current chapter, Kuro marks earlier chapters as read.
4. Choose a category or collection, then **Add to library**. Select a chapter to read it. A globe beside it means that it opens on its publisher’s website inside Kuro, a padlock that it isn’t free there at the moment, and an arrow that it is on another website. **Add and read** goes straight into the next readable chapter when one exists.
5. Press **Space** to advance, **Shift+Space** to go back or use the arrow keys. Right-to-left mode advances with **←**. Use **N** and **P** to switch chapters, **B** to bookmark a page, **H** to toggle controls, **F** for fullscreen and **Esc** to return.
6. Close while reading to resume at your place on the next launch. Keep **Settings → General → Continue where you left off** enabled and private reading off. A finished chapter opened afresh starts at the beginning.

### Local reading

Drop files or a folder on Kuro, or choose **Ctrl+I → From your files**. Check the proposed chapters before adding. Name pages `1.jpg`, `2.jpg`, `10.jpg` and group chapters in folders such as `Series/Chapter 01/`. Kuro recognises CBZ/ZIP, CBR/RAR, PDF and JPEG, PNG, WebP and AVIF images. It reads ComicInfo.xml where available. Encrypted archives, protected PDFs and 7-Zip archives are unsupported. Very large files or suspicious compression ratios may be refused.

By default files are read where they are. Loose images selected together are copied into a numbered folder. You can request managed copies for other imports and change their destination. Watched folders under **Sources** pick up new files while Kuro runs. Keep original media backed up, especially before moving or renaming folders. Local path references can break when a USB drive changes letter.

## Where manga comes from

| Source | In Kuro | Availability |
| --- | --- | --- |
| [MangaDex](https://mangadex.org/) | Search, Discover, URL import, languages, groups, chapters, reading and eligible downloads | Public API and MangaDex@Home. Some chapters are external, removed or unavailable by language or region. |
| [MANGA Plus](https://mangaplus.shueisha.co.jp/) and [MANGA MILLION](https://mangamillion.shueisha.co.jp/en) | Search, Discover, URL import, reading on the publisher’s website inside Kuro, and progress by chapter | Free chapters of famous series from their publisher, Shueisha. See [Famous series](#famous-series). |
| [Pepper&Carrot and MiniFantasyTheater](https://www.peppercarrot.com/) | Search, import, many languages, reading and downloads | Two open webcomics by David Revoy, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). |
| [Gaia](https://www.sandraandwoo.com/gaia/) and [Scarlet](https://www.sandraandwoo.com/scarlet/) | Search, import, reading and downloads | Two fantasy webcomics written by Oliver Knörzer, shown unaltered under [CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/) and [4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/). Gaia is finished. Scarlet is still running and contains some adult language, so it only appears with the Teen content filter. |
| [National Diet Library](https://dl.ndl.go.jp/) | Search, import, reading and downloads | Two children’s manga from 1926 and 1949, in Japanese and free of copyright. Kuro offers a hand-checked selection, not the library’s whole collection. |
| Comic servers (OPDS) | Browse, server-provided search, open a feed as a series, stream individual pages or open authorised files | Your own server, or one you have been given access to. Choose Komga, Kavita, Calibre-Web, calibre, Codex or Stump and enter its address, or paste any OPDS 1.x address. OPDS 2 JSON, loan, subscription, purchase and DRM workflows are unsupported. |
| Websites you add | Browse, search, URL import, reading, downloads and new chapters | Websites that show their comics to every visitor. What works depends on the website. See [Your own sources](#your-own-sources). |
| Local files | Import, watch folders, edit and read offline | Supply your own files. No internet connection is needed for local pages. |

The free comics have a row of their own in Search and at the end of Discover, and each one opens from its card under **Sources**.

Use an `https://` address for a comic server you reach over the internet. On a plain `http://` connection others on the network can see what you read and, unless the server supports Digest sign-in as calibre does, your password.

### Famous series

Series like One Piece, Jujutsu Kaisen, Dandadan, Naruto, Demon Slayer and Chainsaw Man belong to their publishers, so only they can give chapters away. Shueisha does that on two websites of its own, and Kuro shows both inside its window:

| Website | Free there in English |
| --- | --- |
| MANGA Plus | The first three and the latest three chapters of hundreds of series, on the day they come out in Japan. Once a series has ended, only the first three. |
| MANGA MILLION | The beginning of 73 series: 108 chapters of One Piece, 27 of Naruto, 25 of Jujutsu Kaisen, 23 of Dandadan, and usually around twenty of the others. |

1. Look at **Official And Free** on Home or in Discover, or search for a title. One word of it is enough, and short names such as “jjk” and “onepiece” work too. The series that most people know come first.
2. Many of these series are rated Teen. If your content filter only shows titles for all ages, Search says what it leaves out and offers **Show Teen titles**.
3. Choose **Start reading** or any chapter with a globe. The website opens below Kuro’s bar, just as it would in a browser, with its own questions about cookies, its adverts and its own page controls.
4. Use the bar to go to the previous or next chapter (**Ctrl+P** and **Ctrl+N**), open the list of chapters (**Ctrl+F**), mark a chapter as read, or open the page in your browser. **Esc** takes you back to Kuro.

Kuro remembers the chapter you opened, marks it as read when you go on to the next one, and counts the time you read. A chapter you leave again within seconds stays unread. Only the website knows which page you are on. If the next free chapter is much further into the story, Kuro tells you how many you would skip before it goes there.

These chapters can’t be downloaded or read offline, and the terms of the websites apply. Those of MANGA Plus ask readers who are minors to have a parent’s consent. What is free changes over time: the chapters of MANGA MILLION were last looked up on 31 December 2026. If one has been closed since, Kuro says so when you open it. Chapters on the websites of other publishers open in your browser.

### Your own sources

Kuro can read from other websites with comics as well. **Sources → Ready to add** has nine webcomics that their creators put online for free, such as Gunnerkrigg Court, xkcd and The Order of the Stick. One click adds one. Seven of them are for teens and older, so they only appear with the Teen content filter.

For any other website you only need an address.

1. Open **Sources** and choose **Add a source**. Paste the address of a series on the website and choose **Continue**. The address of a chapter or of the front page often works too.
2. Kuro looks around on the website, which usually takes a few seconds. Then it shows what it found: the series, its chapters and the first pages of one of them.
3. If those aren’t the right ones, open **These are the wrong chapters or pages** and choose others.
4. Change the name if you like, then choose **Add source**. Kuro opens the series, or the list of everything on the website.

From then on the website works like any other source. Search looks through it, and you can add its series to your library, download chapters, get new ones and paste its links in **Ctrl+I**. A website about a single comic becomes one series. If it shows one strip at a time, Kuro puts them together into chapters. Opening such a chapter for the first time can take a while, because some websites only let Kuro find the pages one by one.

Your websites come first on the Sources page. The menu on each card lets you check, rename or remove a source, or save it as a file for someone else. If a website changes and its source stops working, choose **Check or rename → Look at the website again**.

To add a file you were given, drop it on the window or choose **Add a source → A source file**. These files hold addresses and places on web pages, never code. You can also write one for a website Kuro doesn’t understand by itself: see [Source files](docs/SOURCES.md). Extensions for Mihon or Tachiyomi are Android apps and don’t work here.

Some websites can’t be added. Kuro says so, and offers to open the website in your browser instead:

- the eight websites below, because Kuro can’t tell whether their comics come from the creators or publishers
- MANGA Plus and MANGA MILLION, which are part of Kuro already
- websites that only let browsers in, or want you to sign in or confirm your age
- websites for adults
- websites that put their pages together with a script, or whose chapters are only lists of single strips

Only add websites that are allowed to share their comics. Kuro can’t tell whether they are. It reads what they show every visitor, follows their `robots.txt` and asks for at most three pages a second.

### Websites that open in your browser

**Sources → In your browser** lists eight browser destinations. They also appear under the search box in Search and behind **Find on another site** on a series page, after the two publishers. Use the switches in Sources to leave out any you don't want. Pasting a link in **Ctrl+I** lets you save the address, title and a chapter note in **Sources → Bookmarked websites**. Use the pencil there to edit your place.

| Website | What the shortcut opens in your default browser |
| --- | --- |
| [Toonkotsu](https://toonkotsu.com/) | Front page. The site may require browser verification. |
| [Weeb Central](https://weebcentral.com/) | Home or a search with the adult-results option off |
| [Atsumaru](https://atsu.moe/) | Home or a title search in Explore |
| [ComicK](https://comickz.co.uk/home) | Home or a keyword search on comickz.co.uk |
| [MangaFire](https://mangafire.to/) | Home or a title search sorted by relevance |
| [Anime-Planet](https://www.anime-planet.com/) | Home or a manga title search. The site may require browser verification. |
| [MangaKatana](https://mangakatana.com/) | Home or a search by manga name |
| [Comix](https://comix.li/) | Home or a title search sorted by relevance. The site says its address can change. |

No authorised third-party chapter feed was confirmed for these eight services. Their pages stay on their websites. Kuro does not scrape them, populate Discover from them, download their chapters or automatically track browser reading, and they can’t be added as sources. Site rules, age filters, login, regional and payment requirements apply there. Only use content you have permission to access and keep.

## Features and defaults

- **Home and Discover.** Browse real provider charts, latest chapters, completed and new series or a random title. Official And Free has the famous series that MANGA MILLION gives chapters of away. Trending ranks recent additions by followers; Popular This Week ranks recently updated titles by followers. These are Kuro’s queries, not measured weekly view counts. Recommendations use local genre preferences, ratings, favourites and reading activity. Empty rows appear as data becomes available.
- **Library.** Grid and list views, sorting and filters, favourites, statuses, collections, tags, ratings, notes, custom covers, multi-selection and context menus. Right-click a card for related actions. Chapter lists group translations and show publisher links, languages and scanlation groups.
- **Reader.** The controls stand beside the page and never on it, and leave by themselves. **Immersion Mode** (**I**) shows nothing but the page on black, or on a colour of your choice. Right-to-left, left-to-right, vertical, continuous and webtoon modes; single and double pages; landscape handling; fit, zoom, pan, brightness, contrast, grayscale, spacing, background and maximum width. Change settings per series or for all series. When right-to-left is your usual mode, comics that were not drawn that way open from left to right, unless you choose otherwise for the series. Long strips scroll instead of turning pages, even if only the shape of their pages gives them away. Move near an edge to reveal the controls. Use the page slider, chapter menu and optional next-chapter countdown.
- **Downloads.** Queue selected chapters, pause, resume, cancel or retry. Check speed, time estimates and disk usage. The default is two concurrent chapters. Use explicit downloads before travelling: cached images can be evicted. Choose a dedicated directory and avoid changing it during a transfer.
- **Reading history and statistics.** Time counts on visible, loaded pages while Kuro is focused, until idle, lock or suspend. A page must remain visible for at least half a second and counts once per sitting. A day qualifies for a streak after a minute of reading or a completed chapter. Manual read marks are distinct from observed reading. View graphs, heatmaps, monthly summaries, authors, genres, ratings and goals.
- **Profile and appearance.** A library has one profile, made when Kuro first opens. **Edit profile** on the Profile page changes your name, picture, colour and favourite genres and adds a few words about you. Your banner, showcase and goals are on the same page. Kuro Default, OLED, Midnight, Sakura, Crimson, Snow and Monochrome are built in. Edit or export a theme, configure typography, accent, scale, cards, sidebar, motion and homepage rows. Remap commands in **Settings → Keyboard Shortcuts**.
- **Updates and notifications.** Library checks run every six hours by default while the app is running. The first check establishes a baseline. Change the interval, included statuses and automatic downloads. Some webcomics add pages to their newest chapter: if you had finished it, it reopens at the first new page, and a saved copy is topped up. Desktop notifications are optional. Tray settings control whether minimising or closing keeps Kuro running; use the tray menu’s **Quit** command to exit.

## Privacy and recovery

Kuro has no advertising, subscription or product analytics. Online providers and websites you add receive requests for the metadata, covers and pages used. Kuro introduces itself to them as `Kuro/1.0.0`. MANGA Plus and MANGA MILLION open as they would in a browser: they see your visit, and their adverts and cookies work as usual. Kuro keeps their cookies, so that they don’t ask about them every time. **Settings → Privacy → Clear website data** deletes them, and during private reading nothing of theirs is kept. Your name, picture and bio stay on your computer. Favourite genres are used to ask for titles in those genres. MangaDex requires delivery reports for volunteer-served images. Public chart artwork may be requested from AniList; switch it off under **Settings → Sources**. Browser searches send the chosen title when clicked. Private reading suppresses automatic reading progress, reader session restoration, history, statistics, tracker updates and Discord activity. It does not anonymise connections, clear caches or prevent intentional edits and bookmarks.

MangaDex defaults to all-ages results. Teen mode adds suggestive-rated titles. Adult ratings and restricted themes are excluded; gore can be hidden separately. You can exclude groups in Sources settings. Filters rely on metadata and cannot classify unrated files, private catalogues, websites you add, or what other websites show on their own pages.

**Settings → Backup and Restore** creates `.kurobackup` files. With a nonempty library, the default is daily backups with seven automatic copies retained. A restore validates the archive and database, takes a safety backup and restarts Kuro. Restore only trusted backups. Backups contain personal information and are **not encrypted**. They include your profile, library data, progress, settings, history, statistics, your own sources, website bookmarks and personal artwork. Keep separate copies of local comics and downloads. Passwords, API keys, access tokens, cookies of websites, cache and the last window route are excluded. Existing passwords and keys for comic servers carry over only for a matching server origin and username.

For merging, use library JSON export/import. It leaves out your own sources, which you can save as files. Settings, themes and collections can be exported separately; history can be exported as CSV. Clearing history keeps progress and statistics. If the database cannot open, Kuro offers recovery from the default backup directory, a new library or quit. Damaged databases are preserved. For a custom backup directory use **Restore from a file**.

## Further reading

- [The website](docs/WEBSITE.md): running it, its settings and the list of sources
- [Source files](docs/SOURCES.md), for websites Kuro doesn’t understand by itself
- [Development, integration setup and architecture](docs/DEVELOPMENT.md)
- [SQLite schema](docs/schema.sql), generated from `src/main/db/migrations.ts` in the source archive
- [Test results and limitations](docs/TEST-RESULTS.md)
- [Third-party software and licences](THIRD-PARTY-LICENSES.txt)
