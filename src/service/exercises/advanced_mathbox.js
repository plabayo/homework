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
    shuffle,
    uniqueDeck,
    weightedPlan,
    wireOptions,
} from "@homework";

const MAXIMUMS = [100, 1_000, 10_000, 100_000, 1_000_000];

function formatNatural(value) {
    return formatScaledNumber(value);
}

// Only show significant decimal places in Getallenbegrip.
function formatNumber(value, precision) {
    return formatScaledNumber(value, precision)
        .replace(/(,\d*?)0+$/, "$1")
        .replace(/,$/, "");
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

const DEFAULT_DECIMAL_KINDS = ["digit", "value", "compose", "compare", "som", "verschil"];

function usesDecimals(kind, cfg) {
    return cfg.includeDecimals && (cfg.decimalKinds ?? DEFAULT_DECIMAL_KINDS).includes(kind);
}

const PAIR_KINDS = ["compare", "som", "verschil", "vermenigvuldigen", "delen"];
const POSITIONS = ["first", "second", "both"];

// Use halves or fifths for the small factor or divisor. Multiples of
// the denominator keep products and quotients exact at the chosen precision.
function decimalFactorQuestion(kind, maximum, precision, position) {
    const scale = 10 ** precision;
    if (position === "first") {
        const b = randomInt(2, 9);
        const whole = randomInt(1, Math.floor(maximum / b) - 1);
        let fraction = randomInt(1, scale - 1);
        if (kind === "delen" && (fraction * b) % scale === 0) fraction++;
        const small = whole * scale + fraction;
        const a = kind === "delen" ? small * b : small;
        const answer = kind === "delen" ? small : small * b;
        return { kind, a, b, precision, answer, remainder: 0, allowRemainder: false };
    }
    const denominator = Math.random() < 0.5 ? 2 : 5;
    const numerator = randomInt(1, 8) * denominator + randomInt(1, denominator - 1);
    const b = numerator * (scale / denominator);
    const limit = Math.floor((maximum * (kind === "delen" ? 1 : denominator)) / numerator);
    const multiple = randomInt(1, limit);
    let a;
    let answer;
    if (kind === "delen") {
        const quotient = multiple * denominator - (position === "both" ? 1 : 0);
        a = quotient * b;
        answer = quotient * scale;
    } else {
        const units = position === "both" ? randomInt(1, scale / denominator - 1) : 0;
        a = (multiple - 1) * scale + (units ? units * denominator : scale);
        answer = (a / denominator) * numerator;
    }
    return { kind, a, b, precision, factorPrecision: precision, answer, remainder: 0, allowRemainder: false };
}

function decimalPair(kind, maximum, precision, position) {
    if (kind === "delen" || kind === "vermenigvuldigen") {
        return decimalFactorQuestion(kind, maximum, precision, position);
    }
    const scale = 10 ** precision;
    const left = position === "second" ? 0 : randomInt(1, scale - 1);
    const right = position === "first" ? 0 : randomInt(1, scale - 1);
    let a;
    let b;
    if (kind === "compare") {
        const whole = randomInt(0, maximum - 1);
        const roll = Math.random();
        a = whole * scale + left;
        b = (roll < 0.65 ? whole : randomInt(0, maximum - 1)) * scale + right;
        if (position === "both" && roll < 0.25) b = a;
        return { kind, a, b, precision, answer: a < b ? "<" : a > b ? ">" : "=" };
    }
    const minimum = maximum / 100;
    if (kind === "som") {
        a = randomInt(minimum, maximum - minimum - 2) * scale + left;
        b = randomInt(minimum, Math.floor((maximum * scale - a - right) / scale)) * scale + right;
    } else {
        a = randomInt(2 * minimum + 1, maximum - 1) * scale + left;
        b = randomInt(minimum, Math.floor(a / scale) - minimum - 1) * scale + right;
    }
    return { kind, a, b, precision, answer: kind === "som" ? a + b : a - b };
}

function generateQuestion(kind, cfg, decimal = usesDecimals(kind, cfg)) {
    const precision = decimal ? randomInt(1, cfg.decimalPlaces) : 0;
    if (decimal && PAIR_KINDS.includes(kind)) {
        const position = POSITIONS.includes(cfg.decimalPosition)
            ? cfg.decimalPosition
            : POSITIONS[randomInt(0, POSITIONS.length - 1)];
        return decimalPair(kind, cfg.maximum, precision, position);
    }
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
        const power = precision ? -precision : randomInt(0, highest - 1);
        const regroup = randomInt(0, Math.min(2, highest - power - 1));
        return composeQuestion(
            { count: randomInt(1, 9) * 10 ** regroup, power },
            { count: randomInt(1, 9), power: randomInt(power + 1, highest) },
        );
    }
    if (kind === "compare") {
        const a = randomInt(0, maximum - 1);
        const roll = Math.random();
        const step = 10;
        // Sometimes change only the final digits to make close pairs.
        const b =
            roll < 0.25
                ? a
                : roll < 0.65
                  ? Math.floor(a / step) * step + randomInt(0, step - 1)
                  : randomInt(0, maximum);
        return { kind, a, b, precision, answer: a < b ? "<" : a > b ? ">" : "=" };
    }
    const allowRemainder = kind === "delen" && precision === 0 && cfg.includeRemainders;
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
            const withRemainder = allowRemainder && Math.random() < 0.5;
            remainder = withRemainder ? randomInt(1, b - 1) : 0;
            const largestQuotient = Math.floor((maximum - remainder) / b);
            answer = randomInt(minimumTerm, largestQuotient);
            a = answer * b + remainder;
            break;
        }
        default:
            return null;
    }

    return { kind, a, b, precision, answer, remainder, allowRemainder };
}

function buildDeck(cfg) {
    if (!cfg.kinds || cfg.kinds.length === 0 || !MAXIMUMS.includes(cfg.maximum)) return [];

    // Allocate the share across selected topics. Retries for duplicates
    // must keep the same slot until we actually accept a question.
    const plan = weightedPlan(cfg.kinds, cfg.kindWeights, cfg.numExercises);
    const eligible = plan.filter((kind) => usesDecimals(kind, cfg)).length;
    const count = Math.round((eligible * (cfg.decimalShare ?? 50)) / 100);
    const decimals = shuffle(Array.from({ length: eligible }, (_, i) => i < count));
    return uniqueDeck({
        count: cfg.numExercises,
        plan,
        kinds: cfg.kinds,
        weights: cfg.kindWeights,
        draw(kind) {
            const decimal = usesDecimals(kind, cfg) && decimals.at(-1);
            const question = generateQuestion(kind, cfg, decimal);
            // Keep the decimal visible, including the place a child must find.
            if (decimal && (kind === "digit" || kind === "value") && question.a % 10 === 0) return null;
            return question && { question, key: expression(question) };
        },
        onPick(_, kind) {
            if (usesDecimals(kind, cfg)) decimals.pop();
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

function expression(q) {
    if (q.kind === "compose") {
        const term = ({ count, power }) => count + PLACES[power + 3];
        return `${term(q.first)} + ${term(q.second)}`;
    }
    const a = formatNumber(q.a, q.precision);
    if (q.kind === "digit") return `Welk cijfer staat bij ${PLACES[q.power + 3]} in ${a}?`;
    if (q.kind === "value") return `Wat is de waarde van ${PLACES[q.power + 3]} in ${a}?`;
    if (q.kind === "compare") return `${a} ? ${formatNumber(q.b, q.precision)}`;
    const b =
        q.kind === "delen" || q.kind === "vermenigvuldigen"
            ? q.factorPrecision
                ? formatNumber(q.b, q.factorPrecision)
                : formatNatural(q.b)
            : formatNumber(q.b, q.precision);
    return `${a} ${SYMBOLS[q.kind]} ${b}`;
}

function answerText(q) {
    if (q.kind === "compare") return q.answer;
    if (q.kind === "digit") return String(q.answer);
    return formatNumber(q.answer, q.precision);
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

// Older history entries only stored the actual remainder.
function asksForRemainder(q) {
    return q.kind === "delen" && (q.allowRemainder ?? q.remainder > 0);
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
    if (asksForRemainder(q)) {
        return `<p class="advanced-expression">${prompt}</p>
            <div class="remainder-answer">
                <label class="remainder-field" for="answer">quotiënt
                    <input inputmode="numeric" pattern="[0-9]+" id="answer" aria-label="quotiënt" min="0" max="1000000" required>
                </label>
                <label class="remainder-field" for="answer-remainder">rest
                    <input inputmode="numeric" pattern="[0-9]+" id="answer-remainder" aria-label="rest" min="0" max="8">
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
    if (asksForRemainder(q)) {
        return (
            parseStrictInt(given?.quotient) === q.answer &&
            parseStrictInt(given?.remainder === "" ? "0" : given?.remainder) === q.remainder
        );
    }
    if (!q.precision) return parseStrictInt(given) === q.answer;
    // Accept a decimal comma or point and equivalent trailing zeroes.
    if (!/^\d+(?:[,.]\d{1,3})?$/.test(given)) return false;
    const [whole, fraction = ""] = given.split(/[,.]/);
    return Number(whole) * 1000 + Number(fraction.padEnd(3, "0")) === q.answer * 10 ** (3 - q.precision);
}

const PRINT_TASKS = {
    digit: "Schrijf het gevraagde cijfer.",
    value: "Schrijf de waarde van het cijfer.",
    compose: "Schrijf als één getal.",
    compare: "Vul &lt;, = of &gt; in tussen de getallen.",
    som: "Tel op.",
    verschil: "Trek af.",
    vermenigvuldigen: "Vermenigvuldig.",
    delen: "Deel.",
};

function paperRow(q) {
    const line = '<span class="print-write-line"></span>';
    if (q.kind === "compare") {
        return `<div class="number-sign"><span>${formatNumber(q.a, q.precision)}</span>${line}<span>${formatNumber(q.b, q.precision)}</span></div>`;
    }
    const task =
        q.kind === "digit" || q.kind === "value"
            ? `${PLACES[q.power + 3]} in ${formatNumber(q.a, q.precision)}`
            : promptText(q);
    return `<div class="number-sum"><span>${task}</span>${line}</div>`;
}

const FIELDS = [
    { field: "decimal-kind", type: "checkboxes", key: "decimalKinds" },
    { field: "include-decimals", type: "checkbox", key: "includeDecimals" },
    { field: "decimal-share", type: "number", key: "decimalShare" },
    { field: "decimal-position", type: "radio", key: "decimalPosition" },
    { field: "decimal-places", type: "radio", key: "decimalPlaces" },
    { field: "maximum", type: "radio", key: "maximum" },
    { field: "num-exercises", type: "number", key: "numExercises" },
    { field: "practice", type: "checkboxes", key: "kinds" },
    { field: "include-remainders", type: "checkbox", key: "includeRemainders" },
];

const form = document.getElementById("form-setup");
const choices = document.getElementById("decimal-kinds");
const NO_DECIMALS = "Kies bij welke oefeningen je kommagetallen wilt of zet kommagetallen uit.";

function updateShare() {
    const slider = form.elements["decimal-share"];
    const value = `${slider.value}%`;
    slider.setAttribute("aria-valuetext", value);
    document.getElementById("share-value").textContent = value;
}

function syncOptions() {
    updateShare();
    const cfg = readFields(form, FIELDS);
    const checked = (kind) => cfg.kinds.includes(kind);
    const placeKinds = ["digit", "value", "compose"].filter(checked);
    document.getElementById("place-options").hidden = placeKinds.length === 0;
    document.getElementById("fraction-places").hidden = !placeKinds.some((kind) => usesDecimals(kind, cfg));
    document.getElementById("place-example").hidden = !checked("digit") && !checked("value");
    document.getElementById("compose-example").hidden = !checked("compose");

    document.getElementById("division-options").hidden =
        !checked("delen") || (usesDecimals("delen", cfg) && cfg.decimalShare === 100);
    document.getElementById("decimal-options").hidden = !cfg.includeDecimals;
    document.getElementById("decimal-positions").hidden = !PAIR_KINDS.some(
        (kind) => checked(kind) && usesDecimals(kind, cfg),
    );
    for (const group of choices.children) {
        for (const box of group.querySelectorAll("input")) {
            box.closest("label").hidden = !checked(box.value);
        }
        group.hidden = !group.querySelector("label:not([hidden])");
    }
    const hint = document.getElementById("decimal-hint");
    hint.hidden = cfg.kinds.some((kind) => usesDecimals(kind, cfg));
    hint.textContent = cfg.kinds.length > 0 ? NO_DECIMALS : "Kies eerst bovenaan wat je wilt oefenen.";
}

if (form) {
    // Match the order and columns of the selected topics above.
    for (const source of form.querySelectorAll(".number-group")) {
        const group = document.createElement("div");
        group.className = "number-group";
        for (const input of source.querySelectorAll('input[name="practice"]')) {
            const label = input.closest("label").cloneNode(true);
            const box = label.querySelector("input");
            box.name = "decimal-kind";
            box.checked = DEFAULT_DECIMAL_KINDS.includes(box.value);
            group.append(label);
        }
        choices.append(group);
    }
    form.elements["decimal-share"].addEventListener("input", updateShare);
    form.addEventListener("change", syncOptions);
    syncOptions();
}

runExercise({
    id: "advanced-mathbox",
    label: "getallenbegrip",
    loadConfig(form, saved) {
        loadFields(form, FIELDS, saved);
        syncOptions();
    },
    readConfig(form) {
        const cfg = readFields(form, FIELDS);
        return {
            ...cfg,
            decimalPlaces: Number(cfg.decimalPlaces),
            maximum: Number(cfg.maximum),
        };
    },
    validateConfig(cfg) {
        if (cfg.includeDecimals && (cfg.decimalShare < 5 || cfg.decimalShare > 100 || cfg.decimalShare % 5 !== 0))
            return "Kies hoe vaak je kommagetallen wilt.";
        if (cfg.includeDecimals && ![1, 2, 3].includes(cfg.decimalPlaces))
            return "Kies het aantal cijfers na de komma.";
        if (!MAXIMUMS.includes(cfg.maximum)) return "Kies een geldig grootste getal.";
        if (!cfg.numExercises || cfg.numExercises < 1) return "Geef een geldig aantal oefeningen op.";
        if (cfg.kinds.length === 0) return "Kies minstens één soort oefening.";
        if (cfg.includeDecimals && !cfg.kinds.some((kind) => usesDecimals(kind, cfg))) return NO_DECIMALS;
        return null;
    },
    buildDeck,
    renderQuestion(q, root, mode) {
        if (mode.kind === "review") {
            root.innerHTML = renderReview(q, mode.given);
            return;
        }

        document.getElementById("exercise-feedback").textContent = asksForRemainder(q)
            ? "Is er geen rest? Laat het vakje leeg of vul 0 in."
            : FEEDBACK[q.kind];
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
        const title = PRINT_TASKS[group[0].kind];
        const note = group.some(asksForRemainder) ? "Is er een rest? Schrijf die apart na je antwoord." : "";
        const heading = `<div class="number-direction"><strong>${title}</strong>${note ? `<span>${note}</span>` : ""}</div>`;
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
