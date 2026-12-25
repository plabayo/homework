// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    archiveToDeck,
    blankDeck,
    buildPrintCards,
    buildRound,
    capitalize,
    cardsByGroup,
    crc32,
    DeckError,
    deckToArchive,
    duplicateDeck,
    EXAMPLE_DECK_ID,
    exampleDeck,
    FORMAT,
    formatDuration,
    groupLoose,
    jsonToDeck,
    LIMITS,
    normalizeDeck,
    normalizePractice,
    placeCard,
    placeCards,
    playbackGain,
    readZip,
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
    writeZip,
} from "../../src/service/assets/leeskaarten-data.js";

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

// A small deterministic sequence instead of Math.random.
function seq(...values) {
    let i = 0;
    return () => values[i++ % values.length];
}

function wordDeck() {
    return normalizeDeck({
        id: "woorden",
        name: "Woorden",
        forms: [
            { id: "w", label: "woord" },
            { id: "l", label: "met lidwoord" },
        ],
        groups: [
            { id: "dieren", name: "Dieren" },
            { id: "huis", name: "In huis" },
        ],
        cards: [
            { id: "muis", group: "dieren", values: { w: "muis", l: "de muis" } },
            { id: "kat", group: "dieren", values: { w: "kat" } },
            { id: "stoel", group: "huis", values: { w: "stoel", l: "de stoel" } },
            { id: "los", group: null, values: { w: "maan", l: "de maan" } },
            { id: "leeg", group: "huis", values: {} },
        ],
    });
}

test("the example deck holds the Flemish first-grade letters in six groups", () => {
    const deck = exampleDeck();
    assert.equal(deck.id, EXAMPLE_DECK_ID);
    assert.equal(deck.cards.length, 48);
    assert.deepEqual(
        deck.groups.map((g) => g.name),
        ["Korte klanken", "Lange klanken", "Tweetekenklanken", "Medeklinkers", "Medeklinkergroepen", "Drie- en viertekenklanken"],
    );
    const byText = (t) => deck.cards.find((c) => c.values.klein === t);
    assert.equal(byText("ij").values.hoofdletter, "IJ");
    assert.equal(byText("aa").values.hoofdletter, "Aa");
    assert.equal(byText("sch").values.hoofdletter, "Sch");
    assert.equal(byText("g").values.hoofdletter, "G");
    // It survives its own validation unchanged.
    assert.deepEqual(normalizeDeck(deck), deck);
});

test("capitals follow Dutch rules for ij", () => {
    assert.equal(capitalize("ijs"), "IJs");
    assert.equal(capitalize("ij"), "IJ");
    assert.equal(capitalize("eeuw"), "Eeuw");
    assert.equal(capitalize("één"), "Één");
});

test("normalizing repairs or rejects stored and imported decks", () => {
    assert.throws(() => normalizeDeck(null), /geen leesdeck/);
    assert.throws(() => normalizeDeck({ name: "x", forms: [] }), /geen vormen/);
    const deck = normalizeDeck({
        id: "../evil",
        name: "   ",
        forms: [
            { id: "a", label: "klein" },
            { id: "a", label: "dubbel" },
            { id: "b c", label: "spatie in id" },
            { id: "c", label: "" },
        ],
        groups: [{ id: "g", name: "Groep" }, { id: "g", name: "dubbel" }],
        cards: [
            { id: "1", group: "g", values: { a: "  aa  ", zzz: "onbekende vorm" } },
            { id: "1", group: "g", values: { a: "dubbel" } },
            { id: "2", group: "bestaat-niet", values: { a: "x".repeat(500) } },
            { id: "<script>", values: { a: "y" } },
        ],
        unknown: "veld",
    });
    assert.notEqual(deck.id, "../evil", "unsafe ids are replaced");
    assert.equal(deck.name, "Naamloos deck");
    assert.deepEqual(deck.forms, [{ id: "a", label: "klein" }]);
    assert.deepEqual(deck.groups, [{ id: "g", name: "Groep" }]);
    assert.deepEqual(
        deck.cards.map((c) => [c.id, c.group, c.values.a]),
        [
            ["1", "g", "aa"],
            ["2", null, "x".repeat(LIMITS.text)],
        ],
    );
    assert.equal("unknown" in deck, false);
    assert.equal("zzz" in deck.cards[0].values, false);
});

test("names stay unique, ignoring capitals", () => {
    assert.equal(uniqueName("Woorden", ["Letters"]), "Woorden");
    assert.equal(uniqueName("Woorden", ["woorden"]), "Woorden (2)");
    assert.equal(uniqueName("Woorden", ["Woorden", "Woorden (2)"]), "Woorden (3)");
    assert.equal(uniqueName("  ", []), "Naamloos deck");
});

test("a duplicate is a separate deck with the same cards", () => {
    const deck = wordDeck();
    const copy = duplicateDeck(deck, "Kopie");
    assert.notEqual(copy.id, deck.id);
    assert.equal(copy.name, "Kopie");
    assert.deepEqual(
        copy.cards.map((c) => c.id),
        deck.cards.map((c) => c.id),
        "card ids are kept so recordings move over by card id",
    );
    copy.cards[0].values.w = "veranderd";
    assert.equal(deck.cards[0].values.w, "muis", "editing the copy leaves the original alone");
});

test("cards are listed per group, loose cards last", () => {
    const sections = cardsByGroup(wordDeck());
    assert.deepEqual(
        sections.map((s) => [s.group?.name ?? null, s.cards.map((c) => c.id)]),
        [
            ["Dieren", ["muis", "kat"]],
            ["In huis", ["stoel", "leeg"]],
            [null, ["los"]],
        ],
    );
});

test("moving a card, removing a group or a form", () => {
    const deck = wordDeck();
    placeCard(deck, "los", "dieren");
    assert.deepEqual(cardsByGroup(deck)[0].cards.map((c) => c.id), ["muis", "kat", "los"]);
    placeCard(deck, "kat", "bestaat-niet");
    assert.equal(deck.cards.find((c) => c.id === "kat").group, null);
    removeGroup(deck, "huis");
    assert.deepEqual(deck.groups.map((g) => g.id), ["dieren"]);
    assert.equal(deck.cards.find((c) => c.id === "stoel").group, null, "the cards stay, without a group");
    removeForm(deck, "l");
    assert.deepEqual(deck.forms.map((f) => f.id), ["w"]);
    assert.equal(deck.cards.find((c) => c.id === "muis").values.l, undefined);
    removeForm(deck, "w");
    assert.equal(deck.forms.length, 1, "the last form cannot be removed");
});

const order = (deck) => cardsByGroup(deck).map((s) => [s.group?.id ?? null, s.cards.map((c) => c.id).join(" ")]);

test("a dragged card lands before the card it is dropped on, in that card's group", () => {
    const deck = wordDeck();
    placeCard(deck, "los", "dieren", "kat");
    placeCard(deck, "leeg", "huis", "stoel");
    assert.deepEqual(order(deck), [
        ["dieren", "muis los kat"],
        ["huis", "leeg stoel"],
    ]);
    // A card from another group is no place in this one: the end it is.
    placeCard(deck, "muis", "huis", "kat");
    assert.deepEqual(order(deck), [
        ["dieren", "los kat"],
        ["huis", "leeg stoel muis"],
    ]);
    placeCard(deck, "bestaat-niet", "huis");
    assert.equal(deck.cards.length, 5);
});

test("the arrow keys step a card through its group and into the next", () => {
    const deck = wordDeck();
    assert.equal(stepCard(deck, "muis", -1), false, "the first card of the first group stays");
    assert.equal(stepCard(deck, "muis", 1), true);
    assert.deepEqual(order(deck)[0], ["dieren", "kat muis"]);
    stepCard(deck, "muis", 1);
    assert.deepEqual(order(deck), [
        ["dieren", "kat"],
        ["huis", "muis stoel leeg"],
        [null, "los"],
    ]);
    stepCard(deck, "muis", -1);
    assert.deepEqual(order(deck)[0], ["dieren", "kat muis"], "back up: last of the group above");
    stepCard(deck, "leeg", 1);
    assert.deepEqual(order(deck)[2], [null, "leeg los"]);
    stepCard(deck, "los", 1);
    assert.equal(stepCard(deck, "los", 1), false, "the last card without a group stays");
    // An empty group is a step too, and "Zonder groep" is one even when empty.
    const empty = wordDeck();
    placeCard(empty, "los", "huis");
    placeCard(empty, "stoel", "dieren");
    placeCard(empty, "leeg", "dieren");
    stepCard(empty, "los", 1);
    assert.deepEqual(order(empty), [
        ["dieren", "muis kat stoel leeg"],
        ["huis", ""],
        [null, "los"],
    ]);
    stepCard(empty, "los", -1);
    assert.deepEqual(order(empty)[1], ["huis", "los"]);
});

test("ids and texts from a file never reach inherited names", () => {
    const deck = normalizeDeck({
        name: "Vals",
        forms: [
            { id: "constructor", label: "geërfd" },
            { id: "__proto__", label: "geërfd" },
            { id: "w", label: "woord" },
            { id: "x", label: { toString: () => "object" } },
        ],
        cards: [
            { id: "toString", values: { w: "a" } },
            { id: "1", values: { w: ["lijst"] } },
            { id: "2", values: { w: 7 } },
        ],
        practice: { skip: ["2", "weg"], forms: ["w", "weg"], mode: "raar", rommel: "x".repeat(1000) },
    });
    assert.deepEqual(deck.forms, [{ id: "w", label: "woord" }]);
    assert.deepEqual(
        deck.cards.map((c) => [c.id, c.values]),
        [
            ["1", {}],
            ["2", { w: "7" }],
        ],
    );
    assert.deepEqual(deck.practice, {
        skip: ["2"],
        forms: ["w"],
        together: true,
        mode: "calm",
        minutes: 1,
        shuffle: true,
    });
});

test("practice settings remember skipped cards, so new cards are in", () => {
    const deck = wordDeck();
    const fresh = normalizePractice(deck, undefined);
    assert.deepEqual(fresh.cards, deck.cards.map((c) => c.id));
    assert.deepEqual(fresh.forms, ["w"]);
    assert.equal(fresh.mode, "calm");
    assert.equal(fresh.minutes, 1);
    assert.equal(fresh.together, true);
    assert.equal(fresh.shuffle, true);

    const saved = { skip: ["kat", "weg"], forms: ["l", "nope"], mode: "tempo", minutes: 2.5, together: false, shuffle: false };
    deck.cards.push({ id: "nieuw", group: "dieren", values: { w: "hond" } });
    const p = normalizePractice(deck, saved);
    assert.deepEqual(p.skip, ["kat"]);
    assert.ok(p.cards.includes("nieuw"), "a card added later is practised");
    assert.ok(!p.cards.includes("kat"));
    assert.deepEqual(p.forms, ["l"]);
    assert.equal(p.mode, "tempo");
    assert.equal(p.minutes, 2.5);
    assert.equal(normalizePractice(deck, { minutes: 99 }).minutes, 1);
    assert.equal(normalizePractice(deck, { mode: "race" }).mode, "calm");
});

test("a round shows each chosen card once, in its chosen forms", () => {
    const deck = wordDeck();
    const together = buildRound(deck, { forms: ["w", "l"], shuffle: false });
    assert.deepEqual(
        together.map((i) => i.texts.map((t) => t.text).join(" | ")),
        ["muis | de muis", "kat", "stoel | de stoel", "maan | de maan"],
        "deck order, the empty card left out, a missing form simply not shown",
    );
    assert.equal(together[0].group, "Dieren");
    assert.equal(together[3].group, null);

    const random = buildRound(deck, { forms: ["w", "l"], together: false, shuffle: false }, seq(0.9, 0.1, 0.9, 0.1));
    assert.deepEqual(
        random.map((i) => i.texts.map((t) => t.text)),
        [["de muis"], ["kat"], ["stoel"], ["de maan"]],
        "one form per card per round; a card with one form draws nothing",
    );

    const onlyArticle = buildRound(deck, { forms: ["l"], shuffle: false });
    assert.deepEqual(onlyArticle.map((i) => i.cardId), ["muis", "stoel", "los"], "cards without that form are left out");

    const skipped = buildRound(deck, { skip: ["muis", "stoel"], shuffle: false });
    assert.deepEqual(skipped.map((i) => i.cardId), ["kat", "los"]);

    const shuffledRound = buildRound(deck, { shuffle: true }, seq(0, 0, 0, 0));
    assert.equal(shuffledRound.length, 4);
    assert.notDeepEqual(shuffledRound.map((i) => i.cardId), ["muis", "kat", "stoel", "los"]);
});

test("printing uses the first form by default and can separate every available form", () => {
    const deck = wordDeck();
    const settings = { forms: ["w", "l"], skip: ["stoel"] };
    assert.deepEqual(buildPrintCards(deck), [["muis"], ["kat"], ["stoel"], ["maan"]]);
    assert.deepEqual(buildPrintCards(deck, settings), [["muis", "de muis"], ["kat"], ["maan", "de maan"]]);
    assert.deepEqual(buildPrintCards(deck, { ...settings, together: false }), [["muis"], ["de muis"], ["kat"], ["maan"], ["de maan"]]);
    assert.deepEqual(buildPrintCards(deck, { forms: ["l"] }), [["de muis"], ["de stoel"], ["de maan"]]);
});

test("the voice span skips silence before and after, with room to spare", () => {
    const samples = [
        { t: 0, level: 0.002 },
        { t: 0.5, level: 0.004 },
        { t: 1.0, level: 0.3 },
        { t: 1.2, level: 0.5 },
        { t: 1.4, level: 0.2 },
        { t: 2.6, level: 0.004 },
    ];
    const span = voiceSpan(samples, 3);
    assert.ok(Math.abs(span.start - 0.75) < 1e-9, "a quarter of a second before the voice");
    assert.ok(Math.abs(span.end - 2.2) < 1e-9, "most of a second after it");
    assert.deepEqual(voiceSpan([{ t: 0, level: 0 }], 2), { start: 0, end: 2 }, "silence keeps the whole recording");
    assert.deepEqual(voiceSpan([], 0), { start: 0, end: 0 });
});

test("a soft last sound is voice too: the p of op", () => {
    // A loud vowel, the short silence while the lips are closed, then a puff
    // at a twentieth of the vowel's level.
    const samples = [
        { t: 0.5, level: 0.4 },
        { t: 0.6, level: 0.4 },
        { t: 0.7, level: 0.003 },
        { t: 0.8, level: 0.003 },
        { t: 0.85, level: 0.022 },
        { t: 0.9, level: 0.003 },
    ];
    const span = voiceSpan(samples, 3);
    assert.ok(span.end >= 0.85 + 0.4, "the puff is inside, with room after it");
    // Even a puff under the bar is kept by the room after the vowel.
    const softer = samples.map((s) => (s.t === 0.85 ? { ...s, level: 0.01 } : s));
    assert.ok(voiceSpan(softer, 3).end > 0.9);
});

test("a soft microphone is trimmed like a loud one, and played a little louder", () => {
    const loud = [
        { t: 0, level: 0.004 },
        { t: 0.3, level: 0.004 },
        { t: 0.5, level: 0.4 },
        { t: 0.6, level: 0.4 },
        { t: 0.7, level: 0.004 },
        { t: 0.85, level: 0.03 },
        { t: 0.9, level: 0.004 },
        { t: 2.5, level: 0.004 },
    ];
    const soft = loud.map((s) => ({ ...s, level: s.level / 40 }));
    assert.deepEqual(voiceSpan(soft, 3), voiceSpan(loud, 3));
    assert.ok(Math.abs(voiceSpan(soft, 3).end - 1.65) < 1e-9, "the puff at 0.85 is the last voice");
    // Speech from start to stop, no silence to measure: nearly all is kept.
    const busy = [0.2, 0.3, 0.25, 0.4, 0.3, 0.2].map((level, i) => ({ t: i * 0.1, level }));
    assert.deepEqual(voiceSpan(busy, 0.6), { start: 0, end: 0.6 });

    assert.equal(playbackGain(0.9), 1);
    assert.ok(Math.abs(playbackGain(0.45) - 2) < 1e-9, "a soft recording is played louder");
    assert.equal(playbackGain(0.03), 3, "but never by much: a big boost is static");
    assert.ok(playbackGain(1) < 1, "a recording at the limit is eased a little");
    assert.equal(playbackGain(0), 1);
    assert.equal(playbackGain(Number.NaN), 1);
});

test("several cards move to a group at once, in the order shown", () => {
    const deck = wordDeck();
    assert.equal(placeCards(deck, ["los", "muis", "bestaat-niet"], "huis"), 2);
    assert.deepEqual(order(deck), [
        ["dieren", "kat"],
        ["huis", "stoel leeg muis los"],
    ]);
    placeCards(deck, new Set(["stoel", "kat"]), null);
    assert.deepEqual(order(deck)[2], [null, "kat stoel"]);
    assert.equal(removeCards(deck, ["kat", "leeg", "bestaat-niet"]), 2);
    assert.deepEqual(deck.cards.map((c) => c.id), ["muis", "los", "stoel"]);
});

test("the cards without a group become a group with a name", () => {
    const deck = wordDeck();
    placeCard(deck, "kat", null);
    const id = groupLoose(deck, "  Hemel  ");
    assert.deepEqual(deck.groups.at(-1), { id, name: "Hemel" });
    assert.deepEqual(order(deck).at(-1), [id, "los kat"]);
    assert.equal(groupLoose(deck, "Nog een"), null, "nothing is left without a group");
    assert.equal(deck.groups.length, 3);
});

test("a deck from JSON needs no ids: forms, groups and cards by name and position", () => {
    const deck = jsonToDeck(
        JSON.stringify({
            name: "Dieren",
            forms: ["woord", "met lidwoord"],
            groups: [
                { name: "Huisdieren", cards: [["kat", "de kat"], ["hond", "de hond"]] },
                { name: "Boerderij", cards: [{ "Met lidwoord": "de koe", woord: "koe" }, "schaap", ["", ""]] },
                { cards: ["groep zonder naam"] },
            ],
            cards: [["vis", "de vis", "te veel"]],
        }),
    );
    assert.equal(deck.name, "Dieren");
    assert.deepEqual(deck.forms.map((f) => f.label), ["woord", "met lidwoord"]);
    assert.deepEqual(deck.groups.map((g) => g.name), ["Huisdieren", "Boerderij"]);
    const [word, article] = deck.forms.map((f) => f.id);
    assert.deepEqual(
        deck.cards.map((c) => [deck.groups.find((g) => g.id === c.group)?.name ?? null, c.values[word], c.values[article]]),
        [
            ["Huisdieren", "kat", "de kat"],
            ["Huisdieren", "hond", "de hond"],
            ["Boerderij", "koe", "de koe"],
            ["Boerderij", "schaap", undefined],
            [null, "vis", "de vis"],
        ],
    );
});

test("JSON without forms takes them from the cards", () => {
    const plain = jsonToDeck('{ "name": "Seizoenen", "cards": ["lente", "zomer"] }');
    assert.deepEqual(plain.forms.map((f) => f.label), ["tekst"]);
    assert.deepEqual(plain.cards.map(textOf), ["lente", "zomer"]);
    const lists = jsonToDeck('{ "cards": [["a", "A"], ["b"]] }');
    assert.equal(lists.name, "Naamloos deck");
    assert.deepEqual(lists.forms.map((f) => f.label), ["vorm 1", "vorm 2"]);
    const named = jsonToDeck('{ "cards": [{ "klein": "a", "hoofdletter": "A" }, { "klein": "b" }] }');
    assert.deepEqual(named.forms.map((f) => f.label), ["klein", "hoofdletter"]);
    assert.equal(named.cards.length, 2);
});

test("an exported deck.json imports as JSON, and wrong JSON says why", () => {
    const exported = { format: FORMAT, version: 1, ...wordDeck() };
    const back = jsonToDeck(JSON.stringify(exported));
    assert.notEqual(back.id, "woorden");
    assert.deepEqual(back.cards.map((c) => c.id), ["muis", "kat", "stoel", "los", "leeg"]);
    assert.throws(() => jsonToDeck("{ oeps"), /geen geldige JSON/);
    assert.throws(() => jsonToDeck("[1, 2]"), /moet een deck zijn/);
    assert.throws(() => jsonToDeck('{ "name": "Leeg", "cards": [] }'), /geen kaarten/);
    // A strange form name is only a name: ids are ours, never taken from the file.
    const odd = jsonToDeck('{ "cards": [{ "__proto__": "x" }, [null], { "constructor": {} }] }');
    assert.deepEqual(odd.forms.map((f) => [f.id, f.label]), [
        ["f1", "__proto__"],
        ["f2", "constructor"],
    ]);
    assert.deepEqual(odd.cards.map((c) => c.values), [{ f1: "x" }]);
    assert.throws(() => jsonToDeck('{ "cards": [[null], {}] }'), DeckError);
    assert.throws(() => jsonToDeck("x".repeat(LIMITS.deckJsonBytes + 1)), /te groot/);
});

test("sound types and durations", () => {
    assert.equal(soundType("audio/webm;codecs=opus"), "audio/webm");
    assert.equal(soundType("AUDIO/MP4"), "audio/mp4");
    assert.equal(soundType("video/mp4"), null);
    assert.equal(soundType(undefined), null);
    assert.equal(formatDuration(61_400), "1:01");
    assert.equal(formatDuration(-5), "0:00");
    assert.equal(slugify("Klanken van Lotte! (é)"), "Klanken-van-Lotte-e");
    assert.equal(slugify("***"), "leeskaarten");
});

test("crc32 matches the standard check value", () => {
    assert.equal(crc32(enc("123456789")), 0xcbf43926);
    assert.equal(crc32(new Uint8Array()), 0);
});

test("a written zip reads back, names in UTF-8", async () => {
    const zip = writeZip(
        [
            { name: "deck.json", data: enc("{}") },
            { name: "geluid/één.webm", data: new Uint8Array([0, 255, 13, 10]) },
        ],
        new Date(2026, 4, 6, 7, 8, 10),
    );
    const files = await readZip(zip);
    assert.deepEqual([...files.keys()], ["deck.json", "geluid/één.webm"]);
    assert.equal(dec(files.get("deck.json")), "{}");
    assert.deepEqual([...files.get("geluid/één.webm")], [0, 255, 13, 10]);
});

// A one-entry zip whose entry is deflated, as a zip tool would write it.
async function deflatedZip(name, text) {
    const raw = enc(text);
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    const packed = new Uint8Array(await new Response(stream).arrayBuffer());
    const stored = writeZip([{ name, data: packed }]);
    const out = new Uint8Array(stored);
    const view = new DataView(out.buffer);
    const nameLength = enc(name).length;
    const centralAt = view.getUint32(out.length - 22 + 16, true);
    for (const [at, methodAt, crcAt, sizeAt] of [
        [0, 8, 14, 22],
        [centralAt, 10, 16, 24],
    ]) {
        view.setUint16(at + methodAt, 8, true);
        view.setUint32(at + crcAt, crc32(raw), true);
        view.setUint32(at + sizeAt, raw.length, true);
    }
    assert.equal(nameLength > 0, true);
    return out;
}

test("deflated entries from other zip tools are read too", async () => {
    const zip = await deflatedZip("deck.json", "hallo hallo hallo hallo");
    const files = await readZip(zip);
    assert.equal(dec(files.get("deck.json")), "hallo hallo hallo hallo");
});

// Rewrites the size a zip declares for its first entry's unpacked data.
function declareSize(zip, size) {
    const out = new Uint8Array(zip);
    const view = new DataView(out.buffer);
    view.setUint32(22, size, true);
    view.setUint32(view.getUint32(out.length - 22 + 16, true) + 24, size, true);
    return out;
}

test("a zip cannot unpack to more than it declares, or than the limit", async () => {
    const text = "a".repeat(100_000);
    const zip = await deflatedZip("deck.json", text);
    assert.equal(zip.length < 1000, true, "the test zip is a small file that unpacks large");
    await assert.rejects(readZip(declareSize(zip, 10)), /beschadigd/, "more comes out than declared");
    await assert.rejects(readZip(declareSize(zip, 200_000)), /beschadigd/, "less comes out than declared");
    await assert.rejects(readZip(declareSize(zip, LIMITS.zipBytes + 1)), /te groot/);
    await assert.rejects(readZip(declareSize(writeZip([{ name: "a", data: enc("abc") }]), 9)), /beschadigd/);
    // Entries that are not asked for are never unpacked.
    const files = await readZip(declareSize(zip, LIMITS.zipBytes + 1), (name) => name !== "deck.json");
    assert.equal(files.size, 0);
    const many = writeZip([]);
    new DataView(many.buffer).setUint16(10, LIMITS.zipEntries + 1, true);
    await assert.rejects(readZip(many), /te veel bestanden/);
    await assert.rejects(readZip(many), DeckError);
});

test("broken or foreign files are refused with a clear message", async () => {
    await assert.rejects(readZip(enc("dit is geen zip")), /geen zip-bestand/);
    const zip = writeZip([{ name: "a.txt", data: enc("abc") }]);
    zip[30 + 5] ^= 0xff; // flip a byte of the entry's data
    await assert.rejects(readZip(zip), /beschadigd/);
    await assert.rejects(archiveToDeck(writeZip([{ name: "a.txt", data: enc("x") }])), /deck\.json ontbreekt/);
    await assert.rejects(
        archiveToDeck(writeZip([{ name: "deck.json", data: enc(JSON.stringify({ format: "iets-anders" })) }])),
        /geen leesdeck/,
    );
    await assert.rejects(
        archiveToDeck(writeZip([{ name: "deck.json", data: enc(JSON.stringify({ format: FORMAT, version: 99 })) }])),
        /nieuwere versie/,
    );
    await assert.rejects(archiveToDeck(writeZip([{ name: "deck.json", data: enc("{oeps") }])), /onleesbaar/);
});

test("export and import keep the deck and its recordings", async () => {
    const deck = wordDeck();
    const sounds = new Map([
        ["muis", { bytes: new Uint8Array([1, 2, 3]), type: "audio/webm;codecs=opus", start: 0.2, end: 0.9 }],
        ["kat", { bytes: new Uint8Array([4, 5]), type: "audio/mp4", start: 0, end: null }],
        ["stoel", { bytes: new Uint8Array([6]), type: "video/mp4", start: 0, end: 1 }],
    ]);
    const zip = deckToArchive(deck, sounds);
    const files = await readZip(zip);
    const json = JSON.parse(dec(files.get("deck.json")));
    assert.equal(json.format, FORMAT);
    assert.equal(json.cards.find((c) => c.id === "muis").sound.file, "geluid/001-muis.webm");
    assert.equal(json.cards.find((c) => c.id === "kat").sound.file, "geluid/002-kat.m4a");
    assert.equal(json.cards.find((c) => c.id === "stoel").sound, undefined, "an unknown sound type is not exported");

    const back = await archiveToDeck(zip);
    assert.notEqual(back.deck.id, deck.id, "an import is always a new deck");
    assert.equal(back.deck.name, "Woorden");
    assert.deepEqual(back.deck.forms, deck.forms);
    assert.deepEqual(back.deck.groups, deck.groups);
    assert.deepEqual(
        back.deck.cards.map((c) => [c.id, c.group, textOf(c)]),
        deck.cards.map((c) => [c.id, c.group, textOf(c)]),
    );
    assert.deepEqual(
        back.sounds.map((s) => [s.cardId, s.type, [...s.bytes], s.start, s.end]),
        [
            ["muis", "audio/webm", [1, 2, 3], 0.2, 0.9],
            ["kat", "audio/mp4", [4, 5], 0, null],
        ],
    );
});

test("an import reads only the recordings deck.json names, inside geluid/", async () => {
    const json = {
        format: FORMAT,
        version: 1,
        name: "Vreemd",
        forms: [{ id: "w", label: "woord" }],
        groups: [],
        cards: [
            { id: "a", values: { w: "a" }, sound: { file: "../buiten.webm", type: "audio/webm" } },
            { id: "b", values: { w: "b" }, sound: { file: "geluid/b.webm", type: "audio/webm" } },
            { id: "c", values: { w: "c" }, sound: { file: "geluid/ontbreekt.webm", type: "audio/webm" } },
            { id: "d", values: { w: "d" }, sound: { file: "geluid/d.exe", type: "application/x-msdownload" } },
        ],
    };
    const zip = writeZip([
        { name: "deck.json", data: enc(JSON.stringify(json)) },
        { name: "../buiten.webm", data: new Uint8Array([9]) },
        { name: "geluid/b.webm", data: new Uint8Array([7]) },
        { name: "geluid/d.exe", data: new Uint8Array([8]) },
        { name: "extra/rommel.txt", data: enc("genegeerd") },
    ]);
    json.cards.push({ id: "e", values: { w: "e" }, sound: { file: "geluid/b.webm", type: "audio/webm" } });
    const { deck, sounds } = await archiveToDeck(zip);
    assert.equal(deck.cards.length, 4);
    assert.deepEqual(
        sounds.map((s) => s.cardId),
        ["b"],
    );
    // One file is one card's recording; a second card naming it gets none.
    const twice = writeZip([
        { name: "deck.json", data: enc(JSON.stringify(json)) },
        { name: "geluid/b.webm", data: new Uint8Array([7]) },
    ]);
    assert.deepEqual(
        (await archiveToDeck(twice)).sounds.map((s) => s.cardId),
        ["b"],
    );
});

test("recordings of cards in any script survive export and import", async () => {
    const deck = normalizeDeck({
        name: "Schriften",
        forms: [{ id: "w", label: "woord" }],
        cards: [
            { id: "1", values: { w: "straße" } },
            { id: "2", values: { w: "мышь" } },
            { id: "3", values: { w: "één twee" } },
        ],
    });
    const sounds = new Map(["1", "2", "3"].map((id) => [id, { bytes: new Uint8Array([1]), type: "audio/webm" }]));
    const back = await archiveToDeck(deckToArchive(deck, sounds));
    assert.deepEqual(
        back.sounds.map((s) => s.cardId),
        ["1", "2", "3"],
    );
});

test("a blank deck starts with one form and no cards", () => {
    const deck = blankDeck("  Mijn deck  ");
    assert.equal(deck.name, "Mijn deck");
    assert.equal(deck.forms.length, 1);
    assert.deepEqual(deck.cards, []);
    assert.deepEqual(normalizeDeck(deck), deck);
});

test("cards show schrijfletters unless chosen otherwise or the font failed", () => {
    assert.equal(shownLetters("schrijf", "ready"), "schrijf");
    assert.equal(shownLetters(undefined, "ready"), "schrijf", "schrijfletters is the default");
    assert.equal(shownLetters("schrijf", "loading"), "schrijf", "the choice stands while the font loads");
    assert.equal(shownLetters("druk", "ready"), "druk");
    assert.equal(shownLetters("schrijf", "failed"), "druk", "a font that did not load falls back to drukletters");
    assert.equal(shownLetters("druk", "failed"), "druk");
});
