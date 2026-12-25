// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import {
    createScreenWakeLockController,
    iconNode,
    leavePageView,
    pushPageView,
    replacePageView,
    setScreenCrumb,
} from "@homework";
import {
    archiveToDeck,
    blankDeck,
    buildPrintCards,
    buildRound,
    cardsByGroup,
    DeckError,
    deckToArchive,
    duplicateDeck,
    EXAMPLE_DECK_ID,
    exampleDeck,
    formatDuration,
    groupLoose,
    jsonToDeck,
    LIMITS,
    newId,
    normalizeDeck,
    normalizePractice,
    placeCard,
    placeCards,
    playbackGain,
    practiceSettings,
    removeCards,
    removeForm,
    removeGroup,
    shownLetters,
    slugify,
    soundType,
    stepCard,
    textOf,
    uniqueName,
    voiceSpan,
} from "@leeskaarten-data";

const $ = (id) => document.getElementById(id);
const els = {
    home: $("lk-home"),
    editor: $("lk-editor"),
    play: $("lk-play"),
    done: $("lk-done"),
    status: $("lk-status"),
    importFile: $("lk-import-file"),
    recorder: $("lk-recorder"),
};
const SELECTED_KEY = "leeskaarten.selected";

// ---------- schrijfletters / drukletters ----------
//
// The cards show the Flemish school handwriting font unless the parent picks
// drukletters. If that font does not load, the cards fall back to drukletters
// and the choice is shown as unavailable.

const LETTERS_KEY = "leeskaarten.letters";
const HANDWRITING = '1em "Leeskaarten Schrijfletters"';
const HANDWRITING_TIMEOUT_MS = 10000;
const root = $("leeskaarten");
// "import" on /extra/reading-cards/import, which shares this script.
const VIEW = root.dataset.view ?? "";
let lettersPreference = "schrijf";
let printSettings = null;
let fontState = "loading"; // loading | ready | failed
try {
    if (localStorage.getItem(LETTERS_KEY) === "druk") lettersPreference = "druk";
} catch {
    // No storage: the default stands.
}

function currentLetters() {
    return shownLetters(printSettings?.letters ?? lettersPreference, fontState);
}

function applyLetters() {
    root.dataset.letters = currentLetters();
    $("lk-letters")?.replaceWith(lettersField());
}

function setFontState(state) {
    if (fontState === state) return;
    fontState = state;
    applyLetters();
}

// Asks for the font straight away rather than on first use, so a failure
// shows before any card does. A slow network gets ten seconds; a font that
// still arrives later is taken after all.
function loadHandwriting() {
    if (!document.fonts?.load) return setFontState("failed");
    const ready = () => document.fonts.check(HANDWRITING, "aAij");
    const loading = document.fonts.load(HANDWRITING, "aAij").then(
        (faces) => faces.length > 0 && ready(),
        () => false,
    );
    loading.then((ok) => {
        if (ok) setFontState("ready");
    });
    Promise.race([loading, new Promise((r) => setTimeout(() => r(false), HANDWRITING_TIMEOUT_MS))]).then((ok) => {
        if (!ok && fontState !== "ready") setFontState("failed");
    });
}

function lettersField() {
    const failed = fontState === "failed";
    const schrijf = radioInput("letters", "schrijf", currentLetters() === "schrijf");
    schrijf.disabled = failed;
    return h(
        "fieldset",
        { id: "lk-letters", class: "lk-letters" },
        h("legend", { text: "Letters" }),
        h("label", { class: "lk-check" }, schrijf, h("span", { class: "lk-letters-schrijf", text: "schrijfletters" })),
        radio("letters", "druk", currentLetters() === "druk", "drukletters"),
        failed
            ? h("p", {
                  class: "lk-hint",
                  role: "status",
                  text: "De schrijfletters konden niet laden. De kaarten tonen drukletters.",
              })
            : null,
    );
}

function chooseLetters(value) {
    if (printSettings) {
        printSettings.letters = value;
    } else {
        lettersPreference = value === "druk" ? "druk" : "schrijf";
        try {
            localStorage.setItem(LETTERS_KEY, lettersPreference);
        } catch {
            // Kept for this visit only.
        }
    }
    applyLetters();
    $("lk-letters")?.querySelector("input:checked")?.focus();
}
// A phone or tablet without a keyboard: keyboard shortcuts are not mentioned.
const TOUCH_ONLY = window.matchMedia?.("(hover: none) and (pointer: coarse)").matches ?? false;

// ---------- DOM helper ----------

// Through the CSSOM: the page's CSP blocks style attributes.
function setStyle(el, css) {
    for (const decl of String(css).split(";")) {
        const at = decl.indexOf(":");
        if (at > 0) el.style.setProperty(decl.slice(0, at).trim(), decl.slice(at + 1).trim());
    }
}

function setProp(el, k, v) {
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") setStyle(el, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
}

function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false || k === "icon") continue;
        setProp(el, k, v);
    }
    // `icon`: a symbol id from the page's sprite, drawn before the text.
    if (props.icon) el.prepend(iconNode(props.icon), props.text ? " " : "");
    for (const c of children.flat()) if (c != null && c !== false) el.append(c);
    return el;
}

function say(text, { error = false } = {}) {
    els.status.textContent = text;
    els.status.classList.toggle("is-error", error);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- storage (IndexedDB) ----------
//
// "decks" holds the deck documents, "sounds" one record per recorded card
// (`deckId:cardId`), kept apart so the deck list never loads audio. "meta"
// remembers that the example deck was added once, so deleting it sticks.

let dbPromise = null;

function openDb() {
    dbPromise ??= new Promise((resolve, reject) => {
        const req = indexedDB.open("leeskaarten", 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            db.createObjectStore("decks", { keyPath: "id" });
            db.createObjectStore("sounds", { keyPath: "id" }).createIndex("deckId", "deckId");
            db.createObjectStore("meta", { keyPath: "key" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error("blocked"));
    });
    return dbPromise;
}

async function tx(stores, mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const t = db.transaction(stores, mode);
        const out = fn(...[stores].flat().map((s) => t.objectStore(s)));
        t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error("abort"));
    });
}

const db = {
    allDecks: () => tx("decks", "readonly", (s) => s.getAll()),
    putDeck: (deck) => tx("decks", "readwrite", (s) => s.put(deck)),
    getMeta: (key) => tx("meta", "readonly", (s) => s.get(key)),
    putMeta: (key, value) => tx("meta", "readwrite", (s) => s.put({ key, value })),
    getSound: (deckId, cardId) => tx("sounds", "readonly", (s) => s.get(`${deckId}:${cardId}`)),
    putSound: (record) => tx("sounds", "readwrite", (s) => s.put(record)),
    deleteSound: (deckId, cardId) => tx("sounds", "readwrite", (s) => s.delete(`${deckId}:${cardId}`)),
    soundsOf: (deckId) => tx("sounds", "readonly", (s) => s.index("deckId").getAll(deckId)),
    soundKeys: () => tx("sounds", "readonly", (s) => s.getAllKeys()),
    deleteDeck: (deckId) =>
        tx(["decks", "sounds"], "readwrite", (decks, sounds) => {
            decks.delete(deckId);
            const req = sounds.index("deckId").openKeyCursor(IDBKeyRange.only(deckId));
            req.onsuccess = () => {
                const cursor = req.result;
                if (!cursor) return;
                sounds.delete(cursor.primaryKey);
                cursor.continue();
            };
        }),
};

// ---------- state ----------

let decks = [];
let soundIds = new Set(); // "deckId:cardId" for every card with a recording
let selectedId = null;
let duplicatingId = null;
const openGroups = new Set(); // groups whose single cards are shown in setup

const hasSound = (deckId, cardId) => soundIds.has(`${deckId}:${cardId}`);
const deckById = (id) => decks.find((d) => d.id === id) ?? null;
const soundCount = (deck) => deck.cards.filter((c) => hasSound(deck.id, c.id)).length;

async function load() {
    if (!(await db.getMeta("exampleAdded"))) {
        await db.putDeck(exampleDeck());
        await db.putMeta("exampleAdded", true);
    }
    decks = [];
    for (const raw of await db.allDecks()) {
        try {
            decks.push(normalizeDeck(raw));
        } catch {
            // An unreadable record stays in storage but is not shown.
        }
    }
    decks.sort((a, b) => (a.id === EXAMPLE_DECK_ID ? -1 : b.id === EXAMPLE_DECK_ID ? 1 : a.createdAt - b.createdAt));
    soundIds = new Set(await db.soundKeys());
    try {
        selectedId = localStorage.getItem(SELECTED_KEY);
    } catch {
        selectedId = null;
    }
    if (!deckById(selectedId)) selectedId = decks[0]?.id ?? null;
}

function select(id) {
    selectedId = id;
    try {
        localStorage.setItem(SELECTED_KEY, id);
    } catch {
        // Remembering the last deck is a convenience only.
    }
}

function storageError(err) {
    return err?.name === "QuotaExceededError"
        ? "Er is geen plaats meer op dit toestel. Verwijder een deck of enkele opnames en probeer opnieuw."
        : "Bewaren lukte niet. Probeer het opnieuw.";
}

// The in-memory list updates first, so a view drawn right after reads the
// new state even while the write is still on its way. A failed write (a full
// disk, storage switched off) is said, never thrown.
async function saveDeck(deck) {
    const at = decks.findIndex((d) => d.id === deck.id);
    if (at === -1) decks.push(deck);
    else decks[at] = deck;
    try {
        await db.putDeck(deck);
        return true;
    } catch (err) {
        say(storageError(err), { error: true });
        return false;
    }
}

// A whole new deck with its recordings, or nothing: when the recordings do
// not fit, the half-written deck is removed again.
async function storeDeck(deck, sounds) {
    try {
        await db.putDeck(deck);
        for (const s of sounds) await db.putSound({ ...s, id: `${deck.id}:${s.cardId}`, deckId: deck.id });
    } catch (err) {
        await db.deleteDeck(deck.id).catch(() => {});
        say(storageError(err), { error: true });
        return false;
    }
    decks.push(deck);
    for (const s of sounds) soundIds.add(`${deck.id}:${s.cardId}`);
    return true;
}

// ---------- views and addresses ----------

const VIEWS = ["home", "editor", "play", "done"];
// Every screen but the deck list has a crumb of its own; the page crumb
// leads back to the deck list.
const SCREEN_CRUMBS = { editor: "bewerken", play: "lezen", done: "klaar" };

function show(view) {
    for (const v of VIEWS) els[v].hidden = v !== view;
    setScreenCrumb(SCREEN_CRUMBS[view] ?? null, backHome);
    say("");
    // Leaving practice abandons the round; Forward cannot resume it.
    if (view !== "play" && round) {
        stopPlay();
        round = null;
    }
}

function route() {
    if (VIEW === "import") return;
    const hash = location.hash;
    if (editing && !hash.startsWith("#bewerk-")) {
        clearTimeout(saveTimer);
        saveDeck(editing);
        editing = null;
    }
    if (hash.startsWith("#bewerk-") && deckById(decodeURIComponent(hash.slice(8)))) {
        openEditor(decodeURIComponent(hash.slice(8)));
        return;
    }
    if (hash === "#oefenen" && round) {
        show("play");
        renderCard();
        return;
    }
    if (hash === "#klaar" && lastResult) {
        renderDone();
        return;
    }
    if (hash) history.replaceState(null, "", location.pathname + location.search);
    renderHome();
}

window.addEventListener("popstate", route);

// Back to the deck list: one step back over our own entry when there is one,
// otherwise just drop the address.
function backHome() {
    const stepping = Boolean(history.state?.homeworkView);
    leavePageView();
    if (!stepping) route();
}

// ---------- home: deck list and practice setup ----------

function deckItem(deck) {
    const count = deck.cards.length;
    const sounds = soundCount(deck);
    const selected = deck.id === selectedId;
    const label = `${plural(count, "kaart", "kaarten")}${sounds ? ` · ${sounds} met geluid` : ""}`;
    const item = h(
        "li",
        { class: `deck-item${selected ? " selected" : ""}`, "data-deck-id": deck.id },
        h(
            "button",
            { type: "button", class: "deck-select-btn", "data-action": "select", "aria-pressed": String(selected) },
            h("span", { class: "deck-name", text: deck.name }),
            h("span", { class: "deck-meta", text: label }),
        ),
        h(
            "div",
            { class: "deck-actions" },
            actionButton("edit", "i-pencil", `Bewerk ${deck.name}`, "Bewerk"),
            actionButton("duplicate", "i-copy", `Dupliceer ${deck.name}`, "Dupliceer"),
            actionButton("export", "i-download", `Exporteer ${deck.name} als zip`, "Exporteer als zip"),
            actionButton("delete", "i-trash", `Verwijder ${deck.name}`, "Verwijder"),
        ),
    );
    if (duplicatingId === deck.id) item.append(duplicateForm(deck));
    return item;
}

function actionButton(action, icon, label, title) {
    return h("button", {
        type: "button",
        class: "lk-btn-sm",
        "data-action": action,
        "aria-label": label,
        title,
        icon,
    });
}

function duplicateForm(deck) {
    const name = uniqueName(
        `${deck.name} (kopie)`,
        decks.map((d) => d.name),
    );
    const input = h("input", { type: "text", id: "lk-dup-name", maxlength: "80", value: name, required: true });
    const sounds = soundCount(deck);
    const form = h(
        "form",
        { class: "lk-dup" },
        h("label", { for: "lk-dup-name", text: "Naam voor de kopie" }),
        input,
        sounds > 0
            ? h("p", {
                  class: "lk-hint",
                  text: `De ${plural(sounds, "opname wordt", "opnames worden")} mee gekopieerd.`,
              })
            : null,
        h(
            "div",
            { class: "button-row" },
            h("button", { type: "button", class: "default-button", "data-action": "dup-cancel", text: "Annuleer" }),
            h("button", { type: "submit", class: "default-button primary", text: "Dupliceer" }),
        ),
    );
    form.addEventListener("submit", (e) => {
        e.preventDefault();
        duplicate(deck, input.value);
    });
    queueMicrotask(() => {
        input.focus();
        input.select();
    });
    return form;
}

function renderHome() {
    printSettings = null;
    root.dataset.letters = currentLetters();
    show("home");
    const list =
        decks.length > 0
            ? h("ul", { class: "deck-list", role: "list" }, decks.map(deckItem))
            : h("p", { class: "lk-empty", text: "Nog geen decks. Maak er een met Nieuw deck." });
    els.home.replaceChildren(
        h(
            "div",
            { class: "lk-list-header" },
            h("button", { type: "button", class: "lk-btn-new", id: "lk-new", icon: "i-plus", text: "Nieuw deck" }),
            // Importing has its own page: most parents never need it.
            h("a", { class: "lk-btn-new", href: "/extra/reading-cards/import", icon: "i-upload", text: "Importeer" }),
        ),
        list,
        setupForm(deckById(selectedId)) ?? "",
    );
}

// ---------- a deck from JSON ----------

// A deck from JSON text, pasted or from a file. Says what is wrong with it.
async function importJson(text) {
    let deck;
    try {
        deck = jsonToDeck(text);
    } catch (err) {
        say(err instanceof DeckError ? err.message : "Deze JSON kon niet worden geïmporteerd.", { error: true });
        return false;
    }
    deck.name = uniqueName(
        deck.name,
        decks.map((d) => d.name),
    );
    deck.createdAt = Date.now();
    if (!(await storeDeck(deck, []))) return false;
    const pasted = $("lk-json-text");
    if (pasted) pasted.value = "";
    imported(
        deck,
        `Deck „${deck.name}" geïmporteerd: ${plural(deck.cards.length, "kaart", "kaarten")}. Neem de geluiden op via Bewerk.`,
    );
    return true;
}

// The new deck is chosen for when the parent goes back to the decks.
function imported(deck, message) {
    select(deck.id);
    say(message);
    const open = $("lk-open-deck");
    if (open) open.hidden = false;
}

// The import page: pasting JSON and copying the example.
root.addEventListener("click", async (e) => {
    const target = e.target.closest("button");
    if (!target || VIEW !== "import") return;
    if (target.id === "lk-json-import") {
        await importJson($("lk-json-text")?.value ?? "");
    } else if (target.id === "lk-json-copy") {
        try {
            await navigator.clipboard.writeText($("lk-json-example")?.textContent ?? "");
            say("Het voorbeeld is gekopieerd.");
        } catch {
            say("Kopiëren lukte niet. Selecteer het voorbeeld en kopieer het zelf.", { error: true });
        }
    }
});

els.home.addEventListener("click", async (e) => {
    const target = e.target.closest("button");
    if (!target) return;
    if (target.id === "lk-new") return newDeck();
    const id = target.closest("[data-deck-id]")?.dataset.deckId;
    const deck = deckById(id);
    switch (target.dataset.action) {
        case "select":
            select(id);
            duplicatingId = null;
            renderHome();
            els.home.querySelector(`[data-deck-id="${CSS.escape(id)}"] .deck-select-btn`)?.focus();
            break;
        case "edit":
            pushPageView(`#bewerk-${encodeURIComponent(id)}`);
            openEditor(id);
            break;
        case "duplicate":
            duplicatingId = duplicatingId === id ? null : id;
            renderHome();
            break;
        case "dup-cancel":
            duplicatingId = null;
            renderHome();
            break;
        case "export":
            if (deck) await exportDeck(deck);
            break;
        case "delete":
            if (deck) await deleteDeck(deck);
            break;
        default:
            break;
    }
});

async function newDeck() {
    const deck = blankDeck(
        uniqueName(
            "Nieuw deck",
            decks.map((d) => d.name),
        ),
    );
    deck.cards.push({ id: newId(), group: null, values: {} });
    await saveDeck(deck);
    select(deck.id);
    pushPageView(`#bewerk-${encodeURIComponent(deck.id)}`);
    openEditor(deck.id, { focusName: true });
}

async function duplicate(deck, name) {
    const copy = duplicateDeck(
        deck,
        uniqueName(
            name,
            decks.map((d) => d.name),
        ),
    );
    copy.practice = deck.practice;
    if (!(await storeDeck(copy, await db.soundsOf(deck.id)))) return;
    duplicatingId = null;
    select(copy.id);
    renderHome();
    say(`Kopie „${copy.name}" gemaakt.`);
    els.home.querySelector(`[data-deck-id="${CSS.escape(copy.id)}"] .deck-select-btn`)?.focus();
}

async function deleteDeck(deck) {
    const sounds = soundCount(deck);
    const extra = sounds > 0 ? ` en ${plural(sounds, "opname", "opnames")}` : "";
    if (!confirm(`Wil je het deck „${deck.name}"${extra} verwijderen?`)) return;
    await db.deleteDeck(deck.id);
    decks = decks.filter((d) => d.id !== deck.id);
    soundIds = new Set([...soundIds].filter((k) => !k.startsWith(`${deck.id}:`)));
    if (selectedId === deck.id) select(decks[0]?.id ?? null);
    renderHome();
    say(`Deck „${deck.name}" verwijderd.`);
}

// ---------- export and import ----------

async function exportDeck(deck) {
    say("Exporteren…");
    const sounds = new Map();
    for (const record of await db.soundsOf(deck.id)) {
        sounds.set(record.cardId, {
            bytes: new Uint8Array(await record.blob.arrayBuffer()),
            type: record.type,
            start: record.start,
            end: record.end,
        });
    }
    const zip = deckToArchive(deck, sounds);
    const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    const link = h("a", { href: url, download: `${slugify(deck.name)}.leeskaarten.zip`, hidden: true });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(`„${deck.name}" geëxporteerd, met ${plural(sounds.size, "opname", "opnames")}.`);
}

// A .zip from Exporteer or a .json file, picked or dropped.
async function importFromFile(file) {
    if (!file) return;
    // Checked before the file is read into memory.
    if (file.size > LIMITS.zipBytes) return say("Dit bestand is te groot.", { error: true });
    say("Importeren…");
    if (/\.json$/i.test(file.name) || file.type === "application/json") {
        if (file.size > LIMITS.deckJsonBytes) return say("Deze JSON is te groot.", { error: true });
        await importJson(await file.text());
        return;
    }
    let deck;
    let sounds;
    try {
        ({ deck, sounds } = await archiveToDeck(new Uint8Array(await file.arrayBuffer())));
    } catch (err) {
        // Only our own messages are shown; anything else is a browser's.
        return say(err instanceof DeckError ? err.message : "Dit bestand kon niet worden geïmporteerd.", {
            error: true,
        });
    }
    deck.name = uniqueName(
        deck.name,
        decks.map((d) => d.name),
    );
    deck.createdAt = Date.now();
    const records = sounds.map(({ bytes, ...s }) => ({ ...s, blob: new Blob([bytes], { type: s.type }) }));
    if (!(await storeDeck(deck, records))) return;
    imported(deck, `Deck „${deck.name}" geïmporteerd, met ${plural(sounds.length, "opname", "opnames")}.`);
}

// The file field and its drop area live on the import page only.
els.importFile?.addEventListener("change", () => {
    const file = els.importFile.files?.[0];
    els.importFile.value = "";
    importFromFile(file);
});

const drop = $("lk-drop");
if (drop) {
    // Entering a child element fires dragleave on the parent: count, so the
    // highlight only goes when the pointer really leaves the area.
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    drop.addEventListener("dragenter", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth++;
        drop.classList.add("is-dragging");
    });
    drop.addEventListener("dragover", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
    });
    drop.addEventListener("dragleave", () => {
        depth = Math.max(0, depth - 1);
        if (depth === 0) drop.classList.remove("is-dragging");
    });
    drop.addEventListener("drop", (e) => {
        e.preventDefault();
        depth = 0;
        drop.classList.remove("is-dragging");
        importFromFile(e.dataTransfer?.files?.[0]);
    });
    // A file dropped next to the area is ignored, not opened by the browser
    // in place of this page.
    for (const type of ["dragover", "drop"]) {
        document.addEventListener(type, (e) => {
            if (hasFiles(e) && !drop.contains(e.target)) e.preventDefault();
        });
    }
}

// ---------- practice setup ----------

// Printing starts with every card, independent of the saved practice round.
const layouts = [
    { columns: 4, rows: 6 },
    { columns: 3, rows: 5 },
    { columns: 2, rows: 4 },
];

function setupForm(deck) {
    if (!deck) return null;
    const p = normalizePractice(deck, printSettings ?? deck.practice);
    const chosen = new Set(p.cards);
    const readable = deck.cards.filter((c) => textOf(c));
    const form = h("form", { class: "lk-setup", id: "lk-setup", "aria-labelledby": "lk-setup-title" });
    form.append(h("h2", { id: "lk-setup-title", text: deck.name }));
    if (readable.length === 0) {
        form.append(
            h("p", { class: "lk-empty", text: "Dit deck heeft nog geen kaarten met tekst. Voeg ze toe via Bewerk." }),
        );
        return form;
    }

    form.append(
        h(
            "fieldset",
            {},
            h("legend", { text: "Wat wil je doen?" }),
            radio("use", "practice", !printSettings, "Oefenen"),
            radio("use", "print", !!printSettings, "Kaarten afdrukken"),
        ),
    );
    const cardsField = h("fieldset", { class: "lk-cards-field" }, h("legend", { text: "Welke kaarten?" }));
    const sections = cardsByGroup(deck)
        .map((s) => ({ ...s, cards: s.cards.filter((c) => textOf(c)) }))
        .filter((s) => s.cards.length);
    for (const section of sections) {
        const key = section.group?.id ?? "";
        const picked = section.cards.filter((c) => chosen.has(c.id)).length;
        const box = h("input", {
            type: "checkbox",
            "data-group": key,
            "aria-label": section.group?.name ?? "Zonder groep",
        });
        box.checked = picked === section.cards.length;
        box.indeterminate = picked > 0 && picked < section.cards.length;
        const open = openGroups.has(key) || sections.length === 1;
        const row = h(
            "div",
            { class: "lk-group-row" },
            h("label", { class: "lk-check" }, box, h("span", { text: section.group?.name ?? "Zonder groep" })),
            h("span", {
                class: "lk-count",
                text: picked === section.cards.length ? String(picked) : `${picked} van ${section.cards.length}`,
            }),
            sections.length > 1
                ? h("button", {
                      type: "button",
                      class: "lk-link",
                      "data-toggle-group": key,
                      "aria-expanded": String(open),
                      text: open ? "verberg" : "kies",
                  })
                : null,
        );
        cardsField.append(row);
        if (open) {
            cardsField.append(
                h(
                    "div",
                    { class: "lk-picks" },
                    section.cards.map((c) =>
                        h("button", {
                            type: "button",
                            class: "lk-pick",
                            "data-card": c.id,
                            "aria-pressed": String(chosen.has(c.id)),
                            text: textOf(c),
                        }),
                    ),
                ),
            );
        }
    }
    form.append(cardsField);

    const formsField = h("fieldset", {}, h("legend", { text: "Welke vormen?" }));
    for (const f of deck.forms) {
        const box = h("input", { type: "checkbox", "data-form": f.id });
        box.checked = p.forms.includes(f.id);
        formsField.append(h("label", { class: "lk-check" }, box, h("span", { text: f.label })));
    }
    if (p.forms.length > 1) {
        formsField.append(
            h(
                "div",
                { class: "lk-sub" },
                radio("together", "yes", p.together, printSettings ? "samen op één kaart" : "samen tonen"),
                radio(
                    "together",
                    "no",
                    !p.together,
                    printSettings ? "elke vorm op een aparte kaart" : "telkens één, willekeurig",
                ),
            ),
        );
    }
    form.append(formsField);
    form.append(lettersField());

    if (printSettings) {
        const { layout } = printSettings;
        const count = buildPrintCards(deck, p).length;
        const pages = Math.ceil(count / (layout.columns * layout.rows));
        form.append(
            h(
                "fieldset",
                {},
                h("legend", { text: "Kaarten per A4" }),
                layouts.map(({ columns, rows }, i) =>
                    radio(
                        "layout",
                        String(i),
                        layouts[i] === layout,
                        `${columns * rows} kaarten (${columns} × ${rows})`,
                    ),
                ),
            ),
            h("button", {
                type: "submit",
                class: "default-button primary",
                icon: "i-printer",
                disabled: !count,
                text: count
                    ? `Druk ${plural(count, "kaart", "kaarten")} af op ${plural(pages, "blad", "bladen")}`
                    : "Kies kaarten en vormen met tekst",
            }),
        );
        return form;
    }

    const minutes = h("input", {
        type: "number",
        id: "lk-minutes",
        min: "0.5",
        max: "30",
        step: "0.5",
        inputmode: "decimal",
        value: String(p.minutes),
        "aria-label": "Minuten voor tempolezen",
    });
    minutes.disabled = p.mode !== "tempo";
    form.append(
        h(
            "fieldset",
            {},
            h("legend", { text: "Hoe oefenen?" }),
            radio("mode", "calm", p.mode === "calm", "Zonder tijd"),
            radio("mode", "timer", p.mode === "timer", "Met timer"),
            h(
                "label",
                { class: "lk-check" },
                radioInput("mode", "tempo", p.mode === "tempo"),
                h("span", {}, "Tempolezen: zoveel mogelijk in "),
                minutes,
                h("span", { text: " min" }),
            ),
        ),
    );
    const shuffle = h("input", { type: "checkbox", id: "lk-shuffle" });
    shuffle.checked = p.shuffle;
    form.append(h("label", { class: "lk-check" }, shuffle, h("span", { text: "door elkaar" })));

    const count = buildRound(deck, p, () => 0).length;
    form.append(
        h("button", {
            type: "submit",
            class: "default-button primary lk-start",
            disabled: count === 0,
            text: count === 0 ? "Kies minstens één kaart" : `Start · ${plural(count, "kaart", "kaarten")}`,
        }),
    );
    return form;
}

function radioInput(name, value, checked) {
    const input = h("input", { type: "radio", name, value });
    input.checked = checked;
    return input;
}

function radio(name, value, checked, label) {
    return h("label", { class: "lk-check" }, radioInput(name, value, checked), h("span", { text: label }));
}

async function updateSelection(change) {
    const deck = deckById(selectedId);
    if (!deck) return;
    const p = normalizePractice(deck, printSettings ?? deck.practice);
    change(p, deck);
    if (printSettings) Object.assign(printSettings, practiceSettings(p));
    else deck.practice = practiceSettings(p);
    const focusKey = document.activeElement?.dataset;
    $("lk-setup")?.replaceWith(setupForm(deck));
    restoreFocus(focusKey);
    if (!printSettings) await saveDeck(deck);
}

function restoreFocus(data) {
    if (!data) return;
    for (const key of ["group", "form", "card", "toggleGroup"]) {
        if (data[key] === undefined) continue;
        const attr = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
        $("lk-setup")
            ?.querySelector(`[data-${attr}="${CSS.escape(data[key])}"]`)
            ?.focus();
        return;
    }
}

els.home.addEventListener("change", (e) => {
    const t = e.target;
    if (!t.closest?.("#lk-setup")) return;
    if (t.name === "use") {
        say("");
        const deck = deckById(selectedId);
        printSettings = t.value === "print" ? { layout: layouts[0] } : null;
        root.dataset.letters = currentLetters();
        $("lk-setup").replaceWith(setupForm(deck));
        $("lk-setup").querySelector("input[name=use]:checked").focus();
    } else if (t.name === "layout") {
        printSettings.layout = layouts[Number(t.value)];
        $("lk-setup").replaceWith(setupForm(deckById(selectedId)));
        $("lk-setup").querySelector("input[name=layout]:checked").focus();
    } else if (t.name === "letters") {
        chooseLetters(t.value);
    } else if (t.dataset.group !== undefined) {
        updateSelection((p, deck) => {
            const ids = deck.cards.filter((c) => (c.group ?? "") === t.dataset.group && textOf(c)).map((c) => c.id);
            const skip = new Set(p.skip);
            for (const id of ids) {
                if (t.checked) skip.delete(id);
                else skip.add(id);
            }
            p.skip = [...skip];
        });
    } else if (t.dataset.form !== undefined) {
        updateSelection((p) => {
            const set = new Set(p.forms);
            if (t.checked) set.add(t.dataset.form);
            else if (set.size > 1) set.delete(t.dataset.form);
            p.forms = [...set];
        });
    } else if (t.name === "together") {
        updateSelection((p) => {
            p.together = t.value === "yes";
        });
        $("lk-setup").querySelector("input[name=together]:checked").focus();
    } else if (t.name === "mode") {
        updateSelection((p) => {
            p.mode = t.value;
        });
    } else if (t.id === "lk-minutes") {
        updateSelection((p) => {
            const m = Number(t.value);
            if (Number.isFinite(m) && m >= 0.5 && m <= 30) p.minutes = m;
        });
    } else if (t.id === "lk-shuffle") {
        updateSelection((p) => {
            p.shuffle = t.checked;
        });
    }
});

els.home.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-card]");
    if (pick) {
        updateSelection((p) => {
            const skip = new Set(p.skip);
            if (skip.has(pick.dataset.card)) skip.delete(pick.dataset.card);
            else skip.add(pick.dataset.card);
            p.skip = [...skip];
        });
        return;
    }
    const toggle = e.target.closest("[data-toggle-group]");
    if (toggle) {
        const key = toggle.dataset.toggleGroup;
        if (openGroups.has(key)) openGroups.delete(key);
        else openGroups.add(key);
        updateSelection(() => {});
    }
});

els.home.addEventListener("submit", (e) => {
    if (e.target.id !== "lk-setup") return;
    e.preventDefault();
    if (printSettings) printCards(deckById(selectedId), printSettings);
    else startPractice();
});

// Keep the last row the same size even on a nearly empty page. Measure
// in physical units with the chosen font, before opening the print dialog.
async function printCards(deck, settings) {
    const cards = buildPrintCards(deck, settings);
    if (cards.length === 0) return;
    const { columns, rows } = settings.layout;
    const perPage = columns * rows;
    const sheets = h("div", {
        class: "lk lk-sheets",
        "data-letters": root.dataset.letters,
        "aria-hidden": "true",
        style: `--columns: ${columns}; --rows: ${rows}`,
    });
    for (let i = 0; i < cards.length; i += perPage) {
        sheets.append(
            h(
                "div",
                { class: "print-page" },
                cards.slice(i, i + perPage).map((forms) =>
                    h(
                        "div",
                        { class: "lk-cut" },
                        h(
                            "div",
                            {},
                            forms.map((text) => h("span", { text })),
                        ),
                    ),
                ),
            ),
        );
    }
    document.querySelector(".lk-sheets")?.remove();
    document.body.append(sheets);
    await document.fonts?.ready;
    if (!sheets.isConnected) return;
    // Batch reads and writes so a long deck only needs one layout per size.
    const overflows = (face) => face.scrollHeight > face.clientHeight || face.scrollWidth > face.clientWidth;
    let faces = [...sheets.querySelectorAll(".lk-cut > div")];
    for (let size = 36; size >= 10; size -= 2) {
        faces = faces.filter(overflows);
        if (faces.length === 0) break;
        for (const face of faces) face.style.fontSize = `${size}pt`;
    }
    if (faces.some(overflows)) {
        sheets.remove();
        say("De tekst past niet op de kaart. Kies minder kaarten per blad of minder vormen.", { error: true });
        els.status.scrollIntoView({ block: "nearest" });
        return;
    }
    say("");
    window.addEventListener("afterprint", () => sheets.remove(), { once: true });
    window.print();
}

// ---------- editor ----------

let editing = null; // the deck being edited
let saveTimer = 0;

function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        if (editing) saveDeck(editing);
    }, 300);
}

async function saveNow() {
    clearTimeout(saveTimer);
    if (editing) await saveDeck(editing);
}

// Choosing several cards at once, to move them to a group or delete them.
let selecting = false;
const picked = new Set(); // ids of the chosen cards

function openEditor(id, { focusName = false } = {}) {
    editing = structuredClone(deckById(id));
    if (!editing) return renderHome();
    selecting = false;
    picked.clear();
    show("editor");
    renderEditor();
    if (focusName) {
        const name = $("lk-deck-name");
        name?.focus();
        name?.select();
    }
}

function soundButton(card) {
    const has = hasSound(editing.id, card.id);
    const text = textOf(card) || "deze kaart";
    return h("button", {
        type: "button",
        class: `lk-snd${has ? " has" : ""}`,
        "data-record": card.id,
        "aria-label": has ? `Geluid van „${text}" beluisteren of opnieuw opnemen` : `Neem geluid op voor „${text}"`,
        title: has ? "Geluid beluisteren of opnieuw opnemen" : "Geluid opnemen",
        icon: has ? "i-volume" : "i-mic",
    });
}

function cardRow(card) {
    const row = h("li", { class: "lk-card-row", "data-card-id": card.id });
    const fields = h("div", { class: "lk-card-fields", style: `--lk-forms:${editing.forms.length}` });
    for (const f of editing.forms) {
        fields.append(
            h("input", {
                type: "text",
                class: "lk-card-input",
                "data-form-id": f.id,
                maxlength: "120",
                value: card.values[f.id] ?? "",
                "aria-label": f.label,
                placeholder: f.label,
                autocapitalize: "off",
                spellcheck: "false",
            }),
        );
    }
    const pick = h("input", {
        type: "checkbox",
        class: "lk-pick-box",
        "data-pick": card.id,
        "aria-label": `Kies „${textOf(card) || "deze kaart"}"`,
    });
    pick.checked = picked.has(card.id);
    row.append(
        selecting
            ? pick
            : h("button", {
                  type: "button",
                  class: "lk-grip",
                  "data-grip": card.id,
                  "aria-label": `Verplaats „${textOf(card) || "deze kaart"}": sleep, of gebruik pijl omhoog en omlaag`,
                  title: "Sleep om te verplaatsen",
                  icon: "i-grip",
              }),
        fields,
        soundButton(card),
        h("button", {
            type: "button",
            class: "lk-btn-sm",
            "data-more": card.id,
            "aria-expanded": "false",
            "aria-label": `Meer voor „${textOf(card) || "deze kaart"}"`,
            icon: "i-more",
        }),
    );
    return row;
}

function moreRow(card) {
    const select = h(
        "select",
        { "data-move": card.id },
        h("option", { value: "", text: "Zonder groep" }),
        editing.groups.map((g) => h("option", { value: g.id, text: g.name })),
    );
    select.value = card.group ?? "";
    return h(
        "li",
        { class: "lk-more", "data-more-for": card.id },
        h("label", {}, h("span", { text: "Zet in groep " }), select),
        h("button", {
            type: "button",
            class: "lk-link lk-danger",
            "data-delete-card": card.id,
            icon: "i-trash",
            text: "kaart verwijderen",
        }),
    );
}

function renderEditor() {
    const deck = editing;
    const forms = h(
        "fieldset",
        { class: "lk-forms" },
        h("legend", { text: "Vormen: wat staat er op een kaart?" }),
        h("p", {
            class: "lk-hint",
            text: 'Een kaart toont hetzelfde op één of meer manieren. Elke manier is een vorm met een eigen naam, zoals „klein" en „hoofdletter", of „woord" en „met lidwoord". Elke vorm is een kolom in de lijsten hieronder. Voor het oefenen kies je welke vormen je toont.',
        }),
        h(
            "div",
            { class: "lk-form-list" },
            deck.forms.map((f) =>
                h(
                    "span",
                    { class: "lk-form" },
                    h("input", {
                        type: "text",
                        class: "lk-form-input",
                        "data-form-label": f.id,
                        maxlength: "40",
                        value: f.label,
                        "aria-label": `Naam van vorm „${f.label}"`,
                    }),
                    deck.forms.length > 1
                        ? h("button", {
                              type: "button",
                              class: "lk-btn-sm",
                              "data-remove-form": f.id,
                              "aria-label": `Vorm „${f.label}" verwijderen`,
                              title: "Vorm verwijderen",
                              icon: "i-x",
                          })
                        : null,
                ),
            ),
            h("button", {
                type: "button",
                class: "lk-link",
                id: "lk-add-form",
                icon: "i-plus",
                text: "vorm toevoegen",
            }),
        ),
    );
    // The names of the forms above each list of cards, as column headings.
    const columns = () =>
        h(
            "div",
            { class: "lk-card-row lk-cols", "aria-hidden": "true" },
            h("span"),
            h(
                "div",
                { class: "lk-card-fields", style: `--lk-forms:${deck.forms.length}` },
                deck.forms.map((f) => h("span", { "data-col": f.id, text: f.label })),
            ),
        );

    const sections = cardsByGroup(deck);
    if (!sections.some((s) => s.group === null)) sections.push({ group: null, cards: [] });
    const groupBlocks = sections.map((s, i) => {
        const key = s.group?.id ?? "";
        const head = s.group
            ? h(
                  "div",
                  { class: "lk-group-head", style: `--lk-group:var(--kind-${(i % 6) + 1})` },
                  h("input", {
                      type: "text",
                      class: "lk-group-input",
                      "data-group-name": key,
                      maxlength: "80",
                      value: s.group.name,
                      "aria-label": "Naam van de groep",
                  }),
                  h("button", {
                      type: "button",
                      class: "lk-btn-sm",
                      "data-remove-group": key,
                      "aria-label": `Groep „${s.group.name}" verwijderen (de kaarten blijven)`,
                      title: "Groep verwijderen; de kaarten blijven",
                      icon: "i-trash",
                  }),
              )
            : h(
                  "div",
                  { class: "lk-group-head lk-loose" },
                  h("h2", { text: "Zonder groep" }),
                  s.cards.length > 0 && !selecting
                      ? h("button", {
                            type: "button",
                            class: "lk-link",
                            id: "lk-name-loose",
                            text: "geef deze groep een naam",
                        })
                      : null,
              );
        return h(
            "section",
            {
                class: "lk-group",
                "data-section": key,
                // Without cards "Zonder groep" only shows while dragging,
                // as a place to drop a card.
                hidden: s.group === null && s.cards.length === 0 && deck.groups.length > 0,
            },
            head,
            selecting && s.cards.length > 0
                ? h("button", {
                      type: "button",
                      class: "lk-link lk-pick-all",
                      "data-pick-group": key,
                      text: s.cards.every((c) => picked.has(c.id)) ? "kies geen" : "kies alle",
                  })
                : null,
            s.cards.length > 0 ? columns() : null,
            h("ul", { class: "lk-card-list", role: "list" }, s.cards.map(cardRow)),
            h("button", { type: "button", class: "lk-link", "data-add-card": key, icon: "i-plus", text: "kaart" }),
        );
    });

    const missing = deck.cards.filter((c) => textOf(c) && !hasSound(deck.id, c.id)).length;
    els.editor.replaceChildren(
        h(
            "div",
            { class: "lk-editor" },
            h(
                "div",
                { class: "field" },
                h("label", { for: "lk-deck-name", text: "Naam van het deck" }),
                h("input", { type: "text", id: "lk-deck-name", maxlength: "80", value: deck.name }),
            ),
            forms,
            deck.cards.length > 1
                ? h(
                      "div",
                      { class: "lk-tools" },
                      h("p", {
                          class: "lk-hint",
                          text: selecting
                              ? "Vink de kaarten aan en kies onderaan wat ermee moet gebeuren."
                              : "Sleep een kaart aan de greep naar een andere plaats of een andere groep. Met de microfoon neem je een geluid op, onder de drie puntjes staat meer.",
                      }),
                      h("button", {
                          type: "button",
                          class: "default-button",
                          id: "lk-select-toggle",
                          "aria-pressed": String(selecting),
                          text: selecting ? "Klaar met kiezen" : "Meerdere kaarten kiezen",
                      }),
                  )
                : null,
            groupBlocks,
            selecting ? bulkBar() : null,
            h(
                "div",
                { class: "button-row lk-editor-actions" },
                h("button", {
                    type: "button",
                    class: "default-button",
                    id: "lk-add-group",
                    icon: "i-plus",
                    text: "nieuwe groep",
                }),
                h("button", {
                    type: "button",
                    class: "default-button",
                    id: "lk-record-all",
                    disabled: missing === 0,
                    icon: "i-mic",
                    text: missing ? `alles opnemen (${missing})` : "alles opgenomen",
                }),
                h("button", { type: "button", class: "default-button primary", id: "lk-editor-done", text: "Klaar" }),
            ),
            h("p", {
                class: "lk-hint",
                text: "Alles wordt meteen bewaard op dit toestel. Wis je de websitegegevens van de browser, dan zijn de decks en opnames weg.",
            }),
        ),
    );
}

// What to do with the chosen cards; stays in view at the bottom of the screen.
function bulkBar() {
    const move = h(
        "select",
        { id: "lk-bulk-move", "aria-label": "Zet de gekozen kaarten in een groep" },
        h("option", { value: "", text: "Zet in groep…" }),
        editing.groups.map((g) => h("option", { value: `g:${g.id}`, text: g.name })),
        h("option", { value: "loose", text: "Zonder groep" }),
        h("option", { value: "new", text: "Nieuwe groep…" }),
    );
    move.disabled = picked.size === 0;
    return h(
        "div",
        { class: "lk-bulk", id: "lk-bulk", role: "group", "aria-label": "Gekozen kaarten" },
        h("span", { id: "lk-bulk-count", "aria-live": "polite", text: `${picked.size} gekozen` }),
        move,
        h("button", {
            type: "button",
            class: "default-button lk-danger",
            id: "lk-bulk-delete",
            disabled: picked.size === 0,
            icon: "i-trash",
            text: "Verwijder",
        }),
    );
}

// After a tick: the bar and the "kies alle" links, without a full redraw.
function updateBulk() {
    const count = $("lk-bulk-count");
    if (count) count.textContent = `${picked.size} gekozen`;
    for (const id of ["lk-bulk-move", "lk-bulk-delete"]) {
        const el = $(id);
        if (el) el.disabled = picked.size === 0;
    }
    for (const link of els.editor.querySelectorAll("[data-pick-group]")) {
        const boxes = [...link.closest("section").querySelectorAll("[data-pick]")];
        link.textContent = boxes.every((b) => b.checked) ? "kies geen" : "kies alle";
    }
}

async function bulkMove(value) {
    if (!editing || picked.size === 0 || !value) return;
    let groupId = value.startsWith("g:") ? value.slice(2) : null;
    if (value === "new") {
        groupId = newId();
        editing.groups.push({ id: groupId, name: `Groep ${editing.groups.length + 1}` });
    }
    const count = placeCards(editing, picked, groupId);
    const name = editing.groups.find((g) => g.id === groupId)?.name;
    picked.clear();
    renderEditor();
    await saveNow();
    say(`${plural(count, "kaart", "kaarten")} ${name ? `in „${name}" gezet` : "zonder groep gezet"}.`);
    if (value === "new") {
        const input = els.editor.querySelector(`[data-group-name="${CSS.escape(groupId)}"]`);
        input?.focus();
        input?.select();
    }
}

async function bulkDelete() {
    if (!editing || picked.size === 0) return;
    const ids = [...picked];
    const sounds = ids.filter((id) => hasSound(editing.id, id));
    const extra = sounds.length > 0 ? ` en ${plural(sounds.length, "opname", "opnames")}` : "";
    if (!confirm(`${plural(ids.length, "kaart", "kaarten")}${extra} verwijderen?`)) return;
    removeCards(editing, ids);
    for (const id of sounds) {
        await db.deleteSound(editing.id, id).catch(() => {});
        soundIds.delete(`${editing.id}:${id}`);
    }
    picked.clear();
    renderEditor();
    await saveNow();
    say(`${plural(ids.length, "kaart", "kaarten")} verwijderd.`);
}

function focusLater(selector) {
    queueMicrotask(() => els.editor.querySelector(selector)?.focus());
}

els.editor.addEventListener("input", (e) => {
    const t = e.target;
    if (!editing) return;
    if (t.id === "lk-deck-name") editing.name = t.value.slice(0, 80);
    else if (t.dataset.formLabel) {
        const f = editing.forms.find((x) => x.id === t.dataset.formLabel);
        if (f) {
            f.label = t.value.slice(0, 40);
            const id = CSS.escape(f.id);
            for (const col of els.editor.querySelectorAll(`[data-col="${id}"]`)) col.textContent = f.label;
            for (const input of els.editor.querySelectorAll(`[data-form-id="${id}"]`)) {
                input.placeholder = f.label;
                input.setAttribute("aria-label", f.label);
            }
        }
    } else if (t.dataset.groupName) {
        const g = editing.groups.find((x) => x.id === t.dataset.groupName);
        if (g) g.name = t.value.slice(0, 80);
    } else if (t.dataset.formId) {
        const card = editing.cards.find((c) => c.id === t.closest("[data-card-id]")?.dataset.cardId);
        if (card) {
            const text = t.value.slice(0, 120);
            if (text.trim()) card.values[t.dataset.formId] = text;
            else delete card.values[t.dataset.formId];
        }
    } else return;
    saveSoon();
});

// Names left empty get a sensible one back when the field is left.
els.editor.addEventListener("focusout", (e) => {
    const t = e.target;
    if (!editing) return;
    if (t.id === "lk-deck-name" && !t.value.trim()) {
        editing.name = "Naamloos deck";
        t.value = editing.name;
    } else if (t.dataset.formLabel && !t.value.trim()) {
        const f = editing.forms.find((x) => x.id === t.dataset.formLabel);
        if (f) t.value = f.label = "vorm";
    } else if (t.dataset.groupName && !t.value.trim()) {
        const g = editing.groups.find((x) => x.id === t.dataset.groupName);
        if (g) t.value = g.name = "Groep";
    } else return;
    saveSoon();
});

els.editor.addEventListener("change", async (e) => {
    const t = e.target;
    if (!editing) return;
    if (t.dataset.pick) {
        if (t.checked) picked.add(t.dataset.pick);
        else picked.delete(t.dataset.pick);
        return updateBulk();
    }
    if (t.id === "lk-bulk-move") return bulkMove(t.value);
    if (!t.dataset.move) return;
    placeCard(editing, t.dataset.move, t.value);
    renderEditor();
    await saveNow();
    focusLater(`[data-more="${CSS.escape(t.dataset.move)}"]`);
});

// Clicks on the tools around the card lists: choosing several cards, and
// naming "Zonder groep". Returns whether the click was one of these.
async function toolClick(t, deck) {
    if (t.id === "lk-select-toggle") {
        selecting = !selecting;
        picked.clear();
        renderEditor();
        focusLater("#lk-select-toggle");
        return true;
    }
    if (t.dataset.pickGroup !== undefined) {
        const boxes = [...t.closest("section").querySelectorAll("[data-pick]")];
        const all = boxes.every((b) => b.checked);
        for (const box of boxes) {
            box.checked = !all;
            if (all) picked.delete(box.dataset.pick);
            else picked.add(box.dataset.pick);
        }
        updateBulk();
        return true;
    }
    if (t.id === "lk-bulk-delete") {
        await bulkDelete();
        return true;
    }
    if (t.id === "lk-name-loose") {
        const id = groupLoose(deck, `Groep ${deck.groups.length + 1}`);
        if (!id) return true;
        renderEditor();
        await saveNow();
        const input = els.editor.querySelector(`[data-group-name="${CSS.escape(id)}"]`);
        input?.focus();
        input?.select();
        return true;
    }
    return false;
}

els.editor.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t || !editing) return;
    const deck = editing;
    if (t.id === "lk-editor-done") {
        await saveNow();
        editing = null;
        backHome();
        return;
    }
    if (await toolClick(t, deck)) return;
    if (t.id === "lk-add-form") {
        if (deck.forms.length >= 8) return say("Een deck kan hoogstens 8 vormen hebben.");
        const id = newId();
        deck.forms.push({ id, label: `vorm ${deck.forms.length + 1}` });
        renderEditor();
        await saveNow();
        focusLater(`[data-form-label="${CSS.escape(id)}"]`);
        return;
    }
    if (t.dataset.removeForm) {
        const f = deck.forms.find((x) => x.id === t.dataset.removeForm);
        if (!f || !confirm(`Vorm „${f.label}" en de tekst ervan op alle kaarten verwijderen?`)) return;
        removeForm(deck, f.id);
        renderEditor();
        await saveNow();
        return;
    }
    if (t.id === "lk-add-group") {
        const id = newId();
        deck.groups.push({ id, name: `Groep ${deck.groups.length + 1}` });
        deck.cards.push({ id: newId(), group: id, values: {} });
        renderEditor();
        await saveNow();
        focusLater(`[data-group-name="${CSS.escape(id)}"]`);
        return;
    }
    if (t.dataset.removeGroup) {
        removeGroup(deck, t.dataset.removeGroup);
        renderEditor();
        await saveNow();
        return;
    }
    if (t.dataset.addCard !== undefined) {
        const card = { id: newId(), group: t.dataset.addCard || null, values: {} };
        deck.cards.push(card);
        placeCard(deck, card.id, card.group);
        renderEditor();
        await saveNow();
        focusLater(`[data-card-id="${CSS.escape(card.id)}"] input`);
        return;
    }
    if (t.dataset.more) {
        const row = t.closest("li");
        const open = row.nextElementSibling?.dataset.moreFor === t.dataset.more;
        if (open) row.nextElementSibling.remove();
        else row.after(moreRow(deck.cards.find((c) => c.id === t.dataset.more)));
        t.setAttribute("aria-expanded", String(!open));
        return;
    }
    if (t.dataset.deleteCard) {
        const id = t.dataset.deleteCard;
        deck.cards = deck.cards.filter((c) => c.id !== id);
        if (hasSound(deck.id, id)) {
            await db.deleteSound(deck.id, id);
            soundIds.delete(`${deck.id}:${id}`);
        }
        renderEditor();
        await saveNow();
        return;
    }
    if (t.dataset.record) {
        await saveNow();
        openRecorder([t.dataset.record]);
        return;
    }
    if (t.id === "lk-record-all") {
        await saveNow();
        const queue = deck.cards.filter((c) => textOf(c) && !hasSound(deck.id, c.id)).map((c) => c.id);
        if (queue.length > 0) openRecorder(queue);
    }
});

// ---------- moving cards ----------
//
// A card is dragged by its grip to another place or another group, with a
// mouse, a finger or a pen (pointer events, the grip keeps the pointer). The
// row follows the pointer and a line shows where it lands. On the keyboard
// the arrow keys on a grip do the same, one step at a time.

let drag = null; // { id, row, grip, pointerId, startY, startScroll, y, moved, target, frame }

function whereText(card) {
    const group = editing.groups.find((g) => g.id === card.group);
    const peers = editing.cards.filter((c) => c.group === card.group);
    const place = `plaats ${peers.indexOf(card) + 1} van ${peers.length}`;
    return `„${textOf(card) || "De kaart"}" staat nu ${group ? `in „${group.name}"` : "zonder groep"}, ${place}.`;
}

// Redraws the editor where it is, then says where the card went.
function cardMoved(id) {
    const scrollY = window.scrollY;
    renderEditor();
    window.scrollTo(0, scrollY);
    saveNow();
    els.editor.querySelector(`[data-grip="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    const card = editing.cards.find((c) => c.id === id);
    if (card) say(whereText(card));
}

function clearDropMarks() {
    for (const el of els.editor.querySelectorAll(".lk-drop-before, .lk-drop-end, .lk-drop-in")) {
        el.classList.remove("lk-drop-before", "lk-drop-end", "lk-drop-in");
    }
}

function updateDrag() {
    const d = drag;
    d.row.style.transform = `translateY(${d.y - d.startY + window.scrollY - d.startScroll}px)`;
    const box = els.editor.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const section = document.elementFromPoint(x, d.y)?.closest?.("[data-section]");
    // Between two groups the last place stays marked.
    if (!section) return;
    const rows = [...section.querySelectorAll(".lk-card-row[data-card-id]")].filter((r) => r !== d.row);
    const before = rows.find((r) => {
        const b = r.getBoundingClientRect();
        return d.y < b.top + b.height / 2;
    });
    d.target = { group: section.dataset.section || null, before: before?.dataset.cardId ?? null };
    clearDropMarks();
    section.classList.add("lk-drop-in");
    if (before) before.classList.add("lk-drop-before");
    else section.querySelector(".lk-card-list").classList.add("lk-drop-end");
}

// Near the top or bottom edge the page scrolls along, faster closer to it.
function dragFrame() {
    if (!drag) return;
    const edge = 72;
    const over = drag.y < edge ? drag.y - edge : Math.max(0, drag.y - (window.innerHeight - edge));
    if (over !== 0 && drag.moved) {
        window.scrollBy(0, over / 4);
        updateDrag();
    }
    drag.frame = requestAnimationFrame(dragFrame);
}

function endDrag(drop) {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.frame);
    if (d.grip.hasPointerCapture?.(d.pointerId)) d.grip.releasePointerCapture(d.pointerId);
    els.editor.classList.remove("is-dragging");
    if (!d.moved) return;
    if (drop && d.target && editing) placeCard(editing, d.id, d.target.group, d.target.before);
    if (editing) cardMoved(d.id);
}

els.editor.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest?.("[data-grip]");
    if (!grip || !editing || drag || (e.pointerType === "mouse" && e.button !== 0)) return;
    // No text selection and no scrolling by touch; focus is kept for the keys.
    e.preventDefault();
    grip.focus({ preventScroll: true });
    try {
        grip.setPointerCapture(e.pointerId);
    } catch {
        // Without capture the drag still works while the pointer stays over
        // the editor.
    }
    drag = {
        id: grip.dataset.grip,
        row: grip.closest(".lk-card-row"),
        grip,
        pointerId: e.pointerId,
        startY: e.clientY,
        startScroll: window.scrollY,
        y: e.clientY,
        moved: false,
        target: null,
        frame: requestAnimationFrame(dragFrame),
    };
});

els.editor.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.y = e.clientY;
    if (!drag.moved) {
        if (Math.abs(drag.y - drag.startY) < 4) return;
        drag.moved = true;
        for (const more of els.editor.querySelectorAll(".lk-more")) more.remove();
        for (const section of els.editor.querySelectorAll("[data-section][hidden]")) section.hidden = false;
        els.editor.classList.add("is-dragging");
        drag.row.classList.add("lk-dragging");
    }
    updateDrag();
});

els.editor.addEventListener("pointerup", (e) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
});
els.editor.addEventListener("pointercancel", (e) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(false);
});
els.editor.addEventListener("lostpointercapture", (e) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(false);
});

els.editor.addEventListener("keydown", (e) => {
    if (drag && e.key === "Escape") {
        e.preventDefault();
        endDrag(false);
        return;
    }
    const id = e.target.dataset?.grip;
    if (!id || !editing || drag || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    if (stepCard(editing, id, e.key === "ArrowUp" ? -1 : 1)) cardMoved(id);
});

// ---------- sound playback ----------
//
// Recordings play through Web Audio so the silence before and after the
// voice can be skipped exactly (`start`/`end` stored with the recording).

let audioCtx = null;
let playing = null;
const decoded = new Map(); // sound id -> AudioBuffer

function context() {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
}

function stopSound() {
    try {
        playing?.stop();
    } catch {
        // Already stopped.
    }
    playing = null;
}

// The loudest sample between two moments of a decoded recording.
function peakOf(buffer, start, end) {
    const from = Math.max(0, Math.floor(start * buffer.sampleRate));
    const to = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
    let peak = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = from; i < to; i++) {
            const v = Math.abs(data[i]);
            if (v > peak) peak = v;
        }
    }
    return peak;
}

async function playRecord(record) {
    stopSound();
    const ctx = context();
    let buffer = decoded.get(record.id);
    if (!buffer) {
        buffer = await ctx.decodeAudioData(await record.blob.arrayBuffer());
        decoded.set(record.id, buffer);
    }
    const start = Math.min(record.start ?? 0, buffer.duration);
    const end = record.end && record.end > start ? Math.min(record.end, buffer.duration) : buffer.duration;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // A soft recording is played somewhat louder, never much: a big boost
    // turns the background into static.
    const gain = ctx.createGain();
    gain.gain.value = playbackGain(peakOf(buffer, start, end));
    source.connect(gain).connect(ctx.destination);
    source.start(0, start, end - start);
    playing = source;
    return new Promise((resolve) => {
        source.onended = resolve;
    });
}

async function playCard(deckId, cardId) {
    const record = await db.getSound(deckId, cardId);
    if (!record) return;
    try {
        await playRecord(record);
    } catch {
        say("Dit geluid kan op dit toestel niet afspelen.", { error: true });
    }
}

// ---------- recording dialog ----------

const recorder = {
    queue: [],
    index: 0,
    attempt: 0, // counts starts and cancels, so a late microphone answer is dropped
    state: "idle", // idle | asking | recording | review | error
    pending: null, // { blob, type, start, end } after a recording
    error: "",
    media: null, // { stream, recorder, chunks, ctx, analyser, frame, t0, samples }
};

function currentCard() {
    return editing?.cards.find((c) => c.id === recorder.queue[recorder.index]) ?? null;
}

function openRecorder(queue) {
    recorder.queue = queue;
    recorder.index = 0;
    recorder.state = "idle";
    recorder.pending = null;
    renderRecorder();
    if (!els.recorder.open) els.recorder.showModal();
    recordIfNew();
}

// A card without a sound is recorded at once, no extra tap: the silence
// before the voice is skipped anyway. A card that has one waits, so it can
// be listened to first.
function recordIfNew() {
    const card = currentCard();
    if (card && els.recorder.open && !hasSound(editing.id, card.id)) startRecording();
}

// Every way out (close, Escape, the last card saved) comes through here, so the
// editor always shows the new sounds; the dialog's own `close` event is not
// relied on, it does not reach every browser in time.
function closeRecorder() {
    cancelRecording();
    stopSound();
    recorder.pending = null;
    if (els.recorder.open) els.recorder.close();
    if (!editing) return;
    const scrollY = window.scrollY;
    renderEditor();
    window.scrollTo(0, scrollY);
    const id = recorder.queue[recorder.index] ?? recorder.queue.at(-1);
    if (id) focusLater(`[data-record="${CSS.escape(id)}"]`);
}

els.recorder.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeRecorder();
});

function recButton(label, attrs, text) {
    return h("button", { type: "button", ...attrs, "aria-label": label, text });
}

function renderRecorder() {
    const card = currentCard();
    if (!card) return closeRecorder();
    const has = hasSound(editing.id, card.id);
    const many = recorder.queue.length > 1;
    const texts = editing.forms.map((f) => card.values[f.id]).filter(Boolean);
    const head = h(
        "div",
        { class: "lk-rec-head" },
        h("h2", {
            id: "lk-rec-title",
            text: many
                ? `Geluid voor kaart ${recorder.index + 1} van ${recorder.queue.length}`
                : "Geluid voor deze kaart",
        }),
        h("button", { type: "button", class: "lk-btn-sm", "data-rec": "close", "aria-label": "Sluiten", icon: "i-x" }),
    );
    const show = h(
        "div",
        { class: "lk-rec-card" },

        texts.length > 0 ? texts.map((t) => h("span", { text: t })) : h("span", { text: "…" }),
    );
    const body = h("div", { class: "lk-rec-body" });
    const nextCard = editing.cards.find((c) => c.id === recorder.queue[recorder.index + 1]);
    switch (recorder.state) {
        case "asking":
            body.append(
                h("p", {
                    class: "lk-rec-note",
                    text: "De browser vraagt nu of deze pagina de microfoon mag gebruiken. Het geluid blijft op dit toestel.",
                }),
            );
            break;
        case "recording":
            body.append(
                h(
                    "div",
                    { class: "lk-meter", id: "lk-meter", "aria-hidden": "true" },
                    Array.from({ length: 12 }, () => h("i")),
                ),
                recButton("Stop met opnemen", { class: "lk-rec-big is-stop", "data-rec": "stop" }, "■"),
                h("p", { class: "lk-rec-note", id: "lk-rec-time", text: "Opnemen… 0:00" }),
                h("p", { class: "lk-rec-note", text: "Spreek de kaart één keer duidelijk uit en tik dan ■." }),
            );
            if (many) body.append(skipButton(nextCard));
            break;
        case "review":
            body.append(
                h("p", {
                    class: "lk-rec-note",
                    text: `${(recorder.pending.end - recorder.pending.start).toFixed(1).replace(".", ",")} s · stilte voor en na wordt overgeslagen`,
                }),
                h(
                    "div",
                    { class: "button-row" },
                    h("button", {
                        type: "button",
                        class: "default-button",
                        "data-rec": "listen-pending",
                        icon: "i-volume",
                        text: "Luister",
                    }),
                    h("button", { type: "button", class: "default-button", "data-rec": "record", text: "Opnieuw" }),
                ),
                h("button", {
                    type: "button",
                    class: "default-button primary",
                    "data-rec": "save",
                    icon: "i-check",
                    text: nextCard ? `Bewaar en volgende: ${textOf(nextCard)}` : "Bewaar",
                }),
            );
            break;
        case "error":
            body.append(
                h("p", { class: "lk-rec-error", role: "alert", text: recorder.error }),
                h("button", {
                    type: "button",
                    class: "default-button",
                    "data-rec": "record",
                    text: "Opnieuw proberen",
                }),
            );
            break;
        default:
            body.append(
                recButton(has ? "Opnieuw opnemen" : "Opnemen", { class: "lk-rec-big", "data-rec": "record" }, "●"),
                h("p", {
                    class: "lk-rec-note",
                    text: has
                        ? "Tik ● om het geluid opnieuw op te nemen."
                        : `Tik ●${TOUCH_ONLY ? "" : " (of druk R)"} en spreek de kaart één keer duidelijk uit. Het geluid blijft op dit toestel.`,
                }),
            );
            if (has) {
                body.append(
                    h(
                        "div",
                        { class: "button-row" },
                        h("button", {
                            type: "button",
                            class: "default-button",
                            "data-rec": "listen",
                            icon: "i-volume",
                            text: "Luister",
                        }),
                        h("button", {
                            type: "button",
                            class: "default-button lk-danger",
                            "data-rec": "delete",
                            icon: "i-trash",
                            text: "Geluid wissen",
                        }),
                    ),
                );
            }
            if (many) {
                body.append(
                    h("button", {
                        type: "button",
                        class: "lk-link",
                        "data-rec": "skip",
                        text: nextCard ? `Sla over: ${textOf(nextCard)}` : "Klaar",
                    }),
                );
            }
    }
    els.recorder.replaceChildren(h("div", { class: "lk-rec" }, head, show, body));
    els.recorder.querySelector("[data-rec='stop'], [data-rec='save'], [data-rec='record']")?.focus();
}

els.recorder.addEventListener("click", async (e) => {
    const action = e.target.closest("[data-rec]")?.dataset.rec;
    const card = currentCard();
    if (!action || !card) return;
    if (action === "close") closeRecorder();
    else if (action === "record") startRecording();
    else if (action === "stop") stopRecording();
    else if (action === "listen") playCard(editing.id, card.id);
    else if (action === "listen-pending") playPending();
    else if (action === "save") saveRecording();
    else if (action === "skip") advanceRecorder();
    else if (action === "delete") {
        await db.deleteSound(editing.id, card.id);
        soundIds.delete(`${editing.id}:${card.id}`);
        decoded.delete(`${editing.id}:${card.id}`);
        renderRecorder();
    }
});

els.recorder.addEventListener("keydown", (e) => {
    if (e.key !== "r" && e.key !== "R") return;
    if (e.target.matches?.("input, textarea")) return;
    e.preventDefault();
    if (recorder.state === "recording") stopRecording();
    else if (recorder.state !== "asking") startRecording();
});

function skipButton(nextCard) {
    return h("button", {
        type: "button",
        class: "lk-link",
        "data-rec": "skip",
        text: nextCard ? `Sla over: ${textOf(nextCard)}` : "Sla over",
    });
}

function advanceRecorder() {
    cancelRecording();
    stopSound();
    recorder.pending = null;
    recorder.state = "idle";
    recorder.index++;
    if (recorder.index >= recorder.queue.length) return closeRecorder();
    renderRecorder();
    recordIfNew();
}

function pickMimeType() {
    for (const type of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) {
        if (window.MediaRecorder?.isTypeSupported?.(type)) return type;
    }
    return "";
}

function recordError(err) {
    if (!window.isSecureContext) return "Opnemen kan alleen via een beveiligde verbinding (https).";
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return "Opnemen werkt niet in deze browser.";
    if (err?.name === "NotAllowedError" || err?.name === "SecurityError") {
        return "De microfoon is niet toegestaan. Sta de microfoon toe voor deze website in de instellingen van de browser en probeer opnieuw.";
    }
    if (err?.name === "NotFoundError") return "Er is geen microfoon gevonden.";
    return "Opnemen lukte niet. Probeer het opnieuw.";
}

async function startRecording() {
    cancelRecording();
    stopSound();
    // Still inside the tap or key press: lets the recording play back by
    // itself afterwards where sound needs a gesture first (iOS).
    context();
    recorder.pending = null;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        recorder.state = "error";
        recorder.error = recordError(null);
        return renderRecorder();
    }
    recorder.state = "asking";
    const attempt = ++recorder.attempt;
    renderRecorder();
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            // The browser's voice processing gives a clean, well-levelled
            // voice. Without it the raw signal of many microphones is soft
            // and full of hiss. A soft last sound ("op", "ik") is kept by
            // recording on for a moment after ■, not by switching this off.
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
    } catch (err) {
        if (recorder.attempt !== attempt) return;
        recorder.state = "error";
        recorder.error = recordError(err);
        return renderRecorder();
    }
    if (!els.recorder.open || recorder.attempt !== attempt || recorder.state !== "asking") {
        for (const track of stream.getTracks()) track.stop();
        return;
    }
    const mimeType = pickMimeType();
    const media = {
        stream,
        recorder: new MediaRecorder(stream, mimeType ? { mimeType } : undefined),
        chunks: [],
        ctx: new (window.AudioContext || window.webkitAudioContext)(),
        samples: [],
        t0: performance.now(),
        frame: 0,
        mimeType,
    };
    // Made after the microphone prompt, so possibly not running yet.
    media.ctx.resume?.().catch(() => {});
    media.analyser = media.ctx.createAnalyser();
    media.analyser.fftSize = 1024;
    media.ctx.createMediaStreamSource(stream).connect(media.analyser);
    media.recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) media.chunks.push(ev.data);
    };
    recorder.media = media;
    recorder.state = "recording";
    renderRecorder();
    media.recorder.start();
    media.t0 = performance.now();
    const data = new Float32Array(media.analyser.fftSize);
    const bars = [...($("lk-meter")?.children ?? [])];
    let loudest = 0.01;
    const tick = () => {
        if (recorder.media !== media) return;
        media.analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += v * v;
        const level = Math.sqrt(sum / data.length);
        const t = (performance.now() - media.t0) / 1000;
        media.samples.push({ t, level });
        // Relative to the loudest moment so far, so a soft microphone
        // moves the meter as well.
        loudest = Math.max(loudest * 0.995, level, 0.01);
        const shown = Math.min(1, level / loudest);
        bars.forEach((bar, i) => {
            const wave = 0.55 + 0.45 * Math.sin(i * 1.7 + t * 9);
            bar.style.blockSize = `${Math.max(3, Math.round(shown * wave * 32))}px`;
        });
        const time = $("lk-rec-time");
        if (time) time.textContent = `Opnemen… ${formatDuration(t * 1000)}`;
        media.frame = requestAnimationFrame(tick);
    };
    media.frame = requestAnimationFrame(tick);
}

function releaseMedia(media) {
    cancelAnimationFrame(media.frame);
    for (const track of media.stream.getTracks()) track.stop();
    media.ctx.close().catch(() => {});
}

function cancelRecording() {
    recorder.attempt++;
    const media = recorder.media;
    if (!media) return;
    recorder.media = null;
    media.recorder.ondataavailable = null;
    media.recorder.onstop = null;
    if (media.recorder.state !== "inactive") media.recorder.stop();
    releaseMedia(media);
}

// How long recording goes on after ■: sound on its way through the
// microphone when the button is tapped would otherwise never be recorded,
// and that is the end of the word.
const STOP_TAIL_MS = 700;

function stopRecording() {
    const media = recorder.media;
    if (!media || media.stopping) return;
    media.stopping = true;
    const stop = els.recorder.querySelector("[data-rec='stop']");
    if (stop) stop.disabled = true;
    setTimeout(() => finishRecording(media), STOP_TAIL_MS);
}

function finishRecording(media) {
    // Cancelled in the meantime (closed, skipped, recorded again).
    if (recorder.media !== media) return;
    const duration = (performance.now() - media.t0) / 1000;
    media.recorder.onstop = () => {
        releaseMedia(media);
        if (recorder.media !== media) return;
        recorder.media = null;
        const type = soundType(media.recorder.mimeType || media.mimeType) ?? "audio/webm";
        const blob = new Blob(media.chunks, { type });
        const span = voiceSpan(media.samples, duration);
        recorder.pending = { blob, type, start: span.start, end: span.end };
        recorder.state = "review";
        renderRecorder();
        playPending();
    };
    media.recorder.stop();
}

async function playPending() {
    const p = recorder.pending;
    if (!p) return;
    try {
        await playRecord({ id: `pending:${p.start}:${p.blob.size}`, ...p });
    } catch {
        recorder.state = "error";
        recorder.error = "Deze opname kan niet afspelen. Probeer opnieuw op te nemen.";
        renderRecorder();
    }
}

async function saveRecording() {
    const card = currentCard();
    const p = recorder.pending;
    if (!card || !p) return;
    const id = `${editing.id}:${card.id}`;
    try {
        await db.putSound({
            id,
            deckId: editing.id,
            cardId: card.id,
            blob: p.blob,
            type: p.type,
            start: p.start,
            end: p.end,
        });
    } catch (err) {
        recorder.pending = null;
        recorder.state = "error";
        recorder.error = storageError(err);
        return renderRecorder();
    }
    soundIds.add(id);
    decoded.delete(id);
    advanceRecorder();
}

// ---------- practice ----------

let round = null; // { deck, items, index, practice, startedAt, timer }
let lastResult = null; // { deckId, practice, count, ms, timed }
const wakeLock = createScreenWakeLockController();
document.addEventListener("visibilitychange", () => wakeLock.visibilityChanged());

function startPractice(practice) {
    const deck = deckById(selectedId);
    if (!deck) return;
    const p = normalizePractice(deck, practice ?? deck.practice);
    const items = buildRound(deck, p);
    if (items.length === 0) return;
    round = { deck, items, index: 0, practice: p, startedAt: performance.now(), timer: 0, count: 0 };
    if (location.hash === "#klaar") replacePageView("#oefenen");
    else pushPageView("#oefenen");
    wakeLock.start();
    show("play");
    renderPlayFrame();
    renderCard();
    // Space and Enter then work through the button itself.
    $("lk-next")?.focus();
    round.timer = setInterval(tickClock, 250);
    tickClock();
}

function stopPlay() {
    if (!round) return;
    clearInterval(round.timer);
    stopSound();
    wakeLock.stop();
}

function renderPlayFrame() {
    const tempo = round.practice.mode === "tempo";
    els.play.replaceChildren(
        h(
            "div",
            { class: "lk-play" },
            h("div", { class: "lk-play-top" }, h("span", { id: "lk-progress" }), h("span", { id: "lk-clock" })),
            tempo ? h("div", { class: "lk-timebar", "aria-hidden": "true" }, h("i", { id: "lk-timebar" })) : null,
            h("div", { class: "lk-card", id: "lk-card" }),
            h("button", { type: "button", class: "default-button primary lk-next", id: "lk-next", text: "Volgende" }),
            h(
                "div",
                { class: "lk-play-foot" },
                h("button", { type: "button", class: "lk-link lk-prev", id: "lk-prev", text: "‹ vorige" }),
                TOUCH_ONLY
                    ? null
                    : h(
                          "p",
                          { class: "lk-keys" },
                          h("kbd", { text: "spatie" }),
                          " of ",
                          h("kbd", { text: "enter" }),
                          " volgende · ",
                          h("kbd", { text: "←" }),
                          " vorige · ",
                          h("kbd", { text: "L" }),
                          " luisteren",
                      ),
                h("button", { type: "button", class: "lk-link", id: "lk-stop", text: "stoppen" }),
            ),
        ),
    );
}

function renderCard() {
    if (!round) return;
    const item = round.items[round.index];
    const card = $("lk-card");
    if (!item || !card) return;
    const has = hasSound(round.deck.id, item.cardId);
    const chars = item.texts.reduce((n, t) => n + t.text.length, 0) + (item.texts.length - 1) * 1.5;
    card.style.setProperty("--lk-chars", String(Math.max(2, chars)));
    card.replaceChildren(
        item.group ? h("span", { class: "lk-card-group", text: item.group }) : "",
        h(
            "div",
            { class: "lk-card-texts", "aria-live": "polite", lang: "nl" },
            item.texts.map((t) => h("span", { title: t.label, text: t.text })),
        ),
        has
            ? h("button", {
                  type: "button",
                  class: "lk-listen",
                  id: "lk-listen",
                  "aria-label": `Luister naar „${item.texts[0].text}"`,
                  icon: "i-volume",
              })
            : "",
    );
    const tempo = round.practice.mode === "tempo";
    $("lk-progress").textContent = tempo
        ? `kaart ${round.index + 1}`
        : `kaart ${round.index + 1} van ${round.items.length}`;
    $("lk-next").textContent = round.index === round.items.length - 1 ? "Klaar" : "Volgende";
    $("lk-prev").disabled = round.index === 0;
}

function tickClock() {
    if (!round) return;
    const ms = performance.now() - round.startedAt;
    const clock = $("lk-clock");
    const mode = round.practice.mode;
    if (mode === "timer" && clock) clock.textContent = formatDuration(ms);
    if (mode === "tempo") {
        const limit = round.practice.minutes * 60000;
        if (clock) clock.textContent = `nog ${formatDuration(Math.max(0, limit - ms))}`;
        const bar = $("lk-timebar");
        if (bar) bar.style.inlineSize = `${Math.max(0, 100 - (ms / limit) * 100)}%`;
        if (ms >= limit) finish();
    }
}

function next() {
    if (!round) return;
    round.count++;
    if (round.index >= round.items.length - 1) return finish();
    round.index++;
    stopSound();
    renderCard();
}

// One card back, for a card read too quickly. It no longer counts as read.
function previous() {
    if (!round || round.index === 0) return;
    round.index--;
    round.count = Math.max(0, round.count - 1);
    stopSound();
    renderCard();
}

function finish() {
    if (!round) return;
    const ms =
        round.practice.mode === "tempo"
            ? Math.min(performance.now() - round.startedAt, round.practice.minutes * 60000)
            : performance.now() - round.startedAt;
    lastResult = { deckId: round.deck.id, practice: round.practice, count: round.count, ms, mode: round.practice.mode };
    stopPlay();
    round = null;
    replacePageView("#klaar");
    renderDone();
}

function renderDone() {
    show("done");
    const r = lastResult;
    const timed = r.mode !== "calm";
    els.done.replaceChildren(
        h(
            "div",
            { class: "lk-done" },
            h("p", { class: "lk-done-title", text: "Klaar!" }),
            h("p", {
                class: "lk-done-text",
                text: `${plural(r.count, "kaart", "kaarten")} gelezen${timed ? ` in ${formatDuration(r.ms)}` : ""}.`,
            }),
            h(
                "div",
                { class: "button-row" },
                h("button", { type: "button", class: "default-button primary", id: "lk-again", text: "Nog eens" }),
                h("button", { type: "button", class: "default-button", id: "lk-other", text: "Andere kaarten" }),
            ),
        ),
    );
    $("lk-again").focus();
}

els.done.addEventListener("click", (e) => {
    const id = e.target.closest("button")?.id;
    if (id === "lk-again" && lastResult) {
        select(lastResult.deckId);
        startPractice(lastResult.practice);
    } else if (id === "lk-other") {
        backHome();
    }
});

els.play.addEventListener("click", (e) => {
    const id = e.target.closest("button")?.id;
    if (id === "lk-next") next();
    else if (id === "lk-prev") {
        previous();
        // Space and Enter go on from here, not back again.
        $("lk-next")?.focus();
    } else if (id === "lk-listen" && round) {
        playCard(round.deck.id, round.items[round.index].cardId);
        // Keep Space and Enter on "Volgende", not on replaying the sound.
        $("lk-next")?.focus();
    } else if (id === "lk-stop") finish();
});

// Space and Enter on a focused button are that button's own click; anywhere
// else on the page they go to the next card.
document.addEventListener("keydown", (e) => {
    if (els.play.hidden || !round || e.altKey || e.ctrlKey || e.metaKey) return;
    if ((e.key === " " || e.key === "Enter") && !e.target.closest?.("button, input, select, textarea")) {
        e.preventDefault();
        if (!e.repeat) next();
    } else if (e.key === "ArrowRight" && !e.target.closest?.("input, select, textarea")) {
        e.preventDefault();
        next();
    } else if (e.key === "ArrowLeft" && !e.target.closest?.("input, select, textarea")) {
        e.preventDefault();
        previous();
    } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        playCard(round.deck.id, round.items[round.index].cardId);
    }
});

// ---------- start ----------

if (VIEW !== "import") {
    applyLetters();
    loadHandwriting();
}
try {
    // On the import page the decks are loaded only to keep new names unique.
    await load();
    route();
} catch {
    say(
        "De decks konden niet worden geladen. Deze browser laat misschien geen opslag toe (bijvoorbeeld in een privévenster).",
        {
            error: true,
        },
    );
}
