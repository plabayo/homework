# homework

A free, offline-capable web app where children practice elementary-school
exercises — multiplications, mental arithmetic, the analog clock, the
digital clock, the thermometer, and more.

> Live at <https://elementary.training>. No account, no tracking, no ads.

The app works on **phone, tablet, and desktop** (mobile-first), runs
**fully offline** once cached (PWA + service worker), and stores all
practice history **only on the child's device** (IndexedDB), never on
the server.

It is intentionally small and pragmatic: every exercise is a tiny page
that plugs into a shared client-side framework, so adding a new exercise
is a matter of writing one Rust file plus its sibling `.css` / `.js`.

---

## Philosophy

This is a teaching aid, not a teacher.

- **You sit next to your child.** The tool is meant to be used with a
  parent or teacher present, the same way you'd use pen and paper. It
  doesn't gamify, doesn't reward streaks, doesn't push notifications.
  Mistakes are just feedback: a small drawn owl says _"probeer het nog
  eens"_, the same owl every time, and the end of a round looks the same
  whatever the score.
- **Calm material.** Inspired by Montessori classrooms: one difficulty per
  screen, the material shows the mistake, no rewards, no decoration for its
  own sake. No emoji in the interface either: icons and pictures come from
  one set drawn for this app. See
  [guidelines/design.md](./guidelines/design.md).
- **Privacy by construction.** All practice history lives in the child's
  browser. The server holds no database, no analytics, no per-user data.
  Wiping the browser data wipes everything.
- **Mobile-first, then upgrade.** The base layout is built for the
  smallest device and progressively enhanced via `min-width` media
  queries — never the other way around. Tap targets are large, contrast
  passes WCAG AA / AAA, and the whole UI works without a mouse.
- **Server-rendered HTML, sprinkled with JS.** The page chrome is
  rendered by Rama's `html!` macro on the server; the play loop, history
  and offline support are a small JavaScript framework. There is no
  build step, no bundler, no framework runtime in the browser.
- **Offline by default.** A service worker pre-caches the shell and
  uses a network-first-with-timeout strategy for HTML so the child can
  keep practicing even when the connection drops.
- **Dutch (NL-BE).** The exercises follow the Flemish primary-school
  curriculum. The clock exercises also offer French time expressions for
  children in the fifth and sixth years of primary school.

We are not trying to be exhaustive. New exercises are added when there
is a real didactic need, not because the framework can support them.

---

## Project layout

The code lives under `src/service/`: a small Rama router with a shared
page layout, a per-page chrome (`assets/theme.css`, `assets/homework.js`,
`assets/service-worker.js`), and one folder per exercise. Exercise files
come in trios — a Rust handler (route + setup form), a CSS sibling, and a
JS sibling — and the shared `homework.js` framework drives the
configure → play → review → finish loop, IndexedDB history, mistake
mode, and offline support.

---

## How an exercise is built

Each exercise is a small trio:

1. A **Rust handler** that registers an `ExerciseInfo`, builds the setup
   form, and serves the page.
2. A **CSS file** scoped to the exercise.
3. A **JS file** that calls `runExercise({...})` from the shared client
   framework — providing the deck builder, the per-question renderer,
   and the answer checker. The framework handles configure / play /
   review / result, persistence, history, mistake-mode, and the offline
   indicator.

The Rust file embeds its sibling `.css` and `.js` via `include_str!`, so
the binary stays self-contained while your editor gives you proper
syntax highlighting per file. See `CONTRIBUTING.md` for the full
checklist of files to touch when adding a new exercise.

---

## Running locally

Requirements:
- **Rust 1.97+** (the project uses edition 2024).
- **[just](https://just.systems/)** is the task runner. Without it,
  read `justfile` and run the underlying `cargo` commands directly.
- **Node.js 26+** for the JavaScript tooling and Lighthouse accessibility
  checks in `just qa-full`.

```bash
# run on http://127.0.0.1:8080
just run

# auto-reload on file changes (requires `cargo install cargo-watch`)
just watch-run

# quick local QA — formatting, sorting, lint, doc, unit tests
just qa

# full local QA including the browser smoke tests
just qa-full

# only the browser smoke tests (Chrome/Chromium required)
just test-e2e
```

JavaScript unit tests (`just test-js`, also included in QA) use Node 26
through `npx`, matching CI regardless of your default Node version.
The first run may download that runtime.

The browser smoke tests auto-download a compatible WebDriver when Chrome
or Chromium is installed; set `CHROME_BIN` (or `CHROMEDRIVER`) if you
need to point at a non-default install. Setting `CHROMEDRIVER` to a compatible
installed driver also avoids version-catalogue requests for every test session;
CI installs the matching driver once and passes that path explicitly.

The **woordenboek** (Extra) is a helper page, not an exercise. One search
box finds words and sayings together, closest match first, ten at most. Tap a
result for its word page: meanings, de/het, plural, synonyms and sayings. The
browser asks woorden.org and Wiktionary directly, keeps answers for two days,
and leaves out harsh words. Without a connection, a bundled OpenTaal word list
still suggests spellings. A small mark on each result names its source. Only
its pill links out, so a stray tap never leaves the app.

**Leeskaarten** (Extra) is for reading together: one card at a time, Space,
Enter or a tap for the next. A deck names its own forms (for example *klein*
and *hoofdletter*) and its own groups. Setup picks whole groups or single
cards, which forms to show (together, or one at random per card), and
*zonder tijd*, *met timer* or *tempolezen*. There is no checking and no
score. Cards show *schrijfletters* by default: Playwrite BE VLG, the
Flemish school handwriting model (SIL OFL 1.1), self-hosted under a path
that carries its version, cached for good and precached for offline use.
*Drukletters* switches to the device's own print letters, a choice the
device remembers. If the handwriting font cannot load, the cards show
drukletters and *schrijfletters* is shown as unavailable.

*Kaarten afdrukken* starts with all cards and the first form selected.
Pick groups or single cards and choose the lettering. Print multiple forms
together on one card or each on a separate card. Each A4 sheet has room
for 24, 15 or 8 cards with cut lines. Practice settings stay as they were.

In the editor each form is a named column, and a card is dragged by
its grip (or moved with the arrow keys) to another place or group. *Meerdere
kaarten kiezen* ticks several cards to move or delete them in one go, and
*Zonder groep* can be given a name to become a group. A parent can record a
sound for any card there: a card without one starts recording at once, the
recording goes on for a moment after stop so a soft last sound (the "p"
of "op") stays, the silence around the voice is skipped with room to spare,
a soft recording plays a little louder, and *alles
opnemen* walks the cards without a sound. The card then
gets a speaker in its top right corner to listen while practising, away from
*Volgende*. Under *Volgende*, a quiet *‹ vorige* (or ←) steps back a card
and *stoppen* ends the round. Decks and recordings stay on the device.
They can be duplicated, and exported or imported as a `.zip`, but never
shared by link. *Importeer* opens its own page, `/extra/reading-cards/import`,
kept off the deck list because most parents never need it: a `.zip` or a JSON
file, or pasted JSON, on top, and below it what each is for, the JSON format
with an example, and a sample request for an AI assistant. JSON carries no
recordings. The example deck *Letters en klanken* (48 Flemish
first-grade letters in six groups) is added once and stays gone when deleted.

On the flashcards page, **Zoek kaarten** searches all decks by default.
Choose a single deck or the practice selection to narrow the results. Type words from either side or hint, including
parts of an answer. Exact words rank first, and prefixes and small typos also
find cards. Search and cached image previews work offline.

**Bekijk kaarten** opens a grid with both sides of each card. Open a card from
the grid or search results to flip it or browse its neighbours. The breadcrumb
shows the current card number. **Kaarten bekijken** returns to the deck grid,
or **Alle kaarten bekijken** to a combined grid. **Flitskaarten** returns to
the deck menu from either the viewer or the editor.

In two-way practice and on printed tests, the front of a card is plain.
Questions drawn from the back have a striped upper corner, like the backs
in the card viewer. Hover over a prompt or tap its corner to see the key.
Printed tests show the key beside the title when a back is drawn.

After practising mistakes again, the results screen keeps every round under
**Overzicht per ronde**. The latest round starts open; expand earlier rounds
to compare their mistakes and corrections. **Toon alle oefeningen** switches
every round between the difficult questions and the complete question list.

The dev server runs plain HTTP by default. Pass `--https <addr>` (with
the cert-issuer env vars wired up) to enable TLS locally, and add
`--h3 <addr>` to serve HTTP/3 on that UDP address as well; HTTPS responses
then advertise it with `Alt-Svc`. The hidden `--self-signed` flag swaps the
cert issuer for a self-signed `localhost` certificate, for local runs and
tests:

```bash
cargo run -- --http 127.0.0.1:8080 --https 127.0.0.1:8443 --h3 127.0.0.1:8443 --self-signed
```

### Other useful tasks

Run `just --list` to see everything (lint, clippy, doc, docker build,
deploy, dependency updates, …).

### Adding or editing an exercise

The fastest dev loop:

```bash
just watch-run
```

Then edit any `.rs`, `.css`, or `.js` file under
`src/service/exercises/` — the binary rebuilds automatically because
the static assets are inlined via `include_str!`. Hard-refresh the
browser tab (Shift+Reload) to bypass the service worker cache.

---

## Architecture notes

- **Server**: [Rama](https://ramaproxy.org). One router, a small set of
  middleware (HSTS, CSP, tracing, header normalisation, request-body
  size limit). Same-origin only — no permissive CORS. Pages are built
  with Rama's type-safe HTML macros.
- **Client**: vanilla ES modules. No bundler, no framework, no
  client-side runtime. A single shared `homework.js` drives the
  configure / play / review / result loop.
- **Browser baseline**: roughly Chrome / Edge / Safari / Firefox /
  iOS Safari from 2024-onwards. Uses modern CSS (`light-dark()`,
  `color-mix()`), `<dialog>`, and IndexedDB without polyfills. Older
  browsers degrade gracefully (e.g. the leave-guard prompt falls back
  to `window.confirm`).
- **Storage**: `localStorage` for per-exercise config; `IndexedDB` for
  the practice history. Nothing leaves the device.
- **Offline**: a service worker precaches the app shell on install,
  serves static assets stale-while-revalidate, and serves HTML
  network-first with a short timeout — falling back to the last cached
  copy and ultimately to `/offline`. Build-versioned asset URLs ensure a
  new deployment pulls fresh JS/CSS when online while keeping old builds
  available offline.
- **Accessibility / theming**: design tokens in `theme.css`, dark mode
  via `prefers-color-scheme`, contrast verified ≥ AA in both schemes.
  Number-only inputs are filtered live so the browser's pattern
  popup never fires.

---

## Contributing

Bug reports, ideas, and patches are welcome.

- **First**, please [open an issue](https://github.com/plabayo/homework/issues/new)
  describing the bug or the feature you'd like to add. We'll discuss it
  there before you sink time into a pull request — easier for everyone
  than rejecting work that's already done. See [CONTRIBUTING.md](./CONTRIBUTING.md).
- **Code of conduct**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).
- **Security issues**: [SECURITY.md](./SECURITY.md). The site runs as
  a static-shell PWA with no server-side state, so the attack surface
  is small, but if you spot anything please tell us privately first.
- **Have an idea but not the time / skill to PR it?** That's totally
  fine — open an issue or send an email; we love feature suggestions
  from teachers, parents, and kids.

### Get in touch

- **Email**: [hello@plabayo.tech](mailto:hello@plabayo.tech) — for
  feedback, suggestions, didactic input, partnerships, or just to
  say hi.
- **GitHub**: <https://github.com/plabayo/homework>

---

## Licence

This project is **source-available** under the
[Plabayo Source-Available Non-Commercial License](./LICENSE).

**In plain terms:**

- The source code is open — you are free to read, study, and learn from it.
- Personal, educational, and other non-commercial use is permitted.
- Forking and redistribution are allowed for non-commercial purposes,
  provided full credit is given to Plabayo and a link back to this
  repository is included.
- **Commercial use of any kind requires explicit written permission from
  Plabayo.** Plabayo retains the exclusive right to use this project
  commercially.
- All contributions to this project are donated to Plabayo and become
  Plabayo's intellectual property (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

We believe in transparency and keep the code open so that teachers, parents,
and the community can always inspect what runs in their browser. Commercial
exclusivity is what lets Plabayo continue to build and maintain it.

For commercial licensing enquiries, contact
[hello@plabayo.tech](mailto:hello@plabayo.tech).

---

## Premium sponsors

- **[rama](https://ramaproxy.org)** — 🦙 Rama (ラマ) is a modular service
  framework for the 🦀 Rust language to move and transform your network
  packets. This site is built with rama and maintained by
  [Plabayo](https://plabayo.tech).
- **[fly.io](https://fly.io)** — sponsors the hosting of the production
  service as a globally accessible cloud app.

We are grateful to both sponsors for the cloud resources and the time
we get to spend on this project.

If you'd like to support the project financially yourself, you can buy
us [a coffee ☕](https://www.buymeacoffee.com/plabayo) or sponsor us
on [GitHub Sponsors 😻](https://github.com/sponsors/plabayo).
