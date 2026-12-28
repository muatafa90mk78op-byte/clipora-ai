# منتقى / Muntaqa (formerly قصريل / Qasreel, and CLIPORA AI before it) — standing rules for every session

Muntaqa turns long videos into ranked vertical reels with captions (6 languages: ar, en, es, fr, de, tr; Arabic RTL is the default).
Live: https://clipora-ai-m6fr.onrender.com · Render (Docker, API + worker in one container) · Supabase (Postgres + storage) · Groq.

## Working with the owner
- Explain in simple Levantine Arabic; the owner is not technical.
- **Push only** when the owner writes «ارفع» or clearly says yes to a push question. Before pushing, check no job is running
  (`select job_type,status from analysis_jobs where status in ('queued','running')`); after pushing, verify the deploy through the database.
- Free first. Name paid options only with exact prices; never buy or upgrade anything.
- Never ask for secrets in chat, never print or commit them. Keys go into Render / GitHub secret fields or the secure form.
- **The hook comes first**: when a choice affects which moments become reels or how they open, favor the strongest first 3 seconds.
- Never add a watermark. Never remove existing features. Keep the design and the six languages unless asked.
- Footer credit stays: «تصميم وتطوير: مصطفى محمد فارس أبو معمر», with the Al-Alaq 14 verse and the reminder line.
- Work step by step and test after each step (`npx tsc --noEmit -p .`, `npx vitest run` with TEST_DATABASE_URL, a browser check).
  Every screen has four states designed: loading, empty, error, done.
  If a step needs an outside account or API key, stop and tell the owner exactly what to do; never invent a key, number or testimonial.

## The owner's own rules (from their project file, December 2026)
- Start with yes / no or the result, then short numbered steps. Keep the owner's own part small and clear.
- If a request breaks one of these rules, say so first; never carry it out silently. Tie each task to a goal and state its expected effect honestly, with no promised numbers.
- **No new features before real users try the site.** What leads to them comes first: a demo without signing in, prices visible, safe uploads.
- Short questions before code, a plan of stages ordered by effect, one testable stage at a time. After each stage review the code as an attacker would and report what was checked, found and fixed.
- No purple or shades of it, with one exception the owner asked for by name on December 28, 2026: the optional violet theme. It is never the default. Fonts under an open license (OFL).
- Uploads: a box that reacts, a bar with the real percentage and time left, a clear message at each stage, a button that stops it, and one next step when it fails. Transitions take 200-350 ms.
- Prices and limits show on the first page; nothing surprising at the last step.
- Clean content only: no music, nothing indecent, no exaggeration or misleading titles, sourced religious texts only, no depiction of the Prophet. Nothing is published without the owner's approval. No bought or staged engagement.
- Payment accounts are opened only when the owner decides. Never install unknown extensions or skills, add them one at a time by one method only, and keep a single working method (no second one on top); name a tool's official source, its cost and a free safe alternative.
- This repository is public: the owner's personal plans, accounts and numbers never go into it.

## Design tools (installed)
- **frontend-design** and **webapp-testing** skills: official, from github.com/anthropics/skills (Apache 2.0).
- **build-website** skill (`.claude/skills/build-website`): the owner's own system for any website; read it first. Its `references/security.md` is the checklist before a launch, `references/ui-catalog.md` the component ideas.
- **impeccable** skill (`.claude/skills/impeccable`): design, critique, audit, polish. After UI work run `/impeccable critique`, fix, then `/impeccable polish`.
- **design-taste-frontend** skill (installed by the environment setup script): new pages, landing pages, redesigns with real art direction.
- **Playwright MCP**: browser checks. **Figma MCP**: build a frame exactly from its variables, fonts, colors and spacing.

## Design system (every page and change)
- **Four colour themes, light or dark** (December 28, 2026, the owner's own list of colours): `pro` (navy and blue, the default), `violet`, `green`, `orange`, on `html[data-skin]` with `data-fam="new"` and `data-theme`. Each theme gives seven values at the end of `skins.css` (`--kink`, `--kac`, `--k2` ...) and every token is worked out from them. Font: IBM Plex Sans Arabic (OFL, self-hosted). The round colour button in the bar opens them; the choice is kept in `clipora.skin` and `clipora.mode`. Green buttons are a step darker and orange buttons carry dark words, so both stay readable.
- **The six earlier designs stay**, folded under "more looks" in the same panel. **Six designs, one page structure** (December 26, 2026; the owner collected the references and said "build them all, and changing the color changes the whole look"): `black` (the default until December 28; on December 27 it replaced `green` at the owner's request, recoloured the same day: 60% black #0b0b0d, 30% warm white #f4f2ee for whole bands, the lead card and big headlines, 10% red for main buttons and the moving line only: #f0242f on shapes, #e71f2a under white button words so they stay readable; flat tones, no gradients), `blue`, `beige`, `wine`, `glass`, `night`. The visitor changes it with the palette button in the bar or in Settings; `theme.js` puts it on `html[data-skin]` before the first paint and remembers it (`clipora.skin`). Every page must work in all six.
- `apps/web/public/skins.css` holds the look: tokens per design at the top (`--tx` text, `--mut`, `--card`, `--jewel` the strong panel, `--ac` main button, `--act` accent text, `--sel` chosen item, `--rtx`/`--rmut` text straight on the room), then materials, then pages. It is outside any cascade layer, `styles.css` sits in `@layer base`, so skins.css always wins: never add `!important` there. New parts read tokens, never a fixed color. Each design also has its own order of cards (`--areas` for the home page) and its own gauge (ring, bars or dial).
- Text never sits on a room photo directly: burgundy and glass put a pane behind it. Room photos: Pexels 41280265 (glass), Unsplash 1615529182904-14819c35db37 (burgundy), both free licences.
- The **glass-studio** skill (`.claude/skills/glass-studio`) still helps with layout and spacing, but not with this site's colors.
- Arabic RTL first. Headings in Alexandria, body in Readex (both self-hosted, OFL; Amiri for the verse, the headings of the beige design and as a caption choice;
  Google Fonts only for standalone pages). A clear type scale: display, section title, body. No letter-spacing and no monospace on Arabic.
- Spacing on an 8px grid; large, consistent gaps between sections; clear margins from the screen edges.
- Use the brand colors only: one accent for the important action, everything else quiet. No purple gradients, no identical card rows,
  no emoji in place of icons.
- One system across the page: same radii, shadows and type scale.
- Motion: a soft one-time entrance on scroll; buttons have hover, press and focus states; nothing longer than 600ms;
  respect `prefers-reduced-motion`.
- Hero with character (big headline to one side, a visual taking half the screen, an info strip) rather than centered text and two buttons.
- Copy short and plain. Never invent numbers, logos or testimonials. Take layout and mood from reference sites, never their text, images or logos.

## Visual QA routine (after UI changes)
1. Screenshot every changed page at 1440 (desktop) and 390 (phone).
2. List anything cut off, overlapping, unreadable, misaligned, or unevenly spaced.
3. Try the buttons, links and forms; note what fails.
4. Fix everything, screenshot again, and confirm. Do not change wording or colors while fixing.
5. Report before/after for each fix.

## Explainer video (keep it current)
- After any change to the screens it shows (sign-in card, project page, results), rebuild it with the local site running
  (DEV_AUTH=true, demo projects): `npm run explainer`, check a few frames, and commit
  `apps/web/public/media/explainer.mp4` and `explainer.jpg` with the change. Scene text lives in `scripts/explainer/explainer.html`.

## Figma builds
- Read the frame's variables and named styles; do not eyeball values.
- Reuse the project's existing components before making new ones; download images and icons from the design.
- Responsive: same order in one column on phones, nothing cut off. Report any difference from the design.

## Launch pages and plans
- The site does two things: a long video becomes reels, and a short talking video gets a montage. Campaign and transcript pages were removed at the owner's request (December 27, 2026); their tables and API routes stay asleep in the code, and nothing public mentions them. Public copy lives in `packages/i18n/launchLocales.ts` (all six languages); the product name in `packages/i18n/brand.ts`.
- Plan limits and prices live in `packages/server-common/plans.ts` (six paid plans, each priced a little under a known rival, monthly). Never promise something on the plans page that is not enforced there.
- What Google and AI assistants read is in `apps/api/publicPages.ts` (first page words, guides, robots.txt, sitemap.xml, llms.txt). Prices everywhere come from `PLAN_PRICES`.
- The name is منتقى in Arabic, Muntaqa elsewhere (Turkish endings: Muntaqa’yı, Muntaqa’ya). The owner chose it with its mark on December 28, 2026; before it came قصريل / Qasreel. The caption font family inside the videos is still called "Qasreel Alexandria". Internal ids (`clipora_*` cookies, storage, database, repo, live URL) keep the old name on purpose.
- The site's assistant is called عزيز / Aziz (the owner's choice, December 28, 2026). It always stays clear that its replies are automatic.
- The mark is the yellow handle frame of a cut clip around a play sign, the same handles as in the headline (`favicon.svg`, and inline in `index.html`, where the frame takes `--play`); the lettering `wordmark.svg` is drawn by `scripts/brand/wordmark.py`. After changing either, run `node scripts/brand/make.cjs`.

## Security rules for new code
- Trying without signing in (`apps/api/guestTry.ts`, page `#/try`): a visitor gets a throw-away account (`users.is_guest`) with one server-made project. Guests may call only the routes in `GUEST_ROUTES`; a new route is closed to them unless added there. `GUEST_DAILY_PLACES` (default 8, 0 = off) caps the whole site per day; signing in moves the project to the real account; `cleanup.ts` deletes guests and their files after 24 hours. In the app use `member()`, not `state.user`, to mean "signed in".
- New tables: enable row security in the same migration (a test fails otherwise). The Supabase web API stays closed.
- Any program started from the app gets `env: childEnv()`, never the full environment. ffmpeg inputs go through `safeInput`.
- Anything a user can repeat (uploads, AI calls, messages) needs a per-person limit. Starting jobs goes through `inTurn`.
- No regular expression with nested or overlapping repeats over user text; cut long text first.
- The visitor's address comes from `packages/server-common/clientAddress.ts` (Cloudflare's and internal addresses are skipped); every per-address limit depends on it. One upload at a time per person.
- The type a browser announces for a file proves nothing: `mediaSignature.ts` checks an upload's first bytes before anything is stored. A new kind of file is added there and in `ALLOWED_*_TYPES`.
- Anything that can run out (allowance, codes, places) is taken atomically and tested with two requests at the same moment.
- New texts go in all six languages; `tests/locales.test.ts` fails on anything left in English. The Spanish, French, German and Turkish batch is `packages/i18n/moreLocales.ts` (merged last).
- The credit is the first and largest line of the footer; running text keeps a line height near 1.95.

## Cinema black (the default look)
- Asked for by the owner on December 28, 2026 after seeing Opus Clip: black page, centred words, the upload box right under them, one large scene. Theme key `cine`, always dark; the first screen is `cineStage` (`.cn-*`), and every other theme keeps `heroStage`. Mood and order only come from that site: our own pictures, words and code.
- One white main button and one yellow (`--k2`), taken from the handles of a cut clip: the headline phrase, the picked pieces on the strip, the scores. No third colour; the colour on the page comes from the picture itself.
- Second pass, same day: the owner asked for the whole page to follow that site's order. In `cine` only: first screen, facts, two products, how it works (`.cn-flow`), the example, features, prices, questions, ending; the other themes keep their order. The upload box is one field for a link or a file (`oneField`): empty, its button opens the file picker.
- No usual marks of a generated page here: no icon tiles over headings, no number strip, no tilted or bordered pictures, no sparkles or badges.
- Its three buttons change `data-show` on one scene (clips, captions, sizes). The scene always says "example".

## The first screen
- `heroStage`, `turnStage` and `aboutStrip` in `app.js`, "The coloured first screen" in `skins.css`: a phone built from eleven CSS slices that turns to the pointer, coloured wires, two example cards, then the dark strip with the words that light up. The owner picked it on December 28, 2026.
- Every size is in `--u`, not rem, so the screen scales as one drawing; under 1180px it becomes one column and `placeUpload` moves the upload box right under the headline (the blue hero button hides there, the box has its own).
- The numbers in the dark strip are limits that hold today (5 hours, 40 languages, sizes from `ASPECTS`). The cards say "example". Never put customer counts or results there.
- `featureCards` draws five features with the sample talk; features with no drawing sit in `FEATURES`. `uploadDock` is the bar that leads back to the upload box on wide screens. Ideas came from looking at other clipping sites; never copy their logos, pictures, words or code.
- It moves with transforms only, rests when it is off screen, and stands still under reduced motion.

## Links from YouTube, Instagram and Facebook
- They refuse our server almost every time (all ten refusals up to December 28, 2026). So `readLink` in `app.js` never starts work from such a link: `askForFile` asks for the file and shows how to get it. Any new link field must go through `readLink(input, toFile)`. For a YouTube video link the first step opens that very video in the visitor's own YouTube Studio, where its download button is. There is no "try anyway" button: it was tried for an hour and only led the owner back to the same failure.
- The API turns these links away too, before anything is saved (`PLATFORM_LINKS`, off by default; the tests turn it on), so a page left open from before cannot start them.
- Cookies, a paid proxy or another way round the block are not a fix: they stop working, cost money and break the platforms' rules.

## Captions and the reel editor
- Caption times are kept in the original video's seconds until the end of `renderClipAsset`; `clip_candidates.caption_cues` holds what was shown or corrected, `rendered_assets.captions` holds the lines as timed in the exported file (SRT / VTT).
- ASS styles use Encoding `-1` and Arabic lines start with U+200F. Without them libass swaps the order of coloured Arabic words. Look at a rendered frame in Arabic after any change there.

## Montage (`#/montage`)
- `settings.purpose: 'montage'`: one video up to 5 minutes (`MONTAGE_MAX_SECONDS`), kept whole as one clip with no score. `workers/media-worker/montage.ts` plans it: silences from 0.38 s are cut, a sign comes up at the word it belongs to, and the picture steps closer at a cut so the jump does not show. `settings.montage: true` puts the same signs on normal reels.
- A sign never shows a word that was not said (`planMontage` checks the AI's choice against the captions). Without the AI a built-in word list chooses. Never a sign on sacred text.
- Speech to text stays: reels, captions and montage are all built on it. Hand-cut reels have no score, so every place that shows a score must accept `null`.
- **Professional montage** (`settings.proMontage`, `workers/media-worker/proMontage.ts`) is for subscribers and access codes only (`hasProMontage`). The API refuses it (`PRO_MONTAGE_PLAN`) and the worker checks again, so a subscription that ended falls back to the normal montage. It plans scenes (`planPro`: number, list, versus, punch, question, thing) from the caption words and the AI director's picks, cuts shots at phrase starts (`shotFilter`), and draws everything as one ASS file (`proAss`) in the same single ffmpeg pass: no browser, no person cut-out. A word that was not said is never shown, sacred lines stay bare, and text sizes come from `textWidth.ts` (Alexandria's joined letter widths in `fontWidths.json`). No music and no added sounds.
- Words: `packages/i18n/montageLocales.ts` (merged last).
- **Check before delivery** (`workers/media-worker/videoCheck.ts`): every finished reel is watched once, small. Lost picture or sound that the original has: `RENDER_BROKEN`, and the job makes it again. A black part, a picture standing still, a long silence or a low voice: the reel is handed over with a note (`rendered_assets.notes`, texts `note_…`). A check that cannot run never holds a reel back.

## Several people at once
- Turns come from `packages/server-common/queueTurn.ts` (10 minutes later for each other job of the same person, half an hour earlier for subscribers); the number shown to a waiting person uses the same rule.
- Between two reels of a batch the worker lets one job of another person through. Steps that only wait for the AI have their own line (`light`). Imports stay in the heavy line because of the 512 MB of memory.
- ffmpeg is started through `quietExec`, at a lower priority than the web pages.

## First page rules (28 December 2026)
Asked for by the owner: a visitor understands within five seconds that a video can be uploaded right now. The page is `renderLanding` (`.lx-*`, `.ub-*`, `.dm-*`, `.tl-*` in skins.css), its words are in `packages/i18n/landingLocales.ts` (one line per text, six languages).
- Order: the name, headline and two buttons beside an example (`heroShow`: episode, cut, three reels), a real upload box under both (`uploadBox`: file, drop or link, already in place on `#/try`; on phones it comes before the example), four facts, the working screen on an example talk (`sampleTalk`: strip, clips, words, reel), the two products with a button each, nine features, four joined steps with the explainer, prices, questions, one ending.
- Everything stated is true today and every button does something: the example's export button says it is an example and leads to the upload box. Deletion time and limits come from `/api/try`, prices and hours from `/api/auth/config`. There is no yearly price.
- Menu (`renderNav`, `openMenu`): four links, sign in, language, design, "try it free"; up to 1100px they fold into one sheet.
- No gradient text, no middle dots. The professional plan stands out by colour; never write "most chosen" or anything else that is not a fact. All four themes in light and dark, and the six earlier designs, have to work: check wine and glass (photo behind the words) and blue (light cards on a dark page).
- No people in the site's pictures (the owner asked for the man's photo to go, December 28, 2026). Pictures in `media/talk/` are Unsplash photos 1590602847861-f357a9332bbc (r1), 1615458318132-1f151a3d18f4 (r2, wide, thumb) and 1478737270239-2f02b77fc618 (r3), free licence; always labelled as an example. Touch targets 44px, fields 16px.
- `PLAN_LINES` is the one list of what each plan holds, for this page and `#/plans`. A project's reels can be narrowed by score and length (`state.reelView`).

## Sign-in page and Google's safety check
- On 27 Dec 2026 Search Console reported "deceptive pages" with no sample addresses. The cause is not confirmed; the
  weak spot found was a password box under the Google button. Visitors see no password box on `#/login`: codes use a
  plain text field, and the owner's password is on `#/owner`. Keep it that way, and keep the `signSafe` line and the
  privacy link beside the Google button.
- Never ask visitors to turn off an ad blocker or any protection.
- Campaign, social and transcript addresses are registered only with `DORMANT_FEATURES=true` (tests set it; the live site does not).
- The page's security header names the storage host for pictures and videos: reel covers arrive from there by redirect.
