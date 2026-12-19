// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import {
    buildReviewOptionList,
    formatScaledNumber,
    loadFields,
    optionListHtml,
    parseStrictInt,
    randomInt,
    readFields,
    runExercise,
    uniqueDeck,
    weightedPlan,
    wireOptions,
} from "@homework";

const MAXIMUMS = [100, 1_000, 10_000, 100_000, 1_000_000];

function formatNatural(value) {
    return formatScaledNumber(value);
}

// A place is a power of ten. Keep all arithmetic in integer units of
// the smallest place on the question, even for multiplication and division.
const PLACES = ["d", "h", "t", "E", "T", "H", "D", "TD", "HD", "M"];
const COMPARISONS = [{ label: "<" }, { label: "=" }, { label: ">" }];

function placeQuestion(kind, a, precision, power) {
    const unit = 10 ** (precision + power);
    const digit = Math.floor(a / unit) % 10;
    return { kind, a, precision, power, answer: kind === "digit" ? digit : digit * unit };
}

function composeQuestion(first, second) {
    const precision = Math.max(0, -first.power, -second.power);
    const units = (term) => term.count * 10 ** (term.power + precision);
    return { kind: "compose", first, second, precision, answer: units(first) + units(second) };
}

function generateQuestion(kind, cfg) {
    const precision = cfg.includeDecimals ? randomInt(1, cfg.decimalPlaces) : 0;
    const maximum = cfg.maximum * 10 ** precision;
    if (kind === "digit" || kind === "value") {
        const a = randomInt(1, maximum);
        const highest = Math.max(0, String(a).length - precision - 1);
        const power = precision && Math.random() < 0.5 ? -randomInt(1, precision) : randomInt(0, highest);
        return placeQuestion(kind, a, precision, power);
    }
    if (kind === "compose") {
        // Leave the highest place for the second term so their sum fits.
        const highest = Math.log10(cfg.maximum) - 1;
        const power = randomInt(-precision, highest - 1);
        const regroup = randomInt(0, Math.min(2, highest - power - 1));
        return composeQuestion(
            { count: randomInt(1, 9) * 10 ** regroup, power },
            { count: randomInt(1, 9), power: randomInt(power + 1, highest) },
        );
    }
    if (kind === "compare") {
        const a = randomInt(0, maximum - 1);
        const roll = Math.random();
        const step = 10 ** Math.max(1, precision);
        // Sometimes change only the final digits to make close pairs.
        const b =
            roll < 0.25
                ? a
                : roll < 0.65
                  ? Math.floor(a / step) * step + randomInt(0, step - 1)
                  : randomInt(0, maximum);
        return { kind, a, b, precision, answer: a < b ? "<" : a > b ? ">" : "=" };
    }
    const minimumTerm = Math.max(1, Math.floor(maximum / 100));
    let a;
    let b;
    let answer;
    let remainder = 0;

    switch (kind) {
        case "som":
            a = randomInt(minimumTerm, maximum - minimumTerm);
            b = randomInt(minimumTerm, maximum - a);
            answer = a + b;
            break;
        case "verschil":
            a = randomInt(minimumTerm * 2, maximum);
            b = randomInt(minimumTerm, a - minimumTerm);
            answer = a - b;
            break;
        case "vermenigvuldigen":
            b = randomInt(2, 9);
            a = randomInt(minimumTerm, Math.floor(maximum / b));
            answer = a * b;
            break;
        case "delen": {
            b = randomInt(2, 9);
            const withRemainder = precision === 0 && cfg.includeRemainders && Math.random() < 0.5;
            remainder = withRemainder ? randomInt(1, b - 1) : 0;
            const largestQuotient = Math.floor((maximum - remainder) / b);
            answer = randomInt(minimumTerm, largestQuotient);
            a = answer * b + remainder;
            break;
        }
        default:
            return null;
    }

    return { kind, a, b, precision, answer, remainder };
}

function buildDeck(cfg) {
    if (!cfg.kinds || cfg.kinds.length === 0 || !MAXIMUMS.includes(cfg.maximum)) return [];

    return uniqueDeck({
        count: cfg.numExercises,
        plan: weightedPlan(cfg.kinds, cfg.kindWeights, cfg.numExercises),
        kinds: cfg.kinds,
        weights: cfg.kindWeights,
        draw(kind) {
            const question = generateQuestion(kind, cfg);
            return question && { question, key: expression(question) };
        },
    });
}

const SYMBOLS = {
    som: "+",
    verschil: "−",
    vermenigvuldigen: "×",
    delen: "÷",
};

const FEEDBACK = {
    digit: "vul één cijfer in",
    value: "geef de waarde van het cijfer",
    compose: "schrijf als één getal",
    compare: "kies <, = of >",
    som: "maak de som",
    verschil: "maak het verschil",
    vermenigvuldigen: "maak de vermenigvuldiging",
    delen: "maak de deling",
};

function comparisonRight(q) {
    return formatScaledNumber(q.b, q.precision)
        .replace(/(,\d*?)0+$/, "$1")
        .replace(/,$/, "");
}

function expression(q) {
    if (q.kind === "compose") {
        const term = ({ count, power }) => count + PLACES[power + 3];
        return `${term(q.first)} + ${term(q.second)}`;
    }
    const a = formatScaledNumber(q.a, q.precision);
    if (q.kind === "digit") return `Welk cijfer staat bij ${PLACES[q.power + 3]} in ${a}?`;
    if (q.kind === "value") return `Wat is de waarde van ${PLACES[q.power + 3]} in ${a}?`;
    if (q.kind === "compare") return `${a} ? ${comparisonRight(q)}`;
    const b =
        q.kind === "delen" || q.kind === "vermenigvuldigen" ? formatNatural(q.b) : formatScaledNumber(q.b, q.precision);
    return `${a} ${SYMBOLS[q.kind]} ${b}`;
}

function answerText(q) {
    if (q.kind === "compare") return q.answer;
    if (q.kind === "digit") return String(q.answer);
    return formatScaledNumber(q.answer, q.precision);
}

function comparisonHtml(q, options) {
    return `<div class="advanced-comparison"><p class="advanced-expression">${expression(q)}</p>${options}</div>`;
}

function promptText(q) {
    return q.kind === "digit" || q.kind === "value" ? expression(q) : `${expression(q)} =`;
}

function renderReview(q, given) {
    if (q.kind === "compare")
        return comparisonHtml(
            q,
            buildReviewOptionList(
                COMPARISONS,
                (item) => item.label === q.answer,
                (item) => item.label === given,
            ),
        );
    if (q.kind === "delen" && q.remainder > 0) {
        return `
            <p class="advanced-expression">
                <span>${promptText(q)}</span>
                <span class="box bad">${answerText(q)}</span>
                <span class="remainder-review">rest <span class="box bad">${q.remainder}</span></span>
            </p>
        `;
    }
    return `
        <p class="advanced-expression">
            <span>${promptText(q)}</span>
            <span class="box bad">${answerText(q)}</span>
        </p>
    `;
}

function renderPlay(q) {
    if (q.kind === "compare")
        return comparisonHtml(
            q,
            optionListHtml(
                COMPARISONS,
                (item) => item.label,
                (item) => item.label,
            ),
        );
    const prompt = `<span>${promptText(q)}</span>`;
    if (q.kind === "delen" && q.remainder > 0) {
        return `<p class="advanced-expression">${prompt}</p>
            <div class="remainder-answer">
                <label class="remainder-field" for="answer">quotiënt
                    <input inputmode="numeric" pattern="[0-9]+" id="answer" aria-label="quotiënt" min="0" max="1000000" required>
                </label>
                <label class="remainder-field" for="answer-remainder">rest
                    <input inputmode="numeric" pattern="[0-9]+" id="answer-remainder" aria-label="rest" min="0" max="8" required>
                </label>
            </div>`;
    }
    const decimal = q.precision && q.kind !== "digit";
    return `<p class="advanced-expression">${prompt}
        <input inputmode="${decimal ? "decimal" : "numeric"}" pattern="${decimal ? "[0-9]+([,.][0-9]+)?" : "[0-9]+"}" id="answer" aria-label="jouw antwoord" required>
    </p>`;
}

function isCorrect(q, given) {
    if (q.kind === "compare") return given === q.answer;
    if (q.kind === "digit") return given === String(q.answer);
    if (q.kind === "delen" && q.remainder > 0) {
        return parseStrictInt(given?.quotient) === q.answer && parseStrictInt(given?.remainder) === q.remainder;
    }
    if (!q.precision) return parseStrictInt(given) === q.answer;
    // Accept a decimal comma or point and equivalent trailing zeroes.
    if (!/^\d+(?:[,.]\d{1,3})?$/.test(given)) return false;
    const [whole, fraction = ""] = given.split(/[,.]/);
    return Number(whole) * 1000 + Number(fraction.padEnd(3, "0")) === q.answer * 10 ** (3 - q.precision);
}

const PRINT_TASKS = {
    digit: ["Schrijf het gevraagde cijfer.", "Bijvoorbeeld: T in 43 → 4"],
    value: ["Schrijf de waarde van het cijfer.", "Bijvoorbeeld: T in 43 → 40"],
    compose: ["Schrijf als één getal.", "Bijvoorbeeld: 4T + 3E = 43"],
    compare: ["Vul &lt;, = of &gt; in tussen de getallen."],
    som: ["Tel op."],
    verschil: ["Trek af."],
    vermenigvuldigen: ["Vermenigvuldig."],
    delen: ["Deel."],
};

function paperRow(q) {
    const line = '<span class="print-write-line"></span>';
    if (q.kind === "compare") {
        return `<div class="number-sign"><span>${formatScaledNumber(q.a, q.precision)}</span>${line}<span>${comparisonRight(q)}</span></div>`;
    }
    const task =
        q.kind === "digit" || q.kind === "value"
            ? `${PLACES[q.power + 3]} in ${formatScaledNumber(q.a, q.precision)}`
            : promptText(q);
    const answer = q.remainder > 0 ? `<span class="number-rest">${line} rest ${line}</span>` : line;
    return `<div class="number-sum"><span>${task}</span>${answer}</div>`;
}

const FIELDS = [
    { field: "include-decimals", type: "checkbox", key: "includeDecimals" },
    { field: "decimal-places", type: "radio", key: "decimalPlaces" },
    { field: "maximum", type: "radio", key: "maximum" },
    { field: "num-exercises", type: "number", key: "numExercises" },
    { field: "practice", type: "checkboxes", key: "kinds" },
    { field: "include-remainders", type: "checkbox", key: "includeRemainders" },
];

const form = document.getElementById("form-setup");
function syncOptions() {
    const decimal = form.elements["include-decimals"].checked;
    const checked = (kind) => form.querySelector(`input[name="practice"][value="${kind}"]`).checked;
    document.getElementById("division-options").hidden = decimal || !checked("delen");
    document.getElementById("decimal-options").hidden = !decimal;
    document.getElementById("place-options").hidden = !["digit", "value", "compose"].some(checked);
    document.getElementById("fraction-places").hidden = !decimal;
    document.getElementById("place-example").hidden = !checked("digit") && !checked("value");
    document.getElementById("compose-example").hidden = !checked("compose");
}

form?.addEventListener("change", syncOptions);

runExercise({
    id: "advanced-mathbox",
    label: "getallenbegrip",
    loadConfig(form, saved) {
        loadFields(form, FIELDS, saved);
        syncOptions();
    },
    readConfig(form) {
        const cfg = readFields(form, FIELDS);
        return { ...cfg, decimalPlaces: Number(cfg.decimalPlaces), maximum: Number(cfg.maximum) };
    },
    validateConfig(cfg) {
        if (cfg.includeDecimals && ![1, 2, 3].includes(cfg.decimalPlaces))
            return "Kies het aantal cijfers na de komma.";
        if (!MAXIMUMS.includes(cfg.maximum)) return "Kies een geldig grootste getal.";
        if (!cfg.numExercises || cfg.numExercises < 1) return "Geef een geldig aantal oefeningen op.";
        if (cfg.kinds.length === 0) return "Kies minstens één soort oefening.";
        return null;
    },
    buildDeck,
    renderQuestion(q, root, mode) {
        if (mode.kind === "review") {
            root.innerHTML = renderReview(q, mode.given);
            return;
        }

        document.getElementById("exercise-feedback").textContent = FEEDBACK[q.kind];
        root.innerHTML = renderPlay(q);
        if (q.kind === "compare") return wireOptions(root);
        const answer = root.querySelector("#answer");
        const remainder = root.querySelector("#answer-remainder");
        if (remainder) return () => ({ quotient: answer.value, remainder: remainder.value });
        return () => answer.value;
    },
    printLegend() {
        return `<p class="number-instructions">Schrijf je tussenstappen op je kladblad en hier alleen je antwoorden. Geef beide bladen aan je mentor.</p>`;
    },
    prepareDeck(deck, mode) {
        if (mode !== "print") return deck;
        // Keep each task together on paper. The shared paginator can split
        // a long group at a row and repeat the instruction on the next page.
        return Object.keys(PRINT_TASKS)
            .map((kind) => deck.filter((q) => q.kind === kind))
            .filter((group) => group.length > 0);
    },
    renderPrint(group, root) {
        const [title, example] = PRINT_TASKS[group[0].kind];
        const heading = `<div class="number-direction"><strong>${title}</strong>${example ? `<span>${example}</span>` : ""}</div>`;
        root.innerHTML = `<div class="number-group-sheet" data-print-split>${group
            .map((q) => `<div class="number-paper">${heading}${paperRow(q)}</div>`)
            .join("")}</div>`;
        return { count: group.length };
    },
    isCorrect,
    describe(q) {
        if (q.kind === "compare") return expression(q).replace("?", q.answer);
        if (q.kind === "digit" || q.kind === "value") return `${expression(q)} → ${answerText(q)}`;
        const rest = q.remainder > 0 ? ` rest ${q.remainder}` : "";
        return `${expression(q)} = ${answerText(q)}${rest}`;
    },
});
