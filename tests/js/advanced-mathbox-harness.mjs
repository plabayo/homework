// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { formatScaledNumber, parseStrictInt, shuffle, uniqueDeck } from "./history-harness.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, "../../src/service/exercises/advanced_mathbox.js"), "utf8");
const patched = src.replace(
    /^import\s*\{[^}]*\}\s*from\s*["']@homework["'];?\s*\n/m,
    "// @homework import removed for pure-function testing\n",
);

let randomValues = [];
const testMath = Object.create(Math);
testMath.random = () => randomValues.shift() ?? Math.random();

const ctx = createContext({
    shuffle,
    uniqueDeck,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math: testMath,
    JSON,
    parseInt,
    isNaN,
    formatScaledNumber,
    pickRandom: (values) => values[Math.floor(testMath.random() * values.length)],
    // One draw per question, like the pickRandom it replaces, so scripted
    // random sequences keep lining up with the values they were written for.
    pickWeighted: (kinds) => kinds[Math.floor(testMath.random() * kinds.length)],
    weightedPlan: (kinds, _weights, count) =>
        Array.from({ length: count }, () => kinds[Math.floor(testMath.random() * kinds.length)]),
    randomInt: (min, max) => min + Math.floor(testMath.random() * (max - min + 1)),
    parseStrictInt,
    loadFields: () => {},
    readFields: () => ({}),
    runExercise: () => {},
    document: { getElementById: () => null },
});

runInContext(patched, ctx);

export const { answerText, buildDeck, formatNatural, placeQuestion, composeQuestion, generateQuestion, isCorrect, expression } = ctx;

export function withRandom(values, callback) {
    randomValues = [...values];
    try {
        return callback();
    } finally {
        randomValues = [];
    }
}
