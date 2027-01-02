# Test results

## The website

Tested on 2 January 2027 on one PC with Windows 11, in Microsoft Edge. Phones and tablets were imitated by the browser, with touch and their screen sizes.

| Check | Result |
| --- | --- |
| Unit and integration tests, shared with the app | 602 of 602 passed |
| The built website in a browser, with imitated sources | 34 of 34 passed |
| The app in Electron, which shares the reader | 29 of 29 passed. One test had to be repeated, because another window had taken the focus. |
| A list on GitHub that gained two entries, with the real sources | Within five minutes, xkcd could be read and `example.com` was marked as needing an adapter. |
| Jujutsu Kaisen (Fan Colored), with the real MangaDex | Shown as not readable, because MangaDex has no pages for it. |
| Controls of the reader on five screen sizes, in every reading mode, at every frame | None of them ever lay on a page. |
| The steps of the `Dockerfile`, done by hand from a fresh copy | Installed, built and started |

Not tested: Safari and Firefox, real phones, the container itself, Caddy with a real domain, the webhook from the real GitHub, and many people at once.

## The app for Windows

These are the results for the published version 1.0.0. Changes since then, such as the new reader controls and Immersion Mode, are not part of it.

Kuro 1.0.0 for Windows x64, tested on 1 January 2027 on one PC with Windows 11 Pro x64 (build 26300), an HDR screen and a standard screen. Unless noted otherwise, the results are for the files in this release.

## Summary

| Check | Result |
| --- | --- |
| Type checks and lint | Passed |
| Unit and integration tests | 418 of 418 passed |
| Desktop tests: the app running in Electron, with imitated online services | 29 of 29 passed |
| Release checks: the installed and portable apps, with the real MangaDex, MANGA Plus, MANGA MILLION and xkcd | 5 of 5 passed |
| Upgrade from the previous build | Passed |
| Fourteen famous series found and opened in the installed app | Passed |
| All nine comics under **Ready to add** added and opened in the installed app | Passed |
| All six free comics opened in the installed app | Passed |
| Source archive unpacked into an empty folder, then installed, tested, packaged and started | Passed. Its `Kuro.exe` and `app.asar` are identical to those in this release. |
| `npm audit` | No known vulnerabilities |

Five things were checked with earlier builds of 1.0.0 and not repeated. The installer, the code that draws and scrolls pages and the code that explores websites have not changed since:

- **Installer pages.** Clicking through from the first page to **Finish** installed Kuro and opened it.
- **Uninstalling and reinstalling.** This removed the program, both shortcuts, the **Start with Windows** entry and the Auto HDR choice. The library and settings were identical before and after.
- **Scrolling.** 40 large pages held 240 frames a second on a 240 Hz screen.
- **Colours on the second screen.** They were exactly as intended in the installed app.
- **Adding websites by their address.** See [Your own sources](#your-own-sources).

## From installation to restore

| Step | What happened |
| --- | --- |
| 1. Install with `Kuro-Setup.exe` | Took about half a minute as an upgrade. All 111 files match the build. The shortcuts, library, settings and Auto HDR choice were kept. |
| 2. Open Kuro from the desktop shortcut | With an empty library, the installed app asked for a profile. It opened Home once it had a name. |
| 3–4. Paste `https://mangadex.org/title/c4ca02fb-8378-433b-8049-fbbea5d25cba` and check the details | *Haimiya Is Scary Cute* by Kamiyama Sumu, 2025. |
| 5. Add it to the library | Added with 188 chapter entries. |
| 6–7. Open a chapter and turn the page | Chapter 2 opened and moved to page 2. |
| 8. Go on to the next chapter | Chapter 3 opened and moved to page 2. |
| 9. Close Kuro while reading | The place and the four pages read were saved on disk. |
| 10–11. Open Kuro again | It returned to Chapter 3, page 2. |
| 12–13. Add local files and read them offline | A CBZ, a PDF and a CBR were dropped on the window with online sources off. The first and last page of each one opened. |
| 14. Change the theme | Snow was applied at once. |
| 15. Check the statistics | They rose by exactly the six pages and three chapters just read. |
| 16. Back up, change things and restore | After Kuro restarted, the profile, theme, library and reading totals were back, and the safety backup had been kept. |

The portable version kept its profile and settings beside the executable across two launches. Opening it a second time left the first window and its files whole.

This build changes the library file once, when it opens it for the first time. That was tried with a copy of a real library from the previous build: reading progress, history, reading times and the series in the library were identical afterwards.

## Famous series

Each name in the first column was searched for in the installed app. The right series was the first result every time, and a free chapter of it opened.

| Searched for | Free in English | Where it opened |
| --- | --- | --- |
| onepiece | 113 chapters | MANGA MILLION |
| jjk | 28 chapters | MANGA MILLION |
| dandadan | 26 chapters | MANGA MILLION |
| naruto | 27 chapters | MANGA MILLION |
| demon slayer | 25 chapters | MANGA MILLION |
| bleach | 25 chapters | MANGA MILLION |
| my hero academia | 44 chapters | MANGA MILLION |
| one punch man | 20 chapters | MANGA MILLION |
| spy x family | 20 chapters | MANGA MILLION |
| death note | 25 chapters | MANGA MILLION |
| haikyu | 25 chapters | MANGA MILLION |
| kaiju no 8 | 26 chapters | MANGA MILLION |
| chainsaw man | 97 chapters | Kuro’s own reader, from MangaDex |
| hunter x hunter | 414 chapters | Kuro’s own reader, from MangaDex |

- **Content filter.** Set to all ages, it kept Jujutsu Kaisen out of the results. Search said so, and **Show Teen titles** brought it up.
- **Both publisher websites.** A release check opens the first chapter of One Piece on MANGA MILLION and the newest on MANGA Plus. That one was there again after a restart.
- **One word.** “titan”, “blue”, “hero” and “punch” brought up Attack on Titan, Blue Lock, My Hero Academia and One-Punch Man first.
- **Speed.** Eight searches took half a second on average.

Series of other publishers were looked up, too. Fullmetal Alchemist (115 chapters) and Detective Conan (1,558) can be read in Kuro, from MangaDex. Chapters of Blue Lock, Solo Leveling, Tokyo Revengers, Fairy Tail and Black Butler open in the browser. For Frieren and Vinland Saga there was nothing to read in English.

## Your own sources

These comics were added with one click under **Sources → Ready to add** in the installed app, which took four to ten seconds each. The first and last page of the first chapter opened.

| Comic | What Kuro found |
| --- | --- |
| [Gunnerkrigg Court](https://www.gunnerkrigg.com/) | 103 chapters |
| [Freefall](http://freefall.purrsia.com/) | Only the newest 100 strips, in 4 chapters |
| [The Order of the Stick](https://www.giantitp.com/comics/oots.html) | Its strips in 55 chapters |
| [Girl Genius](https://www.girlgeniusonline.com/comic.php) | 899 parts of the story |
| [xkcd](https://xkcd.com/) | Its strips in 134 chapters |
| [Questionable Content](https://questionablecontent.net/) | Its strips in 240 chapters. They are tall, so they scroll. |
| [El Goonish Shive](https://www.egscomics.com/) | 209 parts of the story |
| [Sandra and Woo](https://www.sandraandwoo.com/) | Its strips in 55 chapters |
| [Schlock Mercenary](https://www.schlockmercenary.com/) | 124 parts of the story. One with 42 strips took about 20 seconds to open the first time, because the website shows them one by one. |

The build of 31 December was also given websites by their address alone. It read the same nine and [The Duck](https://www.theduckwebcomics.com/), which has many comics and a working search. Three of those opened. Another asks visitors for their age, so Kuro left it closed and said why.

Five websites were refused, each with its reason: Digital Comic Museum only lets browsers in, MangaFire is one of the eight that stay in the browser, and on Dumbing of Age, Kill Six Billion Demons and SMBC Kuro found nothing it can read as a chapter.

The tests use handmade websites and source files for everything else:

- **Everyday use.** Browsing, searching, new chapters, choosing other chapters or pages, renaming, exporting, removing and adding again, backups, and reading without a connection.
- **Reading direction.** Manga opens from right to left, comics made for the web in the direction of their language, and long strips scroll.
- **Limits.** `robots.txt`, bot checks, sign-in and age pages, adult websites, pages that would take forever, and websites that point into the home network.

A release check adds xkcd and a handmade website to the installed app. Both were still there and could be read after a restart.

## Publishers’ websites inside Kuro

The desktop tests use imitations of MANGA Plus and MANGA MILLION to check what the real ones can’t be made to do:

- **Progress.** The chapter someone opened, the next and previous one, marking as read, reading time, and the place after a restart.
- **Gaps.** Kuro says how many chapters are missing before it goes on, and when a chapter has been closed.
- **Safety.** The website can’t reach Kuro, download anything, send notifications or use the microphone. Other websites only open in the browser, and only after a click.
- **Trouble.** A website that can’t be reached says so and opens on the next try.
- **Privacy.** Cookies are kept for next time, except during private reading, and can be erased.

## Profile maker

The desktop tests make a profile the way a new reader does: first without a name, which Kuro points out, then with a name, picture, colour and genres. Until it is made, shortcuts, the tray menu and files dropped on the window do nothing.

They also check that the profile is still there after a restart, that **Cancel** undoes every change and **Save** keeps them, that pictures tried on and not kept are deleted, and that a backup from another library can be restored from the first screen.

## Built-in online sources, checked against the real services

The lists were checked during development. In this release, the first and last page of one chapter from each of the six free comics opened in the installed app. Every service accepts the name Kuro introduces itself with, `Kuro/1.0.0`.

| Source | What was checked |
| --- | --- |
| MangaDex | Link import, search, chapter list, reading and changing chapters |
| MANGA MILLION | The list of 73 series with 1,693 chapters, put together on 31 December 2026 |
| Pepper&Carrot | The list of 39 episodes with 363 pages |
| MiniFantasyTheater | The list of 85 strips in 9 chapters |
| Gaia | The list of 947 pages in 11 chapters. 81 pages were opened one by one, including all 42 with unusual addresses. |
| Scarlet | The list of 241 pages in 4 chapters |
| National Diet Library | Two books with 69 and 35 pages. Every scan was looked at before the book was added. |

## Speed and colours

- The installed app was ready in about two seconds.
- The portable version took 14 to 17 seconds, because it unpacks itself every time.
- Home showed its first 20 series within a second of a new profile being made. This was measured with the build of 31 December.
- Windows’ Auto HDR takes any `Kuro.exe` for a game and made its dark pages grey and its purple pink. With the installer’s fix, the installed app shows exactly the intended colours. The portable version does too.

## Not tested

- Windows 10, or any other PC.
- Signing in or paying on the publishers’ websites inside Kuro.
- Websites other than those above. Each one is built differently, so the next may need a source file, or not work at all.
- AniList, MyAnimeList and Discord with real accounts. Each needs an application ID that you register yourself. The tests imitate these services.
- Real comic servers. Support for Komga, Kavita, Calibre-Web, calibre, Codex and Stump follows their published source code, and the tests imitate them.
- Automatic app updates. This build has no update address.
- Screen readers.

## Known limitations

- The executables are unsigned, so Windows may warn about an unknown publisher.
- Of most famous series, only what the publisher gives away can be read. That is usually the beginning and the newest chapters.
- What is free on MANGA MILLION may have changed since 31 December 2026. If a chapter has been closed, Kuro says so when you open it.
- Chapters on a publisher’s website can’t be downloaded or read offline, and Kuro knows the chapter you were on, but not the page.
- Series with themes that Kuro never shows, such as sexual violence, don’t turn up in Search, even if they are famous.
- Eight websites open in your browser only and can’t be added as sources. No permission for other apps to show their chapters was found.
- Kuro reads what a website sends to every visitor and runs none of its scripts. Websites that only let browsers in, ask you to sign in or confirm your age, are meant for adults or build their pages with a script can’t be added.
- A chapter that is only a list of links to single strips can’t be read.
- A source stops working when its website is rebuilt. **Check or rename → Look at the website again** can bring it back.
- Extensions for Mihon or Tachiyomi are Android apps and don’t work in Kuro.
- Some MangaDex chapters are only on the publisher’s website, or not available in your language or region.
- Kuro cannot open 7-Zip archives, protected PDFs or password-protected archives. RAR files are limited to 1.5 GB and PDF files to 1.2 GB.
- Comic servers need an OPDS 1.x address. OPDS 2, loans, purchases and DRM are not supported.
- When a downloaded chapter gains pages and fetching them fails, retry it in Downloads before reading it offline.
- Backups are not encrypted, and they leave out comic files and downloads.
