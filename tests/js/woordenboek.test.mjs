// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
    dedupe,
    findSaying,
    relatedSayings,
    sayingWords,
    editDistance,
    expandSlashes,
    highlightRanges,
    indexWordlist,
    isFresh,
    isHarsh,
    isKnownSpelling,
    keysToEvict,
    keyWord,
    matchScore,
    mergeEntry,
    normalize,
    parseWiktionaryPage,
    parseWiktionaryQuery,
    parseWiktionarySuggestion,
    parseWoordenSayings,
    parseWoordenWord,
    rankResults,
    searchCandidates,
    splitAlternatives,
    suggestSpellings,
    CACHE_TTL_MS,
} from "../../src/service/assets/woordenboek-data.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/woordenboek");
const fixture = (name) => readFileSync(join(fixtures, name), "utf8");

const koe = parseWoordenWord(fixture("woorden-woord-koe.html"), "koe");
const sayings = parseWoordenSayings(fixture("woorden-spreekwoorden-koe.html"));
const wiktionary = parseWiktionaryQuery(JSON.parse(fixture("wiktionary-prefix-koe.json")));

test("woorden.org word pages are read from their FAQ block", () => {
    assert.deepEqual(koe, {
        term: "koe",
        article: "de",
        plural: "koeien",
        pos: null,
        meanings: ["groot dier dat melk geeft"],
        synonyms: ["koebeest", "rund"],
        antonyms: [],
    });
    const mooi = parseWoordenWord(fixture("woorden-woord-mooi.html"), "mooi");
    assert.equal(mooi.article, null);
    assert.equal(mooi.antonyms[0], "lelijk");
    assert.ok(mooi.synonyms.includes("prachtig"));
    const ok = parseWoordenWord(fixture("woorden-woord-ok.html"), "ok");
    assert.ok(ok.meanings[0].startsWith("woord dat bijna geen betekenis heeft"), "usage-note brackets are removed");
    assert.ok(!ok.meanings[0].endsWith(">"));
    assert.equal(parseWoordenWord(fixture("woorden-woord-onbekend.html"), "koie"), null);
    assert.equal(parseWoordenWord("<html>no data</html>", "koe"), null);
});

test("sayings keep only the standard list, split slashed words and drop dialect", () => {
    const texts = sayings.map((s) => s.text);
    assert.ok(texts.includes("de koe bij de horens vatten"));
    assert.equal(sayings.find((s) => s.text === "de koe bij de horens vatten").meaning, "met de lastige zaak beginnen");
    // "borst/boezem" becomes two variants, near-identical, so the first wins.
    assert.ok(texts.includes("een adder aan zijn borst koesteren"));
    assert.ok(!texts.some((t) => t.includes("/")));
    // Highlight tags inside a word are removed without splitting it.
    assert.ok(texts.includes("dank je de koekoek"));
    // Nothing from the dialect list after the standard one.
    assert.ok(!texts.some((t) => /kou|hewwe/.test(t)));
    assert.deepEqual(parseWoordenSayings("<h1>0 spreekwoorden</h1>"), []);
});

test("Wiktionary pages give Dutch meanings, article, plural and synonyms", () => {
    const terms = wiktionary.map((e) => e.term);
    assert.deepEqual(terms.slice(0, 3), ["koe", "koekoek", "koek"]);
    assert.ok(!terms.includes("Koerdisch"), "names starting with a capital are left out");
    assert.ok(!terms.includes("kut"), "a word with only harsh meanings is left out");
    const [cow] = wiktionary;
    assert.equal(cow.article, "de");
    assert.equal(cow.plural, "koeien");
    assert.equal(cow.pos, "noun");
    assert.equal(cow.meanings[0], "wijfje van het huisrund en van andere rundersoorten");
    // The third sense is labelled {{dysfemisme}} and must not appear.
    assert.ok(!cow.meanings.some((m) => m.includes("vrouw")));
    const cuckoo = wiktionary.find((e) => e.term === "koekoek");
    assert.ok(!cuckoo.meanings[0].includes(", ,"), "removed templates leave no empty commas");
    assert.equal(parseWiktionaryPage("cow", "{{=eng=}}\n{{-noun-|eng}}\n# a cow"), null);
    assert.equal(parseWiktionarySuggestion({ query: { searchinfo: { suggestion: "fiets" } } }), "fiets");
    assert.equal(parseWiktionarySuggestion({ query: {} }), null);
});

test("harsh words are recognised in any form of text", () => {
    assert.ok(isHarsh("dat is klote"));
    assert.ok(isHarsh("Kutwijf!"));
    assert.ok(!isHarsh("de koe bij de horens vatten"));
    assert.ok(!isHarsh("de tering naar de nering zetten"));
});

test("alternatives split on slashes, trim and dedupe with the first winning", () => {
    assert.deepEqual(splitAlternatives(" rijwiel / tweewieler /"), ["rijwiel", "tweewieler"]);
    assert.deepEqual(expandSlashes("van achter de koeien/ploeg komen"), [
        "van achter de koeien komen",
        "van achter de ploeg komen",
    ]);
    assert.deepEqual(dedupe(["rijwiel", "Tweewieler ", "tweewieler", "velo", "vélo", "fietsen", "fietser"]), [
        "rijwiel",
        "Tweewieler ",
        "velo",
        "fietsen",
        "fietser",
    ]);
});

test("normalising and typo distance", () => {
    assert.equal(normalize("  Één   KOE! "), "een koe");
    assert.equal(editDistance("fiest", "fiets"), 1);
    assert.equal(editDistance("koie", "koe"), 1);
    assert.equal(editDistance("vlinder", "koe", 2), 3);
});

test("the key word skips small words and the word still being typed", () => {
    assert.equal(keyWord("koe"), "koe");
    assert.equal(keyWord("koe bij de hor"), "koe");
    assert.equal(keyWord("de koe"), "koe");
    assert.equal(keyWord("op díe fiets"), "fiets");
    assert.equal(keyWord("Één koe"), "koe");
    assert.equal(keyWord("Café"), "café", "accents are kept for the lookup");
});

test("ranking mixes words and sayings, best match first", () => {
    const candidates = searchCandidates({ woorden: koe, wiktionary, sayings });
    const koeResults = rankResults("koe", candidates);
    assert.equal(koeResults[0].text, "koe");
    assert.equal(koeResults[0].source, "wo", "woorden.org wins the duplicate word");
    assert.equal(koeResults[1].kind, "saying", "a whole-word saying beats a longer word");
    // Only three words exist here, so all three show and sayings fill the rest.
    assert.deepEqual(
        koeResults.filter((r) => r.kind === "word").map((r) => r.text),
        ["koe", "koekoek", "koek"],
    );
    assert.equal(koeResults.length, 10);
    const narrowed = rankResults("koe bij de hor", candidates);
    assert.deepEqual(
        narrowed.map((r) => r.text),
        ["de koe bij de horens vatten"],
    );
    assert.equal(matchScore("koe", "koe", "word"), 1);
    assert.equal(matchScore("koe", "een heilige koe", "saying"), 0.9);
    assert.equal(matchScore("koe", "koek", "word"), 0.8);
    assert.equal(matchScore("xyz", "koe", "word"), 0);
});

test("at most ten results, filled up by one kind when the other runs out", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: "saying", text: `een koe nummer ${i}` }));
    const ranked = rankResults("koe", [{ kind: "word", text: "koe" }, ...many]);
    assert.equal(ranked.length, 10);
    assert.equal(ranked[0].text, "koe");
});

test("highlights follow the original text, accents included", () => {
    assert.deepEqual(highlightRanges("de koe bij de horens vatten", "koe bij de hor"), [[3, 17]]);
    assert.deepEqual(highlightRanges("Oude koeien", "koe"), [[5, 8]]);
    assert.deepEqual(highlightRanges("op díe fiets", "die"), [[3, 6]]);
});

test("a word page merges both sources and keeps sayings with the word", () => {
    const merged = mergeEntry("koe", { woorden: koe, wiktionary: wiktionary[0], sayings });
    assert.equal(merged.article, "de");
    assert.equal(merged.meanings[0].source, "wo");
    assert.ok(merged.meanings.some((m) => m.source === "wk"));
    assert.ok(merged.sayings.some((s) => s.text === "de koe bij de horens vatten"));
    assert.ok(!merged.sayings.some((s) => s.text === "dank je de koekoek"));
    assert.equal(mergeEntry("koie", {}), null);
    // An answer cached before the bracket fix still shows without them.
    const old = { ...koe, term: "de", meanings: ["<woord dat voor een zelfstandig naamwoord kan staan>"] };
    assert.equal(mergeEntry("de", { woorden: old }).meanings[0].text, "woord dat voor een zelfstandig naamwoord kan staan");
    assert.equal(
        searchCandidates({ woorden: old })[0].entry.meanings[0],
        "woord dat voor een zelfstandig naamwoord kan staan",
    );
});

test("cache records expire after two days and evict least recently used", () => {
    const now = 1_000_000_000_000;
    assert.ok(isFresh({ fetchedAt: now - CACHE_TTL_MS + 1 }, now));
    assert.ok(!isFresh({ fetchedAt: now - CACHE_TTL_MS }, now));
    assert.ok(!isFresh(null, now));
    const records = [
        { key: "new", size: 10 },
        { key: "mid", size: 10 },
        { key: "old", size: 10 },
    ];
    assert.deepEqual(keysToEvict(records, { maxEntries: 2, maxBytes: 100 }), ["old"]);
    assert.deepEqual(keysToEvict(records, { maxEntries: 10, maxBytes: 15 }), ["mid", "old"]);
});

test("a correctly spelled word is recognised, accents optional", () => {
    const list = indexWordlist("banaan\nbanaal\néén\n");
    assert.ok(isKnownSpelling(list, "banaan"));
    assert.ok(isKnownSpelling(list, " Banaan "));
    assert.ok(isKnownSpelling(list, "een"));
    assert.ok(!isKnownSpelling(list, "banan"));
    assert.ok(!isKnownSpelling(list, "banaan split"));
});

test("offline spelling prefers swapped or missing letters", () => {
    const list = indexWordlist("feest\nfiets\nfielt\nknie\nkoe\nkoi\noffline\nonline\nvlinder\nvlinders\nkut\n");
    assert.deepEqual(suggestSpellings(list, "fiest").slice(0, 1), ["fiets"]);
    assert.deepEqual(suggestSpellings(list, "koie").slice(0, 2), ["koe", "koi"]);
    assert.equal(suggestSpellings(list, "ofline")[0], "offline");
    assert.equal(suggestSpellings(list, "vlinderr")[0], "vlinder");
    const doubles = indexWordlist("bomer\nbroer\nbrommer\nkoe\nkoi\nkoine\n");
    assert.equal(suggestSpellings(doubles, "bromer")[0], "brommer", "a missed double letter comes first");
    assert.equal(suggestSpellings(doubles, "koie")[0], "koe");
    assert.ok(!suggestSpellings(list, "kat").includes("kut"));
    assert.deepEqual(suggestSpellings(list, "k"), []);
});

test("a saying's own words leave out the small ones, accents kept", () => {
    assert.deepEqual(sayingWords("De koe bij de horens vatten"), ["koe", "horens", "vatten"]);
    assert.deepEqual(sayingWords("wat heb ik nou aan mijn fiets hangen?"), ["heb", "ik", "nou", "mijn", "fiets", "hangen"]);
    assert.deepEqual(sayingWords("op díe fiets"), ["díe", "fiets"], "small words match as spelled");
    assert.deepEqual(sayingWords("één café"), ["één", "café"], "accents kept");
    assert.deepEqual(sayingWords("koek en ei, koek"), ["koek", "ei"], "each word once");
    assert.deepEqual(sayingWords("'s avonds"), ["avonds"]);
});

test("a saying is found by its text and related ones share its words", () => {
    const pool = [
        { text: "de koe bij de horens vatten", meaning: "met de lastige zaak beginnen" },
        { text: "een heilige koe", meaning: "iets waar je niet aan mag komen" },
        { text: "oude koeien uit de sloot halen", meaning: "oude ruzies weer bovenhalen" },
        { text: "de koe bij de hoorns pakken", meaning: "kordaat optreden" },
        { text: "een heilige koe", meaning: "dubbel" },
        { text: "zo plat als een dubbeltje", meaning: "zeer plat" },
    ];
    assert.equal(findSaying(pool, "De Koe bij de horens vatten!").meaning, "met de lastige zaak beginnen");
    assert.equal(findSaying(pool, "een koe"), null);
    assert.equal(findSaying(null, "x"), null);
    assert.deepEqual(
        relatedSayings("de koe bij de horens vatten", pool).map((s) => s.text),
        ["een heilige koe", "de koe bij de hoorns pakken"],
        "sharing words, shortest first on a tie; itself, repeats and unrelated ones left out",
    );
    assert.deepEqual(relatedSayings("x", []), []);
    assert.equal(relatedSayings("de koe", pool, 1).length, 1);
});
