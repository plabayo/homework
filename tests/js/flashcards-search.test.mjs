// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { indexCards, searchCards } from "../../src/service/assets/flashcards-search.js";

const cards = indexCards([
    {name: "Woorden", cards: [
        {front: "schoolplein"},
        {front: "école", back: "school", hint: "boeken", hintReverse: "Franse les"},
        {front: "schol"},
        {front: "lopen", parts: ["liep", "gelopen"]},
    ]},
    {name: "Geschiedenis", cards: [
        {wikimedia: "File:Oude_Markt.jpg", back: "Leuven", hint: "1830"},
        {front: "herfst 🍂"},
    ]},
]);
const fronts = (query, field) => searchCards(cards, query, field).map(e => e.card.front || e.card.wikimedia);

test("whole words outrank prefixes and typos, even when typed without accents", () => {
    assert.deepEqual(fronts("SCHOOL"), ["école", "schoolplein", "schol"]);
    assert.deepEqual(fronts("ecole"), ["école"]);
    assert.deepEqual(fronts("ec oLé"), []); // every distinct word must match
    assert.deepEqual(fronts("boeekn", "hint"), ["école"]); // adjacent swap
    assert.deepEqual(fronts("schotlpkein"), ["schoolplein"]); // two edits in a longer word
    assert.deepEqual(fronts("1831"), []);
    assert.deepEqual(fronts("lx"), []);
});

test("words can span the faces, multipart answers and both hints", () => {
    assert.deepEqual(fronts("franse school boeken"), ["école"]);
    assert.deepEqual(fronts("Franse", "hint"), ["école"]);
    assert.deepEqual(fronts("school", "hint"), []);
    assert.deepEqual(fronts("liep gelopen", "back"), ["lopen"]);
    assert.deepEqual(fronts("oude markt Leuven"), ["File:Oude_Markt.jpg"]);
    assert.deepEqual(fronts("🍂"), ["herfst 🍂"]);
});

test("empty queries browse in deck order and field filters exclude missing fields", () => {
    assert.equal(fronts(" ").length, cards.length);
    assert.deepEqual(fronts("", "hint"), ["école", "File:Oude_Markt.jpg"]);
    assert.deepEqual(fronts("???"), []);
    assert.deepEqual(fronts("school school"), fronts("school"));
});
