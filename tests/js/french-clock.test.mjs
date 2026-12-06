// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
    buildDeck as buildAnalogDeck,
    buildWordOptions,
    exerciseSpec as analog,
} from "./clock-harness.mjs";
import { buildDeck as buildDigitalDeck, exerciseSpec as digital } from "./digital-clock-harness.mjs";
import { evaluateFrenchTime, frenchTimeCorrectionHtml, frenchTimeMatch, frenchTimePhrases } from "./history-harness.mjs";

test("French clock phrases use the current hour for half past and next hour for quarter to", () => {
    const examples = [
        [1, 0, "une heure"],
        [8, 15, "huit heures et quart"],
        [8, 30, "huit heures et demie"],
        [8, 45, "neuf heures moins le quart"],
        [11, 45, "douze heures moins le quart"],
        [0, 40, "une heure moins vingt"],
    ];
    for (const [h, m, expected] of examples) {
        assert.equal(frenchTimePhrases({ h, m })[0], `Il est ${expected}`);
    }
    assert.ok(frenchTimePhrases({ h: 12, m: 30, use24h: true }).includes("Il est midi et demi"));
    assert.ok(frenchTimePhrases({ h: 23, m: 45, use24h: true }).includes("Il est minuit moins le quart"));
    assert.equal(frenchTimePhrases({ h: 0, m: 0, use24h: true })[0], "Il est minuit");
    assert.equal(
        frenchTimePhrases({ h: 21, m: 1, s: 21, use24h: true, includeSeconds: true })[0],
        "Il est vingt et une heures, une minute et vingt et une secondes",
    );
});

test("all minute-level phrases identify one time in their display mode", () => {
    for (const use24h of [false, true]) {
        const used = new Map();
        for (let h = 0; h < (use24h ? 24 : 12); h++) {
            for (let m = 0; m < 60; m++) {
                const time = `${h}:${m}`;
                for (const phrase of frenchTimePhrases({ h, m, use24h })) {
                    assert.equal(used.get(phrase) ?? time, time, phrase);
                    used.set(phrase, time);
                }
            }
        }
    }
});

test("French typing tolerates one typo and accents while protecting the time", () => {
    const q = { h: 8, m: 30 };
    for (const answer of ["HUIT HEURES ET DEMIE !", "  il est huit heures trente.  "]) {
        assert.equal(frenchTimeMatch(q, answer, true), "exact");
    }
    for (const typo of ["huit heurs et demie", "huit heurse et demie", "huit heures et demi"]) {
        assert.equal(frenchTimeMatch(q, typo, true), "typo");
        assert.equal(frenchTimeMatch(q, typo), null);
        assert.equal(evaluateFrenchTime(q, typo).showReview, true);
    }
    for (const wrong of ["sept heures et demie", "huit heures moins le quart", "huit heures trois", "08:30", "huit heurs trentee"]) {
        assert.equal(frenchTimeMatch(q, wrong, true), null);
    }
    assert.equal(frenchTimeMatch({ h: 6, m: 0 }, "dix heures", true), null);
    assert.equal(frenchTimeMatch({ h: 6, m: 0 }, "ix heures", true), null, "could be six or dix");
    assert.equal(frenchTimeMatch({ h: 0, m: 0, use24h: true }, "zero heure", true), "exact");
    assert.equal(evaluateFrenchTime({ h: 0, m: 0, use24h: true }, "zero heure").showReview, true);
    const precise = { h: 8, m: 0, s: 6, includeSeconds: true };
    assert.equal(frenchTimeMatch(precise, "huit heures et six secondes", true), "exact");
    assert.equal(frenchTimeMatch(precise, "huit heures et dix secondes", true), null);
    assert.equal(frenchTimeMatch(precise, "huit heures", true), null);
});

test("24-hour typed answers require the right half-day and show the closest spelling first", () => {
    const q = { h: 14, m: 30, use24h: true };
    assert.equal(frenchTimeMatch(q, "deux heures et demie", true), null);
    assert.equal(frenchTimeMatch(q, "deux heures et demie du matin", true), null);
    assert.equal(frenchTimeMatch(q, "deux heures et demie de l'apres midi", true), "exact");
    assert.equal(frenchTimeMatch(q, "quatorze heures trente", true), "exact");
    const correction = frenchTimeCorrectionHtml(q, "deux heurs et demie de l'apres midi");
    assert.match(correction, /lang="fr-BE"><li>Il est deux heures et demie de l’après-midi<\/li>/);
    assert.match(correction, /<li>Il est quatorze heures trente<\/li>/);
});

test("analog clock uses French for both reading modes and keeps a numeric set-clock answer", () => {
    const cfg = { language: "fr", kinds: ["lees"], granularity: "quarter", numExercises: 1 };
    const [choice] = buildAnalogDeck(cfg);
    assert.equal(choice.choiceStyle, "words");
    const options = buildWordOptions(choice, 15);
    assert.equal(options.length, 4);
    assert.ok(options.every((option) => option.label.startsWith("Il est ")));
    assert.equal(options.filter((option) => analog.isCorrect(choice, JSON.parse(option.value))).length, 1);
    assert.equal(options.filter((option) => frenchTimeMatch(choice, option.label) !== null).length, 1);

    const [typed] = buildAnalogDeck({ ...cfg, answerMode: "fill" });
    assert.equal(analog.evaluateAnswer(typed, frenchTimePhrases(typed)[0].replace("heures", "heurs")).correct, true);
    const [setClock] = buildAnalogDeck({ ...cfg, kinds: ["zet-woorden"] });
    assert.match(analog.describe(setClock), /Il est /);
    assert.equal(analog.isCorrect(setClock, { h: setClock.h, m: setClock.m, s: setClock.s }), true);
});

test("digital clock keeps word entry separate from numeric entry and grades its French choices exactly", () => {
    const cfg = { language: "fr", numExercises: 1, use24h: true, granularity: "kwart" };
    const [choice] = buildDigitalDeck({ ...cfg, directions: ["digital-to-words"], answerMode: "fill" });
    assert.equal(choice.frenchAnswerMode, "multiple");
    assert.equal(digital.isCorrect(choice, "Il est minuit"), true);
    assert.equal(digital.isCorrect(choice, "Il est minui"), false);

    const typed = { ...choice, h: 14, m: 30, frenchAnswerMode: "fill" };
    assert.equal(digital.evaluateAnswer(typed, "quatorze heurs trente").correct, true);
    assert.equal(digital.evaluateAnswer(typed, "quatorze heures quinze"), false);

    const [wordPrompt] = buildDigitalDeck({ ...cfg, directions: ["words-to-digital"], answerMode: "fill" });
    assert.match(digital.describe(wordPrompt), /Il est minuit/);
    assert.equal(digital.isCorrect(wordPrompt, '{"h":0,"m":0}'), true);
    assert.equal(digital.isCorrect(wordPrompt, '{"h":12,"m":0}'), false);
});
