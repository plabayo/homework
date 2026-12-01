// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.
//
// Checks the woordenboek parsers against the live sources, so a change on
// woorden.org or Wiktionary breaks CI instead of quietly emptying the page.
// Needs network access; run via `just test-live`.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    parseWiktionaryQuery,
    parseWiktionarySuggestion,
    parseWoordenSayings,
    parseWoordenWord,
    SOURCES,
    wiktionaryPageUrl,
    wiktionaryPrefixUrl,
    wiktionarySuggestUrl,
} from "../../src/service/assets/woordenboek-data.js";

const ORIGIN = "https://elementary.training";

async function get(url, as = "text") {
    const res = await fetch(url, { headers: { Origin: ORIGIN }, signal: AbortSignal.timeout(20000) });
    assert.equal(res.status, 200, url);
    // The page fetches these straight from the browser, so they must allow it.
    assert.equal(res.headers.get("access-control-allow-origin"), "*", `${url} must allow cross-origin reads`);
    return as === "json" ? res.json() : res.text();
}

test("woorden.org word page still carries meanings, article, plural and synonyms", async () => {
    const koe = parseWoordenWord(await get(SOURCES.wo.word("koe")), "koe");
    assert.ok(koe, "koe parses");
    assert.equal(koe.article, "de");
    assert.equal(koe.plural, "koeien");
    assert.ok(koe.meanings.length > 0);
    assert.ok(koe.synonyms.includes("rund"));
    const fiets = parseWoordenWord(await get(SOURCES.wo.word("fiets")), "fiets");
    assert.ok(fiets.meanings.some((m) => m.includes("pedalen")));
});

test("woorden.org sayings page still lists sayings with meanings", async () => {
    const sayings = parseWoordenSayings(await get(SOURCES.wo.sayings("koe")));
    assert.ok(sayings.length >= 10, `only ${sayings.length} sayings`);
    const horns = sayings.find((s) => s.text === "de koe bij de horens vatten");
    assert.ok(horns?.meaning, "the horns saying has a meaning");
});

test("Wiktionary prefix search still returns Dutch entries with meanings", async () => {
    const entries = parseWiktionaryQuery(await get(wiktionaryPrefixUrl("koe"), "json"));
    const koe = entries.find((e) => e.term === "koe");
    assert.ok(koe, "koe is among the prefix matches");
    assert.equal(koe.article, "de");
    assert.equal(koe.plural, "koeien");
    assert.ok(entries.length >= 5);
    const [fiets] = parseWiktionaryQuery(await get(wiktionaryPageUrl("fiets"), "json"));
    assert.equal(fiets?.term, "fiets");
});

test("Wiktionary still suggests a spelling for a swapped-letter typo", async () => {
    const suggestion = parseWiktionarySuggestion(await get(wiktionarySuggestUrl("fiest"), "json"));
    assert.equal(suggestion, "fiets");
});
