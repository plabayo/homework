// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import {
    buildReviewOptionList,
    dealRounds,
    dutchTimePhrase,
    dutchTimePhraseVariants,
    escapeHtml,
    evaluateFrenchTime,
    formatHHMM,
    formatHHMMSS,
    frenchClockInstructionHtml,
    frenchTimeCorrectionHtml,
    frenchTimeInputHtml,
    frenchTimeMatch,
    frenchTimePhrases,
    loadFields,
    makeFillValidator,
    minutesForStep,
    normalizePhrase,
    optionListHtml,
    parseStrictInt,
    phraseFlipHtml,
    pickRandom,
    preciseTimePhrase,
    readFields,
    runExercise,
    shuffle,
    sizeFlip,
    weightedPlan,
    wireOptions,
    wordOptionListHtml,
} from "@homework";

/**
 * Build the HTML for the prompt phrase shown to the child in the
 * "words → digital" direction. When the time has two Dutch variants
 * (`tien voor half ...` ↔ `twintig over ...`, etc.) we render the
 * phrase-flip widget so the child can peek at the alternate wording —
 * same affordance as the analog-clock exercise. Otherwise plain text.
 */
function promptPhraseHtml(q, correctPhrase) {
    if (q.language === "fr") return escapeHtml(correctPhrase);
    if (q.includeSeconds) return correctPhrase;
    const variants = dutchTimePhraseVariants(q.h, q.m);
    // pickRandom (not .find) so the third variant — typically the Flemish
    // "na" form — is reachable in the flip widget instead of being stuck
    // behind the first non-matching wording.
    const others = variants.filter((v) => v !== correctPhrase);
    const alt = others.length > 0 ? pickRandom(others) : null;
    return alt ? phraseFlipHtml(correctPhrase, alt) : correctPhrase;
}

/** After the prompt is mounted in the DOM, measure both phrase-flip faces. */
function sizeQuestionFlip(root) {
    const flip = root.querySelector(".phrase-flip");
    if (flip) sizeFlip(flip);
}

// Dutch time expression utilities. Covers every 5-minute step that has a
// standard Flemish/Dutch idiom:
//
//   :00  X uur          :30  half (X+1)
//   :05  vijf over X    :35  vijf over half (X+1)
//   :10  tien over X    :40  tien over half (X+1)
//   :15  kwart over X   :45  kwart voor (X+1)
//   :20  tien voor half :50  tien voor (X+1)
//   :25  vijf voor half :55  vijf voor (X+1)

// Keep the positional clock-label arguments readable at call sites while
// selecting HH:MM or HH:MM:SS centrally.
const digitalLabel = (h, m, s, use24h, includeSeconds) =>
    includeSeconds ? formatHHMMSS(h, m, s, { use24h }) : formatHHMM(h, m, { use24h });

function timePhrasesFor(q, h = q.h, m = q.m, s = q.s) {
    if (q.language === "fr") return frenchTimePhrases(q, h, m, s);
    return q.includeSeconds ? [preciseTimePhrase(h, m, s, { use24h: q.use24h })] : dutchTimePhraseVariants(h, m);
}

const isFrenchWordInput = (q) => q.language === "fr" && q.dir === "digital-to-words" && q.frenchAnswerMode === "fill";
const isFrenchWordAnswer = (q, given) => frenchTimeMatch(q, given, isFrenchWordInput(q)) !== null;

// Maps granularity config keys to minute step sizes.
const GRAN_STEP = { uur: 60, half: 30, kwart: 15, vijf: 5 };

function minutesForGranularity(granularity) {
    return minutesForStep(GRAN_STEP[granularity] || 15);
}

function buildDeck(cfg) {
    const minutes = minutesForGranularity(cfg.granularity);
    const hourMax = cfg.use24h ? 24 : 12;
    const seconds = cfg.includeSeconds ? minutesForStep(Number(cfg.secondStep) || 5).filter((value) => value > 0) : [0];
    const candidates = [];
    for (let h = 0; h < hourMax; h++) {
        for (const m of minutes) {
            for (const s of seconds) candidates.push({ h, m, s });
        }
    }
    // Every time — seconds included — once before any comes back.
    const times = dealRounds(candidates, cfg.numExercises);
    const directions = weightedPlan(cfg.directions, cfg.kindWeights, times.length);
    return times.map(({ h, m, s }, i) => {
        const q = {
            // direction: 'digital-to-words' or 'words-to-digital'
            dir: directions[i],
            answerMode: cfg.answerMode || "multiple",
            language: cfg.language || "nl",
            frenchAnswerMode: cfg.frenchAnswerMode || "multiple",
            use24h: !!cfg.use24h,
            granularity: cfg.granularity,
            h,
            m,
            s,
            includeSeconds: !!cfg.includeSeconds,
            secondStep: Number(cfg.secondStep) || 5,
        };
        const phrases = timePhrasesFor(q);
        const showExactTime = q.includeSeconds || (q.language === "fr" && q.dir === "digital-to-words");
        q.phraseVariant = showExactTime ? phrases[0] : pickRandom(phrases) || dutchTimePhrase(h, m);
        return q;
    });
}

function buildDistractors(q, n) {
    // Plausible wrong options. We keep distractors in the same half-day as
    // the question (AM or PM in 24h mode) so a 14:30 question doesn't get
    // a 02:30 sibling shown — that's not a "wrong answer" since it's the
    // same Dutch phrase; it would just confuse the kid.
    const minutes = minutesForGranularity(q.granularity);
    const hourMax = q.use24h ? 24 : 12;
    const hourBase = q.use24h && q.h >= 12 ? 12 : 0;
    const wrap = (h) => (q.use24h ? ((((h - hourBase) % 12) + 12) % 12) + hourBase : ((h % 12) + 12) % 12);
    const taken = new Set();
    const keyOf = (h, m, s) => (q.includeSeconds ? `${h % 12}:${m}:${s}` : `${h % 12}:${m}`);
    taken.add(keyOf(q.h, q.m, q.s)); // exclude same-phrase too
    const variants = [];
    const seconds = q.includeSeconds ? minutesForStep(q.secondStep || 5).filter((s) => s > 0) : [0];
    for (let dh = -3; dh <= 3; dh++) {
        for (const m of minutes) {
            const h = wrap(q.h + dh);
            if (h >= hourMax) continue;
            for (const s of seconds) variants.push({ h, m, s });
        }
    }
    shuffle(variants);
    const out = [];
    if (q.includeSeconds) {
        for (const s of shuffle(seconds.filter((s) => s !== q.s))) {
            const key = keyOf(q.h, q.m, s);
            if (taken.has(key)) continue;
            taken.add(key);
            out.push({ h: q.h, m: q.m, s });
            if (out.length >= Math.min(2, n)) break;
        }
    }
    for (const v of variants) {
        const key = keyOf(v.h, v.m, v.s);
        if (taken.has(key)) continue;
        taken.add(key);
        out.push(v);
        if (out.length >= n) break;
    }
    return out;
}

function renderDigitalClockReview(q, root, mode) {
    const dt = digitalLabel(q.h, q.m, q.s, q.use24h, q.includeSeconds);
    const french = q.language === "fr";
    const lang = french ? ' lang="fr-BE"' : "";
    const phrase = timePhrasesFor(q)[0] || dt;
    if (q.dir === "digital-to-words") {
        let answerHtml;
        if (isFrenchWordInput(q)) {
            answerHtml = frenchTimeCorrectionHtml(q, mode.given);
        } else if (q._reviewOpts) {
            const givenPhrase = mode.given;
            answerHtml = buildReviewOptionList(
                q._reviewOpts,
                (o) => (french ? isFrenchWordAnswer(q, o.value) : normalizePhrase(o.value) === normalizePhrase(phrase)),
                (o) => !!givenPhrase && normalizePhrase(o.value) === normalizePhrase(givenPhrase),
                french ? "fr-BE" : undefined,
            );
        } else if (french) {
            answerHtml = frenchTimeCorrectionHtml(q, mode.given);
        } else {
            answerHtml = `<p class="bad box split-part split-part--phrase">${escapeHtml(phrase)}</p>`;
        }
        root.innerHTML = `
            <div class="dclock${q.includeSeconds ? " has-seconds" : ""}">${dt}</div>
            ${french ? "" : '<p class="dclock-label">welke zin past bij deze tijd?</p>'}
            ${answerHtml}
        `;
        return;
    }
    const correctPhrase = q.phraseVariant || phrase;
    if (q.answerMode === "fill") {
        root.innerHTML = `
            <p class="dclock-label"${lang}>${escapeHtml(correctPhrase)}</p>
            <p class="bad box split-part split-part--phrase">${dt}</p>
        `;
        return;
    }
    let answerHtml;
    if (q._reviewOpts) {
        let givenH = null,
            givenM = null,
            givenS = null;
        try {
            const g = JSON.parse(mode.given);
            givenH = g.h;
            givenM = g.m;
            givenS = g.s ?? 0;
        } catch {}
        answerHtml = buildReviewOptionList(
            q._reviewOpts,
            (o) => o.h === q.h && o.m === q.m && o.s === q.s,
            (o) => givenH !== null && o.h === givenH && o.m === givenM && o.s === givenS,
        );
    } else {
        answerHtml = `<p class="bad box split-part split-part--phrase">${dt}</p>`;
    }
    root.innerHTML = `
        <p class="dclock-label"${lang}>${escapeHtml(correctPhrase)}</p>
        ${answerHtml}
    `;
}

// Returns a per-render getter that reads `hh:mm` or `hh:mm:ss`, validates the
// ranges with full a11y feedback, and serialises the result for isCorrect.
function makeClockFillGetter(hh, mm, ss, q, feedbackEl) {
    const validate = makeFillValidator({
        hourInput: hh,
        minuteInput: mm,
        secondInput: ss,
        use24h: q.use24h,
        feedbackEl,
    });
    return () => {
        const v = validate();
        return v ? JSON.stringify(v) : null;
    };
}

const FIELDS = [
    { field: "num-exercises", type: "number", key: "numExercises" },
    { field: "granularity", type: "radio", key: "granularity", default: "kwart" },
    { field: "dir", type: "checkboxes", key: "directions" },
    { field: "answer", type: "radio", key: "answerMode", default: "multiple" },
    { field: "use-24h", type: "checkbox", key: "use24h" },
    { field: "include-seconds", type: "checkbox", key: "includeSeconds" },
    { field: "second-step", type: "radio", key: "secondStep", default: "5" },
    { field: "clock-language", type: "radio", key: "language", default: "nl" },
    { field: "french-answer", type: "radio", key: "frenchAnswerMode", default: "multiple" },
];

const setupForm = document.getElementById("form-setup");
const secondOptions = document.getElementById("second-options");
const frenchWordOptions = document.getElementById("french-word-options");
const dutchWordHint = document.getElementById("dutch-word-hint");
function syncSecondOptions(form = setupForm) {
    if (!form || !secondOptions) return;
    secondOptions.hidden = !form.elements["include-seconds"]?.checked;
}
setupForm?.elements["include-seconds"]?.addEventListener("change", () => syncSecondOptions());

function syncLanguageOptions(form = setupForm) {
    if (!form || !frenchWordOptions || !dutchWordHint) return;
    const french = form.elements["clock-language"].value === "fr";
    const toWords = form.querySelector('input[name="dir"][value="digital-to-words"]').checked;
    frenchWordOptions.hidden = frenchWordOptions.disabled = !(french && toWords);
    dutchWordHint.hidden = french;
}
setupForm?.addEventListener("change", (event) => {
    if (event.target.name === "clock-language" || event.target.name === "dir") syncLanguageOptions();
});
syncLanguageOptions();

runExercise({
    id: "digital-clock",
    label: "digitale klok",
    loadConfig(form, saved) {
        loadFields(form, FIELDS, saved);
        syncSecondOptions(form);
        syncLanguageOptions(form);
    },
    readConfig(form) {
        return readFields(form, FIELDS);
    },
    validateConfig(cfg) {
        if (!cfg.numExercises || cfg.numExercises < 1) return "Geef een geldig aantal oefeningen op.";
        if (cfg.directions.length === 0) return "Kies minstens één richting.";
        return null;
    },
    buildDeck,
    // Mistakes saved before seconds existed have no `s`: they mean :00.
    prepareQuestion(q) {
        q.s ??= 0;
        delete q._reviewOpts;
    },
    renderQuestion(q, root, mode) {
        if (mode.kind === "review") {
            renderDigitalClockReview(q, root, mode);
            return;
        }
        const dt = digitalLabel(q.h, q.m, q.s, q.use24h, q.includeSeconds);
        const correctPhrase = q.phraseVariant || timePhrasesFor(q)[0];
        const fill = q.answerMode === "fill" && q.dir === "words-to-digital";
        const french = q.language === "fr";
        const lang = french ? ' lang="fr-BE"' : "";
        const feedbackEl = document.getElementById("exercise-feedback");

        if (q.dir === "digital-to-words") {
            if (french) feedbackEl.innerHTML = frenchClockInstructionHtml("Quelle heure est-il ?", "Hoe laat is het?");
            else feedbackEl.textContent = "lees de digitale klok";
            const face = `<div class="dclock${q.includeSeconds ? " has-seconds" : ""}">${dt}</div>`;
            if (isFrenchWordInput(q)) {
                root.innerHTML = `${face}${frenchTimeInputHtml()}`;
                const input = root.querySelector("#answer-words");
                return () => input.value.trim();
            }
            // For each option, pick the "other" Dutch variant (if any) as
            // the peek label so the kid can compare "vijf voor half twaalf"
            // with "vijfentwintig over elf" before committing. The button's
            // submitted value stays the front-face phrase, so peeking is a
            // pure preview — it doesn't change what gets answered.
            const altOf = (phrase, variants) => {
                const others = variants.filter((v) => v !== phrase);
                // pickRandom so the Flemish "na" variant (variants[2] for
                // m=20/25) is reachable through the peek widget.
                return french ? (others[0] ?? null) : others.length > 0 ? pickRandom(others) : null;
            };
            const correctOpt = {
                label: correctPhrase,
                altLabel: altOf(correctPhrase, timePhrasesFor(q)),
                value: correctPhrase,
            };
            const distractorOpts = buildDistractors(q, 3)
                .map((d) => {
                    const variants = timePhrasesFor(q, d.h, d.m, d.s);
                    const front = variants[0];
                    if (!front || front === correctPhrase) return null;
                    return {
                        label: front,
                        altLabel: altOf(front, variants),
                        value: front,
                    };
                })
                .filter(Boolean)
                .slice(0, 3);
            const options = shuffle([correctOpt, ...distractorOpts]);
            q._reviewOpts = options.map((o) => ({ label: o.label, value: o.value }));
            root.innerHTML = `
                ${face}
                ${french ? "" : '<p class="dclock-label">welke zin past bij deze tijd?</p>'}
                ${wordOptionListHtml(options, french ? "fr-BE" : undefined)}
            `;
            return wireOptions(root);
        } else {
            // words → digital
            if (french)
                feedbackEl.innerHTML = fill
                    ? frenchClockInstructionHtml("Écris l’heure en chiffres.", "Schrijf de tijd in cijfers.")
                    : frenchClockInstructionHtml("Choisis la bonne heure.", "Kies de juiste tijd.");
            else feedbackEl.textContent = fill ? "typ de tijd op de klok" : "kies de juiste tijd";
            if (fill) {
                const maxHourHint = q.use24h ? "0–23" : "1–12";
                root.innerHTML = `
                    <p class="dclock-label"${lang}>${promptPhraseHtml(q, correctPhrase)}</p>
                    <div class="dclock dclock-input${q.includeSeconds ? " has-seconds" : ""}">
                        <input class="dclock-field" id="answer-h" maxlength="2" inputmode="numeric" pattern="[0-9]+" placeholder="--" autocomplete="off" required aria-label="uur">
                        <span class="dclock-colon">:</span>
                        <input class="dclock-field" id="answer-m" maxlength="2" inputmode="numeric" pattern="[0-9]+" placeholder="--" autocomplete="off" required aria-label="minuten">
                        ${
                            q.includeSeconds
                                ? `<span class="dclock-colon">:</span>
                        <input class="dclock-field" id="answer-s" maxlength="2" inputmode="numeric" pattern="[0-9]+" placeholder="--" autocomplete="off" required aria-label="seconden">`
                                : ""
                        }
                    </div>
                    <small class="muted">${maxHourHint} : 00–59${q.includeSeconds ? " : 00–59" : ""}</small>
                `;
                sizeQuestionFlip(root);
                const hh = root.querySelector("#answer-h");
                const mm = root.querySelector("#answer-m");
                const ss = root.querySelector("#answer-s");
                // `makeFillValidator` (via makeClockFillGetter) takes care of
                // describedby + the clear-on-input listener + autofocus from
                // hh→mm, so this branch only has to wire the JSON return shape.
                return makeClockFillGetter(hh, mm, ss, q, feedbackEl);
            }
            const distractors = buildDistractors(q, 3);
            const options = shuffle([{ h: q.h, m: q.m, s: q.s }, ...distractors.slice(0, 3)]);
            q._reviewOpts = options.map((o) => ({
                label: digitalLabel(o.h, o.m, o.s, q.use24h, q.includeSeconds),
                h: o.h,
                m: o.m,
                s: o.s,
            }));
            root.innerHTML = `
                <p class="dclock-label"${lang}>${promptPhraseHtml(q, correctPhrase)}</p>
                ${optionListHtml(
                    options,
                    (o) => digitalLabel(o.h, o.m, o.s, q.use24h, q.includeSeconds),
                    (o) => JSON.stringify(o),
                )}
            `;
            sizeQuestionFlip(root);
            return wireOptions(root);
        }
    },
    renderPrint(q, root) {
        const seconds = q.includeSeconds ? " has-seconds" : "";
        const french = q.language === "fr";
        if (q.dir === "digital-to-words") {
            const dt = digitalLabel(q.h, q.m, q.s, q.use24h, q.includeSeconds);
            root.innerHTML = `<div class="dclock${seconds}">${dt}</div><span class="print-write-line"></span>`;
            return french
                ? { prompt: "Quelle heure est-il ?", lang: "fr-BE" }
                : { prompt: "schrijf de tijd in woorden" };
        }
        const field = '<input class="dclock-field">';
        const colon = '<span class="dclock-colon">:</span>';
        // A phrase names the hour twice a day: in 24-hour mode say when it is
        // the afternoon, or both 04:30 and 16:30 would fit "half vijf".
        const dayPart = !french && q.use24h && q.h >= 12 ? " ('s middags)" : "";
        root.innerHTML = `<p class="dclock-label"${french ? ' lang="fr-BE"' : ""}>${escapeHtml(q.phraseVariant || timePhrasesFor(q)[0])}${dayPart}</p>
            <div class="dclock dclock-input${seconds}">${field}${colon}${field}${q.includeSeconds ? colon + field : ""}</div>`;
        return french
            ? { prompt: "Écris l’heure en chiffres.", lang: "fr-BE" }
            : { prompt: "schrijf de digitale tijd" };
    },
    evaluateAnswer(q, given) {
        return isFrenchWordInput(q) ? evaluateFrenchTime(q, given) : this.isCorrect(q, given);
    },
    isCorrect(q, given) {
        if (!given) return false;
        if (q.dir === "digital-to-words") {
            if (q.language === "fr") return isFrenchWordAnswer(q, given);
            // Accept ANY valid Dutch wording for this time — including the
            // Flemish "na" alternative — not just the one variant we picked
            // for the prompt. Otherwise a Flemish-speaking kid who picks the
            // "na" option for a question prompted with the "over" form would
            // be marked wrong even though the answer is correct.
            const norm = normalizePhrase(given);
            if (q.includeSeconds) return norm === normalizePhrase(q.phraseVariant);
            const variants = dutchTimePhraseVariants(q.h, q.m);
            return variants.some((v) => normalizePhrase(v) === norm);
        }
        try {
            const obj = JSON.parse(given);
            const h = parseStrictInt(obj?.h, { allowNegative: true });
            const m = parseStrictInt(obj?.m);
            const s = parseStrictInt(obj?.s ?? 0);
            if (h === null || m === null || s === null) return false;
            // For multiple choice we generated only same-half-day distractors,
            // so a strict match works. For fill-in we accept any hour that
            // shares the question's mod-12 (so "half drie" → 02:30 and 14:30
            // are both fine), since both genuinely describe the same phrase —
            // except the exact 24-hour wording with seconds ("veertien uur,
            // …"), which names one hour only.
            const exactPhrase = q.use24h && (q.includeSeconds || q.language === "fr");
            if (q.answerMode === "fill" && !exactPhrase) {
                return h % 12 === q.h % 12 && m === q.m && s === q.s;
            }
            return h === q.h && m === q.m && s === q.s;
        } catch {
            return false;
        }
    },
    describe(q) {
        const dt = digitalLabel(q.h, q.m, q.s, q.use24h, q.includeSeconds);
        const phrase = q.phraseVariant || timePhrasesFor(q)[0];
        const dayPart = q.language !== "fr" && q.use24h && q.h >= 12 ? " ('s middags)" : "";
        return q.dir === "digital-to-words" ? `${dt} → ${phrase}${dayPart}` : `${phrase}${dayPart} → ${dt}`;
    },
});
