// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import assert from "node:assert";
import { test } from "node:test";

import { buildDeck, composeQuestion, expression, formatNatural, generateQuestion, isCorrect, placeQuestion, withRandom } from "./advanced-mathbox-harness.mjs";

function cfg(overrides = {}) {
    return {
        maximum: 10_000,
        numExercises: 50,
        kinds: ["som", "verschil", "vermenigvuldigen", "delen"],
        includeRemainders: true,
        ...overrides,
    };
}

test("buildDeck: every natural-number question stays inside the chosen range", () => {
    for (const maximum of [10_000, 100_000]) {
        const deck = buildDeck(cfg({ maximum, numExercises: 200 }));
        assert.equal(deck.length, 200);
        for (const q of deck) {
            assert.ok(q.a > 0 && q.a <= maximum, `${q.kind}: first term ${q.a}`);
            assert.ok(q.b > 0 && q.b <= maximum, `${q.kind}: second term ${q.b}`);
            assert.ok(q.answer >= 0 && q.answer <= maximum, `${q.kind}: answer ${q.answer}`);
        }
    }
});

test("buildDeck: multiplication and division use a one-digit second term", () => {
    for (const kind of ["vermenigvuldigen", "delen"]) {
        const deck = buildDeck(cfg({ kinds: [kind] }));
        for (const q of deck) assert.ok(q.b >= 2 && q.b <= 9, `${kind}: ${q.b}`);
    }
});

test("buildDeck: division questions preserve quotient and remainder", () => {
    const deck = buildDeck(cfg({ kinds: ["delen"], numExercises: 100 }));
    for (const q of deck) {
        assert.equal(q.a, q.answer * q.b + q.remainder);
        assert.ok(q.remainder >= 0 && q.remainder < q.b);
    }
});

test("buildDeck: remainder mode can emit a non-zero remainder", () => {
    const [question] = withRandom([0, 0, 0, 0, 0], () =>
        buildDeck(cfg({ kinds: ["delen"], numExercises: 1 })),
    );
    assert.equal(question.remainder, 1);
    assert.equal(question.a, question.answer * question.b + 1);
});

test("formatNatural: groups thousands without changing the digits", () => {
    assert.equal(formatNatural(100_000), "100\u202f000");
});

test("place notation distinguishes a digit, its value and regrouping", () => {
    const digit = placeQuestion("digit", 123450, 3, -1);
    assert.ok(expression(digit).includes("t in 123,450"));
    assert.ok(isCorrect(digit, "4"));
    assert.ok(!isCorrect(digit, "0,4"));
    const value = placeQuestion("value", 123450, 3, -1);
    assert.ok(isCorrect(value, "0,4"));
    assert.ok(isCorrect(value, "0.400"));
    assert.ok(!isCorrect(value, "4"));
    assert.ok(isCorrect(placeQuestion("value", 12030, 0, 3), "2000"));
    const sum = composeQuestion({ count: 100, power: -1 }, { count: 5, power: 0 });
    assert.equal(expression(sum), "100t + 5E");
    assert.ok(isCorrect(sum, "15"));
});

test("decimal arithmetic stays exact across all ranges, including division", () => {
    for (const maximum of [100, 1000, 10000, 100000, 1000000]) {
        for (const kind of ["som", "verschil", "vermenigvuldigen", "delen", "compose", "value"]) {
            for (const r of [0, 0.4, 0.9999999999]) {
                const q = withRandom(Array(8).fill(r), () =>
                    generateQuestion(kind, cfg({ maximum, includeDecimals: true, decimalPlaces: 3 })),
                );
                const scale = 10 ** q.precision;
                assert.ok(q.answer >= 0 && q.answer <= maximum * scale);
                if (kind === "delen") assert.equal(q.a, q.answer * q.b);
                if (kind === "som") assert.equal(q.answer, q.a + q.b);
                if (kind === "verschil") assert.equal(q.answer, q.a - q.b);
                if (kind === "vermenigvuldigen") assert.equal(q.answer, q.a * q.b);
                assert.ok(isCorrect(q, String(q.answer / scale)));
            }
        }
    }
});

test("comparison accepts only the matching sign", () => {
    for (const [r, sign] of [[0, "="], [0.2, "<"], [0.8, ">"]]) {
        const q = withRandom([r, r ? 0.9 : 0, 0.5], () => generateQuestion("compare", cfg()));
        assert.ok(isCorrect(q, sign));
        assert.ok(!isCorrect(q, sign === "=" ? "<" : "="));
    }
});
