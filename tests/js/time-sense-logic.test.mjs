// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { dealRounds, shuffle, weightedPlan } from "./history-harness.mjs";

const source = readFileSync(new URL("../../src/service/exercises/time_sense.js", import.meta.url), "utf8");
let spec;
const { TOPICS, sceneHtml } = runInNewContext(
    source.replace(/^import\s*\{[^}]*\}\s*from\s*"@homework";/m, "") + "\n({TOPICS, sceneHtml})",
    { document: {querySelector: () => ({})}, dealRounds, shuffle, weightedPlan, escapeHtml: String, icon: id => `<svg data-icon="${id}"></svg>`, runExercise: (exercise) => { spec = exercise; } },
);

function history(kind,count,attempts=0) {
    return [{questions:Array.from({length:count},()=>({question:{kind},correct:true,attempts}))}];
}

test("every time question can be drawn and has one answer even with fewer choices", () => {
    for (const [kind, generate] of Object.entries(TOPICS)) {
        for (const formal of [false, true]) {
            for (const choices of [2,3]) {
                spec.onHistoryLoaded(history(kind,choices===2?0:4));
                const numExercises = generate(formal).length;
                const cfg = { kinds:[kind], numExercises, formal, choices, hints:false };
                assert.equal(spec.validateConfig(cfg), null);
                const deck=spec.buildDeck(cfg);
                assert.ok(numExercises>0);
                assert.equal(deck.length,numExercises);
                const tasks = new Set();
                for (const q of deck) {
                    if (q.scene.order) {
                        assert.deepEqual([...q.options,...q.fixed.filter(Boolean)].sort(), [...q.scene.order].sort());
                        assert.ok(spec.isCorrect(q,q.scene.order.join(" → ")));
                    } else {
                        assert.equal(new Set(q.options).size,choices);
                        assert.equal(q.options.filter(v=>spec.isCorrect(q,v)).length,1);
                    }
                    assert.ok(q.hint && !q.hints);
                    const scene=sceneHtml(q.scene);
                    assert.doesNotMatch(scene,/undefined|NaN/);
                    tasks.add(JSON.stringify([q.context,q.ask,scene,q.scene.order]));
                }
                assert.equal(tasks.size,numExercises,kind);
            }
        }
    }
});

test("beginning readers see the birthday numbers written out", () => {
    const questions = TOPICS.length();
    const birthday = questions.find(q => q.context.includes("verjaardag"));
    assert.match(birthday.context, /eerste.*tweede/);
    assert.equal(birthday.answer, "een jaar");
    for (const q of questions) assert.doesNotMatch(q.context, /\d+(?:e|de|ste)\b/);
});

test("week and year boundaries wrap in both directions", () => {
    for (const q of TOPICS.near().concat(TOPICS.far())) {
        const weekdays=["maandag","dinsdag","woensdag","donderdag","vrijdag","zaterdag","zondag"];
        const today=weekdays.indexOf(q.scene.labels[q.scene.captions.indexOf("vandaag")]);
        const offset=Object.entries({eergisteren:-2,overmorgen:2,gisteren:-1,morgen:1}).find(([word])=>q.ask.endsWith(word+"?"))[1];
        assert.ok(today>=0);
        const gap=q.scene.labels.indexOf("?");
        assert.equal(gap-q.scene.captions.indexOf("vandaag"),offset);
        assert.equal(q.scene.labels.length,Math.abs(offset)+1);
        assert.ok(!sceneHtml(q.scene).includes(q.answer));
        assert.ok(sceneHtml(q.scene,q.answer).includes(q.answer));
        assert.equal(q.answer,weekdays[(today+offset+7)%7]);
    }
    const months=TOPICS.month();
    assert.equal(months.find(q=>q.ask.includes("na december")).answer,"januari");
    assert.equal(months.find(q=>q.ask.includes("vóór januari")).answer,"december");
});

test("topics are distributed evenly across repeat rounds", () => {
    const cfg={kinds:["week","month"],numExercises:80,choices:3,hints:true};
    const deck=spec.buildDeck(cfg);
    assert.equal(deck.filter(q=>q.kind==="week").length,40);
    assert.ok(deck.every(q=>q.hints));
    assert.ok(spec.validateConfig({...cfg,kinds:[]}));
    assert.ok(spec.validateConfig({...cfg,numExercises:201}));
});

test("a partial last round never displaces a distinct first-round question", () => {
    const deck = spec.buildDeck({ kinds: ["day"], numExercises: 10 });
    const first = deck.slice(0, 8);
    assert.equal(new Set(first.map(q => JSON.stringify([q.context, q.scene]))).size, 8);
});

test("ages, dots and answer names match in reading order", () => {
    for (const choices of [2,3]) {
        spec.onHistoryLoaded(history("life",choices===2?0:4));
        for (const q of spec.buildDeck({kinds:["life"],choices,numExercises:12})) {
            const {names,years}=q.scene;
            assert.equal(names.length,choices);
            assert.deepEqual(names,q.options);
            assert.equal(new Set(years).size,choices);
            assert.equal(years[names.indexOf(q.answer)],q.ask.includes("oudst")?Math.max(...years):Math.min(...years));
            assert.equal(sceneHtml(q.scene).match(/<i>/g).length,years.reduce((a,b)=>a+b));
        }
    }
    assert.ok(TOPICS.generations(true).some(q=>q.answer==="heden"));
    assert.ok(TOPICS.generations(false).some(q=>q.answer==="nu"));
});

test("photo prompts ask about another stage and work without the image", () => {
    for (const photos of [true,false]) {
        const deck=spec.buildDeck({kinds:["story"],photos,choices:2,numExercises:8});
        for (const q of deck) {
            assert.equal(q.photos,photos);
            assert.ok((q.context + q.ask).includes(q.scene.photo));
            const stages = ["ei","kuiken","kip"].includes(q.scene.photo) ? ["ei","kuiken","kip"] : ["zaadje","plantje","bloem"];
            assert.doesNotMatch(q.ask,/Wat komt vlak/);
            assert.equal(Math.abs(stages.indexOf(q.answer)-stages.indexOf(q.scene.photo)),1);
        }
    }
});

test("ordering adapts independently, respects earlier clues and resets with history", () => {
    const days = ["maandag","dinsdag","woensdag","donderdag","vrijdag","zaterdag","zondag"];
    const cfg = {kinds:["growthOrder","weekOrder"],numExercises:64,photos:true};
    assert.equal(spec.printModes(cfg).length,0);
    for(const [sessions,shortest,longest] of [
        [history("weekOrder",8),5,7],
        [history("weekOrder",4),4,6],
        [[...history("weekOrder",8,1),...history("weekOrder",8)],3,4],
        [history("growthOrder",8),3,4],
        [[],3,4],
    ]){
        spec.onHistoryLoaded(sessions);
        const deck = spec.buildDeck(cfg);
        const sizes = new Set();
        for (const q of deck) {
            assert.equal(q.photos,q.kind==="growthOrder");
            assert.ok(q.options.length>=2);
            assert.equal(q.fixed.filter(word=>!word).length,q.options.length);
            q.fixed.forEach((word,i)=>word?assert.equal(word,q.scene.order[i]):assert.ok(q.options.includes(q.scene.order[i])));
            if (q.photos) {
                assert.ok(["ei → kuiken → kip","zaadje → plantje → bloem"].includes(q.answer));
            } else {
                const start = days.indexOf(q.scene.order[0]);
                sizes.add(q.scene.order.length);
                assert.deepEqual([...q.scene.order],days.slice(start,start+q.scene.order.length));
                assert.ok(!q.ask.includes("maandag"));
            }
        }
        assert.equal(Math.min(...sizes),shortest);
        assert.equal(Math.max(...sizes),longest);
    }
});
