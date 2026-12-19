# Design language — working guidelines

Companion to [css_and_some_js.md](css_and_some_js.md) (the language of CSS
and vanilla JS), [animations.md](animations.md) (the craft of motion) and
[website.md](website.md) (what every page must ship with). Those cover *how*
to build a page. **This** one covers *what belongs on it*: which icons, which
words, which boxes, which colours, which flourishes — and, mostly, which ones
to leave out.

Two sources feed it:

- **Calm material for a child.** The app is used by a child with an adult
  beside them, the way pen and paper would be. The stance below borrows from
  Montessori classrooms: order, one difficulty at a time, the material shows
  the mistake, no rewards. This is the house style, not a phase: every page
  and exercise is held to it.
- **Generated-UI smells.** Much of this repo is written with AI assistants,
  and their output drifts towards the same decorations everywhere. The
  catalogue in [LLM UI Smells & How to Avoid
  Them](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb) is
  folded in here, adapted to a Dutch children's app.

## How to use this document

- **Read once** before designing a new page, screen or exercise.
- **Run the [checklist](#checklist--before-shipping-a-screen)** on every
  screen you add or change. It is short on purpose.
- **Settled decisions** (no emoji, one icon set, no graded rewards) are
  rules. Don't re-open them in a pull request; open an issue.

## Guiding principles

- **Every choice is motivated.** A visual element earns its place by doing
  one of three things: telling the person *where they are*, *what state
  things are in*, or *what to do next*. "It looked too plain without it" is
  not one of them. Cut it.
- **Restraint is the default.** Plain text in a clear type, generous space,
  one accent colour. Add only what a real person needs; never what
  announces that someone knew how to make it.
- **The material does the teaching.** The clock face, the thermometer, the
  fraction bar are the content. The chrome around them stays quiet so the
  child's eye goes to the material.
- **One meaning, one sign.** The same thing always looks and is called the
  same; different things never share a sign. Consistency is what lets a
  six-year-old find their way without reading every word.
- **Accessibility still wins.** Nothing here overrides contrast, focus,
  semantic HTML or reduced motion from the sibling documents.

## Contributing

Living document. When a review catches a new smell, or a choice turns out to
work well, add it here with one short reason. Keep entries terse and
opinionated; point at the file that shows the pattern.

---

## Our stance: calm material

What the Montessori idea means for screens in this app:

- **Isolate one difficulty.** A practice screen shows the question, the
  answer field and the way forward. Settings, history and help live on other
  screens. If a question needs a hint, the hint belongs to the question, not
  to a sidebar.
- **Use photos only when they help explain the task.** Prefer real, familiar
  objects for concrete sequences. A label or line often suffices for abstract
  relationships. For Commons photos keep file titles and credits in the
  exercise and use `wmLoad` from `@homework` at runtime. The browser shares
  its IndexedDB cache with flashcards. Keep photos out of the repository,
  server and precache. Make the question usable if the photo fails to load.
- **Control of error lies in the material.** Feedback says what is so
  ("8 − 3 is 5"), shows it in the material (the hand that should point
  elsewhere) and lets the child try again. It does not praise, scold or
  grade.
- **No extrinsic rewards.** No streaks, points, badges, confetti, or an emoji
  that gets happier as the score goes up. The soft glow after a correct
  answer is the same every time; it confirms, it never grows with a streak.
  A finished round shows what was done and what is worth another try. The
  adult beside the child does the encouraging.
- **Order and beauty through care.** A calm page is aligned, evenly spaced
  and consistent. Beauty comes from that care and from well-drawn material,
  not from decoration added on top.
- **Concrete before abstract.** Pictures are of real things the child
  knows: a clock, a thermometer, a cake cut in parts. Prefer a drawing of the
  material itself over a metaphor (a magnifying glass for decimals means
  nothing to a child).
- **Freedom within limits.** Choices (which tables, how many questions) sit
  on the setup screen before play, with sensible defaults, so the child
  never has to decide mid-round.

---

## Why generated UI drifts

Useful to know when you review AI-written code — or write it.

1. **The statistical mean.** A model's default look is the average of every
   template it read: purple gradients, rounded cards in a 3-column grid, an
   emoji before every heading.
2. **Looking high-effort.** Training rewards output that looks busy and
   complete at a glance. Badges, glow and slogans look like effort; quiet
   restraint does not.
3. **Context leakage.** Instructions given to the model end up on screen.
   "Make it work offline" becomes a banner that says *works offline*; a
   field called `relation: known` becomes a button label.

The fix is the same each time: read every element and every string as the
person using the page, and delete what they did not need.

---

## Iconography

### No emoji in the interface

Emoji are not icons. In this app they are out of buttons, labels, headings,
feedback, favicons and the illustrations, for reasons that are concrete
here:

- **They look different everywhere.** Apple, Google, Microsoft and Samsung
  draw each emoji their own way, so a parent's phone and the school's laptop
  show a different app. We cannot design what we cannot see.
- **They ignore the theme.** Colour emoji don't take `currentColor`, can't
  follow dark mode and can't be tuned for contrast.
- **Screen readers say their names.** "🟢 start met oefenen" is read as
  *groene cirkel start met oefenen*; a "➖" button without a label is
  *zwaar minteken*.
- **Their meanings drift.** One app used 🔍 and 🔎 for search, 🔍 again for
  decimals, ✕ ✖ ❌ for close, cancel and wrong, ✓ and ✅ for the same thing.
  Each was a reasonable pick on its own day; together they are noise.
- **They are decoration by default.** A glyph before every label tells the
  eye that everything is equally important, so nothing is.

**Not covered by the rule:**

- **Content people write.** A deck name or card text with an emoji in it is
  theirs: store, show and search it as typed. Our own sample decks don't add
  any.
- **Typographic signs that mean the thing.** `+ − × ÷ = < > → ←` and `°C` are
  text, and right where they are the content. In arithmetic, use the signs a
  child writes in school: `−` (U+2212), `×` (U+00D7), `÷` (U+00F7). Never the
  emoji forms (➕ ➖ ✖️ ➗ 🟰) — they look like stickers, not maths. Watch
  out for U+FE0F after a symbol: it turns ✖ into an emoji.
- **Media transport signs.** ● (record) and ■ (stop) on the recorder are
  the signs every recorder uses; they stay text.

### One icon set

Where an action or place does need an icon, it comes from **one** set,
drawn for this app in `src/service/assets/icons.svg`:

- **One grid, one grammar.** A 24 × 24 grid (48 for the companion), round
  caps and joins, no fill. A dot is a circle of `r="1"`, which the stroke
  turns into a solid dot. Never mix in a glyph from another set.
- **`currentColor` only.** The symbols' paths carry no `stroke` or `fill`
  of their own; `.icon` in `theme.css` sets them, and they inherit through
  `<use>`. So icons follow text colour, hover, disabled and dark mode for
  free.
- **Inlined once per page.** `layout.rs` puts the whole sprite, hidden, at
  the top of every `<body>`. Server code writes `icons::icon(Icon::TRASH)`,
  scripts write `icon("i-trash")` (markup) or `iconNode("i-trash")` (an
  element) from `@homework`:

  ```html
  <button type="button" class="default-button">
    <svg class="icon" aria-hidden="true" focusable="false"><use href="#i-trash"></use></svg>
    verwijder
  </button>
  ```

  Inline rather than a separate `/icons.svg`: no extra request, no CSP
  source, nothing to precache, and printed sheets get the icons too. See
  [Icons](css_and_some_js.md#icons) for the SVG mechanics.
- **A registry.** `src/service/icons.rs` has one `Icon` constant per
  symbol, each with its one meaning (`TRASH` = delete, `PENCIL` = edit, `X`
  = close). Adding a meaning means adding a constant, not reusing a glyph
  that looks close enough. Tests there check that every id named in Rust or
  JavaScript exists in the sprite, and that no emoji is left anywhere under
  `src/`.

The result-list toggle draws its eye inline so CSS can move the pupil and
slash independently. It uses the same grid, stroke and colour as the sprite.

### Line weight: keep the drawn line, not the number

A stroke scales with its icon. `stroke-width: 2` on a 24 grid is a 2px line
at 24px, but a 6px line at 72px: heavy enough that shapes clog and lose
their meaning. Aim for **about 1.5–2px on screen at every size**:

| Use | Size | `stroke-width` | Line on screen |
|---|---|---|---|
| `.icon` beside text | ~1.2em (19–24px) | 2 | ~1.6–2px |
| `.icon-picto` on a home card | 2.25rem (36px) | 1.5 | ~2.25px |
| `.companion` on the result screen (48 grid) | 4rem (64px) | 1.5 | 2px |
| the companion beside a retry hint | ~1.9em (~30px) | 2.5 | ~1.6px |
| favicon | 16px | 2 | ~1.3px |

So a new, larger use gets its own class with a thinner `stroke-width`.
Before adding a symbol, look at it at 16px and at its largest use: details
that merge at 16px (two dots of a `÷` in a box) need to be smaller or go.

### When an icon earns its place

- **Icon alone:** only for controls everyone knows by shape and that repeat
  in a row — close, delete, edit, play sound, home, theme. They carry an
  `aria-label` (and a `title` for mouse users).
- **Icon and word:** for secondary actions in a toolbar, where the icon
  helps scanning a row of similar buttons.
- **Word alone:** the primary action of a screen. "start met oefenen" and
  "antwoord" are clear; a coloured dot in front adds nothing.
- **Never:** before headings, before list items, inside running text, or to
  refer to a control ("Neem op via **Bewerk**", not "via ✏️").

### Illustrations and the companion

- **Drawn, not picked.** Pictures are SVGs drawn for this app, in the same
  line grammar as the icons (weight, round caps, a small palette from the
  theme tokens), so the whole app reads as one hand.
- **Exercise pictograms are the material in miniature:** a small clock face
  for the clock, the thermometer, a fraction bar. The child recognises the
  exercise because it looks like what they will see in it.
- **One companion, not a zoo.** The owl keeps the child company, with one
  pose per meaning: `c-owl-try` beside "probeer het nog eens", `c-owl-done`
  beside "klaar" at the end of a round. Never random, never graded by score,
  never on every screen; drawn in ink, not in the red of a mistake. A new
  pose needs a new meaning. Variety without meaning is noise.
- **Decorative pictures** get `aria-hidden="true"`; the text next to them
  carries the message.
- **Motion** on any of these follows [animations.md](animations.md): gated by
  reduced motion, and only to mark a moment the child caused.

---

## Link previews

A shared exercise should be recognizable before the link opens. Use the
exercise label and one short Dutch task on the white side, with the material
a child would actually use on the squared paper. Leave the answer open when
possible. Check the result at 320 pixels wide as well as at full size.

- Adding an `ExerciseInfo` to `ALL_EXERCISES` automatically creates
  `/social/<id>.png` from its label, pictogram and first `preview` pair.
  Keep the first task and example short and meaningful on their own.
  Use `INFO.path` for the canonical path and the shared JSON-LD builder.
- A clock face, fraction strip or other diagram can explain a task better
  than the pictogram. Add the drawing and its Dutch text alternative in
  [artwork.rs](../src/service/social/artwork.rs). Keep the shared
  [SVG layout](../src/service/social/card.svg), embedded fonts and blue ink.
  Use only built-in examples. Keep deck contents, names, URL parameters and
  other user data out of both the image and its alternative text.
- The server renders once per card and caches the PNG. No hand-exported
  image, extra route or service-worker entry is needed. After changing the
  template, inspect `/social/home.png` (1200 × 630) and the GitHub export
  `/social/github.png` (1280 × 640). Refresh the repository social preview
  from that export when the homepage design changes.

## Status and badges

- **Show the exception, not the default.** Offline, an error, a recording in
  progress, a download that is still running: worth a mark. Online, saved,
  "nog niet geoefend" on every card of a fresh catalogue: the normal state,
  so show nothing.
- **Animate only what is in flight.** A pulse or spinner means *something is
  happening right now* and stops when it is done. See [a waiting indicator
  that only shows when waiting is real](animations.md#pattern-a-waiting-indicator-that-only-shows-when-waiting-is-real).
- **No fake telemetry.** No "live", "verified", "ready" pills, no glowing
  dots beside static things.

---

## Copy

Plain Dutch (nl-BE), written for the person at the screen: the child during
practice, the adult on setup, import and editor screens.

- **Name the task, not the system.** "Je deck staat op dit toestel" is about
  the person; "opgeslagen in IndexedDB" is about us. Mention how something
  works only when it matters to the reader (privacy on an upload: yes; the
  framework: never).
- **Literal verbs and nouns.** "oefen fouten opnieuw", "kaart verwijderen".
  No slogans, no "supercharge", no "je ultieme leerbuddy".
- **Feedback is factual and calm.** "probeer het nog eens", "8 − 3 = 5". No
  exclamation marks with an emoji, no praise that grows with the score.
- **Don't explain a button beside the button.** If the label needs a
  sentence, fix the label.
- **A disabled button keeps its action name.** "importeer" stays
  "importeer"; what's missing is said near the field that needs it.
- **Refer to controls by their words,** so text stays true when an icon
  changes.
- **One name per thing,** everywhere: the label on the button, the crumb,
  the title and the README use the same word.

---

## Containers and hierarchy

- **Space and type first, borders last.** Separate groups with spacing and a
  heading; reach for a rule or a box only when space alone is ambiguous.
- **One level of box.** No cards inside cards inside a panel.
- **A grid of equal cards is fine for true peers** — the exercise catalogue,
  a deck list. It is not a default way to separate content.
- **Dashed borders mean something:** a drop zone or an empty slot to fill.
  Not a button style.
- **No eyebrows.** No small uppercase, letter-spaced labels or section
  numbers above headings. Uppercase is for real labels on the material
  (the side of a card), sparingly.
- **Make the main thing big.** On a practice screen the question and the
  material dominate; secondary controls are smaller and quieter.

---

## Colour

- **Neutrals plus one accent.** Text on a calm background, the theme's
  `--accent` for the primary action and links. Tokens live in `theme.css`.
- **Semantic colours keep their meaning:** green is correct, red is wrong or
  destructive, yellow is a warning. Never use them as decoration.
- **Categorical colours are for data** (the kind weights, a chart), always
  backed by a text label.
- **Gradients only when they depict something** — the thermometer's liquid,
  a shadow. No aurora blobs, glow, glass or 135° hero gradients.
- **Avoid both monocultures:** the default indigo/violet SaaS look, and its
  over-correction (cream paper, editorial serif, terracotta). Our medium is a
  school tool: clear, neutral, high contrast.

---

## Checklist — before shipping a screen

- [ ] Every element tells where you are, what state things are in, or what
      to do next. Nothing is there "to look nicer".
- [ ] No emoji in labels, headings, feedback or favicons; maths uses
      `− × ÷`.
- [ ] Icons come from the one sprite, mean what the registry says, and
      icon-only buttons have an `aria-label`.
- [ ] Badges and animation only for exceptional or in-flight states.
- [ ] Feedback is factual; nothing gets louder as the score goes up.
- [ ] Copy is about the person's task; no button explained by a sentence
      beside it; controls referred to by their words.
- [ ] One level of box; no eyebrows; dashed borders only for drop zones.
- [ ] Colour: one accent, semantic colours only for their meaning, no
      decorative gradients.
- [ ] The practice screen shows one difficulty: question, material, answer,
      next.
