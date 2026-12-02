// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

// Pure logic for the woordenboek: parsing the sources, cleaning, ranking and
// cache bookkeeping. No DOM, no network, so Node tests import it directly.

export const MIN_QUERY_LENGTH = 2;
export const MAX_RESULTS = 10;
// While both kinds have matches, neither may fill more than this many of the
// ten slots, so "koe" shows the word, a few sayings and a few other words.
export const MAX_PER_KIND = 5;
export const DUPLICATE_THRESHOLD = 0.88;
export const CACHE_TTL_MS = 48 * 60 * 60 * 1000;
export const CACHE_MAX_ENTRIES = 16384;
export const CACHE_MAX_BYTES = 32 * 1024 * 1024;
export const MAX_MEANING_LENGTH = 240;
export const WORDLIST_VERSION = "2.20.19";
export const WORDLIST_URL = `/woordenboek-woordenlijst.txt?v=${WORDLIST_VERSION}`;

export const SOURCES = {
    wo: {
        name: "woorden.org",
        word: (w) => `https://www.woorden.org/woord/${encodeURIComponent(w)}`,
        sayings: (w) => `https://www.woorden.org/spreekwoord.php?woord=${encodeURIComponent(w)}`,
    },
    wk: {
        name: "Wiktionary",
        word: (w) => `https://nl.wiktionary.org/wiki/${encodeURIComponent(w)}`,
    },
    off: { name: "offline woordenlijst" },
};

const WIKTIONARY_API = "https://nl.wiktionary.org/w/api.php";

export function wiktionaryPrefixUrl(word, limit = 15) {
    const p = new URLSearchParams({
        action: "query",
        generator: "prefixsearch",
        gpssearch: word,
        gpslimit: String(limit),
        prop: "revisions",
        rvprop: "content",
        rvslots: "main",
        formatversion: "2",
        format: "json",
        origin: "*",
    });
    return `${WIKTIONARY_API}?${p}`;
}

export function wiktionaryPageUrl(word) {
    const p = new URLSearchParams({
        action: "query",
        titles: word,
        prop: "revisions",
        rvprop: "content",
        rvslots: "main",
        formatversion: "2",
        format: "json",
        origin: "*",
    });
    return `${WIKTIONARY_API}?${p}`;
}

export function wiktionarySuggestUrl(query) {
    const p = new URLSearchParams({
        action: "query",
        list: "search",
        srsearch: query,
        srinfo: "suggestion",
        srlimit: "1",
        srwhat: "text",
        format: "json",
        origin: "*",
    });
    return `${WIKTIONARY_API}?${p}`;
}

// ---------- normalising and comparing ----------

export function normalize(s) {
    return String(s ?? "")
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[‘’`´]/g, "'")
        .replace(/[^\p{L}\p{N}' -]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function tokens(s) {
    const n = normalize(s);
    return n ? n.split(" ") : [];
}

// Two rows reused across calls: the offline word list compares one query
// against a hundred thousand words, and fresh arrays per call add up.
let rowA = new Int32Array(64);
let rowB = new Int32Array(64);
let rowC = new Int32Array(64);

// Optimal-string-alignment distance: Levenshtein plus swapping two
// neighbouring letters as one edit, the most common typo ("koie", "fiest").
// Stops early once every path is above `max`.
export function editDistance(a, b, max = Number.POSITIVE_INFINITY) {
    if (a === b) return 0;
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;
    if (la === 0) return lb;
    if (lb === 0) return la;
    if (rowA.length <= lb) {
        rowA = new Int32Array(lb + 1);
        rowB = new Int32Array(lb + 1);
        rowC = new Int32Array(lb + 1);
    }
    let prev2 = rowA;
    let prev = rowB;
    let cur = rowC;
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
        cur[0] = i;
        let rowMin = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cb = b.charCodeAt(j - 1);
            let v = prev[j - 1] + (ca === cb ? 0 : 1);
            if (prev[j] + 1 < v) v = prev[j] + 1;
            if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
            if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb && prev2[j - 2] + 1 < v) {
                v = prev2[j - 2] + 1;
            }
            cur[j] = v;
            if (v < rowMin) rowMin = v;
        }
        if (rowMin > max) return max + 1;
        const t = prev2;
        prev2 = prev;
        prev = cur;
        cur = t;
    }
    return prev[lb];
}

export function similarity(a, b) {
    const na = normalize(a);
    const nb = normalize(b);
    if (na === nb) return 1;
    const longest = Math.max(na.length, nb.length);
    return 1 - editDistance(na, nb) / longest;
}

// ---------- cleaning ----------

export function splitAlternatives(value) {
    return String(value ?? "")
        .split("/")
        .map((s) => s.trim())
        .filter(Boolean);
}

// "een adder aan zijn borst/boezem koesteren" holds two sayings in one. Each
// slashed word becomes its own variant; dedupe later keeps only the first if
// the variants are near-identical.
export function expandSlashes(phrase) {
    const words = String(phrase ?? "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    let variants = [[]];
    for (const word of words) {
        const options = /\S\/\S/.test(word) ? splitAlternatives(word) : [word];
        const next = [];
        for (const variant of variants) {
            for (const option of options) next.push([...variant, option]);
        }
        variants = next.slice(0, 4);
    }
    return [...new Set(variants.map((v) => v.join(" ")))].filter(Boolean);
}

// First one wins: an item is dropped when its key is near-identical to the
// key of an item kept before it.
export function dedupe(items, keyOf = (x) => x, threshold = DUPLICATE_THRESHOLD) {
    const kept = [];
    const keys = [];
    for (const item of items) {
        const key = normalize(keyOf(item));
        if (!key) continue;
        const duplicate = keys.some((k) => {
            if (k === key) return true;
            const longest = Math.max(k.length, key.length);
            const max = Math.floor(longest * (1 - threshold));
            return 1 - editDistance(k, key, max) / longest >= threshold;
        });
        if (duplicate) continue;
        kept.push(item);
        keys.push(key);
    }
    return kept;
}

export function cleanList(values) {
    return dedupe(values.flatMap(splitAlternatives).filter((v) => !isHarsh(v)));
}

// ---------- words that are not for children ----------

// Wiktionary labels each meaning; any of these drops that meaning.
export const HARSH_LABELS = new Set([
    "vulgair",
    "scheldwoord",
    "krachtterm",
    "dysfemisme",
    "pejoratief",
    "beledigend",
    "schuttingtaal",
    "seksualiteit",
    "erotiek",
    "racistisch",
    "discriminerend",
]);

// woorden.org has no labels, so a short list catches the obvious words in
// its meanings, synonyms and sayings. Kept to words with no innocent sense.
const HARSH_WORDS = new Set([
    "bitch",
    "flikker",
    "flikkers",
    "fuck",
    "fucking",
    "geneukt",
    "godverdomme",
    "hoer",
    "hoeren",
    "hoerenjong",
    "kankerlijer",
    "klootzak",
    "klootzakken",
    "kloten",
    "klote",
    "kut",
    "lul",
    "lullen",
    "mongool",
    "neger",
    "negers",
    "neuk",
    "neuken",
    "neukt",
    "nikker",
    "shit",
    "slet",
    "sletten",
    "teringlijer",
    "trut",
    "wijf",
    "wijven",
]);
const HARSH_PREFIXES = ["kut", "godver", "klootzak"];

export function isHarsh(text) {
    return tokens(text).some((t) => HARSH_WORDS.has(t) || HARSH_PREFIXES.some((p) => t.startsWith(p)));
}

// ---------- which word to look up ----------

const STOPWORDS = new Set(
    "aan al als bij dan dat de die dit een en er geen het hij hoe iemand iets in is je men met naar niet nog of om ook op over te tot uit van voor waar wat we wie wij ze zich zij zijn zo".split(
        " ",
    ),
);

// The sources are searched for one word; longer input is then filtered on the
// device. Small words are skipped, and so is the last word while it is still
// being typed, so "koe bij de hor" keeps looking up "koe".
// Accents are kept: the sources spell "café" and "één" with them.
export function keyWord(query) {
    const all = String(query ?? "")
        .normalize("NFC")
        .toLowerCase()
        .replace(/[‘’`´]/g, "'")
        .replace(/[^\p{L}\p{N}' -]+/gu, " ")
        .split(/\s+/)
        .filter(Boolean);
    if (all.length === 0) return "";
    if (all.length === 1) return all[0];
    const settled = all.slice(0, -1);
    const pick = (list) =>
        list
            .filter((t) => !STOPWORDS.has(normalize(t)) && t.length >= MIN_QUERY_LENGTH)
            .reduce((a, t) => (t.length > a.length ? t : a), "");
    return pick(settled) || pick(all) || all[0];
}

// ---------- sayings ----------

// The words worth looking up in a saying, in reading order, once each: the
// small words (de, een, bij, …) are left out. Accents kept, like keyWord.
export function sayingWords(text) {
    const seen = new Set();
    const words = [];
    for (const raw of String(text ?? "")
        .normalize("NFC")
        .toLowerCase()
        .replace(/[‘’`´]/g, "'")
        .replace(/[^\p{L}\p{N}' -]+/gu, " ")
        .split(/[\s-]+/)) {
        const word = raw.replace(/^'+|'+$/g, "");
        const key = normalize(word);
        // Small words are matched as spelled: "één" (one) is a word, "een" is not.
        if (word.length < MIN_QUERY_LENGTH || STOPWORDS.has(word) || seen.has(key)) continue;
        seen.add(key);
        words.push(word);
    }
    return words;
}

export function findSaying(sayings, text) {
    const target = normalize(text);
    return (sayings ?? []).find((s) => normalize(s.text) === target) ?? null;
}

// Other sayings that share words with this one, most shared words first,
// then the shortest. The saying itself and repeats are left out.
export function relatedSayings(text, sayings, limit = 6) {
    const own = normalize(text);
    const words = new Set(sayingWords(text).map(normalize));
    const scored = [];
    for (const s of dedupe(sayings ?? [], (x) => x.text, 1)) {
        if (normalize(s.text) === own) continue;
        const shared = sayingWords(s.text).filter((w) => words.has(normalize(w))).length;
        if (shared > 0) scored.push({ s, shared });
    }
    return scored
        .sort((a, b) => b.shared - a.shared || a.s.text.length - b.s.text.length)
        .slice(0, limit)
        .map((x) => x.s);
}

// ---------- ranking ----------

// exact 1 · whole word inside a saying 0.9 · word starting with it 0.8 ·
// a saying starting with it 0.75 · a later word starting with it 0.7 ·
// every typed word present 0.65 · anywhere 0.6 · otherwise a typo match.
export function matchScore(query, text, kind) {
    const q = normalize(query);
    const t = normalize(text);
    if (!q || !t) return 0;
    if (t === q) return 1;
    const padded = ` ${t} `;
    if (kind === "saying" && padded.includes(` ${q} `)) return 0.9;
    if (t.startsWith(q)) return kind === "saying" ? 0.75 : 0.8;
    if (padded.includes(` ${q}`)) return 0.7;
    const qt = q.split(" ");
    const tt = t.split(" ");
    if (qt.length > 1) {
        const last = qt.length - 1;
        const all = qt.every((w, i) => (i === last ? tt.some((x) => x.startsWith(w)) : tt.includes(w)));
        return all ? 0.65 : 0;
    }
    if (t.includes(q)) return 0.6;
    if (q.length < 3) return 0;
    let best = 0;
    for (const candidate of kind === "saying" ? tt : [t]) {
        const longest = Math.max(candidate.length, q.length);
        const s = 1 - editDistance(candidate, q, 2) / longest;
        if (s > best) best = s;
    }
    return best >= 0.75 ? best * 0.55 : 0;
}

// Candidates are `{ kind: "word" | "saying", text, ... }` in source order:
// woorden.org first, then Wiktionary by popularity. Ties keep that order for
// words and put shorter sayings first.
export function rankResults(query, candidates, { max = MAX_RESULTS, perKind = MAX_PER_KIND } = {}) {
    const scored = candidates
        .map((c, order) => ({ c, order, score: matchScore(query, c.text, c.kind) }))
        .filter((x) => x.score > 0)
        .sort(
            (a, b) =>
                b.score - a.score ||
                (a.c.kind === b.c.kind
                    ? a.c.kind === "saying"
                        ? a.c.text.length - b.c.text.length || a.order - b.order
                        : a.order - b.order
                    : a.c.kind === "word"
                      ? -1
                      : 1),
        );
    const picked = new Set();
    const counts = { word: 0, saying: 0 };
    for (const x of scored) {
        if (picked.size >= max) break;
        if (counts[x.c.kind] >= perKind) continue;
        picked.add(x);
        counts[x.c.kind]++;
    }
    for (const x of scored) {
        if (picked.size >= max) break;
        picked.add(x);
    }
    return scored.filter((x) => picked.has(x)).map((x) => ({ ...x.c, score: x.score }));
}

// Character ranges of `text` to highlight for `query`: the whole phrase when
// it appears at a word start, otherwise the first occurrence of each word.
export function highlightRanges(text, query) {
    const source = String(text ?? "");
    let folded = "";
    const index = [];
    for (let i = 0; i < source.length; i++) {
        const ch = source[i].normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
        for (const c of ch) {
            folded += /[\p{L}\p{N}']/u.test(c) ? c : " ";
            index.push(i);
        }
    }
    index.push(source.length);
    const startsWord = (at) => at === 0 || folded[at - 1] === " ";
    const find = (needle) => {
        let at = folded.indexOf(needle);
        while (at !== -1 && !startsWord(at)) at = folded.indexOf(needle, at + 1);
        return at;
    };
    const toRange = (at, len) => [index[at], index[at + len - 1] + 1];
    const phrase = tokens(query).join(" ");
    if (!phrase) return [];
    const whole = find(phrase);
    if (whole !== -1) return [toRange(whole, phrase.length)];
    const ranges = [];
    for (const t of new Set(phrase.split(" "))) {
        const at = find(t);
        if (at !== -1) ranges.push(toRange(at, t.length));
    }
    return ranges.sort((a, b) => a[0] - b[0]).filter((r, i, all) => i === 0 || r[0] >= all[i - 1][1]);
}

// ---------- parsing: woorden.org ----------

const ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    eacute: "é",
    egrave: "è",
    ecirc: "ê",
    euml: "ë",
    iuml: "ï",
    ouml: "ö",
    uuml: "ü",
    auml: "ä",
    agrave: "à",
    aacute: "á",
    oacute: "ó",
    ccedil: "ç",
};

export function decodeEntities(s) {
    return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
        if (code[0] === "#") {
            const n = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
            return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
        }
        return ENTITIES[code.toLowerCase()] ?? m;
    });
}

function textOf(html) {
    return decodeEntities(String(html ?? "").replace(/<[^>]*>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
}

function trimMeaning(s) {
    const t = s.trim();
    return t.length > MAX_MEANING_LENGTH ? `${t.slice(0, MAX_MEANING_LENGTH - 1).trimEnd()}…` : t;
}

// Dictionaries wrap a usage note in angle brackets ("<word you say when you
// agree>") for words without a meaning of their own. Children don't know that
// convention, so the brackets go.
function unwrapUsageNote(s) {
    return s.replace(/^<\s*([\s\S]*?)\s*>$/, "$1");
}

function quotedList(answer) {
    const t = String(answer)
        .replace(/<moredefs>/g, "")
        .replace(/\|\s*$/, "")
        .trim();
    if (!t.startsWith("'") || !t.endsWith("'")) return [];
    return t
        .slice(1, -1)
        .split(/'\s+en\s+'/)
        .map((s) => unwrapUsageNote(textOf(s)))
        .filter(Boolean);
}

function wordList(answer) {
    const m = /\s(?:zijn|is)\s+(.+?)\.?\s*$/.exec(String(answer).trim());
    if (!m) return [];
    return m[1]
        .split(/,\s*|\s+en\s+/)
        .map((s) => textOf(s))
        .filter(Boolean);
}

// woorden.org puts a schema.org FAQ block on every word page: meanings, de/het,
// plural, synonyms and opposites in fixed sentences. It is far steadier than
// the page layout around it.
export function parseWoordenWord(html, word) {
    let faq = null;
    for (const m of String(html ?? "").matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]);
            if (data?.["@type"] === "FAQPage") {
                faq = data;
                break;
            }
        } catch {
            // Not every JSON-LD block on the page is the one we want.
        }
    }
    if (!faq || !Array.isArray(faq.mainEntity)) return null;
    const entry = { term: word, article: null, plural: null, pos: null, meanings: [], synonyms: [], antonyms: [] };
    for (const q of faq.mainEntity) {
        const name = String(q?.name ?? "");
        const answer = String(q?.acceptedAnswer?.text ?? "");
        if (/^Is het 'de /i.test(name)) {
            entry.article = /Het is '(de|het) /i.exec(answer)?.[1]?.toLowerCase() ?? null;
        } else if (/meervoud/i.test(name)) {
            entry.plural = /\sis '([^']+)'/.exec(answer)?.[1] ?? null;
        } else if (/^Wat betekent /i.test(name)) {
            entry.meanings = quotedList(answer);
        } else if (/ander woord/i.test(name)) {
            entry.synonyms = wordList(answer);
        } else if (/tegenovergestelde/i.test(name)) {
            entry.antonyms = wordList(answer);
        }
    }
    entry.meanings = dedupe(entry.meanings.filter((m) => !isHarsh(m)).map(trimMeaning));
    entry.synonyms = cleanList(entry.synonyms);
    entry.antonyms = cleanList(entry.antonyms);
    if (entry.meanings.length === 0 || isHarsh(word)) return null;
    return entry;
}

// The sayings page lists standard sayings first, then meanings that mention
// the word, then dialect sayings. Only the first list is kept: the other two
// are not sayings with the word, or are hard to read for a child.
export function parseWoordenSayings(html) {
    const block = /<h1>\s*\d+\s+spreekwoorden[^<]*<\/h1>\s*<ol>([\s\S]*?)<\/ol>/i.exec(String(html ?? ""));
    if (!block) return [];
    const sayings = [];
    for (const li of block[1].matchAll(/<li>([\s\S]*?)<\/li>/gi)) {
        const [before, after = ""] = li[1].split(/<font[^>]*>/i);
        const meaning = textOf(after.replace(/<\/font>[\s\S]*$/i, ""))
            .replace(/^\(=\s*/, "")
            .replace(/\)$/, "")
            .trim();
        const text = textOf(before).replace(/\.$/, "").trim();
        if (!text || isHarsh(text) || isHarsh(meaning)) continue;
        for (const variant of expandSlashes(text)) sayings.push({ text: variant, meaning: trimMeaning(meaning) });
    }
    return dedupe(sayings, (s) => s.text);
}

// ---------- parsing: Wiktionary ----------

const POS = {
    noun: "zelfstandig naamwoord",
    verb: "werkwoord",
    adjc: "bijvoeglijk naamwoord",
    adverb: "bijwoord",
    prep: "voorzetsel",
    pronoun: "voornaamwoord",
    num: "telwoord",
    conj: "voegwoord",
    interj: "tussenwerpsel",
    phrase: "uitdrukking",
    prov: "spreekwoord",
};

function unlink(s) {
    return s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
}

function cleanDefinition(raw) {
    const labels = [...raw.matchAll(/\{\{\s*([^|}]+)/g)].map((m) => m[1].trim().toLowerCase());
    let t = raw.replace(/<ref[\s\S]*?(?:<\/ref>|\/>)/gi, "");
    for (let i = 0; i < 6 && /\{\{[^{}]*\}\}/.test(t); i++) t = t.replace(/\{\{[^{}]*\}\}/g, "");
    t = unlink(t)
        .replace(/'{2,}/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\(\s*\)/g, "")
        .replace(/\s+/g, " ")
        .replace(/\s*,(?=\s*[,.;:])/g, "")
        .replace(/\s+([,.;:])/g, "$1")
        .replace(/^[\s,;:]+/, "")
        .trim();
    return { labels, text: decodeEntities(t) };
}

function dutchSection(title, wikitext) {
    const source = String(wikitext ?? "");
    const start = source.indexOf("{{=nld=}}");
    if (start === -1) return null;
    let section = source.slice(start + "{{=nld=}}".length);
    const next = section.search(/^\{\{=[a-z-]+=\}\}/m);
    if (next !== -1) section = section.slice(0, next);
    return section.replaceAll("{{pn}}", title);
}

function nounPlural(section) {
    const nlnoun = /\{\{-nlnoun-\|([^\n]*)\}\}/.exec(section);
    const plural = nlnoun ? unlink(nlnoun[1]).split("|")[1]?.trim() : null;
    return plural && plural !== "-" && plural !== "—" ? (splitAlternatives(plural)[0] ?? null) : null;
}

// One wikitext line, read against the part of speech and sub-header it sits
// under. `state` carries those two between lines.
function readWikiLine(line, state, entry) {
    const posMatch = /^\{\{-([a-z]+)-\|nld\}\}/.exec(line);
    if (posMatch) {
        state.pos = posMatch[1];
        state.header = null;
        return;
    }
    const headerMatch = /^\{\{-([a-z]+)-(?:\|[^}]*)?\}\}/.exec(line);
    if (headerMatch) {
        state.header = headerMatch[1];
        const gender = state.header === "l" && state.pos === "noun" ? /^\{\{-l-\|([mfn]+)/.exec(line)?.[1] : null;
        if (gender && !entry.article) entry.article = gender === "n" ? "het" : "de";
        return;
    }
    if ((state.header === "syn" || state.header === "ant") && line.startsWith("*")) {
        const words = [...line.matchAll(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g)].map((m) => m[1]);
        (state.header === "syn" ? entry.synonyms : entry.antonyms).push(...words);
        return;
    }
    const def = /^#(?![#:*])\s*(.+)$/.exec(line);
    if (!def || !(state.pos in POS)) return;
    const { labels, text } = cleanDefinition(def[1]);
    if (!text || labels.some((l) => HARSH_LABELS.has(l)) || isHarsh(text)) return;
    entry.pos ??= state.pos;
    entry.meanings.push(trimMeaning(text));
}

export function parseWiktionaryPage(title, wikitext) {
    if (!title || /^\p{Lu}/u.test(title) || isHarsh(title)) return null;
    const section = dutchSection(title, wikitext);
    if (section === null) return null;
    const entry = {
        term: title,
        article: null,
        plural: nounPlural(section),
        pos: null,
        meanings: [],
        synonyms: [],
        antonyms: [],
    };
    const state = { pos: null, header: null };
    for (const line of section.split("\n")) readWikiLine(line, state, entry);
    entry.meanings = dedupe(entry.meanings);
    entry.synonyms = cleanList(entry.synonyms);
    entry.antonyms = cleanList(entry.antonyms);
    if (entry.meanings.length === 0) return null;
    if (entry.pos !== "noun") entry.article = null;
    return entry;
}

export function parseWiktionaryQuery(json) {
    const pages = Array.isArray(json?.query?.pages) ? json.query.pages : [];
    return pages
        .slice()
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map((p) => parseWiktionaryPage(p.title, p.revisions?.[0]?.slots?.main?.content ?? p.revisions?.[0]?.content))
        .filter(Boolean);
}

export function parseWiktionarySuggestion(json) {
    const s = json?.query?.searchinfo?.suggestion;
    return typeof s === "string" && s.trim() && !isHarsh(s) ? s.trim() : null;
}

// ---------- combining the sources ----------

// Cleaning applied again when showing, so answers cached before a parser fix
// still read right during their two days in the cache.
function shownEntry(entry) {
    return entry && { ...entry, meanings: (entry.meanings ?? []).map(unwrapUsageNote) };
}

export function searchCandidates({ woorden: rawWoorden = null, wiktionary = [], sayings = [] }) {
    const woorden = shownEntry(rawWoorden);
    const words = dedupe(
        [
            ...(woorden ? [{ kind: "word", text: woorden.term, entry: woorden, source: "wo" }] : []),
            ...wiktionary.map((entry) => ({ kind: "word", text: entry.term, entry, source: "wk" })),
        ],
        (c) => c.text,
        1,
    );
    const sayingItems = sayings.map((s) => ({ kind: "saying", text: s.text, meaning: s.meaning, source: "wo" }));
    return [...words, ...sayingItems];
}

// One page per word: woorden.org first, Wiktionary fills in what it misses.
export function mergeEntry(term, { woorden = null, wiktionary = null, sayings = [] }) {
    if (!woorden && !wiktionary) return null;
    const tag = (list, source) => (list ?? []).map((text) => ({ text, source }));
    const pick = (field) => woorden?.[field] ?? wiktionary?.[field] ?? null;
    const plural = pick("plural");
    const forms = new Set([normalize(term), plural ? normalize(plural) : ""].filter(Boolean));
    return {
        term,
        article: pick("article"),
        plural,
        pos: wiktionary?.pos ?? null,
        meanings: dedupe(
            [...tag(shownEntry(woorden)?.meanings, "wo"), ...tag(wiktionary?.meanings, "wk")],
            (m) => m.text,
        ),
        synonyms: dedupe([...tag(woorden?.synonyms, "wo"), ...tag(wiktionary?.synonyms, "wk")], (m) => m.text),
        antonyms: dedupe([...tag(woorden?.antonyms, "wo"), ...tag(wiktionary?.antonyms, "wk")], (m) => m.text),
        sayings: sayings.filter((s) => tokens(s.text).some((t) => forms.has(t))),
    };
}

// ---------- cache bookkeeping ----------

export function isFresh(record, now = Date.now()) {
    return Boolean(record) && now - record.fetchedAt < CACHE_TTL_MS;
}

// `records` newest first by `usedAt`. Returns the keys to delete so that at
// most `maxEntries` records and `maxBytes` bytes remain.
export function keysToEvict(records, { maxEntries = CACHE_MAX_ENTRIES, maxBytes = CACHE_MAX_BYTES } = {}) {
    const evict = [];
    let count = 0;
    let bytes = 0;
    for (const r of records) {
        count++;
        bytes += r.size ?? 0;
        if (count > maxEntries || bytes > maxBytes) evict.push(r.key);
    }
    return evict;
}

// ---------- offline word list ----------

export function indexWordlist(text) {
    const byLength = [];
    for (const word of String(text ?? "").split("\n")) {
        const w = word.trim();
        if (!w) continue;
        byLength[w.length] ??= [];
        byLength[w.length].push(w);
    }
    return byLength;
}

// Whether the word list holds `query` as typed, or with only accents or
// capitals different ("een" for "één").
export function isKnownSpelling(byLength, query) {
    const raw = String(query ?? "")
        .trim()
        .toLowerCase()
        .normalize("NFC");
    if (!raw || raw.includes(" ")) return false;
    const bucket = byLength[raw.length] ?? [];
    if (bucket.includes(raw)) return true;
    const folded = normalize(raw);
    return bucket.some((w) => normalize(w) === folded);
}

// True when `word` is `typed` with one letter doubled: "bromer"/"brommer".
// A missed double consonant is among the most common Dutch spelling slips.
function doublesOneLetter(typed, word) {
    if (word.length !== typed.length + 1) return false;
    for (let i = 0; i < typed.length; i++) {
        if (word[i] !== typed[i]) return word[i] === word[i - 1] && word.slice(i + 1) === typed.slice(i);
    }
    return word.at(-1) === word.at(-2);
}

// True when `a` and `b` differ only by letters added, dropped or swapped, with
// no letter replaced by another: "fiest"/"fiets", "koie"/"koe".
function sameLetters(a, b) {
    const counts = new Map();
    for (const c of a) counts.set(c, (counts.get(c) ?? 0) + 1);
    for (const c of b) counts.set(c, (counts.get(c) ?? 0) - 1);
    let diff = 0;
    for (const n of counts.values()) diff += Math.abs(n);
    return diff === Math.abs(a.length - b.length);
}

// Closest spellings for a typo, from the bundled word list. Short words allow
// one edit, longer words two. Ties go to swapped or missing letters over
// replaced ones, then to the same first letter: children rarely get the
// first letter wrong.
export function suggestSpellings(byLength, query, limit = 3) {
    const q = normalize(query);
    if (q.length < MIN_QUERY_LENGTH || q.includes(" ")) return [];
    const max = q.length <= 4 ? 1 : 2;
    const found = [];
    for (let len = Math.max(1, q.length - max); len <= q.length + max; len++) {
        for (const word of byLength[len] ?? []) {
            const d = editDistance(q, word, max);
            if (d > max) continue;
            found.push({
                word,
                d,
                double: doublesOneLetter(q, word) ? 0 : 1,
                swap: sameLetters(q, word) ? 0 : 1,
                first: word[0] === q[0] ? 0 : 1,
                len: Math.abs(word.length - q.length),
            });
        }
    }
    return found
        .sort(
            (a, b) =>
                a.d - b.d ||
                a.double - b.double ||
                a.swap - b.swap ||
                a.first - b.first ||
                a.len - b.len ||
                a.word.localeCompare(b.word, "nl"),
        )
        .map((f) => f.word)
        .filter((w) => w !== q && !isHarsh(w))
        .slice(0, limit);
}
