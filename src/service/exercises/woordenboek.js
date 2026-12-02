// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import { pushPageView, replacePageView } from "@homework";
import {
    findSaying,
    highlightRanges,
    indexWordlist,
    isFresh,
    isKnownSpelling,
    keysToEvict,
    keyWord,
    MIN_QUERY_LENGTH,
    mergeEntry,
    normalize,
    parseWiktionaryQuery,
    parseWiktionarySuggestion,
    parseWoordenSayings,
    parseWoordenWord,
    rankResults,
    relatedSayings,
    SOURCES,
    sayingWords,
    searchCandidates,
    suggestSpellings,
    tokens,
    WORDLIST_URL,
    wiktionaryPageUrl,
    wiktionaryPrefixUrl,
    wiktionarySuggestUrl,
} from "@woordenboek-data";

const $ = (id) => document.getElementById(id);
const els = {
    form: $("wb-form"),
    query: $("wb-query"),
    status: $("wb-status"),
    offline: $("wb-offline"),
    suggest: $("wb-suggest"),
    results: $("wb-results"),
    entry: $("wb-entry"),
    crumbSearch: $("wb-crumb-search"),
    crumbBack: $("wb-crumb-back"),
    crumbTitle: $("wb-crumb-title"),
    crumbWord: $("wb-crumb-word"),
    again: $("wb-again"),
    info: $("wb-info"),
    credits: $("wb-credits"),
};
const PAGE_TITLE = document.title;
const canHover = window.matchMedia("(hover: hover)").matches;
const SEARCH_DELAY_MS = 250;
// A lookup faster than this shows no indicator at all; once shown, it stays
// long enough to read instead of blinking.
const BUSY_AFTER_MS = 300;
const BUSY_MIN_MS = 400;
const FETCH_TIMEOUT_MS = 6000;

// ---------- DOM helpers ----------

function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c);
    return el;
}

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...children) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    el.append(...children);
    return el;
}

const MARK_SHAPES = {
    wo: () => [
        svg("rect", { x: 1, y: 1, width: 12, height: 12, rx: 3 }),
        svg("polyline", { points: "3.6,5 5.3,9.6 7,6.4 8.7,9.6 10.4,5" }),
    ],
    wk: () => [svg("circle", { cx: 7, cy: 7, r: 6 }), svg("circle", { cx: 7, cy: 7, r: 1.8, class: "wb-fill" })],
    off: () => [
        svg("path", {
            d: "M7 3.2C5.6 2.3 3.6 2 1.5 2.3v8.9c2.1-.3 4.1 0 5.5.9 1.4-.9 3.4-1.2 5.5-.9V2.3C10.4 2 8.4 2.3 7 3.2Z M7 3.2v8.9",
        }),
    ],
};

function markIcon(src) {
    return svg(
        "svg",
        { class: "wb-mark-icon", viewBox: "0 0 14 14", "aria-hidden": "true", focusable: "false" },
        ...MARK_SHAPES[src](),
    );
}

function busyIcon() {
    return svg(
        "svg",
        { class: "wb-busy", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" },
        svg(
            "g",
            { class: "wb-busy-glass" },
            svg("circle", { cx: 10, cy: 10, r: 6 }),
            svg("line", { x1: 14.5, y1: 14.5, x2: 20, y2: 20 }),
        ),
    );
}

function highlighted(text, query) {
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const [start, end] of highlightRanges(text, query)) {
        if (start > at) frag.append(text.slice(at, start));
        frag.append(h("mark", { text: text.slice(start, end) }));
        at = end;
    }
    if (at < text.length) frag.append(text.slice(at));
    return frag;
}

// ---------- status line and waiting indicator ----------

function setStatus(text) {
    els.status.replaceChildren(text);
}

// Runs `promise`; if it is still pending after a moment, the status line
// shows the searching glass and "Even zoeken…" until it settles.
async function waitFor(promise) {
    let shownAt = 0;
    const timer = setTimeout(() => {
        shownAt = Date.now();
        els.status.replaceChildren(busyIcon(), "Even zoeken…");
    }, BUSY_AFTER_MS);
    try {
        return await promise;
    } finally {
        clearTimeout(timer);
        const left = shownAt ? BUSY_MIN_MS - (Date.now() - shownAt) : 0;
        if (left > 0) await new Promise((r) => setTimeout(r, left));
    }
}

// ---------- source marks ----------

let openMark = null;

function closeMark(mark) {
    mark.byHover = false;
    mark.btn.setAttribute("aria-expanded", "false");
    mark.pill.hidden = true;
    if (openMark === mark) openMark = null;
}

function openMarkPill(mark) {
    if (openMark && openMark !== mark) closeMark(openMark);
    mark.btn.setAttribute("aria-expanded", "true");
    mark.pill.hidden = false;
    openMark = mark;
}

// Where a result comes from. Small and in a corner; the first tap or hover
// only names the source, and only that name links to the original page.
function sourceMark(src, word, kind = "word") {
    const source = SOURCES[src];
    const url = word ? (kind === "saying" ? source.sayings?.(word) : source.word?.(word)) : null;
    const btn = h(
        "button",
        {
            type: "button",
            class: "wb-src-mark",
            title: source.name,
            "aria-label": `Bron: ${source.name}`,
            "aria-expanded": "false",
        },
        markIcon(src),
    );
    const pill = url
        ? h("a", {
              class: "wb-src-pill",
              href: url,
              target: "_blank",
              rel: "noopener noreferrer",
              text: `${source.name} ↗`,
          })
        : h("span", { class: "wb-src-pill", text: source.name });
    pill.hidden = true;
    const wrap = h("span", { class: "wb-src" }, btn, pill);
    const mark = { btn, pill, wrap, timer: 0, byHover: false };
    btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        // A click on a pill that hover opened pins it, rather than closing
        // it under the pointer.
        if (mark.byHover) mark.byHover = false;
        else if (btn.getAttribute("aria-expanded") === "true") closeMark(mark);
        else openMarkPill(mark);
    });
    if (canHover) {
        wrap.addEventListener("mouseenter", () => {
            clearTimeout(mark.timer);
            if (btn.getAttribute("aria-expanded") === "true") return;
            mark.byHover = true;
            openMarkPill(mark);
        });
        wrap.addEventListener("mouseleave", () => {
            if (!mark.byHover) return;
            mark.timer = setTimeout(() => {
                mark.byHover = false;
                closeMark(mark);
            }, 300);
        });
    }
    pill.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        closeMark(mark);
        btn.focus();
    });
    return wrap;
}

document.addEventListener("click", (e) => {
    if (openMark && !openMark.wrap.contains(e.target)) closeMark(openMark);
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openMark) closeMark(openMark);
});

// ---------- cache (IndexedDB) ----------
//
// One record per fetched resource ("wo-w:koe" = the woorden.org page for
// "koe"), fresh for 48 hours. Least recently used records go first once the
// store passes its entry or byte cap.

const DB_NAME = "woordenboek";
const STORE = "lookups";
let dbPromise = null;

function openDb() {
    if (!("indexedDB" in window)) return Promise.resolve(null);
    dbPromise ??= new Promise((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                req.result.createObjectStore(STORE, { keyPath: "key" }).createIndex("usedAt", "usedAt");
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
            req.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
    return dbPromise;
}

async function withStore(mode, fn) {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE, mode);
            const result = fn(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(result?.result ?? result ?? null);
            tx.onerror = () => resolve(null);
            tx.onabort = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

const cache = {
    get: (key) => withStore("readonly", (s) => s.get(key)),
    put(key, value) {
        const now = Date.now();
        const size = (JSON.stringify(value) ?? "null").length + key.length;
        scheduleEvict();
        return withStore("readwrite", (s) => s.put({ key, value, fetchedAt: now, usedAt: now, size }));
    },
    touch(record) {
        return withStore("readwrite", (s) => s.put({ ...record, usedAt: Date.now() }));
    },
};

let evictTimer = 0;
function scheduleEvict() {
    clearTimeout(evictTimer);
    evictTimer = setTimeout(evict, 2000);
}

function evict() {
    withStore("readwrite", (s) => {
        const records = [];
        const req = s.index("usedAt").openCursor(null, "prev");
        req.onsuccess = () => {
            const cursor = req.result;
            if (cursor) {
                records.push({ key: cursor.value.key, size: cursor.value.size });
                cursor.continue();
                return;
            }
            for (const key of keysToEvict(records)) s.delete(key);
        };
    });
}

// ---------- fetching ----------

class Offline extends Error {}

async function fetchSource(url, as) {
    let res;
    try {
        res = await fetch(url, {
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: AbortSignal.timeout?.(FETCH_TIMEOUT_MS),
        });
    } catch {
        throw new Offline();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return as === "json" ? res.json() : res.text();
}

// A cached value when fresh, otherwise fetched, parsed and cached. `ok` is
// false when the source could not be reached, so the page can say offline.
async function resource(key, load) {
    const record = await cache.get(key);
    if (isFresh(record)) {
        cache.touch(record);
        return { value: record.value, ok: true };
    }
    if (navigator.onLine === false) return { value: null, ok: false };
    try {
        const value = await load();
        cache.put(key, value);
        return { value, ok: true };
    } catch (err) {
        return { value: null, ok: !(err instanceof Offline) };
    }
}

// Only what the list shows; the word page fetches the full entry.
const listEntry = (e) => ({
    term: e.term,
    article: e.article,
    plural: e.plural,
    pos: e.pos,
    meanings: e.meanings.slice(0, 1),
});

const lookups = {
    woordenWord: (w) => resource(`wo-w:${w}`, async () => parseWoordenWord(await fetchSource(SOURCES.wo.word(w)), w)),
    woordenSayings: (w) =>
        resource(`wo-s:${w}`, async () => parseWoordenSayings(await fetchSource(SOURCES.wo.sayings(w)))),
    wiktionaryPrefix: (w) =>
        resource(`wk-p:${w}`, async () =>
            parseWiktionaryQuery(await fetchSource(wiktionaryPrefixUrl(w), "json")).map(listEntry),
        ),
    wiktionaryWord: (w) =>
        resource(
            `wk-w:${w}`,
            async () => parseWiktionaryQuery(await fetchSource(wiktionaryPageUrl(w), "json"))[0] ?? null,
        ),
    wiktionarySuggestion: (q) =>
        resource(`wk-s:${normalize(q)}`, async () =>
            parseWiktionarySuggestion(await fetchSource(wiktionarySuggestUrl(q), "json")),
        ),
};

// ---------- offline word list ----------

const WORDLIST_CACHE = "woordenboek-woordenlijst";
const wordlistHref = new URL(WORDLIST_URL, location.href).href;
let wordlistIndex = null;

async function loadWordlist() {
    if (wordlistIndex) return wordlistIndex;
    if (!("caches" in window)) return null;
    try {
        const res = await (await caches.open(WORDLIST_CACHE)).match(wordlistHref);
        if (!res) return null;
        wordlistIndex = indexWordlist(await res.text());
        return wordlistIndex;
    } catch {
        return null;
    }
}

// Fetched once per list version, in the background, so spelling help works
// later without a connection. Skipped when the device asks to save data.
function downloadWordlistLater() {
    if (!("caches" in window) || navigator.onLine === false || navigator.connection?.saveData) return;
    const run = async () => {
        try {
            const store = await caches.open(WORDLIST_CACHE);
            if (!(await store.match(wordlistHref))) {
                const res = await fetch(wordlistHref);
                if (res.ok) await store.put(wordlistHref, res);
            }
            for (const req of await store.keys()) if (req.url !== wordlistHref) await store.delete(req);
        } catch {
            // Tried again on the next visit.
        }
    };
    if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 10000 });
    else setTimeout(run, 3000);
}

// ---------- addresses ----------

const searchHash = (q) => `#zoek/${encodeURIComponent(q)}`;
const wordHash = (w) => `#woord/${encodeURIComponent(w)}`;
const sayingHash = (s) => `#gezegde/${encodeURIComponent(s)}`;

function parseHash() {
    const raw = location.hash.slice(1);
    const slash = raw.indexOf("/");
    if (slash === -1) return { view: "", value: "" };
    try {
        return { view: raw.slice(0, slash), value: decodeURIComponent(raw.slice(slash + 1)) };
    } catch {
        return { view: "", value: "" };
    }
}

function setSearchAddress(q) {
    if (q.trim()) replacePageView(searchHash(q));
    else history.replaceState(null, "", location.pathname + location.search);
}

// ---------- search view ----------

let searchSeq = 0;
let lastQuery = "";

function showSearchView() {
    els.entry.hidden = true;
    els.entry.replaceChildren();
    els.form.hidden = false;
    els.status.hidden = false;
    els.results.hidden = false;
    els.crumbSearch.setAttribute("aria-current", "page");
    els.crumbBack.hidden = true;
    els.crumbTitle.hidden = false;
    els.crumbWord.hidden = true;
    els.crumbWord.replaceChildren();
    els.again.hidden = true;
    document.title = PAGE_TITLE;
}

function resetSearchExtras() {
    els.results.replaceChildren();
    els.offline.hidden = true;
    els.suggest.hidden = true;
    els.suggest.replaceChildren();
}

function chipsFor(entry) {
    const chips = [];
    if (entry?.article) chips.push(h("span", { class: `wb-chip wb-chip-${entry.article}`, text: entry.article }));
    else if (entry?.pos === "verb") chips.push(h("span", { class: "wb-chip wb-chip-ww", text: "werkwoord" }));
    return chips;
}

function resultItem(r, query, key, best) {
    const isSaying = r.kind === "saying";
    // A saying opens its own page; the key word it was found under rides
    // along as a hint, so that page reads it from the cache.
    const link = isSaying
        ? h(
              "a",
              { class: "wb-hit-link", href: sayingHash(r.text), "data-saying": r.text, "data-hint": key },
              highlighted(r.text, query),
          )
        : h("a", { class: "wb-hit-link", href: wordHash(r.text), "data-word": r.text }, highlighted(r.text, query));
    const line = h(
        "span",
        { class: "wb-hit-line" },
        link,
        isSaying ? h("span", { class: "wb-chip wb-chip-gz", text: "gezegde" }) : chipsFor(r.entry),
        !isSaying && r.entry?.plural ? h("span", { class: "wb-forms", text: `mv. ${r.entry.plural}` }) : null,
    );
    const def = isSaying ? r.meaning : r.entry?.meanings?.[0];
    return h(
        "li",
        { class: `wb-hit${best ? " is-best" : ""}${isSaying ? " is-saying" : ""}` },
        line,
        def ? h("span", { class: "wb-hit-def", text: def }) : null,
        sourceMark(r.source, isSaying ? key : r.text, r.kind),
    );
}

async function suggestionsFor(query, online) {
    const found = [];
    if (online) {
        const s = await lookups.wiktionarySuggestion(query);
        if (s.value && normalize(s.value) !== normalize(query)) found.push({ word: s.value, source: "wk" });
    }
    const list = await loadWordlist();
    if (list) for (const word of suggestSpellings(list, query)) found.push({ word, source: "off" });
    const seen = new Set();
    return found.filter((f) => !seen.has(normalize(f.word)) && seen.add(normalize(f.word))).slice(0, 3);
}

function renderSuggestions(list) {
    if (list.length === 0) return;
    els.suggest.replaceChildren(
        h("span", { text: "Bedoel je:" }),
        ...list.map((s) =>
            h(
                "span",
                { class: "wb-hit" },
                h("a", { class: "wb-hit-link", href: searchHash(s.word), "data-search": s.word, text: s.word }),
                sourceMark(s.source, s.source === "off" ? null : s.word),
            ),
        ),
    );
    els.suggest.hidden = false;
}

async function runSearch(query) {
    const seq = ++searchSeq;
    lastQuery = query;
    resetSearchExtras();
    const q = query.trim();
    const length = normalize(q).replace(/ /g, "").length;
    if (length === 0) {
        setStatus("Typ een woord of een stukje van een gezegde.");
        return;
    }
    if (length < MIN_QUERY_LENGTH) {
        setStatus("Typ nog een letter.");
        return;
    }
    const key = keyWord(q);
    const [wo, sayings, wk] = await waitFor(
        Promise.all([lookups.woordenWord(key), lookups.woordenSayings(key), lookups.wiktionaryPrefix(key)]),
    );
    if (seq !== searchSeq) return;
    const online = wo.ok || sayings.ok || wk.ok;
    const ranked = rankResults(
        q,
        searchCandidates({ woorden: wo.value, wiktionary: wk.value ?? [], sayings: sayings.value ?? [] }),
    );
    els.results.replaceChildren(...ranked.map((r, i) => resultItem(r, q, key, i === 0)));
    if (!online) {
        const list = await loadWordlist();
        if (seq !== searchSeq) return;
        els.offline.textContent = list
            ? "Je bent offline. Betekenissen kan ik nu niet ophalen, maar de spelling kan ik wel nakijken."
            : "Je bent offline. Zodra je weer internet hebt, kan je verder zoeken.";
        els.offline.hidden = false;
    }
    if (ranked.length > 0) {
        setStatus(ranked.length === 1 ? "1 resultaat" : `${ranked.length} resultaten`);
        return;
    }
    // A correct spelling gets confirmed, not a list of lookalikes.
    const list = await loadWordlist();
    if (seq !== searchSeq) return;
    if (list && isKnownSpelling(list, q)) {
        setStatus(
            online
                ? `„${q}" is juist gespeld, maar we vonden er geen uitleg bij.`
                : `„${q}" is juist gespeld. De betekenis kan ik opzoeken zodra je weer internet hebt.`,
        );
        return;
    }
    setStatus(online ? `Niets gevonden voor „${q}".` : `„${q}" staat niet in de woordenlijst.`);
    const suggestions = q.includes(" ") ? [] : await suggestionsFor(q, online);
    if (seq !== searchSeq) return;
    renderSuggestions(suggestions);
}

let typingTimer = 0;
els.query.addEventListener("input", () => {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
        setSearchAddress(els.query.value);
        runSearch(els.query.value);
    }, SEARCH_DELAY_MS);
});

els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(typingTimer);
    setSearchAddress(els.query.value);
    runSearch(els.query.value);
    // Closes the phone keyboard so the results are in view.
    els.query.blur();
});

function plainClick(e) {
    return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

// Word and saying links on the search results and on word or saying pages.
function followLink(e) {
    const link = e.target.closest("a[data-word], a[data-saying]");
    if (!link || !plainClick(e)) return;
    e.preventDefault();
    if (link.dataset.saying) openSaying(link.dataset.saying, { push: true, hint: link.dataset.hint });
    else openWord(link.dataset.word, { push: true });
}

els.results.addEventListener("click", followLink);

els.suggest.addEventListener("click", (e) => {
    const link = e.target.closest("a[data-search]");
    if (!link || !plainClick(e)) return;
    e.preventDefault();
    els.query.value = link.dataset.search;
    setSearchAddress(els.query.value);
    runSearch(els.query.value);
});

// ---------- word page ----------

let entrySeq = 0;
let currentWord = "";

function showEntryView(word) {
    els.form.hidden = true;
    els.results.hidden = true;
    els.offline.hidden = true;
    els.suggest.hidden = true;
    els.entry.hidden = false;
    els.crumbSearch.removeAttribute("aria-current");
    els.crumbBack.hidden = false;
    els.crumbTitle.hidden = true;
    els.crumbWord.replaceChildren(word);
    els.crumbWord.setAttribute("aria-current", "page");
    els.crumbWord.hidden = false;
    els.again.hidden = false;
    document.title = `${word} — ${PAGE_TITLE}`;
}

function wordChips(list, current) {
    return h(
        "ul",
        { class: "wb-words" },
        list.map((w) =>
            h(
                "li",
                { class: "wb-word" },
                normalize(w.text) === normalize(current)
                    ? h("span", { text: w.text })
                    : h("a", { href: wordHash(w.text), "data-word": w.text, text: w.text }),
                sourceMark(w.source, w.text),
            ),
        ),
    );
}

const SAYINGS_SHOWN = 6;

// Shortest sayings first: they tend to be the common ones. A common word has
// twenty or more, so the rest wait behind a button. Each opens its own page.
function sayingList(sayings, word, { sort = true } = {}) {
    const sorted = sort ? [...sayings].sort((a, b) => a.text.length - b.text.length) : sayings;
    const items = sorted.map((s, i) => {
        const li = h(
            "li",
            { class: "wb-hit is-saying" },
            h(
                "span",
                { class: "wb-hit-line" },
                h("a", {
                    class: "wb-hit-link",
                    href: sayingHash(s.text),
                    "data-saying": s.text,
                    "data-hint": word,
                    text: s.text,
                }),
            ),
            s.meaning ? h("span", { class: "wb-hit-def", text: s.meaning }) : null,
            sourceMark("wo", word, "saying"),
        );
        li.hidden = i >= SAYINGS_SHOWN;
        return li;
    });
    const list = h("ul", { class: "wb-results" }, items);
    const rest = items.length - SAYINGS_SHOWN;
    if (rest <= 0) return [list];
    const more = h("button", {
        type: "button",
        class: "default-button wb-show-more",
        text: rest === 1 ? "Toon nog 1 gezegde" : `Toon nog ${rest} gezegden`,
    });
    more.addEventListener("click", () => {
        for (const li of items) li.hidden = false;
        items[SAYINGS_SHOWN].querySelector("a").focus();
        more.remove();
    });
    return [list, more];
}

function block(title, ...content) {
    return h("section", { class: "wb-block" }, h("h3", { text: title }), ...content);
}

// `sayings` are those fetched for the word; they still show when the word has
// no dictionary entry of its own (a plural like "horens").
function renderEntry(word, merged, online, sayings = []) {
    const head = h(
        "div",
        { class: "wb-entry-head" },
        h("h2", { id: "wb-entry-word", class: "wb-entry-word" }, merged?.term ?? word, chipsFor(merged)),
        merged?.plural ? h("p", { class: "wb-forms", text: `meervoud: ${merged.plural}` }) : null,
    );
    const parts = [head];
    if (!merged) {
        parts.push(
            h("p", {
                text: online
                    ? "Dit woord vonden we niet."
                    : "Je bent offline. Zodra je weer internet hebt, kan je dit woord opzoeken.",
            }),
        );
        const own = normalize(word);
        const withWord = sayings.filter((s) => tokens(s.text).includes(own));
        if (withWord.length > 0) parts.push(block("Gezegden", ...sayingList(withWord, word)));
    } else {
        parts.push(
            block(
                "Betekenis",
                h(
                    "ol",
                    { class: "wb-defs" },
                    merged.meanings.map((m) =>
                        h(
                            "li",
                            { class: "wb-hit" },
                            h("span", { class: "wb-hit-def", text: m.text }),
                            sourceMark(m.source, word),
                        ),
                    ),
                ),
            ),
        );
        if (merged.synonyms.length > 0) parts.push(block("Synoniemen", wordChips(merged.synonyms, word)));
        if (merged.antonyms.length > 0) parts.push(block("Tegenovergesteld", wordChips(merged.antonyms, word)));
        if (merged.sayings.length > 0) parts.push(block("Gezegden", ...sayingList(merged.sayings, word)));
    }
    parts.push(
        h(
            "p",
            { class: "wb-more" },
            "Zoek verder op ",
            h("a", {
                href: `https://woordenlijst.org/zoeken/?q=${encodeURIComponent(word)}`,
                target: "_blank",
                rel: "noopener noreferrer",
                text: "woordenlijst.org",
            }),
            " of ",
            h("a", {
                href: `https://anw.ivdnt.org/search?type=simple&q=${encodeURIComponent(word)}`,
                target: "_blank",
                rel: "noopener noreferrer",
                text: "ANW",
            }),
            ".",
        ),
    );
    els.entry.replaceChildren(...parts);
}

async function openWord(word, { push, focus = push }) {
    if (push) pushPageView(wordHash(word));
    currentWord = word;
    showEntryView(word);
    window.scrollTo(0, 0);
    const seq = ++entrySeq;
    els.entry.replaceChildren();
    els.status.hidden = false;
    setStatus("");
    const [wo, wk, sayings] = await waitFor(
        Promise.all([lookups.woordenWord(word), lookups.wiktionaryWord(word), lookups.woordenSayings(word)]),
    );
    if (seq !== entrySeq || els.entry.hidden) return;
    const online = wo.ok || wk.ok || sayings.ok;
    renderEntry(
        word,
        mergeEntry(word, { woorden: wo.value, wiktionary: wk.value, sayings: sayings.value ?? [] }),
        online,
        sayings.value ?? [],
    );
    setStatus("");
    els.status.hidden = true;
    if (focus) els.entry.focus({ preventScroll: true });
}

els.entry.addEventListener("click", followLink);

// ---------- saying page ----------

// Where a saying's meaning comes from: the sayings list of one of its words.
// The word it was found under goes first (usually cached); then its longest
// words, at most three lookups.
function sayingLookupOrder(text, hint) {
    const words = sayingWords(text).sort((a, b) => b.length - a.length);
    const order = hint ? [hint, ...words.filter((w) => normalize(w) !== normalize(hint))] : words;
    return order.slice(0, 3);
}

function renderSaying(text, found, sourceWord, related, online) {
    const parts = [
        h(
            "div",
            { class: "wb-entry-head" },
            h(
                "h2",
                { id: "wb-entry-word", class: "wb-entry-word wb-saying-title" },
                found?.text ?? text,
                h("span", { class: "wb-chip wb-chip-gz", text: "gezegde" }),
            ),
        ),
    ];
    if (found?.meaning) {
        parts.push(
            block(
                "Betekenis",
                h(
                    "ol",
                    { class: "wb-defs" },
                    h(
                        "li",
                        { class: "wb-hit" },
                        h("span", { class: "wb-hit-def", text: found.meaning }),
                        sourceMark("wo", sourceWord, "saying"),
                    ),
                ),
            ),
        );
    } else {
        parts.push(
            h("p", {
                text: online
                    ? "De uitleg van dit gezegde vonden we niet."
                    : "Je bent offline. Zodra je weer internet hebt, kan je dit gezegde opzoeken.",
            }),
        );
    }
    const words = sayingWords(found?.text ?? text);
    if (words.length > 0) {
        parts.push(
            block(
                "Woorden in dit gezegde",
                h(
                    "ul",
                    { class: "wb-words" },
                    words.map((w) =>
                        h("li", { class: "wb-word is-plain" }, h("a", { href: wordHash(w), "data-word": w, text: w })),
                    ),
                ),
            ),
        );
    }
    if (related.length > 0) parts.push(block("Verwante gezegden", ...sayingList(related, sourceWord, { sort: false })));
    els.entry.replaceChildren(...parts);
}

async function openSaying(text, { push, focus = push, hint = null }) {
    if (push) pushPageView(sayingHash(text));
    currentWord = text;
    showEntryView(text);
    window.scrollTo(0, 0);
    const seq = ++entrySeq;
    els.entry.replaceChildren();
    els.status.hidden = false;
    setStatus("");
    let found = null;
    let sourceWord = hint ?? sayingWords(text)[0] ?? "";
    let online = false;
    const pool = [];
    await waitFor(
        (async () => {
            for (const word of sayingLookupOrder(text, hint)) {
                const res = await lookups.woordenSayings(word);
                online ||= res.ok;
                pool.push(...(res.value ?? []));
                const match = findSaying(res.value, text);
                if (match) {
                    found = match;
                    sourceWord = word;
                    break;
                }
            }
        })(),
    );
    if (seq !== entrySeq || els.entry.hidden) return;
    renderSaying(text, found, sourceWord, relatedSayings(found?.text ?? text, pool), online || pool.length > 0);
    setStatus("");
    els.status.hidden = true;
    if (focus) els.entry.focus({ preventScroll: true });
}

// The leaf "woordenboek" crumb and the "Zoek een ander woord" button both go
// back to the search the word came from. The query comes back selected, so
// typing a new word replaces it straight away.
function backToSearch(e) {
    if (!plainClick(e)) return;
    e.preventDefault();
    // A word page opened from a link has no search behind it: search the word.
    pushPageView(searchHash(lastQuery.trim() ? lastQuery : currentWord));
    route();
    els.query.focus();
    els.query.select();
}
els.crumbBack.addEventListener("click", backToSearch);
els.again.addEventListener("click", backToSearch);

// ---------- routing ----------

function route() {
    const { view, value } = parseHash();
    if (view === "woord" && value) {
        openWord(value, { push: false });
        return;
    }
    if (view === "gezegde" && value) {
        openSaying(value, { push: false });
        return;
    }
    showSearchView();
    const q = view === "zoek" ? value : "";
    if (els.query.value !== q) els.query.value = q;
    runSearch(q);
}

window.addEventListener("popstate", route);

// ---------- credits popover ----------

for (const link of els.credits.querySelectorAll("a[data-src]")) link.prepend(markIcon(link.dataset.src));

const cssAnchors = CSS.supports("anchor-name: --wb-info");

function placeCredits() {
    if (cssAnchors) return;
    const r = els.info.getBoundingClientRect();
    const width = Math.min(els.credits.offsetWidth || 272, window.innerWidth - 32);
    els.credits.style.top = `${r.bottom + 8}px`;
    els.credits.style.left = `${Math.max(16, Math.min(r.right - width, window.innerWidth - width - 16))}px`;
}

if (els.credits.showPopover) {
    els.credits.addEventListener("toggle", (e) => {
        els.info.setAttribute("aria-expanded", String(e.newState === "open"));
        if (e.newState === "open") placeCredits();
    });
    window.addEventListener("resize", () => {
        if (els.credits.matches(":popover-open")) placeCredits();
    });
    window.addEventListener(
        "scroll",
        () => {
            if (els.credits.matches(":popover-open")) els.credits.hidePopover();
        },
        { passive: true },
    );
    if (canHover) {
        let closeTimer = 0;
        let openedByHover = false;
        const open = () => {
            clearTimeout(closeTimer);
            if (els.credits.matches(":popover-open")) return;
            openedByHover = true;
            els.credits.showPopover();
        };
        const close = () => {
            closeTimer = setTimeout(() => {
                if (!openedByHover) return;
                openedByHover = false;
                els.credits.hidePopover();
            }, 250);
        };
        els.info.addEventListener("mouseenter", open);
        els.info.addEventListener("mouseleave", close);
        els.credits.addEventListener("mouseenter", () => clearTimeout(closeTimer));
        els.credits.addEventListener("mouseleave", close);
        // Clicking a popover that hover opened pins it instead of toggling it
        // shut; light dismiss closes it later.
        els.info.addEventListener("click", (e) => {
            if (!openedByHover) return;
            e.preventDefault();
            openedByHover = false;
        });
    }
}

// ---------- start ----------

route();
downloadWordlistLater();
