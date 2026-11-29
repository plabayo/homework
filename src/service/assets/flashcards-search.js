// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

function tokens(text) {
    return (
        text
            .toLowerCase()
            .normalize("NFKD")
            .replace(/\p{M}/gu, "")
            .match(/[\p{L}\p{N}]+|[\p{S}]/gu) || []
    );
}

function imageName(card) {
    return String(card.wikimedia || "")
        .replace(/^File:/, "")
        .replaceAll("_", " ");
}

// Build once when the search opens. Edits and imports appear on the next open.
export function indexCards(decks) {
    return decks.flatMap((deck) =>
        deck.cards.map((card) => {
            const front = tokens([card.front, imageName(card)].filter(Boolean).join(" "));
            const answers = Array.isArray(card.parts) ? card.parts : [card.back].filter(Boolean);
            const back = tokens(answers.join(" "));
            const hint = tokens([card.hint, card.hintReverse].join(" "));
            return { deck, card, answers, front, back, hint, all: [...new Set([...front, ...back, ...hint])] };
        }),
    );
}

// Like AudioPress, rank exact words above prefixes, then allow a small edit
// budget. Adjacent swapped letters count as one edit for a mistyped word.
function wordScore(term, word) {
    if (term === word) return 5;
    if (term.length >= 2 && word.startsWith(term)) return 3 + term.length / word.length;
    if (term.length < 4 || term.length > 48 || /\p{N}/u.test(term + word)) return 0;
    const budget = term.length >= 8 ? 2 : 1;
    if (Math.abs(term.length - word.length) > budget) return 0;
    let previous = Array.from({ length: word.length + 1 }, (_, i) => i);
    let older = previous;
    for (let i = 1; i <= term.length; i++) {
        const row = [i];
        let lowest = i;
        for (let j = 1; j <= word.length; j++) {
            let edits = Math.min(
                row[j - 1] + 1,
                previous[j] + 1,
                previous[j - 1] + Number(term[i - 1] !== word[j - 1]),
            );
            if (i > 1 && j > 1 && term[i - 2] === word[j - 1] && term[i - 1] === word[j - 2]) {
                edits = Math.min(edits, older[j - 2] + 1);
            }
            row.push(edits);
            lowest = Math.min(lowest, edits);
        }
        if (lowest > budget) return 0;
        older = previous;
        previous = row;
    }
    const distance = previous[word.length];
    return distance <= budget ? 3 - distance : 0;
}

export function searchCards(cards, query, field = "all") {
    const terms = [...new Set(tokens(query.trim()))];
    if (terms.length === 0) {
        return query.trim() ? [] : cards.filter((entry) => field === "all" || entry[field].length > 0);
    }

    // Score a vocabulary word once per query term, even if many cards share it.
    const scores = terms.map(() => new Map());
    const hits = [];
    for (const entry of cards) {
        let score = 0;
        for (const [i, term] of terms.entries()) {
            let best = 0;
            for (const word of entry[field]) {
                if (!scores[i].has(word)) scores[i].set(word, wordScore(term, word));
                best = Math.max(best, scores[i].get(word));
                if (best === 5) break;
            }
            if (best === 0) {
                score = 0;
                break;
            }
            score += best;
        }
        if (score > 0) hits.push({ entry, score });
    }
    // Stable ties preserve the order of cards in their source decks.
    return hits.sort((a, b) => b.score - a.score).map((hit) => hit.entry);
}

function textElement(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}

function resultCard({ deck, card, answers }, cachedImage) {
    const item = document.createElement("li");
    item.append(textElement("small", deck.name), textElement("strong", card.front || imageName(card)));
    if (card.wikimedia) {
        const img = document.createElement("img");
        img.alt = "";
        img.hidden = true;
        item.append(img);
        void cachedImage(card.wikimedia).then((url) => {
            if (!url || !img.isConnected) return;
            img.src = url;
            img.hidden = false;
        });
    }
    if (answers.length > 0) item.append(textElement("p", answers.join(" · ")));
    if (card.hint) item.append(textElement("small", `Hint: ${card.hint}`));
    if (card.hintReverse) item.append(textElement("small", `Hint omgekeerd: ${card.hintReverse}`));
    return item;
}

const FIELDS = { all: "Overal", front: "Voorkant", back: "Achterkant", hint: "Hints" };
const PAGE_SIZE = 48;

export function openCardSearch(decks, selectedIds, getImageBlob) {
    const cards = indexCards(decks);
    const available = decks.filter((deck) => deck.cards.length > 0);
    const selected = available.filter((deck) => selectedIds.includes(deck.id));
    const dialog = document.createElement("dialog");
    dialog.className = "fc-search-dialog";
    dialog.setAttribute("aria-labelledby", "fc-search-title");
    dialog.innerHTML = `<header><h2 id="fc-search-title">Zoek kaarten</h2>
        <button type="button" class="default-button" data-close>Sluiten</button></header>
        <div class="fc-search-filters">
            <label>Zoekwoorden<input type="search" maxlength="160" placeholder="Woord, antwoord of hint" autocomplete="off"></label>
            <label>Deck<select data-scope></select></label>
            <label>Zoek in<select data-field></select></label>
        </div>
        <p role="status"></p>
        <ul class="fc-search-grid" role="list" aria-label="Gevonden kaarten"></ul>
        <button type="button" class="default-button" data-more hidden>Toon meer kaarten</button>`;
    const input = dialog.querySelector("input");
    const scope = dialog.querySelector("[data-scope]");
    const field = dialog.querySelector("[data-field]");
    const status = dialog.querySelector('[role="status"]');
    const grid = dialog.querySelector("ul");
    const more = dialog.querySelector("[data-more]");
    scope.add(new Option("Alle decks", "all"));
    if (selected.length > 1 && selected.length < available.length) {
        scope.add(new Option(`Geselecteerde decks (${selected.length})`, "selected", false, true));
    }
    for (const [i, deck] of available.entries()) {
        scope.add(new Option(deck.name, String(i), false, selected.length === 1 && selected[0] === deck));
    }
    scope.parentElement.hidden = available.length < 2;

    // Search only reads local image blobs. Keep their URLs for the dialog's
    // lifetime so filtering does not re-open IndexedDB or request thumbnails.
    const images = new Map();
    function cachedImage(filename) {
        if (!images.has(filename)) {
            images.set(
                filename,
                getImageBlob(filename).then((blob) => (blob && dialog.open ? URL.createObjectURL(blob) : null)),
            );
        }
        return images.get(filename);
    }

    let scoped = cards;
    let hits = [];
    let shown = 0;
    function appendPage() {
        const next = hits.slice(shown, shown + PAGE_SIZE);
        grid.append(...next.map((entry) => resultCard(entry, cachedImage)));
        shown += next.length;
        more.hidden = shown >= hits.length;
        status.textContent =
            hits.length === 0
                ? "Geen kaarten gevonden."
                : shown < hits.length
                  ? `${shown} van ${hits.length} kaarten getoond`
                  : `${hits.length} kaart${hits.length === 1 ? "" : "en"} gevonden`;
    }
    function refresh() {
        hits = searchCards(scoped, input.value, field.value || "all");
        shown = 0;
        grid.replaceChildren();
        appendPage();
    }
    function changeScope() {
        const scopeValue = scope.value;
        scoped =
            scopeValue === "all"
                ? cards
                : cards.filter(({ deck }) =>
                      scopeValue === "selected" ? selected.includes(deck) : deck === available[Number(scopeValue)],
                  );
        const previous = field.value;
        field.replaceChildren();
        for (const [key, label] of Object.entries(FIELDS)) {
            if (key === "all" || scoped.some((entry) => entry[key].length > 0)) {
                field.add(new Option(label, key, false, key === previous));
            }
        }
        field.parentElement.hidden = field.options.length <= 2;
        if (field.parentElement.hidden) field.value = "all";
        refresh();
    }
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener(
        "close",
        () => {
            dialog.remove();
            for (const pending of images.values()) {
                void pending.then((url) => {
                    if (url) URL.revokeObjectURL(url);
                });
            }
        },
        { once: true },
    );
    scope.addEventListener("change", changeScope);
    field.addEventListener("change", refresh);
    input.addEventListener("input", refresh);
    more.addEventListener("click", appendPage);
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    changeScope();
}
