/**
 * What Shueisha gives away on MANGA MILLION (https://mangamillion.shueisha.co.jp/en). The website has
 * no API and nothing is taken from it: this is a list of links, so that a series shows these chapters
 * next to the ones MangaDex knows. It was put together from the pages of the series on 31 December
 * 2026. A chapter that has been closed since then says so when it is opened.
 *
 * Series with themes Kuro never shows are not in here, and neither are those that their English
 * publisher rates for adults.
 */

import { publisher } from '@shared/publishers'
import { beginnings, plainTitle } from '@shared/titles'
import type { SourceChapter } from '@shared/types'

const { name: GROUP, home: HOME } = publisher('mangamillion')
/** The language of the chapters below. */
export const MILLION_LANGUAGE = 'en'

/**
 * Chapters in a row: the number of the first, or null for a story without numbers, how many there
 * are, and the website's own number for the page of the first. Those go up in threes.
 */
type Run = [first: number | null, count: number, page: number]

/** What a series is called, its id on MangaDex, its number on the website, and its chapters. */
const SERIES: [name: string, key: string, title: number, ...runs: Run[]][] = [
  [`'Tis Time for "Torture," Princess`, '261ff484-8ab5-45ba-8bcb-02517d1d1cc3', 1069, [1, 43, 89260]],
  ['Akane-banashi', '792e28fb-27be-425d-b92a-64e2d5474657', 1000, [1, 25, 100717]],
  ['Ao Haru Ride', 'aa0399ae-d9e8-44ce-9459-30763de36604', 1117, [0, 11, 100321], [11, 1, 141301]],
  ['Assassination Classroom', '333f4d22-7753-4e3b-b0da-0a69b2cdce4f', 73, [1, 25, 4465]],
  ['Astra Lost in Space', 'be55c7bc-b6ff-4cbf-a2c8-4350a90770b2', 49, [1, 28, 3457]],
  ['Bakuman', 'fa3e0b2f-4e1f-48ee-9af0-1de9dc28ca51', 94, [1, 25, 5263]],
  ['Black Clover', 'e7eabe96-aa17-476f-b431-2497d5e9d060', 61, [1, 25, 3928]],
  ['Black Torch', '7b4abd68-7d0b-40c7-9fe9-10e7f097a1c2', 1042, [1, 3, 98146]],
  ['Bleach', '239d6260-d71f-43b0-afff-074e3619e3de', 109, [1, 25, 5833]],
  ['Blood Blockade Battlefront', '8fa8bba1-556c-475d-be40-581ca5f764d0', 1099, [1, 4, 107728]],
  ['Blue Box', 'ed5dddc0-999d-4fd2-a702-9fef1ec2c955', 1081, [1, 25, 99850]],
  ['Blue Exorcist', '3ee952f1-45c7-4c39-aea2-7df7676606d4', 88, [1, 11, 5077]],
  ['Boruto: Naruto Next Generations', '46e530ce-0766-4cbd-b005-5e6fb0ba5e71', 46, [1, 11, 3400]],
  ['Boys Over Flowers', '4c2b7c0d-f97b-4044-b94a-638d99e92d24', 1114, [1, 3, 106171], [4, 14, 141307]],
  ['Burn the Witch', '2ab11b28-0203-47cc-8a78-1edf6bd5a3ae', 1078, [0.8, 1, 98206]],
  ['Captain Tsubasa', '94be07be-2a8f-4557-a575-7a26a8a6194e', 130, [1, 13, 6667]],
  ['Chainsaw Man', 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b', 28, [1, 25, 2746]],
  ['CLAYMORE', 'be8fe64b-37da-4fba-b14d-603aba19be1f', 1087, [1, 15, 98332]],
  ['D.Gray-man', 'b6886009-e60b-44a7-abc2-a575765277ba', 1135, [1, 26, 98854]],
  ['Dandadan', '68112dc1-2b80-4f20-beb8-2f2a8716a430', 10, [1, 23, 1996]],
  ['Dark Gathering', 'd64b0768-bebe-433c-b923-99870503c0a3', 1090, [1, 11, 103210]],
  ['Death Note', '75ee72ab-c6bf-4b87-badd-de839156934c', 106, [1, 25, 5704]],
  ['Demon Slayer: Kimetsu no Yaiba', '789642f8-ca89-4e4e-8f7b-eee4d17ea08b', 52, [1, 25, 3604]],
  ['Dr. STONE', 'cfc3d743-bd89-48e2-991f-63e680cc4edf', 37, [1, 25, 3082]],
  ['Food Wars!: Shokugeki no Soma', '5f20891f-0136-4fa8-afb7-d72f2af23c65', 1027, [1, 21, 108244]],
  ['Gin Tama', 'f65444dc-3694-4e31-a166-8afb2938ed55', 103, [1, 22, 5584]],
  ['Haikyu!!', '8f8b7cb0-7109-46e8-b12c-0448a6453dfa', 79, [1, 25, 4681]],
  ['Hinomaru Sumo', 'b5c17ad7-5993-414b-8f63-c39d607b4ab1', 1024, [1, 25, 89185]],
  ['Honey Lemon Soda', '1814d0df-a4eb-44f2-acf1-28ffe3f55da8', 43, [1, 4, 3340]],
  ['Hunter x Hunter', 'db692d58-4b13-4174-ae8c-30c515c0689c', 121, [1, 26, 6277]],
  [`JoJo's Bizarre Adventure Part 1 - Phantom Blood`, '5a547d1d-576b-477f-8cb3-70a3b4187f8a', 127, [1, 44, 6526]],
  ['Jujutsu Kaisen', 'c52b2ce3-7f95-469c-96b0-479524fb7a1a', 31, [1, 25, 2875]],
  ['Kagurabachi', 'd65c0332-3764-4c89-84bd-b1a4e7278ad7', 1009, [1, 17, 102412]],
  ['Kaguya-sama: Love is War', '37f5cce0-8070-4ada-96e5-fa24b1bd4ff9', 58, [1, 30, 3778]],
  ['Kaiju No. 8', '237d527f-adb5-420e-8e6e-b7dd006fbe47', 16, [1, 26, 2245]],
  ['Kill Blue', '7066efc8-b73f-4b17-8b8d-6060a5412590', 1012, [1, 25, 102934]],
  ['Kimi ni Todoke: From Me to You', 'b3b6fa42-08df-4663-b827-caaa49c7ccbf', 100, [0, 12, 5521]],
  ['Kindergarten WARS', 'f8f3f045-01b5-4216-8f41-d947d8b448b0', 1084, [1, 6, 112024], [7, 1, 137896]],
  ['Kingdom', '077a3fed-1634-424f-be7a-9a96b7f07b78', 97, [1, 30, 5365]],
  ['Kuroko’s Basketball', 'f8e41a48-5ca9-41e3-94a7-a1379a4fda62', 91, [1, 25, 5134]],
  ['Look Back', 'ba7908db-5c9e-4f78-9fc1-3b3581f752e9', 7, [null, 1, 1993]],
  ['Love Me, Love Me Not', 'dcdce0bb-3bd5-4c9d-97af-20880e94b717', 1123, [1, 12, 107824]],
  ['Magilumiere Magical Girls Inc.', '35b9f818-926b-4f4a-aa2b-0ac068986a73', 1060, [1, 22, 106477]],
  ['Marriage Toxin', 'f4397b12-137c-426f-92ff-618ddfbad51a', 1039, [1, 25, 104296]],
  ['Mashle: Magic and Muscles', '558c2122-7342-4649-85e9-a866727bb2e8', 22, [1, 26, 2524]],
  ['Moriarty the Patriot', '1d9fad4e-b81a-4498-8cce-e5ddfb1e4f03', 1096, [1, 11, 111340]],
  ['My Hero Academia', '4f3bcae4-2d96-4c9d-932c-90181d9c873e', 67, [1, 44, 4204]],
  ['My Hero Academia: Vigilantes', '64ac1d0a-3170-4dbb-b24d-645a2f16ba8c', 1045, [1, 7, 101341], [7.5, 1, 101362], [8, 2, 101365], [9.5, 1, 101371], [10, 7, 101374], [17, 2, 137566]],
  ['My Love Story!!', '7aee516e-4633-47e9-bf15-49196ce2d195', 1120, [1, 3, 105478], [4, 32, 137740]],
  ['Naruto', '6b1eb93e-473a-4ab3-9922-1a66d2a29a4a', 115, [1, 27, 6016]],
  ['Nisekoi: False Love', 'ce16b1c3-d6bb-41e0-8671-d8b065248ba2', 1015, [1, 25, 103621]],
  ['One Piece', 'a1c7c817-4e59-43b7-9365-09675a149a6f', 1, [1, 108, 6736]],
  ['One Punch-Man', 'd8a959f7-648e-4c8d-8f23-f1f3f8e129f3', 76, [1, 20, 4594]],
  ['Reborn!', '26937cf3-0fba-4651-995d-5ebcc8a15eb2', 1021, [1, 25, 105946]],
  ['Red Cat Ramen', '94d60d12-452d-49f0-8d0f-5af785e561a8', 1051, [1, 35, 89080]],
  ['Romantic Killer', 'b1b20403-c861-4865-8cbe-3d3b39f176c5', 1054, [1, 9, 104932]],
  ['Ron Kamonohashi: Deranged Detective', 'a92bd70d-a716-4e48-90c6-137682742137', 1063, [1, 18, 89026]],
  ['Rurouni Kenshin', '754a46fa-62fa-457a-bc3b-4f31bf1373d4', 124, [1, 22, 6409]],
  ['Sakamoto Days', '9d9b04ad-9a83-49f4-8ae4-a9a3780fe9c0', 13, [1, 25, 2116]],
  ['Seraph of the End', '17ce37ea-1cda-4429-b062-c4b627814225', 1093, [1, 11, 108025]],
  ['Spy x Family', '6b958848-c885-4735-9201-12ee77abcb3c', 25, [1, 17, 2656]],
  ['Summertime Render', '89bbd6b1-2558-4279-973c-3b1fd8807228', 1048, [1, 3, 103093], [4, 28, 141472]],
  ['The Elusive Samurai', 'b6a5d154-7845-4129-b473-ba0aec3deffd', 1030, [1, 25, 109612]],
  ['The Prince of Tennis', '57b52103-769a-490e-af54-49fd9ce08dcf', 118, [1, 25, 6151]],
  ['The Promised Neverland', '46e9cae5-4407-4576-9b9e-4c517ae9298e', 40, [1, 34, 3211]],
  ['Tokyo Ghoul', '6a1d1cb1-ecd5-40d9-89ff-9d88e40b136b', 82, [1, 29, 4813]],
  ['Tokyo Ghoul:re', '59f47645-66a9-443e-8228-788313c3ae3c', 1111, [1, 31, 108970]],
  ['Undead Unluck', 'cc1b8669-82b2-4232-99c1-40d48fc2d988', 1003, [1, 25, 101026]],
  ['Witch Watch', '4801f266-cc4e-4c3b-8d1d-f50f08b25b62', 1006, [1, 26, 102067]],
  ['World Trigger', '7ae7067a-7e68-4bd2-a064-5e3e3c059078', 70, [1, 25, 4336]],
  ['You and I Are Polar Opposites', 'eb95c066-5f46-483a-af69-a83b5cf324ee', 1066, [1, 22, 108610]],
  ['Yu-Gi-Oh!', 'edaae213-67c7-4a6c-ad5f-141001891741', 1036, [1, 24, 111694]],
  ['YuYu Hakusho', '44a5cbe1-0204-4cc7-a1ff-0fda2ac004b6', 1033, [1, 26, 111103]]
]

/** The series in the list, by their ids on MangaDex. */
export const MILLION_SERIES: readonly string[] = SERIES.map(([, key]) => key)

/** The series that an address on MANGA MILLION is about, if it is in the list. */
export function seriesAt(url: URL): string | null {
  const title = url.origin === new URL(HOME).origin && /^\/[\w-]+\/title\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]
  return (title && SERIES.find(([, , number]) => number === Number(title))?.[1]) || null
}

/** The series in the list that a search could be about. */
export function findSeries(text: string): string[] {
  const wanted = plainTitle(text)
  if (wanted.length < 3) return []
  return SERIES.filter(([name]) => beginnings(name).some((part, index) => part.startsWith(wanted) && (index === 0 || wanted.length > 3))).map(([, key]) => key)
}

/** The chapters of a series that are free on MANGA MILLION, in order. */
export function millionChapters(key: string): SourceChapter[] {
  const series = SERIES.find(([, id]) => id === key)
  if (!series) return []
  const [, , title, ...runs] = series
  return runs.flatMap(([first, count, page]) =>
    Array.from({ length: count }, (_, index): SourceChapter => {
      const number = first === null ? null : String(first + index)
      return {
        // Named after the number, so what has been read stays read if the website renumbers its pages.
        key: `million-${title}-${number ?? 'story'}`,
        number,
        volume: null,
        title: null,
        language: MILLION_LANGUAGE,
        groups: [GROUP],
        pageCount: null,
        externalUrl: `${HOME}/title/${title}/chapter/${page + index * 3}`,
        uploadedAt: null
      }
    })
  )
}
