// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

// Pure logic for leeskaarten: the deck model, the example deck, building a
// practice round, finding the voice in a recording, and the zip archive used
// for export and import. No DOM, no storage, so Node tests import it directly.

export const FORMAT = "leeskaarten";
export const FORMAT_VERSION = 1;
export const EXAMPLE_DECK_ID = "voorbeeld-letters-en-klanken";

export const LIMITS = {
    name: 80,
    text: 120,
    forms: 8,
    groups: 200,
    cards: 5000,
    zipBytes: 250 * 1024 * 1024,
    zipEntries: 12000,
    deckJsonBytes: 4 * 1024 * 1024,
};

export const SOUND_TYPES = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
};

// An error whose message is ours, in Dutch, and safe to show as it is.
export class DeckError extends Error {}

export function newId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function clip(value, max) {
    return String(value ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max);
}

// ---------- decks ----------

export function blankDeck(name = "Nieuw deck") {
    return {
        id: newId(),
        name: clip(name, LIMITS.name) || "Nieuw deck",
        forms: [{ id: newId(), label: "tekst" }],
        groups: [],
        cards: [],
        createdAt: Date.now(),
    };
}

// Dutch capitalises the digraph ij as a whole: IJsland, de IJssel.
export function capitalize(text) {
    if (/^ij/i.test(text)) return `IJ${text.slice(2)}`;
    return text.charAt(0).toLocaleUpperCase("nl") + text.slice(1);
}

const EXAMPLE_GROUPS = [
    ["korte-klanken", "Korte klanken", "a e i o u"],
    ["lange-klanken", "Lange klanken", "aa ee oo uu"],
    ["tweetekenklanken", "Tweetekenklanken", "ie oe eu ui ei ij ou au"],
    ["medeklinkers", "Medeklinkers", "b c d f g h j k l m n p q r s t v w x y z"],
    ["medeklinkergroepen", "Medeklinkergroepen", "ch sch ng nk"],
    ["drie-viertekenklanken", "Drie- en viertekenklanken", "aai ooi oei eeuw ieuw uw"],
];

export function exampleDeck() {
    return {
        id: EXAMPLE_DECK_ID,
        name: "Letters en klanken",
        forms: [
            { id: "klein", label: "klein" },
            { id: "hoofdletter", label: "hoofdletter" },
        ],
        groups: EXAMPLE_GROUPS.map(([id, name]) => ({ id, name })),
        cards: EXAMPLE_GROUPS.flatMap(([group, , letters]) =>
            letters.split(" ").map((text) => ({
                id: `${group}-${text}`,
                group,
                values: { klein: text, hoofdletter: capitalize(text) },
            })),
        ),
        createdAt: 0,
    };
}

function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeId(value) {
    const id = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    // Ids become object keys (a card's values), so never an inherited name.
    return /^[\w-]{1,80}$/.test(id) && !(id in Object.prototype) ? id : null;
}

// Repairs or rejects anything stored or imported: unknown fields go, ids are
// checked, texts are trimmed and capped, references to missing forms or groups
// are dropped. Throws when there is no usable deck.
// Named entries (forms, groups) with a safe id and a non-empty text field,
// first one wins on a repeated id, capped at `max`.
function ownText(object, key) {
    const value = isObject(object) && Object.hasOwn(object, key) ? object[key] : "";
    return typeof value === "string" || typeof value === "number" ? value : "";
}

function namedEntries(list, field, max) {
    const out = [];
    for (const entry of Array.isArray(list) ? list : []) {
        const id = safeId(entry?.id);
        const text = clip(ownText(entry, field), LIMITS.name);
        if (!id || !text || out.some((e) => e.id === id)) continue;
        out.push({ id, [field]: text });
        if (out.length === max) break;
    }
    return out;
}

function normalizeCards(list, forms, groups) {
    const groupIds = new Set(groups.map((g) => g.id));
    const cards = [];
    const seen = new Set();
    for (const card of Array.isArray(list) ? list : []) {
        const id = safeId(card?.id);
        if (!id || seen.has(id)) continue;
        const values = {};
        for (const form of forms) {
            const text = clip(ownText(card?.values, form.id), LIMITS.text);
            if (text) values[form.id] = text;
        }
        cards.push({ id, group: groupIds.has(card?.group) ? card.group : null, values });
        seen.add(id);
        if (cards.length === LIMITS.cards) break;
    }
    return cards;
}

export function normalizeDeck(raw, { keepId = true } = {}) {
    if (!isObject(raw)) throw new DeckError("Dit is geen leesdeck.");
    const forms = namedEntries(raw.forms, "label", LIMITS.forms);
    if (forms.length === 0) throw new DeckError("Het deck heeft geen vormen.");
    const groups = namedEntries(raw.groups, "name", LIMITS.groups);
    const cards = normalizeCards(raw.cards, forms, groups);
    const deck = {
        id: keepId ? (safeId(raw.id) ?? newId()) : newId(),
        name: clip(raw.name, LIMITS.name) || "Naamloos deck",
        forms,
        groups,
        cards,
        createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    };
    if (isObject(raw.practice)) deck.practice = practiceSettings(normalizePractice(deck, raw.practice));
    return deck;
}

export function uniqueName(name, taken) {
    const base = clip(name, LIMITS.name) || "Naamloos deck";
    const names = new Set([...taken].map((n) => n.toLocaleLowerCase("nl")));
    if (!names.has(base.toLocaleLowerCase("nl"))) return base;
    for (let i = 2; ; i++) {
        const candidate = `${base} (${i})`;
        if (!names.has(candidate.toLocaleLowerCase("nl"))) return candidate;
    }
}

// The copy keeps card ids, so a recording moves over by its card id alone.
export function duplicateDeck(deck, name) {
    const copy = structuredClone(deck);
    copy.id = newId();
    copy.name = clip(name, LIMITS.name) || `${deck.name} (kopie)`;
    copy.createdAt = Date.now();
    return copy;
}

export function textOf(card) {
    return Object.values(card.values ?? {}).find(Boolean) ?? "";
}

// Groups in deck order, each with its cards; cards without a group come last.
export function cardsByGroup(deck) {
    const sections = deck.groups.map((group) => ({ group, cards: [] }));
    const loose = { group: null, cards: [] };
    const byId = new Map(sections.map((s) => [s.group.id, s]));
    for (const card of deck.cards) (byId.get(card.group) ?? loose).cards.push(card);
    return loose.cards.length > 0 ? [...sections, loose] : sections;
}

// Puts a card in a group (null: no group), before `beforeId` when that card
// is in the same group, otherwise after the group's last card. The card array
// stays in display order, so placing one card never reorders the others.
export function placeCard(deck, cardId, groupId, beforeId = null) {
    const card = deck.cards.find((c) => c.id === cardId);
    if (!card) return deck;
    card.group = deck.groups.some((g) => g.id === groupId) ? groupId : null;
    deck.cards = deck.cards.filter((c) => c !== card);
    let at = deck.cards.findIndex((c) => c.id === beforeId && c.group === card.group);
    if (at === -1) at = deck.cards.findLastIndex((c) => c.group === card.group) + 1 || deck.cards.length;
    deck.cards.splice(at, 0, card);
    return deck;
}

// One step up (-1) or down (1) in display order, for the keyboard. At the
// edge of a group the card crosses into the next one, empty groups included;
// "Zonder groep" comes last. Returns whether the card moved.
export function stepCard(deck, cardId, delta) {
    const card = deck.cards.find((c) => c.id === cardId);
    if (!card) return false;
    const sections = [...deck.groups.map((g) => g.id), null];
    const group = sections.includes(card.group) ? card.group : null;
    const peers = deck.cards.filter((c) => (sections.includes(c.group) ? c.group : null) === group);
    const at = peers.indexOf(card);
    if (delta < 0 && at > 0) placeCard(deck, cardId, group, peers[at - 1].id);
    else if (delta > 0 && at < peers.length - 1) placeCard(deck, cardId, group, peers[at + 2]?.id ?? null);
    else {
        const target = sections[sections.indexOf(group) + (delta < 0 ? -1 : 1)];
        if (target === undefined) return false;
        const first = deck.cards.find((c) => c.group === target);
        placeCard(deck, cardId, target, delta > 0 ? (first?.id ?? null) : null);
    }
    return true;
}

// Several cards to one group at once, kept in the order they are shown in.
export function placeCards(deck, cardIds, groupId) {
    const ids = new Set(cardIds);
    const moving = cardsByGroup(deck)
        .flatMap((s) => s.cards)
        .filter((c) => ids.has(c.id));
    for (const card of moving) placeCard(deck, card.id, groupId);
    return moving.length;
}

export function removeCards(deck, cardIds) {
    const ids = new Set(cardIds);
    const before = deck.cards.length;
    deck.cards = deck.cards.filter((c) => !ids.has(c.id));
    return before - deck.cards.length;
}

// Turns "Zonder groep" into a group with a name: every card without a group
// goes into a new one, added last, where those cards were shown already.
// Returns the new group's id, or null when there was no such card.
export function groupLoose(deck, name) {
    const known = new Set(deck.groups.map((g) => g.id));
    const loose = deck.cards.filter((c) => !known.has(c.group));
    if (loose.length === 0 || deck.groups.length >= LIMITS.groups) return null;
    const id = newId();
    deck.groups.push({ id, name: clip(name, LIMITS.name) || "Groep" });
    for (const card of loose) card.group = id;
    return id;
}

export function removeGroup(deck, groupId) {
    deck.groups = deck.groups.filter((g) => g.id !== groupId);
    for (const card of deck.cards) if (card.group === groupId) card.group = null;
    return deck;
}

export function removeForm(deck, formId) {
    if (deck.forms.length <= 1) return deck;
    deck.forms = deck.forms.filter((f) => f.id !== formId);
    for (const card of deck.cards) delete card.values[formId];
    return deck;
}

// ---------- practice ----------

export const MODES = ["calm", "timer", "tempo"];

// The setup remembers which cards were left out rather than which were
// chosen, so cards added to the deck later are in by default.
export function normalizePractice(deck, practice) {
    const given = isObject(practice) ? practice : {};
    const cardIds = deck.cards.map((c) => c.id);
    const formIds = deck.forms.map((f) => f.id);
    const skip = new Set(Array.isArray(given.skip) ? given.skip.filter((id) => cardIds.includes(id)) : []);
    const chosenForms = Array.isArray(given.forms) ? given.forms.filter((id) => formIds.includes(id)) : [];
    const minutes = Number(given.minutes);
    return {
        skip: [...skip],
        cards: cardIds.filter((id) => !skip.has(id)),
        forms: chosenForms.length > 0 ? chosenForms : [formIds[0]],
        together: given.together !== false,
        mode: MODES.includes(given.mode) ? given.mode : "calm",
        minutes: Number.isFinite(minutes) && minutes >= 0.5 && minutes <= 30 ? minutes : 1,
        shuffle: given.shuffle !== false,
    };
}

// The part of the setup that is stored with the deck.
export function practiceSettings(p) {
    return { skip: p.skip, forms: p.forms, together: p.together, mode: p.mode, minutes: p.minutes, shuffle: p.shuffle };
}

export function shuffled(list, random = Math.random) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

// One round: every chosen card once. Shown together, a card lists each chosen
// form it has; otherwise it shows one of them, picked at random. Cards with
// none of the chosen forms filled in are left out.
export function buildRound(deck, practice, random = Math.random) {
    const p = normalizePractice(deck, practice);
    const chosen = new Set(p.cards);
    const groupName = new Map(deck.groups.map((g) => [g.id, g.name]));
    const ordered = cardsByGroup(deck).flatMap((s) => s.cards);
    const items = [];
    for (const card of ordered) {
        if (!chosen.has(card.id)) continue;
        const shown = deck.forms
            .filter((f) => p.forms.includes(f.id) && card.values[f.id])
            .map((f) => ({ formId: f.id, label: f.label, text: card.values[f.id] }));
        if (shown.length === 0) continue;
        const texts = p.together || shown.length === 1 ? shown : [shown[Math.floor(random() * shown.length)]];
        items.push({ cardId: card.id, group: groupName.get(card.group) ?? null, texts });
    }
    return p.shuffle ? shuffled(items, random) : items;
}

// Paper keeps deck order. Separate forms get one card each, never a random draw.
export function buildPrintCards(deck, settings = {}) {
    const cards = buildRound(deck, { ...settings, together: true, shuffle: false });
    return cards.flatMap(({ texts }) => {
        const forms = texts.map((t) => t.text);
        return settings.together === false ? forms.map((form) => [form]) : [forms];
    });
}

// Which letters the cards show: "schrijf" (the handwriting font) unless the
// parent chose "druk", and always "druk" when the handwriting font could not
// load. While it is still loading, the choice stands; the browser shows the
// print letters until the font arrives.
export function shownLetters(preference, fontState) {
    if (fontState === "failed") return "druk";
    return preference === "druk" ? "druk" : "schrijf";
}

export function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// ---------- recordings ----------

// Where the voice is in a recording, from level samples taken while it ran
// (`{ t: seconds, level: 0..1 }`). Playback skips the silence before and after
// instead of re-encoding the audio. Falls back to the whole recording.
//
// Soft sounds count as voice: the "p" of "op" is a short puff after a moment
// of silence, far below the level of the vowel. So the bar is low and there is
// room kept around the voice, more after it than before, for a last sound
// that stays under the bar.
//
// The bar follows the recording, not a fixed level, because microphones
// differ a lot in how loud they are: it sits at three times the background
// (the quietest tenth of the samples), at least `share` of the loudest moment
// and at most three times that, for a recording without any silence in it.
export function voiceSpan(samples, duration, { before = 0.25, after = 0.8, floor = 0.0005, share = 0.05 } = {}) {
    const end = Number.isFinite(duration) && duration > 0 ? duration : (samples.at(-1)?.t ?? 0);
    const levels = samples.map((s) => s.level).sort((a, b) => a - b);
    const peak = levels.at(-1) ?? 0;
    const background = levels[Math.floor(levels.length / 10)] ?? 0;
    const threshold = Math.max(floor, Math.min(peak * share * 3, Math.max(background * 3, peak * share)));
    const loud = samples.filter((s) => s.level >= threshold);
    if (loud.length === 0 || end <= 0) return { start: 0, end };
    return {
        start: Math.max(0, loud[0].t - before),
        end: Math.min(end, loud.at(-1).t + after),
    };
}

// How much louder (or softer) to play a recording whose loudest sample is
// `peak` (0..1), so a softly spoken card is not lost next to a loud one. The
// boost stays small: more than this and the background becomes static.
export function playbackGain(peak, { target = 0.9, max = 3 } = {}) {
    return Number.isFinite(peak) && peak > 0 ? Math.min(max, target / peak) : 1;
}

export function soundType(type) {
    const base = String(type ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
    return base in SOUND_TYPES ? base : null;
}

// ---------- zip archives ----------
//
// Export and import use a plain zip: deck.json plus one file per recording.
// Written uncompressed (the recordings are compressed already); read back
// stored or deflated entries, so a zip re-packed by another tool still works.

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

export function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
}

export function writeZip(entries, date = new Date()) {
    const encoder = new TextEncoder();
    const { time, day } = dosDateTime(date);
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
        const name = encoder.encode(entry.name);
        const data = entry.data;
        const crc = crc32(data);
        const local = new Uint8Array(30 + name.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true); // names are UTF-8
        lv.setUint16(8, 0, true); // stored
        lv.setUint16(10, time, true);
        lv.setUint16(12, day, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, data.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, name.length, true);
        local.set(name, 30);
        const central = new Uint8Array(46 + name.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, time, true);
        cv.setUint16(14, day, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, name.length, true);
        cv.setUint32(42, offset, true);
        central.set(name, 46);
        locals.push(local, data);
        centrals.push(central);
        offset += local.length + data.length;
    }
    const centralSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    const out = new Uint8Array(offset + centralSize + end.length);
    let at = 0;
    for (const part of [...locals, ...centrals, end]) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

const DAMAGED = "Het zip-bestand is beschadigd.";

// Inflates to exactly `size` bytes, the size the zip declares. Stops reading
// as soon as more comes out, so a small file cannot unpack without end.
async function inflateRaw(bytes, size) {
    const out = new Uint8Array(size);
    let at = 0;
    try {
        const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (at + value.length > size) {
                await reader.cancel().catch(() => {});
                throw new DeckError(DAMAGED);
            }
            out.set(value, at);
            at += value.length;
        }
    } catch {
        throw new DeckError(DAMAGED);
    }
    if (at !== size) throw new DeckError(DAMAGED);
    return out;
}

// Where the list of entries starts and how many there are.
function zipDirectory(bytes, view) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw new DeckError("Dit is geen zip-bestand.");
    if (bytes.length > LIMITS.zipBytes) throw new DeckError("Dit bestand is te groot.");
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
        if (view.getUint32(i, true) !== 0x06054b50) continue;
        const count = view.getUint16(i + 10, true);
        if (count > LIMITS.zipEntries) throw new DeckError("Dit zip-bestand bevat te veel bestanden.");
        return { count, at: view.getUint32(i + 16, true) };
    }
    throw new DeckError("Dit is geen zip-bestand.");
}

// One entry of the list: its name, where the next one starts, and `read`,
// which unpacks and checks its data.
function zipEntry(bytes, view, at) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new DeckError(DAMAGED);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const fullSize = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const localAt = view.getUint32(at + 42, true);
    const read = async () => {
        if (localAt + 30 > bytes.length || view.getUint32(localAt, true) !== 0x04034b50) throw new DeckError(DAMAGED);
        const dataAt = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
        if (dataAt + size > bytes.length) throw new DeckError(DAMAGED);
        if (method !== 0 && method !== 8)
            throw new DeckError("Dit zip-bestand gebruikt een vorm van inpakken die we niet kennen.");
        if (method === 0 && fullSize !== size) throw new DeckError(DAMAGED);
        const raw = bytes.subarray(dataAt, dataAt + size);
        const data = method === 0 ? raw : await inflateRaw(raw, fullSize);
        if (crc32(data) !== crc) throw new DeckError(DAMAGED);
        return data;
    };
    return {
        name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
        next: at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true),
        fullSize,
        read,
    };
}

// Map of entry name to bytes. Rejects anything that is not a plain zip.
// `accept(name)` picks the entries to unpack; the rest is never read. All
// unpacked entries together may not exceed the size limit for the file itself.
export async function readZip(bytes, accept = () => true) {
    const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
    let { count, at } = zipDirectory(bytes, view);
    let budget = LIMITS.zipBytes;
    const files = new Map();
    for (; count > 0; count--) {
        const entry = zipEntry(bytes, view, at);
        at = entry.next;
        if (entry.name.endsWith("/") || !accept(entry.name)) continue;
        budget -= entry.fullSize;
        if (budget < 0) throw new DeckError("Dit bestand is te groot.");
        files.set(entry.name, await entry.read());
    }
    return files;
}

// ---------- export and import ----------

export function slugify(name) {
    return (
        String(name ?? "")
            .normalize("NFKD")
            .replace(/[̀-ͯ]/g, "")
            .replace(/[^\p{L}\p{N}_-]+/gu, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 60) || "leeskaarten"
    );
}

// File names inside the zip stay plain ASCII, the only names an import reads.
function fileSlug(text) {
    return slugify(text)
        .replace(/[^\w-]+/g, "")
        .slice(0, 30);
}

// `sounds` maps a card id to `{ bytes, type, start, end }`.
export function deckToArchive(deck, sounds = new Map(), date = new Date()) {
    const files = [];
    const cards = deck.cards.map((card, index) => {
        const out = { id: card.id, group: card.group, values: card.values };
        const sound = sounds.get(card.id);
        const type = soundType(sound?.type);
        if (sound && type) {
            const file = `geluid/${String(index + 1).padStart(3, "0")}-${fileSlug(textOf(card))}.${SOUND_TYPES[type]}`;
            files.push({ name: file, data: sound.bytes });
            out.sound = { file, type, start: sound.start ?? 0, end: sound.end ?? null };
        }
        return out;
    });
    const json = {
        format: FORMAT,
        version: FORMAT_VERSION,
        name: deck.name,
        forms: deck.forms,
        groups: deck.groups,
        cards,
    };
    const deckJson = new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`);
    return writeZip([{ name: "deck.json", data: deckJson }, ...files], date);
}

const SOUND_FILE = /^geluid\/[\w.-]+$/;

// A new deck (fresh id) and its recordings from an exported zip. Only the
// files deck.json names are read; everything else in the zip is ignored.
export async function archiveToDeck(bytes) {
    const files = await readZip(bytes, (name) => name === "deck.json" || SOUND_FILE.test(name));
    const deckBytes = files.get("deck.json");
    if (!deckBytes) throw new DeckError("In dit zip-bestand zit geen leesdeck (deck.json ontbreekt).");
    if (deckBytes.length > LIMITS.deckJsonBytes) throw new DeckError("Het deck in dit bestand is te groot.");
    let json;
    try {
        json = JSON.parse(new TextDecoder().decode(deckBytes));
    } catch {
        throw new DeckError("Het deck in dit bestand is onleesbaar.");
    }
    if (!isObject(json) || json.format !== FORMAT) throw new DeckError("Dit zip-bestand is geen leesdeck.");
    if (!(json.version <= FORMAT_VERSION))
        throw new DeckError("Dit leesdeck is gemaakt met een nieuwere versie. Vernieuw de pagina en probeer opnieuw.");
    const deck = normalizeDeck(json, { keepId: false });
    const known = new Set(deck.cards.map((c) => c.id));
    const sounds = [];
    const used = new Set();
    for (const card of Array.isArray(json.cards) ? json.cards : []) {
        const file = card?.sound?.file;
        const type = soundType(card?.sound?.type);
        if (!known.has(card?.id) || typeof file !== "string" || !type || !SOUND_FILE.test(file)) continue;
        // Each file belongs to one card, so a deck cannot multiply its size.
        if (!files.has(file) || used.has(file)) continue;
        used.add(file);
        const start = Number(card.sound.start);
        const end = card.sound.end === null ? null : Number(card.sound.end);
        sounds.push({
            cardId: card.id,
            bytes: files.get(file),
            type,
            start: Number.isFinite(start) && start >= 0 ? start : 0,
            end: Number.isFinite(end) && end > 0 ? end : null,
        });
    }
    return { deck, sounds };
}

// ---------- JSON import ----------
//
// A deck written by hand or by an AI assistant, without ids:
//
//   { "name": "Dieren",
//     "forms": ["woord", "met lidwoord"],
//     "groups": [{ "name": "Huisdieren", "cards": [["kat", "de kat"]] }],
//     "cards": [["vis", "de vis"]] }
//
// A card is one text, a list of texts in the order of the forms, or an
// object from form name to text. Cards under "cards" have no group. Without
// "forms" they follow from the cards. An exported deck.json is read as well,
// without its recordings.

function jsonCardTexts(card) {
    if (typeof card === "string" || typeof card === "number") return [String(card)];
    if (Array.isArray(card)) return card.map((t) => ownText({ t }, "t"));
    return null;
}

// Form names in the order they are first seen, when the file names none.
function jsonFormLabels(json, cards) {
    const given = (Array.isArray(json.forms) ? json.forms : [])
        .map((f) => clip(isObject(f) ? ownText(f, "label") : ownText({ f }, "f"), LIMITS.name))
        .filter(Boolean);
    if (given.length > 0) return [...new Set(given)].slice(0, LIMITS.forms);
    const labels = new Set();
    let columns = 0;
    for (const { card } of cards) {
        if (isObject(card)) for (const key of Object.keys(card)) labels.add(clip(key, LIMITS.name));
        else columns = Math.max(columns, jsonCardTexts(card)?.length ?? 0);
    }
    labels.delete("");
    if (labels.size > 0) return [...labels].slice(0, LIMITS.forms);
    if (columns <= 1) return ["tekst"];
    return Array.from({ length: Math.min(columns, LIMITS.forms) }, (_, i) => `vorm ${i + 1}`);
}

// The groups, and every card with the group it is listed under.
function jsonGroupsAndCards(json) {
    const groups = [];
    const cards = [];
    for (const group of Array.isArray(json.groups) ? json.groups : []) {
        const name = clip(ownText(group, "name"), LIMITS.name);
        if (!name || groups.length === LIMITS.groups) continue;
        const id = `g${groups.length + 1}`;
        groups.push({ id, name });
        for (const card of Array.isArray(group.cards) ? group.cards : []) cards.push({ card, group: id });
    }
    for (const card of Array.isArray(json.cards) ? json.cards : []) cards.push({ card, group: null });
    return { groups, cards };
}

function jsonCardValues(card, forms) {
    const values = {};
    const texts = jsonCardTexts(card);
    if (texts) {
        for (const [i, form] of forms.entries()) if (texts[i]) values[form.id] = texts[i];
    } else if (isObject(card)) {
        for (const key of Object.keys(card)) {
            const label = clip(key, LIMITS.name).toLocaleLowerCase("nl");
            const form = forms.find((f) => f.label.toLocaleLowerCase("nl") === label);
            if (form) values[form.id] = ownText(card, key);
        }
    }
    return values;
}

function parseJson(text) {
    if (typeof text !== "string" || text.length > LIMITS.deckJsonBytes) throw new DeckError("Deze JSON is te groot.");
    try {
        return JSON.parse(text);
    } catch {
        throw new DeckError("Dit is geen geldige JSON. Kijk de haakjes, komma's en aanhalingstekens na.");
    }
}

export function jsonToDeck(text) {
    const json = parseJson(text);
    if (!isObject(json)) throw new DeckError('De JSON moet een deck zijn: { "name": …, "cards": […] }.');
    if (json.format === FORMAT) return normalizeDeck(json, { keepId: false });
    const { groups, cards } = jsonGroupsAndCards(json);
    const forms = jsonFormLabels(json, cards).map((label, i) => ({ id: `f${i + 1}`, label }));
    const deck = normalizeDeck(
        {
            name: ownText(json, "name"),
            forms,
            groups,
            cards: cards.slice(0, LIMITS.cards).map(({ card, group }, i) => ({
                id: `c${i + 1}`,
                group,
                values: jsonCardValues(card, forms),
            })),
        },
        { keepId: false },
    );
    deck.cards = deck.cards.filter((c) => textOf(c));
    if (deck.cards.length === 0)
        throw new DeckError('In deze JSON staan geen kaarten. Zet ze in "cards" of in "groups".');
    return deck;
}
