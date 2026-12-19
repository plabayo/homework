// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import assert from "node:assert";
import { test } from "node:test";

import { answerText, buildDeck, composeQuestion, expression, formatNatural, generateQuestion, isCorrect, placeQuestion, withRandom } from "./advanced-mathbox-harness.mjs";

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
    assert.ok(expression(digit).includes("t in 123,45?"));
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
                    generateQuestion(kind, cfg({ maximum, includeDecimals: true, decimalKinds: [kind], decimalPlaces: 3 })),
                );
                const scale = 10 ** q.precision;
                assert.ok(q.answer >= 0 && q.answer <= maximum * scale);
                if (kind === "delen") assert.equal(q.a * 10 ** (q.factorPrecision ?? 0), q.answer * q.b);
                if (kind === "som") assert.equal(q.answer, q.a + q.b);
                if (kind === "verschil") assert.equal(q.answer, q.a - q.b);
                if (kind === "vermenigvuldigen") assert.equal(q.answer * 10 ** (q.factorPrecision ?? 0), q.a * q.b);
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

test("default decimal settings keep multiplication and division whole", () => {
    const settings = cfg({ includeDecimals: true, decimalPlaces: 3 });
    for (const kind of ["digit", "value", "compare", "som", "verschil"]) {
        assert.ok(generateQuestion(kind, settings).precision > 0);
    }
    for (const kind of ["delen", "vermenigvuldigen"]) {
        assert.equal(generateQuestion(kind, settings).precision, 0);
    }
});

test("mixed practice allows remainders only for whole-number division", () => {
    const settings = cfg({ includeDecimals: true, decimalKinds: ["som"], decimalPlaces: 2 });
    const division = () => withRandom([0, 0, 0, 0, 0], () => generateQuestion("delen", settings));
    assert.equal(division().remainder, 1);
    assert.ok(generateQuestion("som", settings).precision > 0);
    assert.equal(generateQuestion("verschil", settings).precision, 0);
    settings.decimalKinds = ["delen"];
    assert.equal(division().precision, 1);
    assert.equal(division().remainder, 0);
    settings.includeDecimals = false;
    assert.equal(division().precision, 0);
    assert.equal(division().remainder, 1);
});

test("an empty remainder counts as zero only for an exact division", () => {
    const exact = { kind: "delen", allowRemainder: true, answer: 4, remainder: 0 };
    const other = { ...exact, remainder: 1 };
    for (const remainder of ["", "0"]) {
        assert.ok(isCorrect(exact, { quotient: "4", remainder }));
        assert.ok(!isCorrect(other, { quotient: "4", remainder }));
    }
    assert.ok(!isCorrect(exact, { quotient: "4", remainder: "1" }));
    assert.ok(isCorrect(other, { quotient: "4", remainder: "1" }));
});

test("decimal shares count only eligible questions and default to half", () => {
    for (const decimalShare of [undefined, 25, 50, 75, 100]) {
        const deck = buildDeck(cfg({ kinds: ["som", "delen"], decimalKinds: ["som"],
            includeDecimals: true, decimalPlaces: 2, decimalShare, numExercises: 80 }));
        const sums = deck.filter(q => q.kind === "som");
        assert.equal(deck.length, 80);
        assert.equal(deck.filter(q => q.precision > 0).length, Math.round(sums.length * (decimalShare ?? 50) / 100));
        assert.ok(deck.every(q => q.kind === "som" || q.precision === 0));
    }
});

test("decimal slots show a decimal or fractional place and omit trailing zeros", () => {
    for (const kind of ["digit", "value", "compose", "compare", "som", "verschil", "delen", "vermenigvuldigen"]) {
        const deck = buildDeck(cfg({ kinds: [kind], decimalKinds: [kind], includeDecimals: true,
            decimalPlaces: 3, decimalShare: 100, numExercises: 20 }));
        assert.equal(deck.length, 20);
        for (const q of deck) {
            assert.match(expression(q), kind === "compose" ? /[thd]/ : /,/);
            assert.doesNotMatch(expression(q) + " " + answerText(q), /,\d*0\b/);
        }
    }
    const sum = { kind: "som", a: 1200, b: 405, precision: 2, answer: 1605 };
    assert.equal(expression(sum), "12 + 4,05");
    assert.equal(answerText(sum), "16,05");
    assert.equal(answerText({ ...sum, answer: 1600 }), "16");
});

test("decimal position controls both terms without rounding products or quotients", () => {
    for (const kind of ["som", "verschil", "compare", "vermenigvuldigen", "delen"]) {
        for (const decimalPosition of ["first", "second", "both", undefined]) {
            const seen = new Set();
            for (const r of [0, 0.4, 0.99]) {
                const q = withRandom(Array(10).fill(r), () => generateQuestion(kind, cfg({
                    maximum: 100, includeDecimals: true, decimalKinds: [kind], decimalPlaces: 3, decimalPosition,
                })));
                const [a, , b] = expression(q).split(" ");
                const position = a.includes(",") ? (b.includes(",") ? "both" : "first") : "second";
                assert.ok(a.includes(",") || b.includes(","));
                if (decimalPosition) assert.equal(position, decimalPosition);
                seen.add(position);
                if (kind === "compare") continue;
                assert.ok(q.answer >= 0 && q.answer <= 100 * 10 ** q.precision);
                assert.ok(isCorrect(q, answerText(q)));
                const scale = 10 ** (q.factorPrecision ?? 0);
                if (kind === "delen") assert.equal(q.a * scale, q.answer * q.b);
                if (kind === "vermenigvuldigen") assert.equal(q.answer * scale, q.a * q.b);
            }
            if (!decimalPosition) assert.equal(seen.size, 3);
        }
    }
});
