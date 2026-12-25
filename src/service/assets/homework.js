// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

// Homework — shared client framework.
//
// Provides:
//   - runExercise(spec): drives the standard exercise flow
//     (configure -> play -> review-on-finish) and persists sessions
//     to IndexedDB so a parent can later inspect history and have
//     "practice mistakes" mode.
//   - mountHistory(rootEl, exerciseId): renders past sessions/mistakes
//     into the configure page for parents.
//   - service-worker registration + online/offline state on body.
//
// The page HTML is server-rendered via Rama's html! macro and provides
// the outer page chrome plus an exercise-specific configure form.
// This script wires up the rest at runtime.

const DB_NAME = "homework";
const DB_VERSION = 1;
const STORE = "sessions";

// ---------- IndexedDB helpers ----------

// Single shared connection — opened once and reused for all operations.
// Reset on versionchange (another tab opened a higher-version DB) and on
// close (browser GC, quota eviction) so the next call opens a fresh handle
// instead of crashing every subsequent transaction with InvalidStateError.
let _dbPromise = null;
function openDb() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("indexedDB not supported"));
    if (!_dbPromise) {
        _dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE)) {
                    const store = db.createObjectStore(STORE, { keyPath: "id" });
                    store.createIndex("by_exercise", "exerciseId");
                    store.createIndex("by_finishedAt", "finishedAt");
                }
            };
            req.onsuccess = () => {
                const db = req.result;
                // Another tab is upgrading the schema. Close so it can proceed
                // and force the next withStore() call to re-open with the new
                // version.
                db.onversionchange = () => {
                    db.close();
                    _dbPromise = null;
                };
                // UA closed the connection (quota eviction, etc.). Same drill.
                db.onclose = () => {
                    _dbPromise = null;
                };
                resolve(db);
            };
            req.onblocked = () => {
                // We're holding the old version open while another tab is
                // trying to upgrade. Clear the cached promise so a retry from
                // the caller opens a fresh handle.
                _dbPromise = null;
            };
            req.onerror = () => {
                _dbPromise = null; // allow retry on transient failure
                reject(req.error);
            };
        });
    }
    return _dbPromise;
}

async function withStore(mode, fn) {
    let db;
    try {
        db = await openDb();
    } catch {
        return null;
    }
    return new Promise((resolve, reject) => {
        let tx;
        try {
            tx = db.transaction(STORE, mode);
        } catch (e) {
            // db.transaction throws InvalidStateError if the connection is
            // closed (versionchange, quota eviction, …). Null the cached
            // promise so the next call re-opens.
            _dbPromise = null;
            reject(e);
            return;
        }
        const store = tx.objectStore(STORE);
        let result;
        let fnError = null;
        // Race the work against transaction completion explicitly. If fn
        // rejects, abort the tx and surface the error — the previous version
        // let tx.oncomplete win and silently dropped cursor errors.
        Promise.resolve()
            .then(() => fn(store))
            .then((r) => {
                result = r;
            })
            .catch((err) => {
                fnError = err;
                try {
                    tx.abort();
                } catch {}
            });
        tx.oncomplete = () => {
            if (fnError) reject(fnError);
            else resolve(result);
        };
        tx.onerror = () => reject(fnError || tx.error);
        tx.onabort = () => reject(fnError || tx.error || new Error("transaction aborted"));
    });
}

/** Hard upper bound on stored sessions per exercise. Defence-in-depth —
 *  a real kid will never approach this. IndexedDB quotas are orders of
 *  magnitude larger than 200×3KB; the cap exists so a long-running PWA
 *  doesn't end up with thousands of dead-data rows clogging cursor scans. */
const SESSION_RETENTION_CAP = 200;

async function saveSession(session) {
    try {
        await withStore("readwrite", (store) => store.put(session));
        await evictBeyondCap(session.exerciseId, SESSION_RETENTION_CAP);
    } catch (_err) {}
}

/** Delete oldest sessions for `exerciseId` beyond `cap`. Cursor-prev on the
 *  `by_exercise` index sorts by *primary key* (the session id string), NOT
 *  by `finishedAt` — all rows for one exercise share the same index key, so
 *  cursor direction falls back to the keyPath, which is lexicographic and
 *  decoupled from time. We instead collect everything, sort by finishedAt
 *  in JS (mirroring `listSessions`), and delete the chronological tail.
 *  Two transactions (read + delete) — benign race for this use case.
 *  Exported so e2e tests can drive it directly without spelunking privates. */
export async function evictBeyondCap(exerciseId, cap) {
    try {
        const all = await withStore("readonly", (store) => {
            return new Promise((resolve, reject) => {
                const out = [];
                const idx = store.index("by_exercise");
                const req = idx.openCursor(IDBKeyRange.only(exerciseId));
                req.onsuccess = (e) => {
                    const c = e.target.result;
                    if (!c) return resolve(out);
                    out.push({ id: c.primaryKey, finishedAt: c.value.finishedAt || 0 });
                    c.continue();
                };
                req.onerror = () => reject(req.error);
            });
        });
        if (!all || all.length <= cap) return;
        all.sort((a, b) => b.finishedAt - a.finishedAt);
        const toDelete = all.slice(cap).map((s) => s.id);
        await withStore("readwrite", (store) => {
            for (const id of toDelete) store.delete(id);
        });
    } catch (_err) {
        // Eviction is best-effort. A failure here doesn't break saveSession;
        // the cap stays soft until the next save.
    }
}

/** Cheap total-session count for an exercise — used by the history summary
 *  line. Cursor-counts via the by_exercise index. */
async function countSessions(exerciseId) {
    try {
        return (
            (await withStore("readonly", (store) => {
                return new Promise((resolve, reject) => {
                    const idx = store.index("by_exercise");
                    const req = idx.count(IDBKeyRange.only(exerciseId));
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error);
                });
            })) ?? 0
        );
    } catch {
        return 0;
    }
}

async function listSessions(exerciseId, limit = 20) {
    try {
        return (
            (await withStore("readonly", (store) => {
                return new Promise((resolve, reject) => {
                    const results = [];
                    const idx = store.index("by_exercise");
                    const req = idx.openCursor(IDBKeyRange.only(exerciseId), "prev");
                    req.onsuccess = (e) => {
                        const cursor = e.target.result;
                        if (cursor && results.length < limit) {
                            results.push(cursor.value);
                            cursor.continue();
                        } else {
                            // Sort newest first
                            results.sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
                            resolve(results);
                        }
                    };
                    req.onerror = () => reject(req.error);
                });
            })) ?? []
        );
    } catch {
        return [];
    }
}

async function recentMistakes(exerciseId, limit = 30) {
    // A question counts as a "recent mistake" if its MOST RECENT encounter
    // was a mistake — either wrong/skipped, or correct but only after one
    // or more wrong attempts. Once the child has answered it cleanly (correct
    // on the first try) it drops out of the deck, even if it was a mistake
    // long ago. listSessions returns newest-first, so the first encounter
    // of a question key wins.
    const sessions = await listSessions(exerciseId, 25);
    const mistakes = [];
    const seen = new Set();
    for (const s of sessions) {
        for (const item of s.questions || []) {
            const key = JSON.stringify(item.question);
            if (seen.has(key)) continue;
            seen.add(key);
            const isMistake = isPracticeMistake(item);
            if (!isMistake) continue;
            mistakes.push(item.question);
            if (mistakes.length >= limit) return mistakes;
        }
    }
    return mistakes;
}

// ---------- helpers ----------

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * A decorative icon from the page's sprite (`assets/icons.svg`, inlined by
 * layout.rs), as markup. Hidden from assistive tech: the text or
 * `aria-label` beside it carries the meaning. Pass the symbol id
 * (`"i-trash"`); a Rust test checks every id named this way exists.
 * Emoji are not icons: see guidelines/design.md.
 */
export function icon(id) {
    return `<svg class="icon" aria-hidden="true" focusable="false"><use href="#${id}"></use></svg>`;
}

/** {@link icon}, as an element, for code that builds the DOM by hand. */
export function iconNode(id, className = "icon") {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#${id}`);
    svg.append(use);
    return svg;
}

/**
 * The companion: one owl, a pose per meaning (`"try"` after a mistake,
 * `"done"` at the end of a round). Never random, never graded by score.
 */
function companion(pose) {
    return `<svg class="companion" aria-hidden="true" focusable="false"><use href="#c-owl-${pose}"></use></svg>`;
}

/** Time taken, as markup: the timer icon, and words for screen readers. */
function timeTakenHtml(ms) {
    return `<span class="time-taken">${icon("i-timer")}<span class="visually-hidden">tijd </span>${formatMillis(ms)}</span>`;
}

/** A time limit per question, as markup: the hourglass and words. */
function timeLimitHtml(seconds) {
    return `<span class="time-limit">${icon("i-hourglass")}<span class="visually-hidden">maximumtijd </span>${seconds}s</span>`;
}

/** Zero-pad a number to 2 digits. */
export function pad(n) {
    return String(n).padStart(2, "0");
}

/**
 * Render an `HH:MM` clock label. In 12-hour mode (`use24h=false`, default)
 * hour 0 is rendered as 12 so noon / midnight show "12:xx". In 24-hour mode
 * the hour is kept as-is so midnight shows "00:xx". Shared between clock.js
 * (analog-face exercise) and digital_clock.js so the display stays uniform.
 */
export function formatHHMM(h, m, { use24h = false } = {}) {
    const display = !use24h && h === 0 ? 12 : h;
    return `${pad(display)}:${pad(m)}`;
}

/** Render an `HH:MM:SS` label, following the same 12/24-hour rules. */
export function formatHHMMSS(h, m, s, { use24h = false } = {}) {
    return `${formatHHMM(h, m, { use24h })}:${pad(s)}`;
}

/**
 * Build a getter for an `hh:mm` or `hh:mm:ss` fill-in. The returned function
 * reads every supplied field, validates the ranges, surfaces an
 * accessible error message via the shared feedback element, and returns either
 * `{ h, m }` / `{ h, m, s }` value (with `h` normalised to 0..23 — i.e.
 * 12-hour input "12" becomes `0`) or `null` for blank or invalid input.
 *
 * Side effects on every call:
 *   * toggles `is-invalid` + `aria-invalid` on each input,
 *   * once per mount, wires `aria-describedby` from each input to `feedbackEl`
 *     so screen-readers hear the validation message when the focus lands on
 *     the input,
 *   * shows a Dutch validation prompt when the entry is invalid and restores
 *     the assignment when the child edits the answer.
 *
 * Used by clock.js (lees-uu-mm) and digital_clock.js (fill-in answer mode).
 */
export function makeFillValidator({
    hourInput,
    minuteInput,
    secondInput = null,
    use24h,
    feedbackEl,
    autoFocusNext = true,
}) {
    if (feedbackEl?.id) {
        // describedby is cumulative — only add the link the first time so we
        // don't accumulate duplicates on re-render of the same fields.
        for (const el of [hourInput, minuteInput, secondInput].filter(Boolean)) {
            const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
            if (!ids.includes(feedbackEl.id)) {
                ids.push(feedbackEl.id);
                el.setAttribute("aria-describedby", ids.join(" "));
            }
        }
    }

    let previousFeedback = null;
    const showInvalidFeedback = () => {
        if (!feedbackEl) return;
        // Keep the nodes so a translation or phrase flip retains its state.
        previousFeedback ??= { nodes: [...feedbackEl.childNodes], bad: feedbackEl.classList.contains("is-bad") };
        const hourRange = use24h ? "0–23" : "1–12";
        const secondRange = secondInput ? ", seconden: 00–59" : "";
        feedbackEl.textContent = `Geef een geldige tijd in (uren: ${hourRange}, minuten: 00–59${secondRange}).`;
        feedbackEl.classList.add("is-bad");
    };

    const clearInvalidFeedback = () => {
        if (!previousFeedback) return;
        feedbackEl.replaceChildren(...previousFeedback.nodes);
        feedbackEl.classList.toggle("is-bad", previousFeedback.bad);
        previousFeedback = null;
    };

    const setInvalid = (el, invalid) => {
        el.classList.toggle("is-invalid", invalid);
        if (invalid) el.setAttribute("aria-invalid", "true");
        else el.removeAttribute("aria-invalid");
    };

    // Clear invalid styling + validation message as the kid corrects their
    // typing; auto-advance focus from hh→mm once two digits are in.
    hourInput.addEventListener("input", () => {
        setInvalid(hourInput, false);
        clearInvalidFeedback();
        if (autoFocusNext && hourInput.value.length >= 2) minuteInput.focus();
    });
    minuteInput.addEventListener("input", () => {
        setInvalid(minuteInput, false);
        clearInvalidFeedback();
        if (autoFocusNext && secondInput && minuteInput.value.length >= 2) secondInput.focus();
    });
    secondInput?.addEventListener("input", () => {
        setInvalid(secondInput, false);
        clearInvalidFeedback();
    });

    return () => {
        setInvalid(hourInput, false);
        setInvalid(minuteInput, false);
        if (secondInput) setInvalid(secondInput, false);
        if (!hourInput.value || minuteInput.value === "" || (secondInput && secondInput.value === "")) return null;
        const rawH = parseStrictInt(hourInput.value);
        const rawM = parseStrictInt(minuteInput.value);
        const rawS = secondInput ? parseStrictInt(secondInput.value) : 0;
        const maxHour = use24h ? 23 : 12;
        const minHour = use24h ? 0 : 1;
        let invalid = false;
        if (rawH === null || rawH < minHour || rawH > maxHour) {
            setInvalid(hourInput, true);
            invalid = true;
        }
        if (rawM === null || rawM < 0 || rawM > 59) {
            setInvalid(minuteInput, true);
            invalid = true;
        }
        if (secondInput && (rawS === null || rawS < 0 || rawS > 59)) {
            setInvalid(secondInput, true);
            invalid = true;
        }
        if (invalid) {
            showInvalidFeedback();
            return null;
        }
        clearInvalidFeedback();
        const value = { h: use24h ? rawH : rawH % 12, m: rawM };
        return secondInput ? { ...value, s: rawS } : value;
    };
}

/**
 * Read typed values out of a form.
 *   read.number(form, 'num-exercises')                  → Number
 *   read['optional-number'](form, 'max-whole')          → Number | null (null when blank)
 *   read.radio(form, 'granularity', 'five')             → string (fallback when nothing checked)
 *   read.checkboxes(form, 'kinds')                      → string[]
 *   read.checkbox(form, 'use-24h')                      → boolean
 */
export const read = {
    number: (form, name) => Number(form.elements[name]?.value),
    "optional-number": (form, name) => {
        const v = form.elements[name]?.value;
        // Empty / whitespace-only → null so callers know the user left the
        // field blank, rather than handing them a spurious 0.
        if (v == null || String(v).trim() === "") return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    },
    radio: (form, name, fallback = "") => form.querySelector(`input[name="${name}"]:checked`)?.value ?? fallback,
    checkboxes: (form, name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((cb) => cb.value),
    checkbox: (form, name) => !!form.elements[name]?.checked,
};

/**
 * Restore saved config values back into form fields.
 * Every helper is a no-op when the saved value is null/undefined.
 *   load.number(form, 'num-exercises', saved.numExercises)
 *   load.radio(form, 'granularity', saved.granularity)
 *   load.checkboxes(form, 'kinds', saved.kinds)
 *   load.checkbox(form, 'use-24h', saved.use24h)
 */
export const load = {
    number(form, name, val) {
        if (val != null) form.elements[name].value = val;
    },
    "optional-number"(form, name, val) {
        // Distinguish "user left it blank" from "user typed 0". Saved 0
        // (and null/undefined) restores as an empty field; any positive
        // number restores literally.
        const el = form.elements[name];
        if (!el) return;
        if (val == null || val === 0 || val === "") {
            el.value = "";
            return;
        }
        el.value = val;
    },
    radio(form, name, val) {
        if (val == null) return;
        const r = form.querySelector(`input[name="${name}"][value="${val}"]`);
        if (r) r.checked = true;
    },
    checkboxes(form, name, vals) {
        if (!Array.isArray(vals)) return;
        form.querySelectorAll(`input[name="${name}"]`).forEach((cb) => {
            cb.checked = vals.includes(cb.value);
        });
    },
    checkbox(form, name, val) {
        if (val != null && form.elements[name]) form.elements[name].checked = !!val;
    },
};

/**
 * Returns the explicit list of minute values for a given step size.
 *   minutesForStep(5)  → [0, 5, 10, …, 55]
 *   minutesForStep(15) → [0, 15, 30, 45]
 *   minutesForStep(60) → [0]
 */
export function minutesForStep(step) {
    const out = [];
    for (let m = 0; m < 60; m += step) out.push(m);
    return out;
}

/**
 * Descriptor-driven form sync — keeps loadConfig and readConfig in sync.
 * Each descriptor: { field: string, type: 'number'|'radio'|'checkboxes'|'checkbox', key: string, default?: any }
 *
 * Usage:
 *   const FIELDS = [
 *     { field: 'num-exercises', type: 'number',    key: 'numExercises' },
 *     { field: 'granularity',   type: 'radio',     key: 'granularity', default: 'kwart' },
 *     { field: 'dir',           type: 'checkboxes', key: 'directions' },
 *     { field: 'use-24h',       type: 'checkbox',  key: 'use24h' },
 *   ];
 *   loadConfig(form, saved) { loadFields(form, FIELDS, saved); }
 *   readConfig(form)        { return readFields(form, FIELDS); }
 */
export function loadFields(form, fields, saved) {
    for (const f of fields) load[f.type](form, f.field, saved[f.key]);
}

export function readFields(form, fields) {
    const result = {};
    for (const f of fields) {
        result[f.key] = f.type === "radio" ? read.radio(form, f.field, f.default ?? "") : read[f.type](form, f.field);
    }
    return result;
}

/** Dutch word for a clock hour (0/12 → "twaalf", 1 → "een", …). */
export function hourName(h) {
    const names = ["twaalf", "een", "twee", "drie", "vier", "vijf", "zes", "zeven", "acht", "negen", "tien", "elf"];
    return names[((h % 12) + 12) % 12];
}

/**
 * Wire a group of `.option` buttons inside `scope` so only one can be
 * selected at a time. Returns a getter `() => string | null` that yields
 * the `data-value` of the selected button (URL-decoded), or null.
 */
export function wireOptions(scope) {
    let chosen = null;
    scope.querySelectorAll(".option").forEach((btn) => {
        btn.addEventListener("click", (e) => {
            e.preventDefault();
            scope.querySelectorAll(".option").forEach((b) => {
                b.classList.remove("selected");
                b.setAttribute("aria-checked", "false");
            });
            btn.classList.add("selected");
            btn.setAttribute("aria-checked", "true");
            chosen = btn.dataset.value;
        });
    });
    return () => (chosen != null ? decodeURIComponent(chosen) : null);
}

export function shuffle(arr) {
    let i = arr.length;
    while (i > 0) {
        const j = Math.floor(Math.random() * i);
        i--;
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

export function escapeHtml(s) {
    return (
        String(s)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            // Escape apostrophe too — current callers all use double-quoted
            // attributes, so a single quote in interpolated content isn't an
            // XSS vector today, but a future single-quoted attribute would be.
            .replaceAll("'", "&#39;")
    );
}

/** Pick a random element from a non-empty array. */
export function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

// ---------- kind weights ----------
//
// Exercises that mix kinds (som, verschil, splitsen, …) share the deck out
// over the checked kinds. A parent can bias that split per kind with a
// 1–5 weight; every kind starts at the middle, so the default is fair.

export const KIND_WEIGHT_MIN = 1;
export const KIND_WEIGHT_MAX = 5;
export const KIND_WEIGHT_DEFAULT = 3;
const KIND_WEIGHT_LABELS = ["", "zelden", "minder", "normaal", "meer", "vaak"];

/** The weight of `kind` in a saved `kindWeights` map; anything missing or
 *  out of range (old configs, hand-edited storage) counts as the default. */
export function kindWeight(weights, kind) {
    const w = weights?.[kind];
    return Number.isInteger(w) && w >= KIND_WEIGHT_MIN && w <= KIND_WEIGHT_MAX ? w : KIND_WEIGHT_DEFAULT;
}

// Split `total` over `weights` proportionally (largest remainder). Ties for a
// leftover unit go to the earliest index in `order`.
function apportion(weights, total, order = weights.map((_, i) => i)) {
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum <= 0 || total <= 0) return weights.map(() => 0);
    const exact = weights.map((w) => (w * total) / sum);
    const counts = exact.map(Math.floor);
    let left = total - counts.reduce((a, b) => a + b, 0);
    const byRemainder = order.slice().sort((a, b) => exact[b] - counts[b] - (exact[a] - counts[a]));
    for (const i of byRemainder) {
        if (left <= 0) break;
        counts[i]++;
        left--;
    }
    return counts;
}

/** Whole-percent share per kind, summing to 100 — what the selector shows. */
export function kindShares(kinds, weights) {
    return apportion(
        kinds.map((kind) => kindWeight(weights, kind)),
        100,
    );
}

/**
 * The kind of every question in a deck of `count`, shuffled: each kind gets
 * its weighted share of the deck (equal weights → an even split), so the
 * percentages a parent sets are what the child gets, not just on average.
 * Leftover questions go to randomly chosen kinds among the closest calls.
 */
export function weightedPlan(kinds, weights, count) {
    if (kinds.length === 0 || count <= 0) return [];
    const counts = apportion(
        kinds.map((kind) => kindWeight(weights, kind)),
        count,
        shuffle(kinds.map((_, i) => i)),
    );
    return shuffle(kinds.flatMap((kind, i) => Array(counts[i]).fill(kind)));
}

/**
 * One kind at random, in proportion to its weight. Decks fall back to this
 * when a kind runs out of fresh questions before its planned share is full
 * (e.g. "breuk → procent" on the easiest level knows only a handful), so the
 * deck fills up without repeats.
 */
export function pickWeighted(kinds, weights) {
    const ws = kinds.map((kind) => kindWeight(weights, kind));
    let r = Math.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < kinds.length; i++) {
        r -= ws[i];
        if (r < 0) return kinds[i];
    }
    return kinds.at(-1);
}

/**
 * `count` items dealt from `all` in rounds: every item once, in a fresh
 * random order, before any comes back. For exercises that can list every
 * question up front (maaltafels, digital clock times).
 */
export function dealRounds(all, count) {
    const dealt = [];
    while (all.length > 0 && dealt.length < count) {
        dealt.push(...shuffle(all.slice()).slice(0, count - dealt.length));
    }
    return dealt;
}

/** Draws in a row that find nothing new before a kind counts as used up. */
export const UNIQUE_PATIENCE = 2000;

/**
 * Build a deck without repeats: a question only comes back once every
 * question the chosen kinds can make has been asked.
 *
 * `draw(kind)` returns `{ question, key }` (or null when the kind has
 * nothing to offer); questions with the same key count as the same exercise.
 * Generators draw at random, so "used up" is decided by drawing: a kind that
 * finds nothing new in `patience` draws in a row is done — with even one
 * fresh question left in a pool of 30, that miss has odds of about 10⁻³⁰.
 * A used-up kind hands its turns (`plan`, see weightedPlan) to the kinds that
 * still have fresh questions, by weight; only when every kind is used up does
 * a new round begin, and only then may a question repeat. `onPick` hears of
 * each question taken.
 */
export function uniqueDeck({
    count,
    plan,
    draw,
    // Every kind that can make questions — not just the ones in `plan`: a
    // weighted plan of a few questions can leave a kind out entirely.
    kinds,
    weights,
    onPick,
    patience = UNIQUE_PATIENCE,
}) {
    const deck = [];
    const seen = new Set();
    const usedUp = new Set();
    while (deck.length < count) {
        const fresh = kinds.filter((kind) => !usedUp.has(kind));
        if (fresh.length === 0) {
            // Nothing was taken this round: the settings allow no question.
            if (seen.size === 0) break;
            seen.clear();
            usedUp.clear();
            continue;
        }
        const planned = plan[deck.length];
        const kind = fresh.includes(planned) ? planned : pickWeighted(fresh, weights);
        let picked = null;
        for (let tries = 0; tries < patience && !picked; tries++) {
            const drawn = draw(kind);
            if (drawn && !seen.has(drawn.key)) picked = drawn;
        }
        if (!picked) {
            usedUp.add(kind);
            continue;
        }
        seen.add(picked.key);
        deck.push(picked.question);
        onPick?.(picked.question, kind);
    }
    return deck;
}

/** Return an integer in the inclusive range `[min, max]`. */
export function randomInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

/** Greatest common divisor, normalised to a positive non-zero value. */
export function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y) [x, y] = [y, x % y];
    return x || 1;
}

/** Least common multiple, normalised to a non-negative value. */
export function lcm(a, b) {
    if (a === 0 || b === 0) return 0;
    return Math.abs((a / gcd(a, b)) * b);
}

/** Reduce a fraction and keep its sign on the numerator. */
export function simplifyFraction(num, den) {
    if (num === 0) return { num: 0, den: 1 };
    const divisor = gcd(num, den);
    const sign = den < 0 ? -1 : 1;
    return {
        num: (num / divisor) * sign,
        den: Math.abs(den) / divisor,
    };
}

/** Format an integer containing a fixed number of decimal places. */
export function formatScaledNumber(units, decimalPlaces = 0) {
    const negative = units < 0;
    const digits = String(Math.abs(units)).padStart(decimalPlaces + 1, "0");
    const split = digits.length - decimalPlaces;
    const whole = digits.slice(0, split).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
    const fraction = decimalPlaces > 0 ? `,${digits.slice(split)}` : "";
    return `${negative ? "−" : ""}${whole}${fraction}`;
}

/**
 * Render a fraction `num/den` as the shared `.fraction` markup. Used by both
 * the fractions and percentages exercises (and any future exercise that needs
 * to display a stacked fraction). The accompanying CSS lives in `theme.css`
 * under `.fraction` / `.frac-num` / `.frac-bar` / `.frac-den` so all callers
 * get the same look for free. Caller is responsible for escaping when the
 * numerator/denominator are not trusted; current callers pass plain integers.
 */
export function fractionHtml(num, den) {
    return `<span class="fraction"><span class="frac-num">${num}</span><span class="frac-bar"></span><span class="frac-den">${den}</span></span>`;
}

/**
 * HTML snippet for a two-input fraction answer (numerator on top, denominator
 * on the bottom). Inputs use ids `answer-num` and `answer-den` so callers can
 * `querySelector` them after innerHTML insertion. Shared between fractions and
 * percentages so the visual + a11y treatment stays in lock-step.
 */
export const FRACTION_INPUT_HTML = `<span class="fraction-input"><input inputmode="numeric" pattern="[0-9]+" id="answer-num" min="0" max="10000" required><span class="frac-bar"></span><input inputmode="numeric" pattern="[0-9]+" id="answer-den" min="1" max="10000" required></span>`;

/**
 * Strict non-negative integer parser. Returns `null` for anything other
 * than a plain decimal string of digits (and an optional leading "-" when
 * `allowNegative` is true). Rejects "1e2", " 5", "0x10", "5.", "", null,
 * NaN, objects, etc. — these would all sneak past a bare `Number(...)`
 * comparison and let the user "win" an exercise without actually typing
 * the expected answer.
 */
export function parseStrictInt(value, { allowNegative = false } = {}) {
    if (value === null || value === undefined) return null;
    const s = typeof value === "string" ? value : String(value);
    const re = allowNegative ? /^-?\d+$/ : /^\d+$/;
    if (!re.test(s)) return null;
    const n = Number(s);
    return Number.isInteger(n) ? n : null;
}

/** Normalise a Dutch phrase for fuzzy comparison (strip diacritics, collapse whitespace). */
export function normalizePhrase(s) {
    return String(s || "")
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

// ---------- French clock phrases ----------

const FRENCH_NUMBERS = [
    "zéro",
    "un",
    "deux",
    "trois",
    "quatre",
    "cinq",
    "six",
    "sept",
    "huit",
    "neuf",
    "dix",
    "onze",
    "douze",
    "treize",
    "quatorze",
    "quinze",
    "seize",
];
const FRENCH_TENS = ["", "dix", "vingt", "trente", "quarante", "cinquante"];

function frenchNumber(n, feminine = false) {
    if (n === 1) return feminine ? "une" : "un";
    if (n < FRENCH_NUMBERS.length) return FRENCH_NUMBERS[n];
    const tens = FRENCH_TENS[Math.floor(n / 10)];
    const units = n % 10;
    if (units === 0) return tens;
    if (units === 1) return `${tens} et ${frenchNumber(units, feminine)}`;
    return `${tens}-${FRENCH_NUMBERS[units]}`;
}

function frenchDayPart(h) {
    if (h < 12) return "du matin";
    if (h < 18) return "de l’après-midi";
    return "du soir";
}

function frenchDuration(n, unit) {
    return `${frenchNumber(n, true)} ${unit}${n > 1 ? "s" : ""}`;
}

function frenchNamedHour(h, use24h) {
    if (use24h && h === 0) return "minuit";
    if (use24h && h === 12) return "midi";
    return null;
}

function frenchSpokenTime(hour, minute, namedHour) {
    if (minute === 0) return hour;
    if (minute === 15) return `${hour} et quart`;
    if (minute === 30) return `${hour} et ${namedHour ? "demi" : "demie"}`;
    if (minute === 45) return `${hour} moins le quart`;
    if (minute > 30) return `${hour} moins ${frenchNumber(60 - minute)}`;
    return `${hour} ${frenchNumber(minute)}`;
}

function frenchMinutePhrases(h, m, use24h, hour, numericHour) {
    const minute = m === 0 ? "" : ` ${frenchNumber(m)}`;
    // For « moins », the qualifier describes the next hour.
    const reference = m > 30 ? (h + 1) % (use24h ? 24 : 12) : h;
    const namedReference = frenchNamedHour(reference, use24h);
    const referenceWords = namedReference || frenchDuration(reference % 12 || 12, "heure");
    const spoken = frenchSpokenTime(referenceWords, m, namedReference);
    if (!use24h) return [spoken, hour + minute];

    const phrases = [hour + minute, numericHour + minute];
    if (namedReference || (h < 12 && reference < 12)) phrases.push(spoken);
    if (!namedReference) phrases.push(`${spoken} ${frenchDayPart(reference)}`);
    if (h >= 13) phrases.push(`${frenchDuration(h % 12, "heure")}${minute} ${frenchDayPart(h)}`);
    return phrases;
}

function frenchSecondPhrases(m, s, hour, numericHour) {
    const seconds = frenchDuration(s, "seconde");
    const tail = `, ${frenchDuration(m, "minute")} et ${seconds}`;
    const phrases = [hour + tail, numericHour + tail];
    if (m === 0) phrases.push(`${hour} et ${seconds}`);
    return phrases;
}

/** Phrases for one clock reading, with the displayed form first. */
export function frenchTimePhrases(q, h = q.h, m = q.m, s = q.s ?? 0) {
    const { use24h = false, includeSeconds = false } = q;
    const numericHour = frenchDuration(use24h ? h : h % 12 || 12, "heure");
    const hour = frenchNamedHour(h, use24h) || numericHour;
    const phrases = includeSeconds
        ? frenchSecondPhrases(m, s, hour, numericHour)
        : frenchMinutePhrases(h, m, use24h, hour, numericHour);
    return [...new Set(phrases)].map((phrase) => `Il est ${phrase}`);
}

function normalizeFrenchTime(phrase) {
    return normalizePhrase(phrase)
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/^il est(?: |$)/, "");
}

// Number words, direction and day-part words carry the clock reading. A
// valid word from this set cannot be a typo for a different one (six/dix).
const FRENCH_TIME_WORDS = new Set(
    [
        ...FRENCH_NUMBERS,
        ...FRENCH_TENS.slice(2),
        "une",
        "et",
        "moins",
        "quart",
        "midi",
        "minuit",
        "matin",
        "après",
        "soir",
    ].map(normalizeFrenchTime),
);

// Edit distance with adjacent transpositions, for both typo detection and
// ordering the written alternatives after an attempt.
function frenchTimeDistance(a, b) {
    let beforePrevious;
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                row[j] = Math.min(row[j], beforePrevious[j - 2] + 1);
            }
        }
        beforePrevious = previous;
        previous = row;
    }
    return previous[b.length];
}

function isFrenchTimeTypo(given, expected) {
    const words = given.split(" ");
    const target = expected.split(" ");
    if (words.length !== target.length) return false;
    const changed = words.filter((word, i) => word !== target[i]);
    if (changed.length !== 1 || !/^[a-z]+$/.test(changed[0]) || FRENCH_TIME_WORDS.has(changed[0])) return false;
    const word = changed[0];
    const correct = target[words.findIndex((part, i) => part !== target[i])];
    if (frenchTimeDistance(word, correct) !== 1) return false;
    // A misspelling equally close to another time word is ambiguous.
    return ![...FRENCH_TIME_WORDS].some((other) => other !== correct && frenchTimeDistance(word, other) <= 1);
}

export function frenchTimeMatch(q, given, allowTypo = false) {
    const answer = normalizeFrenchTime(given);
    if (!answer || answer.length > 160) return null;
    const expected = frenchTimePhrases(q).map(normalizeFrenchTime);
    if (expected.includes(answer)) return "exact";
    return allowTypo && expected.some((phrase) => isFrenchTimeTypo(answer, phrase)) ? "typo" : null;
}

export function evaluateFrenchTime(q, given) {
    // Compare the original writing after grading, so an accepted missing
    // accent or hyphen can still be shown in its standard form.
    if (frenchTimeMatch(q, given, true) === null) return false;
    const written = (phrase) =>
        phrase
            .toLowerCase()
            .trim()
            .replace(/[.!?]+$/, "")
            .trim()
            .replace(/^il est\s+/, "");
    if (frenchTimePhrases(q).some((phrase) => written(phrase) === written(given))) return true;
    return { correct: true, showReview: true, feedback: "Goed! Bekijk de schrijfwijze." };
}

export function frenchTimeInputHtml() {
    return '<input id="answer-words" class="clock-words-input" type="text" lang="fr-BE" aria-label="L’heure en toutes lettres" maxlength="160" required>';
}

export function frenchClockInstructionHtml(french, dutch) {
    return `<button type="button" class="clock-instruction" aria-description="Wissel tussen Frans en Nederlands"><span lang="fr-BE">${escapeHtml(french)}</span><span lang="nl-BE" hidden>${escapeHtml(dutch)}</span></button>`;
}

document.addEventListener("click", (event) => {
    const instruction = event.target.closest?.(".clock-instruction");
    if (!instruction) return;
    const french = instruction.querySelector('[lang="fr-BE"]');
    const dutch = instruction.querySelector('[lang="nl-BE"]');
    french.hidden = !french.hidden;
    dutch.hidden = !french.hidden;
});

export function frenchTimeCorrectionHtml(q, given) {
    const answer = normalizeFrenchTime(given).slice(0, 160);
    const ranked = frenchTimePhrases(q)
        .map((phrase) => ({ phrase, distance: answer ? frenchTimeDistance(answer, normalizeFrenchTime(phrase)) : 0 }))
        .sort((a, b) => a.distance - b.distance);
    return `<ul class="clock-word-correction" lang="fr-BE">${ranked.map(({ phrase }) => `<li>${escapeHtml(phrase)}</li>`).join("")}</ul>`;
}

// Dutch minute-count names 0–30. We only ever need up to 30 because every
// "voor half" / "over half" / "over" / "voor" phrase counts off at most
// 30 minutes from a reference point (the previous hour, the upcoming hour,
// or the half-hour). "een" is the spoken form (not "één") to match how
// children are taught the clock at school.
const MINUTE_NAMES = [
    "nul",
    "een",
    "twee",
    "drie",
    "vier",
    "vijf",
    "zes",
    "zeven",
    "acht",
    "negen",
    "tien",
    "elf",
    "twaalf",
    "dertien",
    "veertien",
    "vijftien",
    "zestien",
    "zeventien",
    "achttien",
    "negentien",
    "twintig",
    "eenentwintig",
    "tweeëntwintig",
    "drieëntwintig",
    "vierentwintig",
    "vijfentwintig",
    "zesentwintig",
    "zevenentwintig",
    "achtentwintig",
    "negenentwintig",
    "dertig",
];
const minuteName = (n) => MINUTE_NAMES[n];

/** Dutch cardinal number for 0–59, used by exact clock phrases. */
export function dutchClockNumber(n) {
    if (!Number.isInteger(n) || n < 0 || n > 59) return null;
    if (n <= 30) return minuteName(n);
    const tens = { 30: "dertig", 40: "veertig", 50: "vijftig" };
    const base = Math.floor(n / 10) * 10;
    const unit = n % 10;
    if (unit === 0) return tens[base];
    const unitPrefix = ["", "eenen", "tweeën", "drieën", "vieren", "vijfen", "zesen", "zevenen", "achten", "negenen"];
    return `${unitPrefix[unit]}${tens[base]}`;
}

/**
 * Formal, unambiguous wording for a time with seconds. Colloquial phrases
 * such as "half drie" do not have a natural seconds suffix, so advanced
 * clock exercises deliberately use this exact form.
 */
export function preciseTimePhrase(h, m, s, { use24h = false } = {}) {
    const displayHour = use24h ? ((h % 24) + 24) % 24 : ((h % 12) + 12) % 12;
    const hours = use24h ? dutchClockNumber(displayHour) : hourName(displayHour);
    const hourPhrase = use24h && displayHour === 0 ? "middernacht" : `${hours} uur`;
    const minuteUnit = m === 1 ? "minuut" : "minuten";
    const secondUnit = s === 1 ? "seconde" : "seconden";
    return `${hourPhrase}, ${dutchClockNumber(m)} ${minuteUnit} en ${dutchClockNumber(s)} ${secondUnit}`;
}

/**
 * Standard Dutch time phrase for any minute 0–59 (12-hour convention).
 *
 * Mapping (m is the minute past the hour):
 *   - 0   → "<hour> uur"
 *   - 1–14 → "<m> over <hour>"
 *   - 15  → "kwart over <hour>"
 *   - 16–29 → "<30−m> voor half <hour+1>" (the form Dutch children are
 *           taught — keeps the half-hour as the cognitive anchor)
 *   - 30  → "half <hour+1>"
 *   - 31–44 → "<m−30> over half <hour+1>"
 *   - 45  → "kwart voor <hour+1>"
 *   - 46–59 → "<60−m> voor <hour+1>"
 *
 * Never returns null for valid (0 ≤ m ≤ 59) input — the freeplay clock
 * needs a spoken form for every single minute the kid can land on.
 * Returns null only for out-of-range m (defensive guard).
 */
export function dutchTimePhrase(h, m) {
    const h12 = ((h % 12) + 12) % 12;
    const next = (h12 + 1) % 12;
    if (m === 0) return `${hourName(h12)} uur`;
    if (m === 15) return `kwart over ${hourName(h12)}`;
    if (m === 30) return `half ${hourName(next)}`;
    if (m === 45) return `kwart voor ${hourName(next)}`;
    if (m >= 1 && m <= 14) return `${minuteName(m)} over ${hourName(h12)}`;
    if (m >= 16 && m <= 29) return `${minuteName(30 - m)} voor half ${hourName(next)}`;
    if (m >= 31 && m <= 44) return `${minuteName(m - 30)} over half ${hourName(next)}`;
    if (m >= 46 && m <= 59) return `${minuteName(60 - m)} voor ${hourName(next)}`;
    return null;
}

/**
 * All valid Dutch time phrases for a given time.
 *
 * Layout of the returned array (always non-empty for valid m):
 *   1. The canonical phrase from `dutchTimePhrase` (preferred wording).
 *   2. The "long-count" alternative — `<m> over <hour>` for m in 16–29,
 *      `<60−m> voor <hour+1>` for m in 31–44. Lets a parent demonstrate
 *      "tien voor half acht" ↔ "twintig over zeven" side by side.
 *   3. The Flemish "na" alternative for every simple `<count> over <hour>`
 *      phrase — "vijf over drie" ↔ "vijf na drie". Compound "over half"
 *      forms are left untouched (the "over" there is fixed grammar, not
 *      the "minutes past" usage).
 *
 * The flip widget in the play UI shows variants[0] ↔ variants[1] when
 * the array has ≥2 entries.
 */
export function dutchTimePhraseVariants(h, m) {
    const h12 = ((h % 12) + 12) % 12;
    const next = (h12 + 1) % 12;
    const primary = dutchTimePhrase(h, m);
    const variants = primary !== null ? [primary] : [];

    // Long-count alternative (e.g. "twintig over X" for m=20, also reaches
    // the new 1-minute steps like "eenentwintig over X" for m=21).
    if (m >= 16 && m <= 29) {
        variants.push(`${minuteName(m)} over ${hourName(h12)}`);
    } else if (m >= 31 && m <= 44) {
        variants.push(`${minuteName(60 - m)} voor ${hourName(next)}`);
    }

    // Append the Flemish "na" alternative for each simple "X over Y" phrase
    // (kept right after its "over" sibling so callers that show only the
    // first two variants still get a meaningful flip pair). Compound
    // "over half" phrases are skipped.
    const expanded = [];
    for (const phrase of variants) {
        expanded.push(phrase);
        if (phrase.includes(" over ") && !phrase.includes(" over half ")) {
            const na = phrase.replace(" over ", " na ");
            if (!expanded.includes(na)) expanded.push(na);
        }
    }
    return expanded;
}

/**
 * Build an option-list HTML string for multiple-choice exercises.
 * Pairs with wireOptions(). labelFn provides button text; valueFn provides
 * the encoded data-value (defaults to String).
 */
export function optionListHtml(options, labelFn, valueFn = String) {
    const btns = options
        .map(
            (o) =>
                `<button type="button" class="default-button option" role="radio" aria-checked="false" data-value="${encodeURIComponent(valueFn(o))}">${escapeHtml(String(labelFn(o)))}</button>`,
        )
        .join("");
    return `<div class="option-list" role="radiogroup">${btns}</div>`;
}

/**
 * Build an option-list of word-choice buttons that can each peek at an
 * alternate label via a small `↔` button. Used by the analog and digital
 * clock exercises so the kid can compare the two Dutch wordings of a
 * time (e.g. `vijf voor half twaalf` ↔ `vijfentwintig over elf`).
 *
 * options: array of `{ label, altLabel?, value }`. When `altLabel` is
 * absent the option renders as a plain button — same shape as
 * `optionListHtml`. The peek toggle (`.word-variant-peek`) is wired up
 * globally on the document below.
 */
export function wordOptionListHtml(options, language) {
    const lang = language ? ` lang="${escapeHtml(language)}"` : "";
    const items = options.map((o) => {
        const val = encodeURIComponent(o.value);
        const label = escapeHtml(String(o.label));
        const alt = o.altLabel ? escapeHtml(String(o.altLabel)) : null;
        if (!alt) {
            return `<button type="button" class="default-button option" role="radio" aria-checked="false" data-value="${val}"${lang}>${label}</button>`;
        }
        // A visibility-hidden spacer stacks both labels in the same grid
        // cell so the button's intrinsic width fits whichever variant is
        // wider. The two faces sit absolutely over the spacer and crossfade
        // when `.flipped` toggles.
        return (
            `<div class="word-option-wrap">` +
            `<button type="button" class="default-button option word-option-btn" role="radio" aria-checked="false" data-value="${val}"${lang}>` +
            `<span class="word-option-spacer" aria-hidden="true">` +
            `<span>${label}</span><span>${alt}</span>` +
            `</span>` +
            `<span class="word-option-face word-option-front">${label}</span>` +
            `<span class="word-option-face word-option-back" aria-hidden="true">${alt}</span>` +
            `</button>` +
            `<button type="button" class="word-variant-peek" aria-label="andere schrijfwijze">${icon("i-swap")}</button>` +
            `</div>`
        );
    });
    return `<div class="option-list" role="radiogroup">${items.join("")}</div>`;
}

/**
 * Build a disabled option-list for the review/answer state. Each option
 * should have a `.label` property for display. `isCorrectFn` and
 * `isGivenFn` receive the option object and return booleans:
 *   - correct → green `.review-correct` highlight
 *   - given (and wrong) → red `.review-wrong` highlight
 *   - otherwise → dimmed `.review-dim`
 */
export function buildReviewOptionList(options, isCorrectFn, isGivenFn, language) {
    const lang = language ? ` lang="${escapeHtml(language)}"` : "";
    const btns = options.map((o) => {
        const correct = isCorrectFn(o);
        const given = !correct && isGivenFn(o);
        const cls = correct ? "review-correct" : given ? "review-wrong" : "review-dim";
        return `<button type="button" class="default-button option ${cls}"${lang} disabled>${escapeHtml(o.label)}</button>`;
    });
    return `<div class="option-list">${btns.join("")}</div>`;
}

// Peek button toggles the adjacent option button's `.flipped` state so the
// alt label crossfades into view. Lives in the shared lib so any exercise
// rendering `wordOptionListHtml` gets the behaviour for free.
document.addEventListener("click", (e) => {
    const peek = e.target.closest?.(".word-variant-peek");
    if (!peek) return;
    const wrap = peek.closest(".word-option-wrap");
    if (wrap) wrap.classList.toggle("flipped");
});

/**
 * Inline phrase-flip widget: a tappable span that crossfades between two
 * wordings of the same time (or, in principle, any two strings). Used by
 * both clock exercises so the kid can peek at the alternate phrasing.
 *
 * Pair with sizeFlip(flip) called once the widget is in the live DOM so
 * the container width can transition smoothly between the two faces.
 *
 * Styling lives in theme.css under `.phrase-flip*`; the click/keydown
 * handlers are wired up globally on the document below.
 */
export function phraseFlipHtml(front, back) {
    return (
        `<span class="phrase-flip" tabindex="0" role="button" aria-pressed="false">` +
        `<span class="phrase-flip-inner">` +
        `<span class="phrase-flip-face phrase-flip-front">${escapeHtml(front)}</span>` +
        `<span class="phrase-flip-face phrase-flip-back">${escapeHtml(back)}</span>` +
        `</span></span>`
    );
}

/**
 * Measure both faces of a phrase-flip widget and store their pixel widths
 * as data attributes so toggling can transition the container width.
 * Must be called after the widget is inserted into the live DOM.
 */
export function sizeFlip(flip) {
    const inner = flip.querySelector(".phrase-flip-inner");
    const front = flip.querySelector(".phrase-flip-front");
    const back = flip.querySelector(".phrase-flip-back");
    if (!inner || !front || !back) return;
    const frontW = front.offsetWidth;
    const backW = back.offsetWidth;
    inner.dataset.frontW = frontW;
    inner.dataset.backW = backW;
    inner.style.width = `${frontW}px`;
}

function togglePhraseFlip(flip) {
    const flipped = flip.classList.toggle("flipped");
    flip.setAttribute("aria-pressed", String(flipped));
    const inner = flip.querySelector(".phrase-flip-inner");
    if (inner?.dataset.frontW) {
        inner.style.width = `${Number.parseFloat(flipped ? inner.dataset.backW : inner.dataset.frontW)}px`;
    }
}

// One global delegated listener handles every `.phrase-flip` widget on the
// page, including widgets injected dynamically into question content. Lives
// in the shared lib so both the analog and digital clock exercises get it
// for free.
document.addEventListener("click", (e) => {
    const flip = e.target.closest?.(".phrase-flip");
    if (flip) togglePhraseFlip(flip);
});
document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const flip = e.target.closest?.(".phrase-flip");
    if (!flip) return;
    e.preventDefault();
    togglePhraseFlip(flip);
});

function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

function formatDate(ts) {
    try {
        const d = new Date(ts);
        return d.toLocaleString("nl-BE", {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return "";
    }
}

/** Glide to a new screen — or jump, for whoever asked for less motion. */
export function scrollBehavior() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

// ---------- leave guards ----------

const leaveGuards = new Map();
let leaveGuardSentinelArmed = false;
let suppressLeaveGuardPop = false;
let leaveGuardNavigationInProgress = false;
let leaveGuardDialogOpen = false;

function activeLeaveGuardEntry() {
    const entries = Array.from(leaveGuards.entries());
    for (let i = entries.length - 1; i >= 0; i--) {
        const [id, guard] = entries[i];
        if (!guard) continue;
        if (!guard.isActive || guard.isActive()) return { id, guard };
    }
    return null;
}

function pushLeaveGuardSentinel() {
    history.pushState({ ...(history.state || {}), __homeworkLeaveGuard: true }, "", location.href);
    leaveGuardSentinelArmed = true;
}

function syncLeaveGuardSentinel() {
    // Not while the guard is asking: opening its dialog moves focus, and a
    // `change` that sync caused then would push a second sentinel — which a
    // "leave" would step back onto instead of leaving. "Stay" re-arms itself.
    if (leaveGuardNavigationInProgress || leaveGuardDialogOpen) return;
    const active = activeLeaveGuardEntry();
    if (active && !leaveGuardSentinelArmed) {
        pushLeaveGuardSentinel();
        return;
    }
    if (!active && leaveGuardSentinelArmed) {
        leaveGuardSentinelArmed = false;
        if (history.state?.__homeworkLeaveGuard) {
            suppressLeaveGuardPop = true;
            history.back();
        }
    }
}

export function setLeaveGuard(id, guard) {
    if (!id) return;
    leaveGuards.set(id, guard);
    syncLeaveGuardSentinel();
}

export function clearLeaveGuard(id) {
    if (!id) return;
    leaveGuards.delete(id);
    syncLeaveGuardSentinel();
}

export function refreshLeaveGuards() {
    syncLeaveGuardSentinel();
}

// ---------- the breadcrumb on a page's own screens ----------
//
// The bar's last crumb names the page and is no link: it is where you are.
// A screen the page's script swaps in (a practice round, its result, an
// editor) is somewhere else, though. There the page crumb becomes a link
// back to the page's main screen, and the screen gets a crumb of its own:
// start › Extra › leeskaarten › bewerken. `onLeave` goes back the way the
// screen's own back button does, asking first where that button would; a
// modified click (new tab) just follows the link. `null` restores the crumb.
let leaveScreen = null;

export function setScreenCrumb(label, onLeave = null) {
    const list = document.querySelector(".exercise-bar .breadcrumb ol");
    const title = list?.querySelector(":scope > li > h1");
    if (!title) return;
    const pageItem = title.parentElement;
    list.querySelector(":scope > .screen-crumb")?.remove();
    let link = title.querySelector(":scope > a");
    leaveScreen = label ? onLeave : null;
    if (!label) {
        if (link) title.replaceChildren(...link.childNodes);
        pageItem.setAttribute("aria-current", "page");
        return;
    }
    if (!link) {
        link = document.createElement("a");
        link.className = "page-crumb";
        link.href = location.pathname;
        link.append(...title.childNodes);
        title.append(link);
    }
    pageItem.removeAttribute("aria-current");
    const item = document.createElement("li");
    item.className = "screen-crumb";
    item.setAttribute("aria-current", "page");
    item.textContent = label;
    list.append(item);
}

document.addEventListener("click", (e) => {
    if (!leaveScreen || !e.target.closest?.("a.page-crumb")) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    leaveScreen();
});

// ---------- pinned bars on long pages ----------
//
// A long page pins its top bar (`.pin-bar`) and, further down, a section's
// own nav (`.pin-subnav`) right under it; both stick in CSS. This measures
// them into `--pin-bar` and `--pin-subnav` on <html>, so the subnav knows
// where to stick and a jump to a section lands below both, and marks the
// subnav link of the section being read (`aria-current`).
function pinBars() {
    const bar = document.querySelector(".pin-bar");
    if (!bar) return;
    const subnav = document.querySelector(".pin-subnav");
    const root = document.documentElement;
    const measure = () => {
        root.style.setProperty("--pin-bar", `${bar.offsetHeight}px`);
        if (subnav) root.style.setProperty("--pin-subnav", `${subnav.offsetHeight}px`);
    };
    measure();
    // A page opened at `#section` scrolled there before this ran: line the
    // section up again, now below the bars.
    const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) target.scrollIntoView({ block: "start", behavior: "instant" });
    const sizes = new ResizeObserver(measure);
    sizes.observe(bar);
    if (!subnav) return;
    sizes.observe(subnav);
    followSections(subnav, bar);
}

// The section being read is the last one whose top has passed the line
// under the pinned bars; at the very end of the page, the last one.
function followSections(nav, bar) {
    const links = [...nav.querySelectorAll('a[href^="#"]')];
    const targets = links.map((link) => document.getElementById(decodeURIComponent(link.hash.slice(1))));
    let current = null;
    let queued = false;
    const mark = () => {
        queued = false;
        const line = bar.offsetHeight + nav.offsetHeight + 16;
        let active = null;
        for (const [i, target] of targets.entries()) {
            if (target && target.getBoundingClientRect().top <= line) active = links[i];
        }
        const last = targets.at(-1);
        const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
        if (atEnd && last && last.getBoundingClientRect().top < window.innerHeight) active = links.at(-1);
        if (active === current) return;
        current?.removeAttribute("aria-current");
        active?.setAttribute("aria-current", "true");
        current = active;
        // Keep the chip in view when the row scrolls sideways, without
        // moving the page.
        if (active && nav.scrollWidth > nav.clientWidth) {
            const left = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
            nav.scrollTo({ left, behavior: scrollBehavior() });
        }
    };
    window.addEventListener(
        "scroll",
        () => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(mark);
        },
        { passive: true },
    );
    mark();
}

pinBars();

// ---------- in-page views and history ----------
//
// Client-side screens — an exercise session, its result, a deck editor — each
// get their own history entry with an address (`#oefenen`, `#edit-…`), so the
// browser's Back and Forward move between them like pages instead of leaving
// the exercise. Entries carry a `homeworkView` marker, so leaving a view knows
// whether there is an entry of ours to step back over.

// Stepping back is asynchronous. While our own step is on its way, a new view
// waits for it to land — pushed earlier, it would be the entry stepped off —
// and the popstate it causes is ours: the screen already changed.
let leavingView = false;
let queuedView = null;
let ownHistoryStep = false;

function applyView(push, hash) {
    if (leavingView) {
        queuedView = { push, hash };
        return;
    }
    if (push) history.pushState({ homeworkView: hash }, "", hash);
    else history.replaceState({ homeworkView: hash }, "", hash);
}

export function pushPageView(hash) {
    applyView(true, hash);
}

export function replacePageView(hash) {
    // The leave guard's sentinel sits on top of the view it guards. Replacing
    // the sentinel would leave that view's entry below it (Back from a result
    // would land on the finished session's `#oefenen`), and replacing the
    // view after one step back would leave the sentinel ahead, in Forward.
    // So step back over both, and push the new view: the push also drops the
    // stale entries ahead. It waits for the step to land.
    if (leaveGuardSentinelArmed && history.state?.__homeworkLeaveGuard && !leavingView) {
        leaveGuardSentinelArmed = false;
        suppressLeaveGuardPop = true;
        leavingView = true;
        queuedView = { push: true, hash };
        history.go(-2);
        return;
    }
    applyView(false, hash);
}

// True while handling a popstate that our own `leavePageView` caused: view
// routers ignore it, the screen it leads to is already showing.
export function isOwnHistoryStep() {
    return ownHistoryStep;
}

function settleOwnHistoryStep() {
    ownHistoryStep = leavingView;
    if (!leavingView) return;
    leavingView = false;
    const queued = queuedView;
    queuedView = null;
    if (queued) applyView(queued.push, queued.hash);
}

// Leave the current view for the screen before it. Steps back over the view's
// entry — and over the leave guard's sentinel on top of it, in one traversal,
// since two back steps in a row are not reliable — or, for a view opened
// straight from a link, just drops its address.
export function leavePageView() {
    if (!history.state?.homeworkView) {
        if (location.hash) history.replaceState(null, "", location.pathname + location.search);
        return;
    }
    const steps = leaveGuardSentinelArmed ? 2 : 1;
    if (leaveGuardSentinelArmed) {
        leaveGuardSentinelArmed = false;
        suppressLeaveGuardPop = true;
    }
    leavingView = true;
    history.go(-steps);
}

function getLeaveGuardDialogSpec(guard, reason) {
    if (typeof guard.getDialog === "function") return guard.getDialog(reason);
    return guard.dialog || null;
}

// Add `.is-leaving` to an element, wait for its CSS exit animation (capped
// by a fallback timer), then run `done`. Falls through instantly under
// `prefers-reduced-motion: reduce` where no animation is declared.
function leaveAnimated(el, done, fallbackMs = 220) {
    if (!el?.isConnected) {
        done();
        return;
    }
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        el.removeEventListener("animationend", finish);
        done();
    };
    el.addEventListener("animationend", finish, { once: true });
    el.classList.add("is-leaving");
    setTimeout(finish, fallbackMs);
}

let _dialogTitleSeq = 0;
function showLeaveGuardDialog(spec) {
    if (leaveGuardDialogOpen) return Promise.resolve("stay");
    leaveGuardDialogOpen = true;
    // Remember focus so we can restore it when the dialog closes — without
    // this, focus falls back to <body> and keyboard users lose their place.
    const prevFocus = document.activeElement;
    return new Promise((resolve) => {
        const dlg = document.createElement("dialog");
        dlg.className = "leave-guard-dialog";
        const titleId = `leave-guard-title-${++_dialogTitleSeq}`;
        // Wire ARIA: aria-modal is implicit on dialog.showModal() but we set
        // aria-labelledby explicitly so SRs announce the heading on open.
        dlg.setAttribute("aria-labelledby", titleId);
        const buttons = (spec.buttons || [])
            .map(
                (btn) => `
                <button
                    type="button"
                    class="${escapeHtml(`default-button ${btn.className || ""}`.trim())}"
                    data-choice="${escapeHtml(btn.value)}"
                    ${btn.autofocus ? "autofocus" : ""}
                    ${btn.id ? `id="${escapeHtml(btn.id)}"` : ""}
                >${escapeHtml(btn.label)}</button>
            `,
            )
            .join("");
        dlg.innerHTML = `
            <form method="dialog" class="leave-guard-form">
                <h2 id="${titleId}">${escapeHtml(spec.title || "Pagina verlaten?")}</h2>
                <p class="muted">${escapeHtml(spec.message || "")}</p>
                <div class="button-row">${buttons}</div>
            </form>
        `;
        document.body.appendChild(dlg);
        // Settle on the click itself, not on the `close` event: that event is
        // queued as a later task, and a home-link click landing before it
        // would find the guard still "open" and silently resolve as "stay".
        let settled = false;
        const close = (choice) => {
            if (settled) return;
            settled = true;
            leaveGuardDialogOpen = false;
            if (dlg.open) dlg.close(choice);
            // Remove the dialog immediately on close. A CSS exit animation
            // doesn't run anyway — closed <dialog> elements get
            // `display: none` from the UA stylesheet — and leaving the
            // node around briefly causes id-collisions with the next
            // dialog (`getElementById` picks the stale one first).
            dlg.remove();
            // Restore focus to whatever was active before we opened the
            // dialog (typically the button that triggered it). If it's gone
            // from the DOM, skip silently.
            if (prevFocus && typeof prevFocus.focus === "function" && prevFocus.isConnected) {
                try {
                    prevFocus.focus({ preventScroll: true });
                } catch {}
            }
            resolve(choice || "stay");
        };
        dlg.addEventListener("close", () => close(dlg.returnValue));
        dlg.querySelectorAll("[data-choice]").forEach((btn) => {
            btn.addEventListener("click", () => close(btn.dataset.choice));
        });
        dlg.addEventListener("click", (e) => {
            if (e.target === dlg) close("stay");
        });
        if (typeof dlg.showModal === "function") {
            dlg.showModal();
            return;
        }
        // Older browsers (iOS < 15.4) don't support <dialog>. Fall back to a
        // sequence of native confirm() prompts — one per non-stay choice in
        // order — so multi-option dialogs (e.g. flashcards' "stay / save /
        // discard") stay reachable. Cancel on every prompt resolves as
        // "stay". OK on the *first* matching prompt wins.
        dlg.remove();
        const fallbackChoices = (spec.buttons || []).filter((b) => b.value && b.value !== "stay");
        const msg = [spec.title, spec.message].filter(Boolean).join("\n\n");
        let picked = "stay";
        for (const btn of fallbackChoices) {
            if (window.confirm(`${msg}\n\n${btn.label} ?`)) {
                picked = btn.value;
                break;
            }
        }
        leaveGuardDialogOpen = false;
        resolve(picked);
    });
}

async function resolveLeaveGuard(reason) {
    const active = activeLeaveGuardEntry();
    if (!active) return true;
    const { guard } = active;
    const spec = getLeaveGuardDialogSpec(guard, reason);
    const choice = spec ? await showLeaveGuardDialog(spec) : "leave";
    if (!choice || choice === "stay") return false;

    leaveGuardNavigationInProgress = true;
    let allowed = true;
    try {
        if (typeof guard.onChoice === "function") {
            allowed = (await guard.onChoice(choice, reason)) !== false;
        }
    } finally {
        if (!allowed) leaveGuardNavigationInProgress = false;
    }
    if (!allowed) {
        syncLeaveGuardSentinel();
        return false;
    }
    leaveGuards.clear();
    return true;
}

function setupLeaveGuardNavigation() {
    // First of all popstate listeners: mark our own steps before any router.
    window.addEventListener("popstate", settleOwnHistoryStep);
    window.addEventListener("beforeunload", (e) => {
        if (leaveGuardNavigationInProgress) return;
        const active = activeLeaveGuardEntry();
        if (!active) return;
        e.preventDefault();
        e.returnValue = active.guard.beforeUnloadMessage || "";
    });

    document.addEventListener(
        "click",
        (e) => {
            const link = e.target.closest(".home-link[href]");
            if (!link || leaveGuardNavigationInProgress) return;
            if (!activeLeaveGuardEntry()) return;
            e.preventDefault();
            void (async () => {
                const allowLeave = await resolveLeaveGuard("home");
                if (!allowLeave) return;
                window.location.href = link.href;
            })();
        },
        true,
    );

    window.addEventListener("popstate", () => {
        if (suppressLeaveGuardPop) {
            suppressLeaveGuardPop = false;
            return;
        }
        // An allowed Back that stayed on this page — back to an earlier view —
        // is done: the guards may arm again for whatever comes next.
        if (leaveGuardNavigationInProgress) {
            leaveGuardNavigationInProgress = false;
            return;
        }
        if (!leaveGuardSentinelArmed) return;
        if (!activeLeaveGuardEntry()) {
            leaveGuardSentinelArmed = false;
            return;
        }
        leaveGuardSentinelArmed = false;
        void (async () => {
            const allowLeave = await resolveLeaveGuard("back");
            if (allowLeave) {
                history.back();
                return;
            }
            if (activeLeaveGuardEntry()) pushLeaveGuardSentinel();
        })();
    });
}

// ---------- offline / service worker ----------

function setupOfflineIndicator() {
    const update = () => {
        document.body.classList.toggle("is-offline", !navigator.onLine);
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
}

function currentAssetVersion() {
    return document.documentElement.dataset.assetVersion || "dev";
}

function versionedAssetPath(path) {
    const sep = path.includes("?") ? "&" : "?";
    return `${path}${sep}v=${encodeURIComponent(currentAssetVersion())}`;
}

function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol === "file:") return;
    // When a new service worker activates it posts SW_ACTIVATED with the build
    // it belongs to. Reload the page so fresh HTML (with matching asset hashes)
    // is loaded — but only when the user is not in the middle of an active
    // exercise session, AND only when that build differs from the one this HTML
    // was rendered from. Same version means our markup and assets already match
    // the worker, so a reload would achieve nothing but throw away client-side
    // state (an unconfirmed ?import= deck, a half-filled setup form).
    //
    // `navigator.serviceWorker.controller` cannot stand in for that test: the
    // activate handler calls clients.claim() before it posts, so a page loaded
    // during a first install is already controlled by the time this runs.
    navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data?.type !== "SW_ACTIVATED") return;
        if (e.data.version === currentAssetVersion()) return;
        const exercisesSection = document.getElementById("page-exercises");
        if (!exercisesSection || exercisesSection.hidden) {
            location.reload();
        }
    });
    // `updateViaCache: 'none'` tells the browser to bypass its HTTP cache when
    // fetching the SW script (and its imports). Combined with the server's
    // `Cache-Control: no-cache` on /service-worker.js this gives Firefox no
    // chance to keep an old SW alive across deployments.
    navigator.serviceWorker
        .register(versionedAssetPath("/service-worker.js"), { updateViaCache: "none" })
        .catch((_err) => {});
}

// ---------- mistake picker dialog ----------

/**
 * Show a modal picker so the user can curate which recent mistakes to
 * actually practise. By default everything is selected. Returns the
 * filtered question list, or null if the user cancelled.
 */
function pickMistakes(spec, mistakes) {
    const prevFocus = document.activeElement;
    return new Promise((resolve) => {
        const dlg = document.createElement("dialog");
        dlg.className = "mistake-picker";
        const titleId = `picker-title-${++_dialogTitleSeq}`;
        dlg.setAttribute("aria-labelledby", titleId);
        const items = mistakes
            .map((q, i) => {
                const desc = spec.describe ? spec.describe(q) : JSON.stringify(q);
                return `<li><label><input type="checkbox" data-i="${i}" checked> ${escapeHtml(desc)}</label></li>`;
            })
            .join("");
        dlg.innerHTML = `
            <form method="dialog" class="mistake-picker-form">
                <h2 id="${titleId}">Welke fouten herhalen?</h2>
                <p class="muted">${mistakes.length} oefening${mistakes.length === 1 ? "" : "en"} — vink uit wat je niet wil.</p>
                <label class="all-toggle"><input type="checkbox" id="picker-all" checked> alles in/uit</label>
                <ul class="picker-list">${items}</ul>
                <div class="button-row">
                    <button type="submit" class="default-button" value="cancel">annuleer</button>
                    <button type="submit" class="default-button primary" value="start" id="picker-start">start</button>
                </div>
            </form>
        `;
        document.body.appendChild(dlg);
        const list = dlg.querySelectorAll("input[data-i]");
        const all = dlg.querySelector("#picker-all");
        const startBtn = dlg.querySelector("#picker-start");
        const syncStartEnabled = () => {
            startBtn.disabled = !Array.from(list).some((cb) => cb.checked);
        };
        all.addEventListener("change", () => {
            list.forEach((cb) => {
                cb.checked = all.checked;
            });
            syncStartEnabled();
        });
        list.forEach((cb) => {
            cb.addEventListener("change", () => {
                all.checked = Array.from(list).every((c) => c.checked);
                syncStartEnabled();
            });
        });
        dlg.addEventListener("close", () => {
            const action = dlg.returnValue;
            const selected = [];
            list.forEach((cb) => {
                if (cb.checked) selected.push(mistakes[Number(cb.dataset.i)]);
            });
            // Remove immediately — closed <dialog> elements are already
            // hidden by the UA stylesheet, and lingering in the DOM with
            // display:none causes id-collisions with the next dialog.
            dlg.remove();
            if (prevFocus && typeof prevFocus.focus === "function" && prevFocus.isConnected) {
                try {
                    prevFocus.focus({ preventScroll: true });
                } catch {}
            }
            resolve(action === "start" ? selected : null);
        });
        dlg.addEventListener("click", (e) => {
            if (e.target === dlg) dlg.close("cancel");
        });
        if (typeof dlg.showModal === "function") {
            dlg.showModal();
        } else {
            // Fallback for browsers without <dialog> (iOS < 15.4). Use a
            // native confirm so the parent at least knows the picker is
            // happening; OK runs with everything selected (current default),
            // Cancel aborts.
            dlg.remove();
            const ok = window.confirm(
                "Wil je de recente fouten opnieuw oefenen?\n\nOK = alle fouten\nCancel = annuleren",
            );
            resolve(ok ? mistakes.slice() : null);
        }
    });
}

// ---------- print sheet ----------

/**
 * Turn an exercise's on-screen markup into something a pencil can answer:
 * answer inputs become empty boxes to write in (keeping their classes, so a
 * splitsen box still looks like one), choice buttons become options to
 * circle, and anything only a tap can work (peeks, hint toggles) goes away.
 * Ids are dropped too — the same `#answer` repeats on every item — except
 * inside SVG, where `clip-path: url(#…)` depends on them.
 */
export function makePrintable(root) {
    for (const input of root.querySelectorAll("input:not([type='checkbox']):not([type='radio'])")) {
        const blank = document.createElement("span");
        blank.className = `print-blank ${input.className}`.trim();
        input.replaceWith(blank);
    }
    for (const flip of root.querySelectorAll(".phrase-flip")) {
        flip.replaceWith(flip.querySelector(".phrase-flip-front")?.textContent ?? "");
    }
    for (const button of root.querySelectorAll("button.option")) {
        const choice = document.createElement("span");
        choice.className = "print-choice";
        const front = button.querySelector(".word-option-front");
        if (front) choice.textContent = front.textContent;
        else choice.innerHTML = button.innerHTML;
        button.replaceWith(choice);
    }
    for (const button of root.querySelectorAll("button")) button.remove();
    for (const list of root.querySelectorAll(".option-list")) {
        list.classList.add("print-choices");
        list.removeAttribute("role");
    }
    for (const el of root.querySelectorAll("[id]")) {
        if (!el.closest("svg")) el.removeAttribute("id");
    }
    for (const el of root.querySelectorAll("label[for], [aria-describedby]")) {
        el.removeAttribute("for");
        el.removeAttribute("aria-describedby");
    }
}

// ---------- kind weight selector ----------

/**
 * Enhance every `fieldset[data-weights="<checkbox name>"]` in the setup form
 * with a "verdeling" disclosure: one 1–5 slider per checked kind, a
 * stacked bar that previews the split, and a reset to an even split. It is
 * only shown while two or more kinds are checked — with one kind there is
 * nothing to share. Returns `{ read, load, sync }` for the config round trip.
 */
function setupKindWeights(form) {
    const groups = [...(form?.querySelectorAll("fieldset[data-weights]") ?? [])].map(mountKindWeightGroup);
    return {
        read() {
            return Object.assign({}, ...groups.map((group) => group.read()));
        },
        load(saved) {
            for (const group of groups) group.load(saved);
        },
        sync() {
            for (const group of groups) group.sync();
        },
        get enabled() {
            return groups.length > 0;
        },
    };
}

function mountKindWeightGroup(fieldset) {
    const name = fieldset.dataset.weights;
    // An extra elsewhere in the form can join the split as one more kind
    // (`data-weight-group="<name>" data-weight-kind="<kind>"`), e.g. the
    // decimals extra of the breukenwijzer.
    const extras = fieldset.form?.querySelectorAll(`input[type="checkbox"][data-weight-group="${name}"]`) ?? [];
    const boxes = [...fieldset.querySelectorAll(`input[type="checkbox"][name="${name}"]`), ...extras];
    const kindOf = (box) => box.dataset.weightKind || box.value;
    const rows = boxes.map((box, i) => {
        const id = `kind-weight-${name}-${i}`;
        const label = box.closest("label")?.textContent.trim() || kindOf(box);
        return `<div class="kind-weight-row" data-kind="${escapeHtml(kindOf(box))}">
            <span class="kind-weight-swatch" aria-hidden="true"></span>
            <label for="${id}">${escapeHtml(label)}</label>
            <input type="range" id="${id}" min="${KIND_WEIGHT_MIN}" max="${KIND_WEIGHT_MAX}" step="1"
                value="${KIND_WEIGHT_DEFAULT}">
            <output for="${id}" class="kind-weight-share"></output>
        </div>`;
    });
    const widget = document.createElement("details");
    widget.className = "kind-weights";
    widget.innerHTML = `
        <summary>
            <span class="kind-weights-title">verdeling</span>
            <span class="kind-weights-bar" aria-hidden="true">${boxes.map(() => '<span class="kind-weights-segment"></span>').join("")}</span>
            <span class="kind-weights-state"></span>
        </summary>
        <div class="kind-weights-panel">
            <p class="field-hint">Schuif naar rechts om een soort vaker te krijgen, naar links voor minder.</p>
            ${rows.join("")}
            <button type="button" class="kind-weights-reset">gelijk verdelen</button>
        </div>`;
    fieldset.append(widget);

    const rowEls = [...widget.querySelectorAll(".kind-weight-row")];
    const segments = [...widget.querySelectorAll(".kind-weights-segment")];
    const ranges = rowEls.map((row) => row.querySelector("input[type='range']"));
    const shares = rowEls.map((row) => row.querySelector("output"));
    const state = widget.querySelector(".kind-weights-state");
    const reset = widget.querySelector(".kind-weights-reset");
    // Colours are set through the CSSOM: inline style attributes would need
    // 'unsafe-inline' in the page's CSP.
    rowEls.forEach((row, i) => {
        const color = `var(--kind-${(i % 6) + 1})`;
        row.style.setProperty("--kind-color", color);
        segments[i].style.setProperty("--kind-color", color);
    });

    const weightAt = (i) => Number(ranges[i].value);

    function sync() {
        const checked = boxes.map((box) => box.checked);
        const kinds = boxes.filter((_, i) => checked[i]).map(kindOf);
        const weights = Object.fromEntries(boxes.map((box, i) => [kindOf(box), weightAt(i)]));
        const pct = kindShares(kinds, weights);
        let k = 0;
        boxes.forEach((_, i) => {
            rowEls[i].hidden = !checked[i];
            segments[i].hidden = !checked[i];
            segments[i].style.flexGrow = String(weightAt(i));
            if (!checked[i]) return;
            const share = `${pct[k++]}%`;
            shares[i].textContent = share;
            ranges[i].setAttribute("aria-valuetext", `${KIND_WEIGHT_LABELS[weightAt(i)]}, ${share}`);
        });
        const even = new Set(kinds.map((kind) => weights[kind])).size <= 1;
        state.textContent = even ? "gelijk" : "aangepast";
        widget.classList.toggle("is-custom", !even);
        reset.disabled = even;
        widget.hidden = kinds.length < 2;
    }

    (fieldset.form ?? fieldset).addEventListener("change", sync);
    widget.addEventListener("input", sync);
    reset.addEventListener("click", () => {
        for (const range of ranges) range.value = String(KIND_WEIGHT_DEFAULT);
        sync();
    });

    return {
        sync,
        read() {
            return Object.fromEntries(boxes.map((box, i) => [kindOf(box), weightAt(i)]));
        },
        load(saved) {
            if (!saved || typeof saved !== "object") return;
            boxes.forEach((box, i) => {
                ranges[i].value = String(kindWeight(saved, kindOf(box)));
            });
        },
    };
}

// ---------- result page helpers ----------

function cycleSummaryLine(session, n) {
    const wrong = (session.questions || []).filter((q) => !q.correct).length;
    const tricky = (session.questions || []).filter((q) => q.correct && isPracticeMistake(q)).length;
    const modeLabel = session.mode === "mistakes" ? '<span class="cycle-mode">foutenmodus</span>' : "";
    const detail = [];
    if (wrong > 0) detail.push(`<span class="badge bad">${wrong} fout</span>`);
    if (tricky > 0) detail.push(`<span class="badge tricky">${tricky} moeilijk</span>`);
    if (detail.length === 0) detail.push('<span class="cycle-perfect">alles juist</span>');
    const time =
        session.timeMode && session.durationMs
            ? `<span class="cycle-time">${timeTakenHtml(session.durationMs)}</span>`
            : "";
    return `
        <summary class="cycle-row">
            <span class="cycle-num">ronde ${n}</span>
            <span class="cycle-score">${session.correct}/${session.total}</span>
            ${modeLabel}
            ${time}
            <span class="cycle-detail">${detail.join(" ")}</span>
        </summary>
    `;
}

// Keep earlier rounds available next to their scores. Native disclosures
// allow several rounds to stay open for comparison; only the latest starts
// open. The same outcome renderer preserves each exercise's answer details.
function renderResultCycles(cycles, detail) {
    return `<section class="result-cycles">
        <h3 class="section-title">Overzicht per ronde</h3>
        ${cycles
            .map((session, i) => {
                return `<details class="result-cycle" data-cycle-index="${i}"${i === cycles.length - 1 ? " open" : ""}>
                    ${cycleSummaryLine(session, i + 1)}
                    ${renderResultOutcomes(session, detail)}
                </details>`;
            })
            .join("")}
    </section>`;
}

function formatMillis(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}m${String(r).padStart(2, "0")}s`;
}

function isPracticeMistake(q) {
    return !q.correct || (q.attempts || 0) > 0 || q.practiceAgain === true;
}

// A near miss that was accepted as "bijna goed" without counting as a
// mistake: shown with the others so the typed answer can be checked, but not
// practised again.
function isNearMiss(q) {
    return q.correct && q.exact === false && !isPracticeMistake(q);
}

function splitQuestionOutcomes(session) {
    const questions = session.questions || [];
    return {
        wrong: questions.filter((q) => !q.correct),
        tricky: questions.filter((q) => q.correct && isPracticeMistake(q)),
        near: questions.filter(isNearMiss),
    };
}

const RECENT_DETAIL_MAX = 10;
const RECENT_DETAIL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000; // 2 weeks

/**
 * Split a newest-first list of sessions into two buckets:
 *
 *   - `individual`: rendered as full detail cards. Bounded by BOTH a hard
 *     count cap (default 10) AND a recency window (default 14 days) —
 *     whichever excludes a session first wins.
 *   - `aggregated`: rendered as weekly summary cards via `weeklyBuckets`.
 *
 * Sessions input is assumed newest-first (the order `listSessions` returns).
 * `now` is injectable so unit tests can pin time.
 */
export function partitionForHistoryView(
    sessions,
    { maxRecent = RECENT_DETAIL_MAX, windowMs = RECENT_DETAIL_WINDOW_MS, now = Date.now() } = {},
) {
    const individual = [];
    const aggregated = [];
    const cutoff = now - windowMs;
    for (let i = 0; i < sessions.length; i++) {
        const s = sessions[i];
        const ts = s.finishedAt || s.startedAt || 0;
        if (individual.length < maxRecent && ts >= cutoff) {
            individual.push(s);
        } else {
            aggregated.push(s);
        }
    }
    return { individual, aggregated };
}

/**
 * Return the timestamp of the Monday 00:00 (local time) for the ISO week
 * containing `ts`. Used as the bucket key for weekly history aggregation.
 *
 * Exported so the JS unit tests can pin DST and year-boundary behaviour
 * directly; production code reaches it via `weeklyBuckets`.
 */
export function isoWeekStart(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    // 0 = Sunday in JS; we want Monday=0 so kid's week aligns with school week.
    const dow = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - dow);
    return d.getTime();
}

/**
 * Group sessions (newest-first) into weekly buckets. Each bucket carries
 *   - `weekStart`: ms timestamp of the Monday 00:00 that opens the week,
 *   - `sessionCount`: number of sessions in the week,
 *   - `totalQuestions`, `totalCorrect`: across all sessions,
 *   - `accuracy`: 0..1, NaN if totalQuestions == 0,
 *   - `topMistakes`: up to `topMistakesLimit` most-frequent question labels
 *     missed in the week, in `{ label, count }` shape.
 *
 * Buckets are returned newest-week-first. Pure — no DOM, no IDB.
 */
export function weeklyBuckets(sessions, { topMistakesLimit = 3 } = {}) {
    const buckets = new Map();
    for (const s of sessions) {
        const ts = s.finishedAt || s.startedAt || 0;
        const key = isoWeekStart(ts);
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = {
                weekStart: key,
                sessionCount: 0,
                totalQuestions: 0,
                totalCorrect: 0,
                accuracy: Number.NaN,
                _mistakeCounts: new Map(),
                topMistakes: [],
            };
            buckets.set(key, bucket);
        }
        bucket.sessionCount += 1;
        bucket.totalQuestions += s.total ?? (s.questions || []).length;
        bucket.totalCorrect += s.correct || 0;
        for (const q of s.questions || []) {
            if (!isPracticeMistake(q)) continue;
            const label = q.label || JSON.stringify(q.question);
            bucket._mistakeCounts.set(label, (bucket._mistakeCounts.get(label) || 0) + 1);
        }
    }
    const out = [...buckets.values()].sort((a, b) => b.weekStart - a.weekStart);
    for (const b of out) {
        b.accuracy = b.totalQuestions > 0 ? b.totalCorrect / b.totalQuestions : Number.NaN;
        b.topMistakes = [...b._mistakeCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, topMistakesLimit)
            .map(([label, count]) => ({ label, count }));
        delete b._mistakeCounts;
    }
    return out;
}

// ---------- "show all exercises" toggle ----------
//
// By default the result screen and the history list only the questions that
// went wrong. One shared eye toggle flips both to the complete session, in
// the order the questions were asked. The choice is a per-viewer convenience,
// so it lives in localStorage; an in-memory copy keeps the toggle working
// when storage is unavailable.

const SHOW_ALL_KEY = "homework:show-all-outcomes";
let _showAllOutcomes = null;

function showAllOutcomes() {
    if (_showAllOutcomes === null) {
        try {
            _showAllOutcomes = localStorage.getItem(SHOW_ALL_KEY) === "1";
        } catch {
            _showAllOutcomes = false;
        }
    }
    return _showAllOutcomes;
}

function setShowAllOutcomes(on) {
    _showAllOutcomes = on;
    try {
        localStorage.setItem(SHOW_ALL_KEY, on ? "1" : "0");
    } catch {}
    for (const toggle of document.querySelectorAll(".show-all-toggle")) {
        toggle.setAttribute("aria-pressed", String(on));
    }
    document.dispatchEvent(new CustomEvent("homework:show-all-changed"));
}

// An eye that opens when the toggle is pressed: the slash retracts and the
// pupil appears, like a "show password" control.
const SHOW_ALL_EYE = `<svg class="show-all-eye" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path class="show-all-eye-lid" d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/>
    <circle class="show-all-eye-pupil" cx="12" cy="12" r="3"/>
    <line class="show-all-eye-slash" x1="4" y1="4" x2="20" y2="20"/>
</svg>`;

/** A toggle button (aria-pressed) that switches every outcome list between
 *  "mistakes only" and "all exercises". Wired by one delegated listener. */
function showAllToggleHtml() {
    return `<button type="button" class="show-all-toggle" aria-pressed="${showAllOutcomes()}">${SHOW_ALL_EYE}<span>toon alle oefeningen</span></button>`;
}

// A `button[data-copy="<id>"]` copies the text of that element, and says so
// in the element named by `data-copy-status` (with `data-copied` as the
// message, if given). Without clipboard access (an
// old browser, or a page not served over https) it selects the text instead,
// unfolding the <details> it sits in, so it can be copied by hand.
document.addEventListener("click", async (e) => {
    const button = e.target.closest?.("button[data-copy]");
    const source = button && document.getElementById(button.dataset.copy);
    if (!source) return;
    const status = document.getElementById(button.dataset.copyStatus ?? "");
    try {
        await navigator.clipboard.writeText(source.textContent);
        if (status) status.textContent = button.dataset.copied ?? "Gekopieerd.";
    } catch {
        const fold = source.closest("details");
        if (fold) fold.open = true;
        getSelection()?.selectAllChildren(source);
        if (status) status.textContent = "Kopiëren lukte niet. De tekst is geselecteerd: kopieer hem zelf.";
    }
});

document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".show-all-toggle")) return;
    setShowAllOutcomes(!showAllOutcomes());
});

// `detail` is the exercise's optional `renderOutcomeDetail` hook: trusted,
// already-escaped HTML that explains one outcome (e.g. what was typed).
function renderOutcomeItem(q, kind, detail) {
    const desc = q.label ? escapeHtml(q.label) : escapeHtml(JSON.stringify(q.question));
    const extra = detail?.(q) || "";
    if (kind === "wrong") {
        const metaParts = [];
        if (q.attempts > 0) metaParts.push(`${q.attempts}×`);
        if (q.timedOut) metaParts.push("te traag");
        else if (q.skipped) metaParts.push("overgeslagen");
        const metaLine = metaParts.length > 0 ? `<span class="item-meta">${metaParts.join(" · ")}</span>` : "";
        return `<li class="item-wrong"><span class="item-desc">${desc}</span>${metaLine}${extra}</li>`;
    }
    if (kind === "near") {
        return `<li class="item-near"><span class="item-desc">${desc}</span><span class="item-meta"><span class="badge tricky">bijna goed</span></span>${extra}</li>`;
    }
    if (q.practiceAgain) {
        const label = escapeHtml(q.practiceLabel || "bijna goed · opnieuw oefenen");
        return `<li class="item-tricky"><span class="item-desc">${desc}</span><span class="item-meta"><span class="badge tricky">${label}</span></span>${extra}</li>`;
    }
    return `<li class="item-tricky"><span class="item-desc">${desc}</span><span class="item-meta"><span class="badge tricky">${q.attempts}× fout vooraf</span></span>${extra}</li>`;
}

function renderOutcomeItems({ wrong, tricky, near = [] }, detail) {
    return [
        ...wrong.map((q) => renderOutcomeItem(q, "wrong", detail)),
        ...tricky.map((q) => renderOutcomeItem(q, "tricky", detail)),
        ...near.map((q) => renderOutcomeItem(q, "near", detail)),
    ].join("");
}

function outcomeKind(q) {
    if (!q.correct) return "wrong";
    if (isPracticeMistake(q)) return "tricky";
    return isNearMiss(q) ? "near" : "correct";
}

function outcomeStatus(q) {
    if (q.timedOut) return "te traag";
    if (q.skipped) return "overgeslagen";
    if (!q.correct) return "niet goed";
    if (q.practiceAgain) return q.practiceLabel || "bijna goed · opnieuw oefenen";
    return q.exact === false ? "bijna goed" : "goed";
}

// One question of a complete outcome list, whatever went right or wrong.
// `number` is its position in the session (omitted inside deck groups, which
// repeat their own count); `elapsed` adds how long the answer took.
function renderOutcomeLine(q, detail, { number = null, elapsed = false } = {}) {
    const attempts = q.attempts > 0 ? ` · ${q.attempts}× fout vooraf` : "";
    const time = elapsed && q.elapsedMs > 0 ? ` · ${timeTakenHtml(q.elapsedMs)}` : "";
    const desc = q.label || JSON.stringify(q.question);
    const num = number === null ? "" : `<span class="item-num" aria-hidden="true">${number}.</span> `;
    return `<li class="item-${outcomeKind(q)}"><span class="item-desc">${num}${escapeHtml(desc)}</span><span class="item-meta">${escapeHtml(outcomeStatus(q))}${attempts}${time}</span>${detail?.(q) || ""}</li>`;
}

/** Every question of a session in the order it was asked. */
export function renderAllOutcomes(session, detail, listClass = "result-detail-list") {
    const elapsed = !!session.timeMode;
    const items = (session.questions || [])
        .map((q, i) => renderOutcomeLine(q, detail, { number: i + 1, elapsed }))
        .join("");
    return `<ol class="${listClass} outcome-all-list">${items}</ol>`;
}

// Exercises can group their complete history by source, while the default
// history keeps its existing focus on mistakes. All labels are stored text.
function renderHistoryGroups(groups, detail) {
    return groups
        .map(
            (group) => `
        <section class="history-deck">
            <h3>${escapeHtml(group.name)} · ${group.questions.length} ${group.questions.length === 1 ? "oefenvraag" : "oefenvragen"}</h3>
            <ul class="result-detail-list history-detail-list">${group.questions
                .map((q) => renderOutcomeLine(q, detail))
                .join("")}</ul>
        </section>`,
        )
        .join("");
}

// The result screen's question list: what went wrong, or — with the eye
// toggle on — every question of the session.
function resultOutcomesHtml(session, detail) {
    if (showAllOutcomes()) return renderAllOutcomes(session, detail);
    const outcomes = splitQuestionOutcomes(session);
    if (outcomes.wrong.length + outcomes.tricky.length + outcomes.near.length === 0) {
        return '<p class="history-perfect">alles juist</p>';
    }
    return `<ul class="result-detail-list">${renderOutcomeItems(outcomes, detail)}</ul>`;
}

function resultOutcomesTitle() {
    return showAllOutcomes() ? "Alle oefeningen" : "Wat ging moeilijk";
}

function renderResultOutcomes(session, detail) {
    return `
        <section class="result-detail">
            <div class="result-detail-head">
                <h3 class="section-title">${resultOutcomesTitle()}</h3>
                ${showAllToggleHtml()}
            </div>
            <div class="result-detail-body">${resultOutcomesHtml(session, detail)}</div>
        </section>
    `;
}

// ---------- screen wake lock ----------

/**
 * Keep the display awake while an exercise is active. The injected accessors
 * make the lifecycle testable without a browser and keep feature detection at
 * request time (important when browsers expose the API lazily).
 *
 * Wake locks are automatically dropped when a document becomes hidden, but
 * we release explicitly as well and request a fresh sentinel when it becomes
 * visible again. Unsupported browsers and denied requests degrade silently.
 */
export function createScreenWakeLockController({
    getWakeLock = () => navigator.wakeLock,
    getVisibilityState = () => document.visibilityState,
} = {}) {
    let wanted = false;
    let sentinel = null;
    let pendingRequest = null;

    async function releaseCurrent() {
        const current = sentinel;
        sentinel = null;
        if (!current || current.released) return;
        try {
            await current.release();
        } catch (_err) {}
    }

    function acquireIfPossible() {
        if (!wanted || getVisibilityState() !== "visible" || sentinel || pendingRequest) {
            return pendingRequest || Promise.resolve();
        }

        let wakeLock;
        try {
            wakeLock = getWakeLock();
        } catch (_err) {
            return Promise.resolve();
        }
        if (!wakeLock || typeof wakeLock.request !== "function") return Promise.resolve();

        let request;
        try {
            // Call synchronously so browsers that require user activation can
            // associate this request with the setup form's submit gesture.
            request = wakeLock.request("screen");
        } catch (_err) {
            return Promise.resolve();
        }

        pendingRequest = Promise.resolve(request)
            .then((nextSentinel) => {
                if (!nextSentinel) return;
                // The user may have finished the exercise, or hidden the tab,
                // while the asynchronous request was still pending.
                if (!wanted || getVisibilityState() !== "visible") {
                    if (!nextSentinel.released) {
                        try {
                            void Promise.resolve(nextSentinel.release()).catch((_err) => {});
                        } catch (_err) {}
                    }
                    return;
                }
                sentinel = nextSentinel;
                nextSentinel.addEventListener?.(
                    "release",
                    () => {
                        if (sentinel === nextSentinel) sentinel = null;
                    },
                    { once: true },
                );
            })
            .catch((_err) => {})
            .finally(() => {
                pendingRequest = null;
            });
        return pendingRequest;
    }

    return {
        start() {
            wanted = true;
            return acquireIfPossible();
        },
        stop() {
            wanted = false;
            return releaseCurrent();
        },
        visibilityChanged() {
            if (getVisibilityState() === "visible") return acquireIfPossible();
            return releaseCurrent();
        },
    };
}

// ---------- main runner ----------

/**
 * spec = {
 *   id: string                                — unique exercise id (also storage key)
 *   label: string                             — human label (dutch)
 *   loadConfig?: (form, savedConfig) => void  — populate form from saved config
 *   readConfig: (form) => config              — read submitted form
 *   validateConfig?: (config) => string|null  — error message or null
 *   buildDeck: (config) => questions[]        — full deck for a session
 *   prepareDeck?: (questions, mode) => questions[] — group questions before any session
 *   prepareQuestion?: (q) => void             — reset per-session runtime state
 *   renderQuestion: (q, root, mode) => getAnswer | { getAnswer, cleanup }
 *      mode = { kind: 'play' } | { kind: 'review', given, correct }
 *      For 'play', return a function that yields the user's answer
 *      (or null if unanswerable). Interactive exercises may instead
 *      return { getAnswer, cleanup } to tear down global listeners.
 *   evaluateAnswer?: (q, given) => boolean | {
 *      correct: boolean, exact?: boolean, showReview?: boolean,
 *      practiceAgain?: boolean, feedback?: string,
 *      partialCorrect?: boolean   — when true the answer matched part of a
 *                                   multi-blank question; the question is
 *                                   re-rendered in place (state mutated by
 *                                   evaluateAnswer) without advancing the deck
 *   }
 *      feedbackHtml?: string      — trusted, already-escaped HTML shown under
 *                                   the retry hint of a wrong attempt
 *   evaluateSkip?: (q) => null | { skipRemainingFillIn?: boolean, feedback?: string }
 *   onHistoryLoaded?: (sessions) => void      — newest first, including an empty
 *                                               list after history is cleared
 *   annotateOutcome?: (outcome) => void       — add exercise data (structured-
 *                                               cloneable) to a recorded outcome;
 *                                               may set practiceAgain + practiceLabel.
 *                                               `outcome.givens` lists every answer
 *                                               submitted for the question.
 *   renderOutcomeDetail?: (outcome) => string — trusted HTML explaining an outcome
 *                                               in the result and history lists
 *   maxAttempts?: number                       — wrong attempts before answer is forced (default 3, 0 = no cap)
 *   isCorrect: (q, given) => boolean
 *   describe?: (q) => string                  — short label for history
 *   onBeforeReset?: () => void               — called before returning to setup (e.g. to clean up exercise-specific state)
 *   renderPrint?: (q, root, { index, deck, mode }) => void | false | { prompt?, lang?, count? }
 *      Fill `root` with a paper version of the question; enables the
 *      "afdrukken" button. Answer inputs and option buttons may be left
 *      in: the framework turns them into boxes to write in and options to
 *      circle. `prompt` is a short instruction above the item. Return false
 *      to leave a question out (e.g. one already printed as part of a group).
 *      For a group, count gives the number of answers towards the score.
 *      Items never break across pages; a list marked `data-print-split` that
 *      makes its item taller than a page continues in items of its own.
 *      The sheet has no answer key: the grown-up corrects it.
 *   printLegend?: (deck) => string           — optional legend HTML in the worksheet header
 *   printTitle?: (config) => string           — heading of the print sheet
 *   printModes?: (config) => [{ value, label, hint? }] — paper versions to choose
 *      from (first is the default); `mode` reaches renderPrint and printPages
 *   printPages?: (mode, config) => null | [{ html, className? }] — lay out whole
 *      A4 pages instead of the item sheet (trusted HTML, one entry per page)
 * }
 *
 * The config handed to buildDeck carries `kindWeights` ({ kind: 1–5 }) when
 * the setup form has a `fieldset[data-weights]`; pass it to weightedPlan().
 */

// Module-level trampoline for the `visibilitychange` listener.
//
// `runExercise` used to register its own per-run `_onVisibilityChange`
// closure directly on `document`; in normal usage that runs exactly once
// per page load, so no accumulation. But it WOULD accumulate if anything
// ever called `runExercise` twice on the same document (e.g. a future
// in-page "reset and restart" affordance), each pile-up retaining a stale
// per-run `state` closure. The trampoline below binds the global listener
// exactly once and delegates to whichever run is currently mounted —
// later runs replace the slot, earlier ones go silent.
let _activeVisibilityHandler = () => {};
let _visibilityListenerBound = false;
function _bindVisibilityListenerOnce() {
    if (_visibilityListenerBound) return;
    _visibilityListenerBound = true;
    document.addEventListener("visibilitychange", (e) => _activeVisibilityHandler(e));
}

export function runExercise(spec) {
    const leaveGuardId = Symbol(`leave-guard:${spec.id}`);
    const setup = document.getElementById("page-setup");
    const play = document.getElementById("page-exercises");
    const result = document.getElementById("page-result");
    const formSetup = document.getElementById("form-setup");
    const formExercise = document.getElementById("form-exercise");
    const titleEl = document.getElementById("exercise-title");
    const feedbackEl = document.getElementById("exercise-feedback");
    const contentEl = document.getElementById("exercise-content");
    const skipBtn = document.getElementById("button-skip");
    const resultEl = document.getElementById("result");
    const printSection = document.getElementById("page-print");
    const printSheet = document.getElementById("print-sheet");
    const screenWakeLock = createScreenWakeLockController();

    // Any text/number-style answer input inside the current question card.
    // Excludes hidden/disabled/readonly fields and the option-button machinery
    // (radio/checkbox) so multiple-choice exercises never get a clear chip.
    const CLEARABLE_INPUT_SELECTOR =
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([disabled]):not([readonly])';

    function clearableInputs() {
        return contentEl ? contentEl.querySelectorAll(CLEARABLE_INPUT_SELECTOR) : [];
    }

    // One shared "wis" chip floats in the top-right corner of the exercise
    // card — never inside the question content, so no inline layout (e.g.
    // splitsen's two-box grid) is touched. Fully invisible when no input
    // holds content; fades in the moment the kid types. Click clears every
    // typeable input in the active question and focuses the first one.
    function ensureClearChip() {
        if (!exerciseEl) return null;
        let chip = exerciseEl.querySelector(":scope > .input-clear");
        if (chip) return chip;
        chip = document.createElement("button");
        chip.type = "button";
        chip.className = "input-clear";
        chip.tabIndex = -1; // not reachable via Tab; inputs own focus.
        chip.setAttribute("aria-label", "wis antwoord");
        chip.setAttribute("aria-hidden", "true");
        chip.append(iconNode("i-eraser"));
        chip.addEventListener("click", (e) => {
            e.preventDefault();
            const inputs = clearableInputs();
            if (inputs.length === 0) return;
            const hadContent = Array.from(inputs).some((i) => i.value !== "");
            if (!hadContent) return;
            inputs.forEach((i) => {
                i.value = "";
            });
            // Wrong-attempt styling lingers from the previous submission;
            // clearing is the kid restarting that answer.
            contentEl.classList.remove("is-wrong");
            feedbackEl.classList.remove("is-bad");
            syncClearChips();
            const first = inputs[0];
            if (first && typeof first.focus === "function") {
                try {
                    first.focus({ preventScroll: true });
                } catch {
                    first.focus();
                }
            }
        });
        exerciseEl.appendChild(chip);
        return chip;
    }

    function syncClearChips() {
        const chip = exerciseEl?.querySelector(":scope > .input-clear");
        if (!chip) return;
        // Hidden while the card is locked (review state) — there's nothing
        // for the child to edit at that point.
        if (contentEl?.classList.contains("locked")) {
            chip.classList.remove("is-active");
            chip.setAttribute("aria-hidden", "true");
            return;
        }
        const inputs = clearableInputs();
        const active = inputs.length > 0 && Array.from(inputs).some((i) => i.value !== "");
        chip.classList.toggle("is-active", active);
        chip.setAttribute("aria-hidden", active ? "false" : "true");
    }

    // "weet het niet" is available from the very first moment of a question,
    // so a child never has to answer wrong on purpose just to see the answer.
    // It lives in one fixed slot and only its *look* changes, so the action
    // row never reflows:
    //   quiet — before any attempt: muted, borderless. The first press only
    //           arms it, so a stray tap next to "antwoord" does nothing.
    //   armed — "toon antwoord?" for a short window; a second press
    //           reveals the answer. Typing or waiting disarms it again.
    //   full  — after a wrong attempt (or a matched part): the regular
    //           button, one press, exactly as before.
    // Keyboard / assistive-tech presses (click with detail 0) get a longer
    // window: hearing the announcement takes longer than seeing the label.
    const SKIP_ARM_MS = 3000;
    const SKIP_ARM_KEYBOARD_MS = 6000;
    const skipAnnounceEl = document.getElementById("skip-announce");
    // Captured once so every question starts from the pristine two-label
    // markup, even after an exercise replaced the label (e.g. flashcards'
    // fill-in mode turns it into "stop oefening").
    const skipDefaultHtml = skipBtn?.innerHTML ?? "";
    let skipArmTimer = null;

    function setSkipState(next) {
        clearTimeout(skipArmTimer);
        skipArmTimer = null;
        if (!skipBtn) return;
        skipBtn.dataset.skipState = next;
        if (skipAnnounceEl) {
            skipAnnounceEl.textContent = next === "armed" ? "Druk nog een keer om het antwoord te zien." : "";
        }
    }

    function armSkip(ms) {
        setSkipState("armed");
        skipBtn.style.setProperty("--skip-arm-ms", `${ms}ms`);
        skipArmTimer = setTimeout(() => setSkipState("quiet"), ms);
    }

    function disarmSkip() {
        if (skipBtn?.dataset.skipState === "armed") setSkipState("quiet");
    }

    // Fresh question: restore the default labels and show the quiet state.
    // Runs *before* spec.renderQuestion so an exercise can still restyle or
    // hide the button for its own question kinds. Questions whose skip is
    // already guarded by a confirm dialog start at "full" — a second
    // confirmation step on top of the dialog would only be friction.
    function resetSkipForQuestion(q) {
        if (!skipBtn) return;
        skipBtn.innerHTML = skipDefaultHtml;
        skipBtn.hidden = false;
        setSkipState(spec.skipConfirmDialog?.(q) ? "full" : "quiet");
    }

    function hideSkip() {
        setSkipState(skipBtn?.dataset.skipState === "full" ? "full" : "quiet");
        if (skipBtn) skipBtn.hidden = true;
    }

    function showFullSkip() {
        setSkipState("full");
        if (skipBtn) skipBtn.hidden = false;
    }
    const errorEl = document.getElementById("config-error");
    const kindWeights = setupKindWeights(formSetup);

    const clockEl = document.getElementById("exercise-clock");
    const exerciseEl = document.getElementById("exercise");
    const state = {
        config: null,
        deck: [],
        questions: [], // session log
        currentIndex: -1,
        currentQuestion: null,
        currentAttempts: 0,
        currentGiven: null,
        // Every answer submitted for the current question, in order.
        currentGivens: [],
        getAnswer: null,
        currentCleanup: null,
        startedAt: 0,
        sessionId: null,
        mode: "normal", // 'normal' or 'mistakes'
        // Within a single user-perceived "run" (start until they go back to
        // setup), every completed session — including retry-mistakes loops —
        // is appended here so the finish page can show the whole arc.
        cycles: [],
        // Time-mode state
        questionStartedAt: 0,
        sessionTimerHandle: null,
        deadlineTimerHandle: null,
        // Consecutive first-try correct answers; drives the glow intensity.
        // The session on the result screen, re-listed when the eye toggles.
        resultSession: null,
        // The deck and config on the print sheet: `{ deck, cfg }`.
        printDeck: null,
    };

    function timeModeOn() {
        return !!state.config?.timeMode;
    }
    function deadlineSec() {
        return state.config?.deadlineSeconds || 0;
    }

    function formatDuration(ms) {
        const s = Math.max(0, Math.round(ms / 1000));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${m}:${String(r).padStart(2, "0")}`;
    }

    // Reusable nodes + memoized last-rendered state. The earlier implementation
    // appended a fresh <span> every 250ms and never cleared the prior ones,
    // accumulating ~1200 stale nodes over a 5-minute session. Now we keep two
    // text nodes + one deadline span, and we early-return when the visible
    // strings haven't changed — `formatDuration` rounds to whole seconds, so
    // ~3 of every 4 ticks at 250ms skip the DOM write entirely.
    let _elapsedTextNode = null;
    let _deadlineSpan = null;
    let _lastElapsed = "";
    let _lastDeadlineText = "";
    let _lastDeadlineDanger = null;
    function _writeElapsed(elapsedStr) {
        if (!_elapsedTextNode) {
            while (clockEl.firstChild) clockEl.removeChild(clockEl.firstChild);
            _elapsedTextNode = document.createTextNode(elapsedStr);
            clockEl.append(iconNode("i-timer"), " ", _elapsedTextNode);
        } else if (elapsedStr !== _lastElapsed) {
            _elapsedTextNode.nodeValue = elapsedStr;
        }
        _lastElapsed = elapsedStr;
    }
    function _writeDeadline(deadlineText, danger) {
        if (!_deadlineSpan) {
            _deadlineSpan = document.createElement("span");
            _deadlineSpan.append(iconNode("i-hourglass"), " ", document.createTextNode(""));
            clockEl.appendChild(document.createTextNode("\u00a0\u00a0"));
            clockEl.appendChild(_deadlineSpan);
        }
        if (danger !== _lastDeadlineDanger) {
            _deadlineSpan.className = danger ? "deadline danger" : "deadline";
        }
        if (deadlineText !== _lastDeadlineText) {
            _deadlineSpan.lastChild.nodeValue = deadlineText;
        }
        _lastDeadlineDanger = danger;
        _lastDeadlineText = deadlineText;
    }
    function _dropDeadline(elapsedStr) {
        // Deadline disappeared mid-run — rebuild cleanly so the stale NBSP
        // separator + span don't dangle after the elapsed text.
        while (clockEl.firstChild) clockEl.removeChild(clockEl.firstChild);
        _elapsedTextNode = document.createTextNode(elapsedStr);
        clockEl.append(iconNode("i-timer"), " ", _elapsedTextNode);
        _deadlineSpan = null;
        _lastDeadlineText = "";
        _lastDeadlineDanger = null;
    }
    function updateClock() {
        if (!clockEl) return;
        const elapsedStr = formatDuration(Date.now() - state.startedAt);
        const ds = deadlineSec();
        const remain = ds ? Math.max(0, ds * 1000 - (Date.now() - state.questionStartedAt)) : 0;
        const deadlineText = ds ? formatDuration(remain) : "";
        const danger = ds ? remain < ds * 250 : false;

        const unchanged =
            _elapsedTextNode &&
            elapsedStr === _lastElapsed &&
            deadlineText === _lastDeadlineText &&
            danger === _lastDeadlineDanger;
        if (unchanged) return;

        _writeElapsed(elapsedStr);
        if (ds) _writeDeadline(deadlineText, danger);
        else if (_deadlineSpan) _dropDeadline(elapsedStr);
    }

    // Pause the 250ms timer while the tab is hidden — mobile browsers throttle
    // anyway, but pausing avoids wall-time drift when the tab comes back and
    // stops needless wake-ups during long backgrounded sessions.
    function _onVisibilityChange() {
        void screenWakeLock.visibilityChanged();
        if (document.visibilityState === "hidden") {
            if (state.sessionTimerHandle) {
                clearInterval(state.sessionTimerHandle);
                state.sessionTimerHandle = null;
            }
        } else if (timeModeOn() && !play.hidden && !state.sessionTimerHandle) {
            state.sessionTimerHandle = setInterval(updateClock, 250);
            updateClock();
        }
    }
    // Route the global listener through the module-level trampoline so we never
    // accumulate multiple `visibilitychange` callbacks across successive runs.
    _activeVisibilityHandler = _onVisibilityChange;
    _bindVisibilityListenerOnce();

    function startSessionTimer() {
        if (!timeModeOn() || !clockEl) return;
        clockEl.hidden = false;
        clearInterval(state.sessionTimerHandle);
        state.sessionTimerHandle = setInterval(updateClock, 250);
        updateClock();
    }
    function stopSessionTimer() {
        clearInterval(state.sessionTimerHandle);
        state.sessionTimerHandle = null;
        clearTimeout(state.deadlineTimerHandle);
        state.deadlineTimerHandle = null;
        _deadlineSpan = null;
        if (clockEl) {
            while (clockEl.firstChild) clockEl.removeChild(clockEl.firstChild);
            clockEl.hidden = true;
        }
    }
    function startDeadline() {
        clearTimeout(state.deadlineTimerHandle);
        if (!timeModeOn() || !deadlineSec()) return;
        // Stash a token captured at scheduling time. If the user has moved
        // on (skip / volgende / correct) by the time the timeout fires,
        // state.currentQuestion has changed and we must NOT record an
        // outcome against the wrong question.
        const token = state.currentQuestion;
        state.deadlineTimerHandle = setTimeout(() => {
            if (state.currentQuestion !== token) return;
            onDeadlineExpired();
        }, deadlineSec() * 1000);
    }

    function cleanupCurrentQuestion() {
        if (typeof state.currentCleanup === "function") {
            try {
                state.currentCleanup();
            } catch (_err) {}
        }
        state.currentCleanup = null;
        state.getAnswer = null;
    }

    function setQuestionController(controller) {
        if (typeof controller === "function") {
            state.getAnswer = controller;
            state.currentCleanup = null;
            return;
        }
        if (controller && typeof controller.getAnswer === "function") {
            state.getAnswer = controller.getAnswer;
            state.currentCleanup = typeof controller.cleanup === "function" ? controller.cleanup : null;
            return;
        }
        state.getAnswer = null;
        state.currentCleanup = null;
    }

    let _hasShownOnce = false;
    // The screen on show, and the address of each one in history.
    let currentView = "setup";
    const VIEW_HASHES = { play: "#oefenen", result: "#resultaat", print: "#afdrukken" };
    // The on-screen keyboard can pan and shrink the visual viewport while
    // leaving the layout viewport (and viewport CSS units) at full height.
    let practiceTimer;
    let viewportMovedAt = Number.NEGATIVE_INFINITY;
    function fitPractice({ waitForKeyboard = false } = {}) {
        clearTimeout(practiceTimer);
        if (currentView !== "play" || play.hidden) return;
        // Safari animates its keyboard, then pans the document to the focused
        // input. Measure after that burst so we never chase intermediate
        // frames. Otherwise position right away: from a ResizeObserver that
        // lands before the next paint, so a new question never shows in one
        // spot and then jumps to another.
        if (waitForKeyboard || performance.now() - viewportMovedAt < 400) {
            practiceTimer = setTimeout(positionPractice, 220);
            return;
        }
        positionPractice();
    }
    function onViewportChange() {
        viewportMovedAt = performance.now();
        fitPractice();
    }

    function positionPractice() {
        if (currentView !== "play" || play.hidden || document.querySelector("dialog[open]")) return;
        const viewport = window.visualViewport;
        if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
        const height = viewport?.height ?? window.innerHeight;
        // On iOS offsetTop can still describe the previous layout scroll.
        const top = viewport ? viewport.pageTop - window.scrollY : 0;
        const covered = Math.max(0, window.innerHeight - height);
        play.style.setProperty("--practice-height", `${height}px`);
        play.style.setProperty("--practice-covered", `${covered}px`);
        play.style.setProperty("--practice-bottom", `${Math.max(0, covered - top)}px`);
        play.toggleAttribute("data-short", height < 500);
        alignPracticeCard(top, height, covered);
    }

    function alignPracticeCard(top, height, covered) {
        const rect = exerciseEl.getBoundingClientRect();
        const tall = rect.height + 8 > height;
        play.toggleAttribute("data-tall", tall);
        const input = contentEl.contains(document.activeElement)
            ? document.activeElement
            : contentEl.querySelector(CLEARABLE_INPUT_SELECTOR);
        const target = tall && input ? input.getBoundingClientRect() : rect;
        const available = height - (tall ? formExercise.querySelector(".exercise-actions").offsetHeight : 0);
        const gap = Math.max(0, Math.min(covered > 80 ? 24 : 8, (available - target.height) / 2));
        // Move only the clipped edge into view. In a tall diagram without a
        // focused input, start at the prompt and leave the actions pinned.
        const above = target.top - top - gap;
        const below = target.bottom - top - available + gap;
        const delta = above < 0 || target.height > available ? above : Math.max(0, below);
        if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: "instant" });
    }
    // A child scrolling to inspect a diagram takes precedence over a pending fit.
    play.addEventListener("touchmove", () => clearTimeout(practiceTimer), { passive: true });
    window.visualViewport?.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("scroll", onViewportChange);
    new ResizeObserver(() => fitPractice()).observe(exerciseEl);
    // Tapping a field may open the keyboard: wait for it to settle. Focus
    // moving between fields under an open keyboard needs no wait.
    formExercise.addEventListener("focusin", (event) => {
        if (!event.target.matches(CLEARABLE_INPUT_SELECTOR)) return;
        const keyboardOpen = window.innerHeight - (window.visualViewport?.height ?? window.innerHeight) > 80;
        fitPractice({ waitForKeyboard: !keyboardOpen });
    });

    // The breadcrumb names each screen past setup. Its page crumb leaves a
    // session through the reset button, which asks first like that button.
    const SCREEN_CRUMBS = { play: "oefenen", result: "resultaat", print: "afdrukken" };
    function leaveScreen() {
        if (currentView === "play") play.querySelector(".exercise-meta .button-reset")?.click();
        else goToSetup();
    }

    function show(which) {
        // Only moving to or from one of these screens: on setup, the crumb
        // belongs to the exercise (flashcards names its deck editor there).
        if (SCREEN_CRUMBS[which] || SCREEN_CRUMBS[currentView]) {
            setScreenCrumb(SCREEN_CRUMBS[which] ?? null, leaveScreen);
        }
        currentView = which;
        play.toggleAttribute("data-practising", which === "play");
        setup.hidden = which !== "setup";
        play.hidden = which !== "play";
        result.hidden = which !== "result";
        if (printSection) printSection.hidden = which !== "print";
        if (which === "play") void screenWakeLock.start();
        else void screenWakeLock.stop();
        if (which !== "play") stopSessionTimer();
        if (which !== "play") cleanupCurrentQuestion();
        // Replay the page-in animation on whichever section just became
        // visible. The remove+reflow+re-add cycle restarts the CSS animation
        // so swapping setup ↔ play ↔ result always shows a fresh entrance.
        // Under reduced-motion the animation rule itself is absent, so the
        // class toggle is harmless. Skip the *initial* call: the setup page
        // is being set up by runExercise's bootstrap, no user-initiated
        // navigation has happened yet, and animating here makes axe/a11y
        // checks see the page mid-fade (with reduced effective contrast).
        // Keep the practice screen fully visible while the keyboard opens.
        const activeSection = { setup, result, print: printSection }[which];
        if (activeSection && _hasShownOnce) {
            activeSection.classList.remove("section-enter");
            void activeSection.offsetWidth;
            activeSection.classList.add("section-enter");
        }
        _hasShownOnce = true;
        const behavior = scrollBehavior();
        if (which === "play") play.scrollIntoView({ behavior: "instant", block: "start" });
        if (which === "result") result.scrollIntoView({ behavior });
        if (which === "print") {
            scalePrintPages();
            printSection?.scrollIntoView({ behavior });
        }
        if (which === "play") {
            setLeaveGuard(leaveGuardId, {
                beforeUnloadMessage: "Je oefening is nog niet klaar.",
                // Only activate once the student has answered at least one question —
                // there is nothing to lose before that point.
                isActive() {
                    return state.questions.length > 0;
                },
                getDialog() {
                    return {
                        title: "Oefening stoppen?",
                        message: "De voltooide oefeningen worden opgeslagen, de rest wordt weggelaten.",
                        buttons: [
                            {
                                value: "stay",
                                label: "Blijf hier",
                                className: "primary",
                                id: "leave-stay",
                                autofocus: true,
                            },
                            { value: "leave", label: "Stop oefening", id: "leave-leave" },
                        ],
                    };
                },
                async onChoice(choice) {
                    if (choice === "leave") await persistCurrentSessionForLeave();
                },
            });
        } else {
            clearLeaveGuard(leaveGuardId);
        }
    }

    // Back to the setup screen from a session, its result or an exercise's
    // own view, stepping back over their history entry.
    function goToSetup() {
        leavePageView();
        show("setup");
    }

    // The framework's screens by address. Other addresses (`#edit-…`) belong
    // to the exercise, on the setup screen.
    function viewForHash(hash) {
        return Object.keys(VIEW_HASHES).find((view) => VIEW_HASHES[view] === hash) ?? null;
    }

    // Back and Forward between screens. The leave guard has already asked
    // about unsaved progress before a Back out of a session gets here.
    function followHistory() {
        if (isOwnHistoryStep()) return;
        const view = viewForHash(location.hash) ?? (location.hash ? null : "setup");
        if (!view || view === currentView) return;
        if (view === "setup") {
            if (currentView === "play") spec.onBeforeReset?.();
            show("setup");
            return;
        }
        if (view === "result" && state.cycles.length > 0) {
            show("result");
            return;
        }
        if (view === "print" && state.printDeck) {
            show("print");
            return;
        }
        // A session that ended cannot be resumed by going Forward to it.
        history.back();
    }

    // --- setup ---

    function loadSavedConfig() {
        try {
            const raw = JSON.parse(localStorage.getItem(`homework:${spec.id}`) || "null");
            // Reject anything that isn't a plain object — a hand-edited
            // (or corrupted) localStorage entry would otherwise crash the
            // exercise's loadConfig on `saved.someField` access.
            const saved = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
            if (saved && spec.loadConfig) spec.loadConfig(formSetup, saved);
            if (saved) {
                kindWeights.load(saved.kindWeights);
                const tm = formSetup?.elements?.["time-mode"];
                if (tm && typeof saved.timeMode === "boolean") tm.checked = saved.timeMode;
                const dOn = formSetup?.elements?.["deadline-on"];
                if (dOn && typeof saved.deadlineOn === "boolean") dOn.checked = saved.deadlineOn;
                const ds = formSetup?.elements?.["deadline-seconds"];
                if (ds && typeof saved.deadlineSeconds === "number" && saved.deadlineSeconds > 0) {
                    ds.value = String(saved.deadlineSeconds);
                }
            }
        } catch {}
        // Sync visibility of both nested toggles to whatever was restored,
        // and the weight selector to the kinds the exercise just checked.
        syncTimeModeFields();
        kindWeights.sync();
    }

    // The time-mode block has two layers of disclosure:
    //   1. "time-mode" checkbox reveals the deadline-on checkbox
    //   2. "deadline-on" checkbox reveals the deadline-seconds input
    function syncTimeModeFields() {
        const tm = formSetup?.elements?.["time-mode"];
        const dOn = formSetup?.elements?.["deadline-on"];
        const section = document.getElementById("deadline-section");
        const field = document.getElementById("deadline-field");
        const timeOn = !!tm?.checked;
        if (section) section.hidden = !timeOn;
        if (!timeOn && dOn) dOn.checked = false;
        if (field) field.hidden = !(timeOn && dOn?.checked);
    }
    formSetup?.elements?.["time-mode"]?.addEventListener("change", syncTimeModeFields);
    formSetup?.elements?.["deadline-on"]?.addEventListener("change", syncTimeModeFields);

    // Augment whatever the exercise's readConfig returns with the shared
    // time-mode fields (read here, not in every exercise).
    function readConfigWithTimeMode(form) {
        const cfg = spec.readConfig(form);
        const tm = form.elements?.["time-mode"];
        const dOn = form.elements?.["deadline-on"];
        const ds = form.elements?.["deadline-seconds"];
        cfg.timeMode = !!tm?.checked;
        cfg.deadlineOn = !!(cfg.timeMode && dOn?.checked);
        // Use parseStrictInt so "1e5" or " 30 " can't sneak past validation.
        // If parsing fails, treat as 0 (deadline off) rather than NaN.
        cfg.deadlineSeconds = cfg.deadlineOn && ds?.value ? (parseStrictInt(ds.value) ?? 0) : 0;
        if (kindWeights.enabled) cfg.kindWeights = kindWeights.read();
        return cfg;
    }

    function persistConfig(cfg) {
        try {
            localStorage.setItem(`homework:${spec.id}`, JSON.stringify(cfg));
        } catch {}
    }

    function setError(msg) {
        if (!errorEl) return;
        errorEl.textContent = msg || "";
        errorEl.hidden = !msg;
    }

    // --- play ---

    function startSession(questions, config, mode) {
        const deck = spec.prepareDeck ? spec.prepareDeck(questions, mode) : questions;
        if (spec.prepareQuestion) {
            deck.forEach((question) => {
                spec.prepareQuestion(question);
            });
        }
        state.config = config;
        state.deck = deck;
        state.questions = [];
        state.currentIndex = -1;
        state.startedAt = Date.now();
        state.sessionId = uuid();
        state.mode = mode || "normal";
        // A "normal" session starts a fresh run; a "mistakes" session is a
        // continuation of the current run, so cycles accumulate.
        if (state.mode !== "mistakes") state.cycles = [];
        // From setup a session is a new screen; a retry from the result takes
        // the result's place, so one run is one step back.
        if (currentView === "setup") pushPageView(VIEW_HASHES.play);
        else replacePageView(VIEW_HASHES.play);
        show("play");
        startSessionTimer();
        nextQuestion();
    }

    function prepareQuestionInputs() {
        // Label any unlabeled answer inputs so screen readers know their purpose.
        contentEl.querySelectorAll("input:not([aria-label]):not([aria-labelledby])").forEach((input) => {
            input.setAttribute("aria-label", "jouw antwoord");
        });
        // Suppress browser autofill suggestions for every answer input — the
        // outer <form autocomplete="off"> already requests this, but Chrome
        // sometimes ignores form-level off for inputs it considers
        // address/credential-shaped. Setting it per input is reliable.
        contentEl.querySelectorAll("input:not([autocomplete])").forEach((input) => {
            input.setAttribute("autocomplete", "off");
        });
        // Phone keyboards would otherwise capitalise the first letter, "fix"
        // spelling and add or drop accents on the child's behalf — so the app
        // would grade the keyboard's answer, not the child's.
        contentEl.querySelectorAll("input:not([autocapitalize])").forEach((input) => {
            input.setAttribute("autocapitalize", "off");
            input.setAttribute("autocorrect", "off");
            input.setAttribute("spellcheck", "false");
        });
        // Label the on-screen return key "go" so children see it submits.
        // iPads have no digits-only keypad (`inputmode="numeric"` opens the
        // full keyboard's 123 layer), so the plain Return key is easy to miss.
        contentEl.querySelectorAll("input:not([enterkeyhint])").forEach((input) => {
            input.setAttribute("enterkeyhint", "go");
        });
        // Focus synchronously while the tap or Return that submitted is still active.
        const firstInput = contentEl.querySelector("input, [tabindex]");
        if (firstInput && typeof firstInput.focus === "function") firstInput.focus({ preventScroll: true });
        fitPractice();
    }

    function nextQuestion() {
        cleanupCurrentQuestion();
        state.currentIndex += 1;
        if (state.currentIndex >= state.deck.length) {
            finish();
            return;
        }
        state.currentQuestion = state.deck[state.currentIndex];
        state.currentAttempts = 0;
        state.currentGiven = null;
        state.currentGivens = [];
        state.questionStartedAt = Date.now();
        feedbackEl.textContent = "";
        feedbackEl.classList.remove("is-bad");
        resetSkipForQuestion(state.currentQuestion);

        // Clean up any lock/animation state left over from a previous question.
        contentEl.classList.remove("locked", "is-wrong", "review-enter");
        const checkBtn = document.getElementById("button-check");
        if (checkBtn) checkBtn.hidden = false;
        document.getElementById("button-next")?.remove();

        titleEl.textContent = `oefening ${state.currentIndex + 1} van ${state.deck.length}`;

        contentEl.innerHTML = "";
        setQuestionController(
            spec.renderQuestion(state.currentQuestion, contentEl, {
                kind: "play",
            }),
        );
        prepareQuestionInputs();

        // Make sure the floating "wis" chip exists in the exercise card and
        // is in the right (dormant) state for this fresh question.
        ensureClearChip();
        syncClearChips();

        startDeadline();
        updateClock();
    }

    function recordOutcome(correct, given, skipped, opts = {}) {
        state.questions.push({
            question: state.currentQuestion,
            attempts: state.currentAttempts,
            skipped: !!skipped,
            timedOut: !!opts.timedOut,
            elapsedMs: Date.now() - state.questionStartedAt,
            given,
            givens: state.currentGivens.slice(),
            correct,
            exact: opts.exact !== false,
            practiceAgain: !!opts.practiceAgain,
            label: spec.describe ? spec.describe(state.currentQuestion) : null,
        });
        spec.annotateOutcome?.(state.questions.at(-1));
        // Arm the browser-back sentinel the moment the first answer is recorded
        // so the popstate guard works for the rest of the session.
        if (state.questions.length === 1) refreshLeaveGuards();
    }

    function showAdvanceButton() {
        const actions = formExercise.querySelector(".exercise-actions");
        if (!actions || document.getElementById("button-next")) return;
        const next = document.createElement("button");
        next.type = "button";
        next.className = "default-button primary btn-lift";
        next.id = "button-next";
        next.innerHTML = `volgende ${icon("i-chevron-right")}`;
        next.addEventListener("click", (e) => {
            e.preventDefault();
            nextQuestion();
        });
        actions.appendChild(next);
        next.focus();
    }

    function showReviewState({ given, correct, feedback, bad = false }) {
        clearTimeout(state.deadlineTimerHandle);
        state.deadlineTimerHandle = null;
        cleanupCurrentQuestion();

        contentEl.innerHTML = "";
        spec.renderQuestion(state.currentQuestion, contentEl, {
            kind: "review",
            given,
            correct,
        });
        contentEl.classList.add("locked");
        void contentEl.offsetWidth;
        contentEl.classList.add("review-enter");
        feedbackEl.textContent = feedback || "Bekijk het juiste antwoord.";
        feedbackEl.classList.toggle("is-bad", bad);

        const checkBtn = document.getElementById("button-check");
        if (checkBtn) checkBtn.hidden = true;
        hideSkip();
        // Review state: lock the chip into its dormant (invisible) state.
        syncClearChips();
        showAdvanceButton();
        updateClock();
    }

    function normalizeAnswerEvaluation(q, given) {
        const result = spec.evaluateAnswer ? spec.evaluateAnswer(q, given) : spec.isCorrect(q, given);
        if (typeof result === "boolean") return { correct: result };
        return result && typeof result === "object" ? result : { correct: false };
    }

    function onDeadlineExpired() {
        // Don't auto-advance — the kid should see the question they ran out
        // of time on, in a clearly-locked state. They tap "volgende" to move
        // on. The deadline timer is cleared so the live countdown stops
        // ticking before we touch any state.
        clearTimeout(state.deadlineTimerHandle);
        state.deadlineTimerHandle = null;

        // Did the child already fill in / select the right answer before the
        // timer expired? If so, give full credit — they knew it, the clock
        // just beat them to the submit button. `partialCorrect` answers
        // (multi-blank cards where only some parts matched) fall through to
        // the regular timeout path; the card was not actually finished.
        let pendingGiven = null;
        try {
            if (typeof state.getAnswer === "function") pendingGiven = state.getAnswer();
        } catch (_err) {}
        if (pendingGiven !== null && pendingGiven !== undefined && pendingGiven !== "") {
            const evaluation = normalizeAnswerEvaluation(state.currentQuestion, pendingGiven);
            if (evaluation.correct && !evaluation.partialCorrect) {
                state.currentGivens.push(pendingGiven);
                cleanupCurrentQuestion();
                // Streak measures answering cleanly within the deadline, so
                // a timeout — even with the right answer — still resets it.
                recordOutcome(true, pendingGiven, false, { ...evaluation, timedOut: true });
                showReviewState({
                    given: pendingGiven,
                    correct: true,
                    feedback: "tijd op, maar je had het juiste antwoord al ingevuld.",
                });
                return;
            }
        }

        recordOutcome(false, state.currentGiven, true, { timedOut: true });
        cleanupCurrentQuestion();
        showReviewState({
            given: state.currentGiven,
            correct: false,
            feedback: "te traag",
            bad: true,
        });
    }

    function onWrongAttempt(given, feedback, feedbackHtml) {
        state.currentAttempts += 1;
        state.currentGiven = given;

        // Once the attempt cap is reached, stop accepting guesses and show the
        // correct answer so the child learns rather than keeps guessing blindly.
        const maxAttempts = spec.maxAttempts ?? 3;
        if (maxAttempts > 0 && state.currentAttempts >= maxAttempts) {
            recordOutcome(false, given, false);
            showReviewState({ given, correct: false });
            return;
        }

        // Keep the assignment live so whichever phrasing or translation the
        // child opened stays visible across attempts.
        feedbackEl.querySelector(":scope > .exercise-retry-hint")?.remove();
        const hint = document.createElement(feedbackEl.textContent.trim() ? "small" : "span");
        hint.className = "exercise-retry-hint";
        hint.textContent = feedback || "probeer het nog eens.";
        // The owl's "try again" pose: the same every time, so it reads as a
        // companion, not a lottery (guidelines/design.md).
        hint.insertAdjacentHTML("afterbegin", companion("try"));
        if (feedbackHtml) hint.insertAdjacentHTML("beforeend", feedbackHtml);
        feedbackEl.append(hint);
        // Remove then re-add so the animation re-fires on repeated wrong answers.
        feedbackEl.classList.remove("is-bad");
        contentEl.classList.remove("is-wrong");
        void contentEl.offsetWidth; // one forced reflow re-arms both animations
        feedbackEl.classList.add("is-bad");
        contentEl.classList.add("is-wrong");
        showFullSkip();
    }

    // Brief green glow on the exercise card: the same for every correct
    // answer. It confirms, it does not reward, so it never grows with a
    // streak (guidelines/design.md, "No extrinsic rewards").
    function flashCorrect() {
        if (!exerciseEl) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        exerciseEl.classList.remove("is-correct");
        void exerciseEl.offsetWidth;
        exerciseEl.classList.add("is-correct");
        setTimeout(() => {
            exerciseEl.classList.remove("is-correct");
        }, 450);
    }

    function onCorrect(given, opts = {}) {
        recordOutcome(true, given, false, opts);
        if (opts.showReview) {
            showReviewState({
                given,
                correct: true,
                feedback: opts.feedback,
            });
            return;
        }
        flashCorrect();
        nextQuestion();
    }

    function onSkip() {
        recordOutcome(false, state.currentGiven, true);
        const skipEval = spec.evaluateSkip ? spec.evaluateSkip(state.currentQuestion) : null;
        // Fill-in "stop oefening": batch-record all remaining blanks of this card
        // as skipped, then advance to the next question (which cascades to finish
        // when none remain). No review screen — the child chose to end the session.
        if (skipEval?.skipRemainingFillIn) {
            const anchor = state.currentQuestion.blankIndices;
            while (state.currentIndex + 1 < state.deck.length) {
                const next = state.deck[state.currentIndex + 1];
                if (next.kind !== "fill-in" || next.blankIndices !== anchor) break;
                state.currentIndex++;
                state.questions.push({
                    question: next,
                    attempts: 0,
                    skipped: true,
                    timedOut: false,
                    elapsedMs: 0,
                    given: null,
                    correct: false,
                    exact: false,
                    practiceAgain: false,
                    label: spec.describe ? spec.describe(next) : null,
                });
            }
            nextQuestion();
            return;
        }
        // For all other question kinds (two-sided, multi-part, etc.): show the
        // correct answer so the child learns what they missed.
        showReviewState({ given: state.currentGiven, correct: false, feedback: skipEval?.feedback });
    }

    function finishPartial() {
        finish();
    }

    function buildCurrentSession() {
        const total = state.questions.length;
        if (total === 0) return null;
        const correct = state.questions.filter((q) => q.correct).length;
        const finishedAt = Date.now();
        return {
            id: state.sessionId,
            exerciseId: spec.id,
            exerciseLabel: spec.label,
            mode: state.mode,
            config: state.config,
            startedAt: state.startedAt,
            finishedAt,
            total,
            correct,
            questions: state.questions,
            timeMode: !!state.config?.timeMode,
            durationMs: finishedAt - state.startedAt,
        };
    }

    // Persist the current run when the student abandons via home/back
    // navigation. Without this, choosing "Stop oefening" on the leave-guard
    // dialog drops the answered questions on the floor — they never reach
    // IndexedDB, so the history block is empty when the student returns.
    async function persistCurrentSessionForLeave() {
        const session = buildCurrentSession();
        if (!session) return;
        await saveSession(session);
        await setupHistoryView(spec);
    }

    function finish() {
        stopSessionTimer();
        const session = buildCurrentSession();
        if (!session) {
            goToSetup();
            return;
        }
        state.cycles.push(session);
        saveSession(session).then(() => {
            // Re-evaluate the parent history block (mistakes/clear buttons,
            // session list) so it's accurate when the user goes back to setup.
            setupHistoryView(spec);
        });
        renderResult(session);
        // The result replaces the finished session in history: Back from it
        // returns to setup, not into a session that is over.
        replacePageView(VIEW_HASHES.result);
        show("result");
        document.dispatchEvent(
            new CustomEvent("homework:session-finished", {
                detail: {
                    exerciseId: session.exerciseId,
                    correct: session.correct,
                    total: session.total,
                    mode: session.mode,
                },
            }),
        );
    }

    function renderResult(session) {
        const score = session.correct;
        const total = session.total;
        const cycleNum = state.cycles.length;
        const isMultiCycle = cycleNum > 1;

        // The same calm headline for every score: the round is done, the
        // list below shows what is worth another try. The companion marks
        // the moment, not the result (guidelines/design.md).
        const headline = `<div class="result-headline">${companion("done")}<h2>${
            isMultiCycle ? `ronde ${cycleNum} afgerond` : "klaar"
        }</h2></div>`;

        const outcomesSection = isMultiCycle
            ? renderResultCycles(state.cycles, spec.renderOutcomeDetail)
            : renderResultOutcomes(session, spec.renderOutcomeDetail);

        const reviewable = session.questions.some(isPracticeMistake);

        const sessionTime =
            session.timeMode && session.durationMs
                ? ` <small class="muted">in ${formatMillis(session.durationMs)}</small>`
                : "";
        const html = `
            ${headline}
            <h3>${score} / ${total}${isMultiCycle ? ` <small class="muted">deze ronde</small>` : ""}${sessionTime}</h3>
            <div class="result-actions">
                ${reviewable ? `<button type="button" class="default-button primary btn-lift" id="review-button-repeat">oefen fouten opnieuw</button>` : ""}
                <button type="button" class="default-button button-reset btn-lift">nieuwe oefening</button>
            </div>
            ${outcomesSection}
        `;
        resultEl.innerHTML = html;
        state.resultSession = session;

        // hook up the freshly-rendered "nieuwe oefening" — the global
        // .button-reset listener was wired before this button existed.
        resultEl.querySelectorAll(".button-reset").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                goToSetup();
            });
        });

        if (!reviewable) return;

        const repeatBtn = document.getElementById("review-button-repeat");
        repeatBtn?.addEventListener("click", () => {
            const deck = shuffle(session.questions.filter(isPracticeMistake).map((q) => q.question));
            startSession(deck, state.config, "mistakes");
        });
    }

    // --- form wiring ---

    // Read, validate and save the setup form, then build a deck from it.
    // Shared by "start" and "afdrukken"; null (with the error shown) when the
    // settings don't add up.
    function configuredDeck() {
        setError(null);
        let cfg;
        try {
            cfg = readConfigWithTimeMode(formSetup);
        } catch (err) {
            setError(String(err.message || err));
            return null;
        }
        if (spec.validateConfig) {
            const err = spec.validateConfig(cfg);
            if (err) {
                setError(err);
                return null;
            }
        }
        persistConfig(cfg);
        const deck = spec.buildDeck(cfg);
        if (!deck || deck.length === 0) {
            setError("Geen oefeningen gegenereerd, controleer je instellingen.");
            return null;
        }
        return { deck, cfg };
    }

    formSetup?.addEventListener("submit", (e) => {
        e.preventDefault();
        const built = configuredDeck();
        if (built) startSession(built.deck, built.cfg, "normal");
    });

    // --- print ---
    //
    // The worksheet is laid out as real A4 pages (210 × 297 mm boxes) rather
    // than one long flow: the print stylesheet then sets `@page { margin: 0 }`
    // — which is what makes browsers drop their own URL/date headers and
    // footers — and every page carries our footer at its foot. Items are
    // measured once in a page and dealt out over the pages row by row, so no
    // exercise is ever cut by a page edge. On screen the pages are scaled
    // down (`zoom`) to fit; in print they are their true size.

    const printButton = document.getElementById("button-print");
    const printModesEl = document.getElementById("print-modes");
    const printHintEl = printSection?.querySelector(".print-hint");
    const printHintDefault = printHintEl?.textContent ?? "";
    // Read per use: an exercise id can follow its selection (flashcards: one
    // id per deck), so the choice is remembered per deck.
    const printModeKey = () => `homework:print-mode:${spec.id}`;
    if (printButton && spec.renderPrint) printButton.hidden = false;

    function printTitle(cfg) {
        return spec.printTitle?.(cfg) || printSection?.dataset.label || spec.label;
    }

    // Exercises may offer more than one paper version (flashcards: a test or
    // cards to cut out). The first is the default; the choice is remembered.
    function printModes(cfg) {
        const modes = spec.printModes?.(cfg) ?? [];
        return modes.length > 1 ? modes : [];
    }

    function currentPrintMode(modes) {
        if (modes.length === 0) return null;
        let saved = null;
        try {
            saved = localStorage.getItem(printModeKey());
        } catch {}
        return modes.some((mode) => mode.value === saved) ? saved : modes[0].value;
    }

    function renderPrintModes(modes, active) {
        if (!printModesEl) return;
        printModesEl.hidden = modes.length === 0;
        printModesEl.innerHTML = modes
            .map(
                (mode) =>
                    `<label class="print-mode"><input type="radio" name="print-mode" value="${escapeHtml(mode.value)}"${
                        mode.value === active ? " checked" : ""
                    }> ${escapeHtml(mode.label)}</label>`,
            )
            .join("");
        const hint = modes.find((mode) => mode.value === active)?.hint;
        if (printHintEl) printHintEl.textContent = hint || printHintDefault;
    }

    const PRINT_FOOTER = `<footer class="print-footer">
        Gegenereerd met <a href="https://elementary.training">elementary.training</a>,
        een open source educatieve tool van <a href="https://plabayo.tech">plabayo.tech</a>.
    </footer>`;

    function printPage(className = "") {
        // A div, not a section: the site's `section + section` spacing would
        // push every page after the first off its sheet.
        const page = document.createElement("div");
        page.className = `print-page ${className}`.trim();
        page.innerHTML = `<div class="print-page-body"></div>${PRINT_FOOTER}`;
        return page;
    }

    function renderPrintSheet() {
        const { deck, cfg } = state.printDeck;
        const modes = printModes(cfg);
        const mode = currentPrintMode(modes);
        renderPrintModes(modes, mode);
        printSheet.dataset.printMode = mode ?? "";
        printSheet.style.setProperty("--print-zoom", "1");
        printSheet.innerHTML = '<div class="print-pages"></div>';
        const pages = printSheet.querySelector(".print-pages");

        // An exercise can lay out whole pages itself (cut-out cards, whose
        // fronts and backs must land on exactly the same spot).
        const custom = spec.printPages?.(mode, cfg);
        const reshuffle = document.getElementById("print-reshuffle");
        if (reshuffle) reshuffle.hidden = !!custom;
        if (custom) {
            for (const { html, className } of custom) {
                const page = printPage(className);
                page.querySelector(".print-page-body").innerHTML = html;
                pages.append(page);
            }
            scalePrintPages();
            return;
        }

        const title = printTitle(cfg);
        // The exercise's pictogram, drawn from the page's sprite.
        const pictogram = printSection?.dataset.icon ? icon(printSection.dataset.icon) : "";
        const first = printPage();
        first.querySelector(".print-page-body").innerHTML = `
            <header class="print-head">
                <div class="print-heading"><h2 class="print-title">${pictogram}${escapeHtml(title)}</h2>${spec.printLegend?.(deck) || ""}</div>
                <div class="print-fields">
                    <span class="print-field">naam <span class="print-line"></span></span>
                    <span class="print-field">datum <span class="print-line print-line-short"></span></span>
                    <span class="print-field">score <span class="print-line print-line-score"></span> / <span class="print-total"></span></span>
                </div>
            </header>
            <ol class="print-items"></ol>`;
        pages.append(first);
        const items = first.querySelector(".print-items");
        let number = 0;
        const newItem = () => {
            const item = document.createElement("li");
            item.className = "print-item";
            const head = document.createElement("div");
            head.className = "print-item-head";
            const body = document.createElement("div");
            body.className = "print-body";
            item.append(head, body);
            items.append(item);
            return { item, head, body };
        };
        deck.forEach((q, index) => {
            const { item, head, body } = newItem();
            const printed = spec.renderPrint(q, body, { index, deck, mode });
            if (printed === false) {
                item.remove();
                return;
            }
            // No item numbers: next to sums they read as one more number.
            number += printed?.count ?? 1;
            if (printed?.prompt) {
                const prompt = document.createElement("p");
                prompt.className = "print-prompt";
                prompt.textContent = printed.prompt;
                if (printed.lang) prompt.lang = printed.lang;
                head.append(prompt);
            }
            makePrintable(body);
        });
        first.querySelector(".print-total").textContent = String(number);
        fitPrintColumns(items);
        paginatePrintItems(first, items);
        scalePrintPages();
    }

    // Rows that must stay on one line ("¼ = □ %") decide how narrow a cell may
    // get: measure the widest one and let the grid fall back to fewer columns
    // rather than wrap it. Content width comes from a Range, so a row that
    // stretches to its cell still counts for what it holds.
    function fitPrintColumns(items) {
        const range = document.createRange();
        let widest = 0;
        for (const el of items.querySelectorAll(".print-body *:not(svg *)")) {
            let width = 0;
            if (el.tagName === "TABLE") {
                width = el.offsetWidth;
            } else {
                const style = getComputedStyle(el);
                if (!style.display.endsWith("flex") || style.flexDirection !== "row" || style.flexWrap !== "nowrap") {
                    continue;
                }
                range.selectNodeContents(el);
                width = range.getBoundingClientRect().width;
            }
            widest = Math.max(widest, width);
        }
        items.style.setProperty("--print-fit", `${Math.ceil(widest)}px`);
    }

    // Deal the items of the first page out over as many pages as they need,
    // a whole grid row at a time. Every page grid gets the same column width,
    // so rows keep the height they were measured at.
    function paginatePrintItems(first, items) {
        // Offsets are relative to the page (the positioned ancestor).
        const body = first.querySelector(".print-page-body");
        const bodyHeight = body.clientHeight;
        // Under the sheet's heading the first page has less room; later rows
        // can always move to a fresh page.
        const firstRoom = bodyHeight - (items.offsetTop - body.offsetTop);
        splitTallItems(items, bodyHeight, firstRoom);
        // A `dense` grid may place an item before ones that precede it in the
        // markup: put the markup in the order the grid shows (the layout stays
        // the same), so rows can be read off one after another.
        const shown = [...items.children].sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft);
        items.append(...shown);
        const rows = [];
        for (const item of items.children) {
            const top = item.offsetTop;
            const row = rows.at(-1);
            if (row && row.top === top) {
                row.items.push(item);
                row.bottom = Math.max(row.bottom, top + item.offsetHeight);
            } else {
                rows.push({ top, bottom: top + item.offsetHeight, items: [item] });
            }
        }
        let room = firstRoom;
        let pageTop = rows[0]?.top ?? 0;
        let list = items;
        let page = first;
        for (const row of rows) {
            if (row.bottom - pageTop > room && row.top > pageTop) {
                page = printPage();
                list = document.createElement("ol");
                list.className = "print-items";
                list.style.setProperty("--print-fit", items.style.getPropertyValue("--print-fit"));
                page.querySelector(".print-page-body").append(list);
                first.parentElement.append(page);
                room = bodyHeight;
                pageTop = row.top;
            }
            if (list !== items) list.append(...row.items);
        }
    }

    // An item taller than a page can't move to the next page whole: a list
    // in it marked `data-print-split` continues in items of its own, cut at
    // the row that no longer fits (by rendered height, so long rows count
    // for what they take), its numbering running on.
    function splitTallItems(items, limit, firstRoom) {
        const firstTop = items.firstElementChild?.offsetTop;
        for (let item = items.firstElementChild; item; item = item.nextElementSibling) {
            const list = item.querySelector("[data-print-split]");
            const room = item.offsetTop === firstTop ? firstRoom : limit;
            if (!list || item.offsetHeight <= room) continue;
            const rest = list.cloneNode(false);
            while (item.offsetHeight > room && list.children.length > 1) rest.prepend(list.lastElementChild);
            if (rest.children.length === 0) continue;
            if (list.tagName === "OL") rest.start = list.start + list.children.length;
            const next = document.createElement("li");
            next.className = "print-item";
            next.innerHTML = '<div class="print-item-head"></div><div class="print-body"></div>';
            next.querySelector(".print-body").append(rest);
            item.after(next);
        }
    }

    // On screen, shrink the A4 pages to the width there is; print resets it.
    function scalePrintPages() {
        const page = printSheet?.querySelector(".print-page");
        if (!page || printSection.hidden) return;
        printSheet.style.setProperty("--print-zoom", "1");
        const zoom = Math.min(1, printSheet.clientWidth / page.offsetWidth);
        printSheet.style.setProperty("--print-zoom", String(Math.floor(zoom * 1000) / 1000));
    }

    function openPrintView() {
        const built = configuredDeck();
        if (!built) return;
        preparePrintDeck(built);
        pushPageView(VIEW_HASHES.print);
        // Laying out the pages needs the view on screen.
        show("print");
        renderPrintSheet();
    }

    function preparePrintDeck({ deck, cfg }) {
        const prepared = spec.prepareDeck ? spec.prepareDeck(deck, "print") : deck;
        if (spec.prepareQuestion) {
            for (const q of prepared) spec.prepareQuestion(q);
        }
        state.printDeck = { deck: prepared, cfg };
    }

    printButton?.addEventListener("click", openPrintView);
    document.getElementById("print-now")?.addEventListener("click", () => window.print());
    document.getElementById("print-reshuffle")?.addEventListener("click", () => {
        if (!state.printDeck) return;
        const deck = spec.buildDeck(state.printDeck.cfg);
        if (!deck?.length) return;
        preparePrintDeck({ deck, cfg: state.printDeck.cfg });
        renderPrintSheet();
    });
    printModesEl?.addEventListener("change", (e) => {
        if (e.target.name !== "print-mode" || !state.printDeck) return;
        try {
            localStorage.setItem(printModeKey(), e.target.value);
        } catch {}
        renderPrintSheet();
    });
    window.addEventListener("resize", () => {
        if (currentView === "print") scalePrintPages();
    });
    // Name the saved PDF after the sheet rather than the web page.
    let titleBeforePrint = null;
    window.addEventListener("beforeprint", () => {
        if (currentView !== "print" || !state.printDeck) return;
        titleBeforePrint = document.title;
        document.title = `${printTitle(state.printDeck.cfg)} — oefenblad`;
    });
    window.addEventListener("afterprint", () => {
        if (titleBeforePrint === null) return;
        document.title = titleBeforePrint;
        titleBeforePrint = null;
    });

    formExercise?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!state.getAnswer) return;
        const given = state.getAnswer();
        if (given === null || given === undefined || given === "") return;
        const evaluation = normalizeAnswerEvaluation(state.currentQuestion, given);
        state.currentGivens.push(given);
        if (evaluation.partialCorrect) {
            // A part matched but the card is not done yet.  Re-render the same
            // question in place (its state was mutated by evaluateAnswer) so the
            // user sees the newly matched parts without advancing the queue.
            contentEl.classList.remove("is-wrong");
            feedbackEl.textContent = " ";
            feedbackEl.classList.remove("is-bad");
            contentEl.innerHTML = "";
            setQuestionController(spec.renderQuestion(state.currentQuestion, contentEl, { kind: "play" }));
            // The child is clearly engaged, so skipping the remaining parts
            // is a plain one-press action from here on.
            showFullSkip();
            prepareQuestionInputs();
            ensureClearChip();
            syncClearChips();
            return;
        }
        if (evaluation.correct) {
            onCorrect(given, evaluation);
        } else {
            onWrongAttempt(given, evaluation.feedback, evaluation.feedbackHtml);
        }
    });

    // Keep every inline clear chip's visibility in sync with its input's value.
    // One delegated listener covers whichever inputs the active question
    // rendered — no per-question wiring required.
    contentEl?.addEventListener("input", syncClearChips);
    // Typing means the child is having a go after all: stand the armed
    // "toon antwoord?" back down so a later tap starts from scratch.
    contentEl?.addEventListener("input", disarmSkip);

    // skip is type=reset; intercept to log + advance
    skipBtn?.addEventListener("click", (e) => {
        e.preventDefault();
        if (skipBtn.dataset.skipState === "quiet") {
            armSkip(e.detail === 0 ? SKIP_ARM_KEYBOARD_MS : SKIP_ARM_MS);
            return;
        }
        const confirmSpec = spec.skipConfirmDialog ? spec.skipConfirmDialog(state.currentQuestion) : null;
        if (confirmSpec) {
            void showLeaveGuardDialog(confirmSpec).then((choice) => {
                if (choice === "stop") onSkip();
            });
            return;
        }
        onSkip();
    });

    document.querySelectorAll(".button-reset").forEach((btn) => {
        btn.addEventListener("click", (e) => {
            e.preventDefault();
            // Only a running session asks first: the play section can also
            // host an exercise's own view (flashcards' card viewer), which
            // has nothing to lose.
            if (currentView === "play" && state.questions.length > 0) {
                void showLeaveGuardDialog({
                    title: "Oefening stoppen?",
                    message: "De voltooide oefeningen worden opgeslagen, de rest wordt weggelaten.",
                    buttons: [
                        {
                            value: "stay",
                            label: "Blijf hier",
                            className: "primary",
                            id: "stop-stay",
                            autofocus: true,
                        },
                        { value: "stop", label: "Stop oefening", id: "stop-confirm" },
                    ],
                }).then((choice) => {
                    if (choice === "stop") finishPartial();
                });
            } else {
                spec.onBeforeReset?.();
                goToSetup();
            }
        });
    });

    // "practice mistakes" button exposed by mountHistory
    document.addEventListener("homework:practice-mistakes", async () => {
        const mistakes = await recentMistakes(spec.id, 30);
        if (mistakes.length === 0) {
            const sessions = await listSessions(spec.id, 1);
            if (sessions.length === 0) {
                setError(
                    "Nog niets om te herhalen. Maak eerst een oefening. Daarna zie je hier de moeilijke vragen terug.",
                );
            } else {
                setError("Alle recente oefeningen zijn juist gemaakt: er zijn geen fouten om te herhalen.");
            }
            return;
        }
        const picked = await pickMistakes(spec, mistakes);
        if (!picked || picked.length === 0) return;
        const cfg = readConfigWithTimeMode(formSetup);
        startSession(shuffle(picked.slice()), cfg, "mistakes");
    });

    // Update every round's list without replacing disclosures or toggles:
    // open rounds stay open and the focused control keeps focus.
    document.addEventListener("homework:show-all-changed", () => {
        for (const section of resultEl?.querySelectorAll(".result-detail") || []) {
            const cycle = section.closest(".result-cycle");
            const session = cycle ? state.cycles[Number(cycle.dataset.cycleIndex)] : state.resultSession;
            if (!session) continue;
            section.querySelector(".section-title").textContent = resultOutcomesTitle();
            section.querySelector(".result-detail-body").innerHTML = resultOutcomesHtml(
                session,
                spec.renderOutcomeDetail,
            );
        }
    });

    loadSavedConfig();
    // A touch submit uses the native click and validation path. Keep the
    // current input focused through pointerdown so iOS can hand the keyboard
    // directly to the next input during the same user gesture.
    formExercise.addEventListener("pointerdown", (event) => {
        if (
            event.pointerType === "touch" &&
            event.target.closest('button[type="submit"]') &&
            contentEl.contains(document.activeElement)
        ) {
            event.preventDefault();
        }
    });
    // A reload cannot bring a session back: drop its address and start at setup.
    if (viewForHash(location.hash)) history.replaceState(null, "", location.pathname + location.search);
    show("setup");
    window.addEventListener("popstate", followHistory);
    setupHistoryView(spec);
    // Allow exercise scripts to trigger a history refresh when the deck/variant changes.
    document.addEventListener("homework:refresh-history", () => setupHistoryView(spec));
}

// ---------- parent history view ----------

async function setupHistoryView(spec) {
    const root = document.getElementById("history");
    if (!root) return;
    if (!root.dataset.exerciseId) return;

    let list = root.querySelector(".history-list");
    if (!list) {
        list = document.createElement("div");
        list.className = "history-list";
        root.querySelector(".history-content").appendChild(list);
    }

    // Default count of individual session cards shown on first render.
    // Clicking "toon meer" reveals 3 more per click, capped at the
    // partition's `individual` length (≤ RECENT_DETAIL_MAX).
    const RECENT_INITIAL = 3;
    const RECENT_STEP = 3;
    let recentShown = RECENT_INITIAL;

    async function refresh() {
        const exerciseId = root.dataset.exerciseId;
        if (!exerciseId) return;
        // Fetch up to the retention cap so the partition + weekly aggregation
        // sees everything available; cheap (~600KB worst case).
        const sessions = await listSessions(exerciseId, SESSION_RETENTION_CAP);
        spec?.onHistoryLoaded?.(sessions);
        const totalSessions = await countSessions(exerciseId);
        const mistakes = await recentMistakes(exerciseId, 1);

        const practiceBtn = root.querySelector("[data-action='practice-mistakes']");
        const clearBtn = root.querySelector("[data-action='clear-history']");
        if (practiceBtn) practiceBtn.disabled = mistakes.length === 0;
        if (clearBtn) clearBtn.disabled = sessions.length === 0;

        if (sessions.length === 0) {
            list.innerHTML = '<p class="history-empty">Nog geen oefeningen gemaakt.</p>';
            return;
        }

        const { individual, aggregated } = partitionForHistoryView(sessions);
        const visibleRecent = individual.slice(0, recentShown);
        const hiddenRecent = Math.max(0, individual.length - visibleRecent.length);
        const buckets = weeklyBuckets(aggregated);

        // Summary line: aggregate stats across ALL stored sessions (not
        // just rendered) so the parent gets a true "are we improving" feel.
        const totalQuestions = sessions.reduce((acc, s) => acc + (s.total || 0), 0);
        const totalCorrect = sessions.reduce((acc, s) => acc + (s.correct || 0), 0);
        const avgPct = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : null;
        const summaryParts = [`${totalSessions} ${totalSessions === 1 ? "sessie" : "sessies"}`];
        if (avgPct !== null) summaryParts.push(`${avgPct}% goed gemiddeld`);

        const moreBtn =
            hiddenRecent > 0
                ? `<button type="button" class="default-button history-show-more"
                            data-action="show-more">
                       toon ${Math.min(hiddenRecent, RECENT_STEP)} meer ${hiddenRecent === 1 ? "sessie" : "sessies"}
                   </button>`
                : "";

        const weeksBlock =
            buckets.length > 0
                ? `<section class="history-weeks" aria-label="oudere weken samengevat">
                       <h3 class="history-weeks-title">Eerdere weken</h3>
                       ${buckets
                           .map((bucket) =>
                               renderWeeklyBucket(
                                   bucket,
                                   aggregated.filter(
                                       (session) =>
                                           isoWeekStart(session.finishedAt || session.startedAt) === bucket.weekStart,
                                   ),
                               ),
                           )
                           .join("")}
                   </section>`
                : "";

        list.innerHTML = `
            <h2 class="visually-hidden">Oefengeschiedenis</h2>
            <p class="history-summary">${summaryParts.join(" · ")}</p>
            <div class="history-recent">
                ${visibleRecent.map(renderSessionCard).join("")}
            </div>
            ${moreBtn}
            ${weeksBlock}
        `;
    }

    /** Build the inner HTML for one detailed session card. Shared between the
     *  recent-cards list and the expand-on-click body of a weekly bucket. */
    function renderSessionCard(s) {
        const outcomes = splitQuestionOutcomes(s);
        const { wrong, tricky, near } = outcomes;
        const hasMistakes = wrong.length > 0 || tricky.length > 0 || near.length > 0;
        const items = renderOutcomeItems(outcomes, spec?.renderOutcomeDetail);

        const scoreParts = [`${s.correct} / ${s.total}`];
        if (s.timeMode && s.durationMs) scoreParts.push(timeTakenHtml(s.durationMs));
        if (s.config?.deadlineSeconds) scoreParts.push(timeLimitHtml(s.config.deadlineSeconds));
        if (s.mode === "mistakes") scoreParts.push("foutenmodus");

        const groups = spec?.historyGroups?.(s);
        if (groups) {
            const count = groups.reduce((total, group) => total + group.questions.length, 0);
            const status = hasMistakes
                ? `${wrong.length} niet goed · ${tricky.length} opnieuw oefenen${near.length > 0 ? ` · ${near.length} bijna goed` : ""}`
                : "alles juist";
            return `<details class="history-session history-session-expandable">
                <summary>
                    <span class="history-session-header"><span>${formatDate(s.finishedAt || s.startedAt)}</span><span>${scoreParts.join(" · ")}</span></span>
                    <span class="history-deck-names">${groups.map((group) => escapeHtml(group.name)).join(" + ")}</span>
                    <span class="history-session-count">${count} ${count === 1 ? "oefenvraag" : "oefenvragen"} · ${groups.length} ${groups.length === 1 ? "deck" : "decks"}</span>
                    <span class="${hasMistakes ? "history-session-count" : "history-perfect"}">${status}</span>
                    <span class="history-disclosure">Bekijk oefenvragen</span>
                </summary>
                ${renderHistoryGroups(groups, spec?.renderOutcomeDetail)}
            </details>`;
        }

        return `
            <article class="history-session">
                <div class="history-session-header">
                    <span>${formatDate(s.finishedAt || s.startedAt)}</span>
                    <span>${scoreParts.join(" · ")}</span>
                </div>
                ${sessionCardBody(s, hasMistakes, items)}
            </article>
        `;
    }

    // The question list of a session card: every question with the eye
    // toggle on, otherwise only what went wrong.
    function sessionCardBody(s, hasMistakes, items) {
        if (showAllOutcomes() && (s.questions || []).length > 0) {
            return renderAllOutcomes(s, spec?.renderOutcomeDetail, "result-detail-list history-detail-list");
        }
        if (hasMistakes) return `<ul class="result-detail-list history-detail-list">${items}</ul>`;
        return `<p class="history-perfect">alles juist</p>`;
    }

    /** Render a weekly aggregation card. Uses `<details>` so disclosure
     *  behaviour is keyboard-/screen-reader-native — no custom JS. */
    function renderWeeklyBucket(bucket, sessions) {
        const start = new Date(bucket.weekStart);
        const weekLabel = `${start.getDate()} ${
            ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][start.getMonth()]
        } ${start.getFullYear()}`;
        const accPct = Number.isFinite(bucket.accuracy) ? `${Math.round(bucket.accuracy * 100)}% gemiddeld` : "";
        const summary = [
            `Week van ${weekLabel}`,
            `${bucket.sessionCount} ${bucket.sessionCount === 1 ? "sessie" : "sessies"}`,
            accPct,
        ]
            .filter(Boolean)
            .join(" · ");
        const mistakes =
            bucket.topMistakes.length > 0
                ? `<p class="history-week-detail-title">Vaakste struikelblokken:</p>
                   <ul class="history-week-mistakes">
                       ${bucket.topMistakes
                           .map(
                               (m) =>
                                   `<li><span class="item-desc">${escapeHtml(m.label)}</span>
                                        <span class="item-meta">${m.count}× fout</span></li>`,
                           )
                           .join("")}
                   </ul>`
                : `<p class="history-week-detail-empty">Geen herhaalde struikelblokken.</p>`;
        return `
            <details class="history-week">
                <summary>${summary}</summary>
                ${mistakes}
                ${spec?.historyGroups ? sessions.map(renderSessionCard).join("") : ""}
            </details>
        `;
    }

    refresh();

    if (root.dataset.bound === "true") return;
    root.dataset.bound = "true";

    // Deck-grouped histories already list every question, so only the
    // mistakes-first history gets the eye toggle.
    if (!spec?.historyGroups) {
        const toolbar = document.createElement("div");
        toolbar.className = "history-toolbar";
        toolbar.innerHTML = showAllToggleHtml();
        root.querySelector(".history-content").insertBefore(toolbar, list);
    }
    document.addEventListener("homework:show-all-changed", () => refresh());

    // "toon meer" lives inside `.history-list` which `refresh()` rewrites,
    // so we delegate from the stable parent. Each click reveals `RECENT_STEP`
    // more cards (capped at the partition's individual-bucket size); after
    // that the button is gone on the next refresh.
    list.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-action='show-more']");
        if (!btn) return;
        recentShown += RECENT_STEP;
        refresh();
    });

    const practiceBtn = root.querySelector("[data-action='practice-mistakes']");
    practiceBtn?.addEventListener("click", () => {
        document.dispatchEvent(new CustomEvent("homework:practice-mistakes"));
    });

    const clearBtn = root.querySelector("[data-action='clear-history']");
    clearBtn?.addEventListener("click", async () => {
        if (!confirm("Alle geschiedenis voor deze oefening wissen? Dit kan niet ongedaan worden gemaakt.")) return;
        try {
            const exerciseId = root.dataset.exerciseId;
            await withStore("readwrite", (store) => {
                return new Promise((resolve, reject) => {
                    const idx = store.index("by_exercise");
                    const req = idx.openCursor(IDBKeyRange.only(exerciseId));
                    req.onsuccess = (e) => {
                        const c = e.target.result;
                        if (c) {
                            c.delete();
                            c.continue();
                        } else resolve();
                    };
                    req.onerror = () => reject(req.error);
                });
            });
        } catch {}
        // Reset pagination so a fresh history starts back at 3-of-N.
        recentShown = RECENT_INITIAL;
        refresh();
    });
}

// ---------- bootstrap ----------

// ---------- home page: hydrate per-exercise stats ----------

function relativeDate(ts) {
    if (!ts) return "";
    const diffMs = Date.now() - ts;
    const day = 24 * 60 * 60 * 1000;
    const days = Math.floor(diffMs / day);
    if (days <= 0) return "vandaag";
    if (days === 1) return "gisteren";
    if (days < 7) return `${days} dagen geleden`;
    if (days < 30) return `${Math.floor(days / 7)} weken geleden`;
    return new Date(ts).toLocaleDateString("nl-BE", { year: "numeric", month: "2-digit", day: "2-digit" });
}

// Scan all sessions newest-first and return those whose exerciseId starts with `prefix`.
// Used as a fallback for exercises that store sessions under per-variant IDs
// (e.g. "flashcards-<deckId>") so the home page still shows stats for "flashcards".
async function listRecentWithPrefix(prefix, limit = 5) {
    try {
        return await withStore("readonly", (store) => {
            return new Promise((resolve, reject) => {
                const results = [];
                const idx = store.index("by_finishedAt");
                const req = idx.openCursor(null, "prev");
                req.onsuccess = (e) => {
                    const cursor = e.target.result;
                    if (!cursor) {
                        resolve(results);
                        return;
                    }
                    if (cursor.value.exerciseId.startsWith(prefix)) {
                        results.push(cursor.value);
                        if (results.length >= limit) {
                            resolve(results);
                            return;
                        }
                    }
                    cursor.continue();
                };
                req.onerror = () => reject(req.error);
            });
        });
    } catch {
        return [];
    }
}

function setupExercisePreviews() {
    for (const button of document.querySelectorAll(".preview-toggle")) {
        const dialog = button.nextElementSibling;
        button.hidden = false;
        button.addEventListener("click", () => dialog.showModal());
        dialog.querySelector(".preview-close").addEventListener("click", () => dialog.close());
        dialog.addEventListener("click", (event) => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            if (
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom
            )
                dialog.close();
        });
    }
}

async function hydrateHomeStats() {
    const slots = document.querySelectorAll("[data-stats-for]");
    if (slots.length === 0) return;
    await Promise.all(
        [...slots].map(async (slot) => {
            const id = slot.dataset.statsFor;
            let sessions = await listSessions(id, 5);
            // Fallback: exercise may use per-variant IDs (e.g. "flashcards-<deckId>").
            if (sessions.length === 0) sessions = await listRecentWithPrefix(`${id}-`, 5);
            // Never practised is the normal state of a fresh catalogue, so
            // it shows nothing (guidelines/design.md, "Status and badges").
            if (sessions.length === 0) return;
            const last = sessions[0];
            const score = `${last.correct}/${last.total}`;
            const when = relativeDate(last.finishedAt || last.startedAt);
            slot.textContent = `laatst ${score} · ${when}`;
        }),
    );
}

// ---------- numeric input filter ----------
//
// `pattern` only validates on submit ("gebruik de gevraagde indeling" is
// the default Dutch failure message — clear as mud). Instead, intercept
// non-digits as the child types or pastes so the field can never hold
// anything invalid in the first place. Negative numbers are allowed when
// the field's `pattern` includes a `-` (e.g. the thermometer answer).
document.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.inputMode !== "numeric") return;
    const allowNeg = (t.pattern || "").includes("-");
    let v = t.value;
    v = allowNeg ? v.replace(/[^0-9-]/g, "").replace(/(?!^)-/g, "") : v.replace(/[^0-9]/g, "");
    if (v !== t.value) {
        const pos = t.selectionStart;
        t.value = v;
        try {
            const back = Math.max(0, (pos ?? v.length) - 1);
            t.setSelectionRange(back, back);
        } catch {}
    }
});

// ---------- theme toggle ----------

function setupThemeToggle() {
    const btn = document.getElementById("theme-toggle");
    const icon = document.getElementById("theme-toggle-icon");
    if (!btn || !icon) return;

    function apply(dark) {
        const scheme = dark ? "dark" : "light";
        document.documentElement.style.colorScheme = scheme;
        localStorage.setItem("homework:theme", scheme);
        icon.querySelector("use")?.setAttribute("href", dark ? "#i-moon" : "#i-sun");
        btn.setAttribute("aria-label", dark ? "Donker thema — klik voor licht" : "Licht thema — klik voor donker");
    }

    // Initialise icon to match whatever is already applied (by the inline
    // anti-FOUC script or the OS default).
    const stored = localStorage.getItem("homework:theme");
    const dark = stored ? stored === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    apply(dark);

    btn.addEventListener("click", () => {
        const currentlyDark = document.documentElement.style.colorScheme === "dark";
        apply(!currentlyDark);
    });
}

// ---------- language banner ----------

function setupLangBanner() {
    const banner = document.getElementById("lang-banner");
    if (!banner) return;
    // On cached/offline pages the server-rendered banner might be stale:
    // remove it immediately if the user already dismissed it in a live session.
    if (document.cookie.split(";").some((c) => c.trim() === "lang_ok=1")) {
        banner.remove();
        return;
    }
    const btn = document.getElementById("lang-banner-dismiss");
    btn?.addEventListener("click", () => {
        document.cookie = `lang_ok=1; path=/; max-age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
        leaveAnimated(banner, () => banner.remove(), 200);
    });
}

setupOfflineIndicator();
setupLeaveGuardNavigation();
registerServiceWorker();
setupLangBanner();
setupThemeToggle();
window.addEventListener("DOMContentLoaded", () => {
    setupExercisePreviews();
    hydrateHomeStats();
});

// ---------- Wikimedia Commons image cache ----------
//
// The Commons action API and the upload.wikimedia.org media CDN both expose
// permissive CORS headers (Access-Control-Allow-Origin: *), so all fetches
// below work from any origin — localhost during development and
// https://elementary.training in production.  The `origin=*` query parameter
// is required so the action API includes CORS response headers.

export const WM_API = "https://commons.wikimedia.org/w/api.php";
const WM_DB_NAME = "homework-wikimedia-v1";
const WM_STORE = "blobs";

// Session-level map: filename → objectURL.  Populated lazily by wmLoad().
export const imageObjectURLs = new Map();

let _wmDbHandle = null;
async function wmDb() {
    if (_wmDbHandle) return _wmDbHandle;
    _wmDbHandle = await new Promise((resolve, reject) => {
        const req = indexedDB.open(WM_DB_NAME, 1);
        req.onupgradeneeded = (e) => e.target.result.createObjectStore(WM_STORE);
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
    });
    return _wmDbHandle;
}

export async function wmDbGet(filename) {
    try {
        const db = await wmDb();
        return await new Promise((resolve) => {
            const req = db.transaction(WM_STORE).objectStore(WM_STORE).get(filename);
            req.onsuccess = () => resolve(req.result ?? null);
            req.onerror = () => resolve(null);
        });
    } catch {
        return null;
    }
}

async function wmDbPut(filename, blob) {
    try {
        const db = await wmDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(WM_STORE, "readwrite");
            tx.objectStore(WM_STORE).put(blob, filename);
            tx.oncomplete = resolve;
            tx.onerror = (e) => reject(e.target.error);
        });
    } catch (_e) {}
}

// Resolve a Commons filename to a thumbnail URL via the action API.
async function wmResolveThumb(filename, width) {
    const params = new URLSearchParams({
        action: "query",
        titles: filename,
        prop: "imageinfo",
        iiprop: "url",
        iiurlwidth: String(width),
        format: "json",
        origin: "*",
    });
    const resp = await fetch(`${WM_API}?${params}`, { credentials: "omit", referrerPolicy: "no-referrer" });
    const data = await resp.json();
    for (const page of Object.values(data.query?.pages ?? {})) {
        const info = page.imageinfo?.[0];
        if (info?.thumburl) return info.thumburl;
        if (info?.url) return info.url;
    }
    throw new Error(`No image info for ${filename}`);
}

// Ensure a file is in imageObjectURLs; load from IDB cache or fetch if needed.
const pendingImages = new Map();
export async function wmLoad(filename) {
    if (!pendingImages.has(filename)) {
        pendingImages.set(
            filename,
            loadImageBlob(filename).finally(() => pendingImages.delete(filename)),
        );
    }
    return pendingImages.get(filename);
}

async function loadImageBlob(filename) {
    if (imageObjectURLs.has(filename)) return imageObjectURLs.get(filename);
    let blob = await wmDbGet(filename);
    if (!blob) {
        const thumbUrl = await wmResolveThumb(filename, 400);
        const resp = await fetch(thumbUrl, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${thumbUrl}`);
        blob = await resp.blob();
        await wmDbPut(filename, blob);
    }
    const url = URL.createObjectURL(blob);
    imageObjectURLs.set(filename, url);
    return url;
}

// Revoke object URLs for filenames not in `keep`. Pass an empty array to
// drop everything (used on pagehide).
export function wmRevokeExcept(keep) {
    const keepSet = new Set(keep);
    for (const [fn, url] of imageObjectURLs) {
        if (keepSet.has(fn)) continue;
        try {
            URL.revokeObjectURL(url);
        } catch {}
        imageObjectURLs.delete(fn);
    }
}

// On page-unload, drop *all* outstanding object URLs so the browser can
// reclaim the underlying blob memory immediately rather than waiting for GC.
window.addEventListener("pagehide", () => wmRevokeExcept([]));
