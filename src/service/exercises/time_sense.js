// Copyright (C) 2024-2026 Plabayo
// License: https://github.com/plabayo/homework/blob/main/LICENSE
// Source-available; non-commercial use only.

import {
    buildReviewOptionList,
    dealRounds,
    escapeHtml,
    icon,
    loadFields,
    optionListHtml,
    readFields,
    runExercise,
    shuffle,
    weightedPlan,
    wireOptions,
    wmLoad,
} from "@homework";

const DAYS = ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"];
const MONTHS = [
    "januari",
    "februari",
    "maart",
    "april",
    "mei",
    "juni",
    "juli",
    "augustus",
    "september",
    "oktober",
    "november",
    "december",
];
const SEASONS = ["lente", "zomer", "herfst", "winter"];
const PARTS = ["ochtend", "middag", "avond", "nacht"];
const WORDS = ["vroeger", "nu", "later"];
const FORMAL = ["verleden", "heden", "toekomst"];
const DURATIONS = ["een dag", "een week", "een maand", "een jaar"];
const RELATIVE = ["eergisteren", "gisteren", "vandaag", "morgen", "overmorgen"];

// All scenes use plain data so the exact question survives history and retries.
function question(context, ask, scene, answer, pool, hint) {
    return { context, ask, scene, answer, pool, hint };
}

function cycle(items, index) {
    return items[(index + items.length) % items.length];
}

function missing(items) {
    return items.map((answer, i) => {
        const before = cycle(items, i - 1);
        const after = cycle(items, i + 1);
        return question(
            "",
            "Wat komt ertussen?",
            { labels: [before, "?", after] },
            answer,
            items,
            `Wat komt na ${before}?`,
        );
    });
}

function relativeDays(distance) {
    return DAYS.flatMap((_, i) =>
        [-distance, distance].map((offset) => {
            const when = RELATIVE[2 + offset];
            const move = offset < 0 ? "terug" : "vooruit";
            const steps = distance === 1 ? "één dag" : "twee dagen";

            const start = Math.min(0, offset);
            const captions = RELATIVE.slice(2 + start, 3 + start + distance);
            const labels = captions.map((caption, step) => (caption === when ? "?" : cycle(DAYS, i + start + step)));
            return question(
                "",
                `Welke dag ${offset < 0 ? "was" : "is"} het ${when}?`,
                { labels, captions },
                cycle(DAYS, i + offset),
                DAYS,
                `Ga ${steps} ${move}.`,
            );
        }),
    );
}

function dayParts() {
    const clues = [
        ["De zon komt op.", "De dag begint."],
        ["De zon staat hoog. Het is tijd voor de lunch.", "De ochtend is net voorbij."],
        ["De zon gaat onder.", "Het wordt donker."],
        ["Het is donker. De avond is voorbij.", "Het is nog geen ochtend."],
    ];
    return [
        ...missing(PARTS),
        ...clues.map(([context, hint], i) => question(context, "Wanneer is dat?", {}, PARTS[i], PARTS, hint)),
    ];
}

function seasons() {
    // Avoid months that span two seasons.
    const middle = ["april", "juli", "oktober", "januari"];
    return [
        ...missing(SEASONS),
        ...middle.map((month, i) =>
            question(
                `Het is ${month}.`,
                "Welk seizoen is het?",
                {},
                SEASONS[i],
                SEASONS,
                `Wat komt na de ${cycle(SEASONS, i - 1)}?`,
            ),
        ),
    ];
}

// Only identifiers and attribution ship with the exercise. Flashcards use
// the same Commons file titles as keys in the browser's IndexedDB cache.
const LICENSES = {
    "CC BY-SA 3.0": "https://creativecommons.org/licenses/by-sa/3.0/",
    "CC BY 2.0": "https://creativecommons.org/licenses/by/2.0/",
    CC0: "https://creativecommons.org/publicdomain/zero/1.0/",
    "publiek domein": "https://creativecommons.org/publicdomain/mark/1.0/",
};
const PHOTOS = {
    zaadje: ["File:Unskinned Sunflower Seeds.jpg", "Jyppe A. Quidores", "CC BY-SA 3.0"],
    plantje: ["File:Sunflower seedling.jpg", "Rob Duval", "CC BY-SA 3.0"],
    bloem: ["File:Sunflower Public Domain.jpg", "Don McCulley", "CC0"],
    ei: ["File:White chicken egg.jpg", "Ren West", "CC BY 2.0"],
    kuiken: ["File:Yellow Chick.jpg", "Petr Kratochvil", "CC0"],
    kip: ["File:Chickenhen.jpg", "Pufferfish4", "publiek domein"],
};

const PLANT = ["zaadje", "plantje", "bloem"];
const CHICKEN = ["ei", "kuiken", "kip"];

function stories() {
    const stages = [
        [PLANT, 0, 1, "Wat groeit eerst uit het zaadje?"],
        [PLANT, 1, 0, "Wat was het plantje eerst?"],
        [PLANT, 1, 2, "Wat groeit aan het plantje?"],
        [PLANT, 2, 1, "Wat kwam ertussen?", "Eerst een zaadje. Nu een bloem."],
        [CHICKEN, 0, 1, "Wat zie je daarna?", "Het ei gaat open."],
        [CHICKEN, 1, 0, "Wat was er eerst?", "Nu zie je een kuiken."],
        [CHICKEN, 1, 2, "Wat wordt het kuiken later?"],
        [CHICKEN, 2, 1, "Wat kwam ertussen?", "Eerst een ei. Nu een kip."],
    ];
    return stages.map(([pool, from, to, ask, context = ""]) =>
        question(
            context,
            ask,
            { photo: pool[from] },
            pool[to],
            pool,
            from === 2 ? "Wat zie je in het midden?" : from < to ? "Wat komt daarna?" : "Wat kwam ervoor?",
        ),
    );
}

function durations() {
    const entries = [
        ["Van nu tot morgen op dezelfde tijd.", 0, "Je slaapt één keer."],
        ["De zon komt op. Je wacht tot ze weer opkomt.", 0, "Hoe vaak slaap je dan?"],
        ["Van maandag tot en met zondag.", 1, "Tel de dagen op je vingers."],
        ["Je slaapt 7 nachten op kamp.", 1, "Tel van maandag tot en met zondag."],
        ["Van 1 mei tot en met 31 mei.", 2, "Dit is heel mei."],
        ["Van 1 april tot en met 30 april.", 2, "Na 30 april komt 1 mei."],
        ["Van je eerste tot je tweede verjaardag.", 3, "Denk aan je vorige verjaardag."],
        ["Van 1 januari tot en met 31 december.", 3, "Tel de maanden."],
    ];
    return entries.map(([context, i, hint]) =>
        question(context, "Hoe lang duurt dat?", {}, DURATIONS[i], DURATIONS, hint),
    );
}

function compareAges(_formal, choices = 3) {
    const names = ["Sam", "Noor", "Bo"].slice(0, choices);
    const ages = [4, 6, 8];
    return ages.flatMap((first) =>
        ages
            .filter((age) => age !== first)
            .flatMap((second) => {
                const years = [first, second, ages.find((age) => age !== first && age !== second)].slice(0, choices);
                return [true, false].map((oldest) =>
                    question(
                        "",
                        oldest ? "Wie is het oudst?" : "Wie is het jongst?",
                        { names, years },
                        names[years.indexOf(oldest ? Math.max(...years) : Math.min(...years))],
                        names,
                        oldest ? "Wie heeft de meeste stippen?" : "Wie heeft de minste stippen?",
                    ),
                );
            }),
    );
}

function generations(formal) {
    const words = formal ? FORMAL : WORDS;
    const clues = [
        ["Oma was een kind.", 0],
        ["Ik was een baby.", 0],
        ["Ik lees nu een boek.", 1],
        ["Ik ben nu op school.", 1],
        ["Morgen ga ik zwemmen.", 2],
        ["Straks ga ik naar bed.", 2],
        ["Gisteren viel ik.", 0],
        ["Morgen bak ik een taart.", 2],
    ];
    return clues.map(([context, i]) => question(context, "Wanneer is dat?", {}, words[i], words, "Is het al gebeurd?"));
}

function calendar(items, noun) {
    const edges = items.flatMap((item, i) =>
        [-1, 1].map((step) => {
            const before = step === -1;
            const direction = before ? "vóór" : "na";
            return question(
                "",
                `${noun} komt ${direction} ${item}?`,
                { anchor: item, before },
                cycle(items, i + step),
                items,
                before ? `Ga één stap terug.` : `Ga één stap verder.`,
            );
        }),
    );
    return [...missing(items), ...edges];
}

// Use only the most recent eight attempts per topic. Retrying, skipping or
// timing out counts as needing support. Nothing is stored outside history.
let levels = new Map();
function onHistoryLoaded(sessions) {
    const recent = new Map();
    for (const session of sessions) {
        for (const result of (session.questions ?? []).slice().reverse()) {
            const kind = result.question?.kind;
            if (!kind) continue;
            if (!recent.has(kind)) recent.set(kind, []);
            const scores = recent.get(kind);
            if (scores.length < 8)
                scores.push(result.correct && !result.skipped && !result.timedOut && !result.attempts);
        }
    }
    levels = new Map();
    for (const [kind, scores] of recent) {
        const wins = scores.filter(Boolean).length;
        if (wins >= 7) levels.set(kind, 2);
        else if (wins >= 3 && wins / scores.length >= 0.65) levels.set(kind, 1);
    }
}

function orderQuestion(order, hint) {
    const ask = DAYS.includes(order[0]) ? "Zet de dagen op volgorde." : "Zet de kaartjes op volgorde.";
    return question("", ask, { order }, order.join(" → "), order, hint);
}

function weekOrder() {
    // All runs are chronological within one week, including those with no clues.
    const lengths = [
        [3, 4],
        [4, 5, 6],
        [5, 6, 7],
    ][levels.get("weekOrder") ?? 0];
    return lengths.flatMap((length) =>
        DAYS.slice(0, 8 - length).map((_, i) =>
            orderQuestion(DAYS.slice(i, i + length), "Zeg de dagen van de week hardop."),
        ),
    );
}

function orderLayout(order, kind) {
    const level = levels.get(kind) ?? 0;
    const growth = kind === "growthOrder";
    const count = growth
        ? Math.random() < [0.65, 0.35, 0.15][level]
            ? 2
            : 3
        : Math.min(order.length, [2, 3, 4][level] + Math.floor(Math.random() * (level + 2)));
    const options = shuffle([...order]).slice(0, count);
    const fixed = order.map((word) => (options.includes(word) ? null : word));
    return { options, fixed };
}

const TOPICS = {
    day: dayParts,
    week: () => calendar(DAYS, "Welke dag"),
    near: () => relativeDays(1),
    far: () => relativeDays(2),
    story: stories,
    growthOrder: () => [
        orderQuestion(PLANT, "Denk aan de eerste dag. Is er al een bloem?"),
        orderQuestion(CHICKEN, "Wat was er al vóór het kuiken?"),
    ],
    weekOrder,
    life: compareAges,
    generations,
    length: durations,
    month: () => calendar(MONTHS, "Welke maand"),
    season: seasons,
};

function choicesFor(kind) {
    return levels.has(kind) ? 3 : 2;
}

function buildDeck(cfg) {
    const plan = weightedPlan(cfg.kinds, undefined, cfg.numExercises);
    const decks = new Map(
        cfg.kinds.map((kind) => [
            kind,
            // Draw with pop() in deal order, keeping the partial round last.
            dealRounds(
                TOPICS[kind](levels.has(kind), choicesFor(kind)),
                plan.filter((k) => k === kind).length,
            ).reverse(),
        ]),
    );
    return plan.map((kind) => {
        const { pool, ...q } = decks.get(kind).pop();
        if (q.scene.order) {
            return {
                ...q,
                kind,
                photos: kind === "growthOrder" && cfg.photos,
                ...orderLayout(pool, kind),
                hints: cfg.hints,
            };
        }
        const candidates = shuffle(pool.filter((v) => v !== q.answer));
        // Prefer different words from the two already visible in the sequence.
        const shown = q.scene.labels ?? [q.scene.photo ?? q.scene.anchor];
        if (q.scene.labels || q.scene.photo || q.scene.anchor) {
            candidates.sort((a, b) => Number(shown.includes(a)) - Number(shown.includes(b)));
        }
        const others = candidates.slice(0, choicesFor(kind) - 1);
        return {
            ...q,
            kind,
            photos: kind === "story" && cfg.photos,
            options: q.scene.names ?? shuffle([q.answer, ...others]),
            hints: cfg.hints,
        };
    });
}

async function addPhoto(slot, label) {
    try {
        const image = new Image();
        image.alt = "";
        image.draggable = false;
        image.src = await wmLoad(PHOTOS[label][0]);
        await image.decode();
        slot.append(image);
    } catch {
        // The question names the object, so it works without the photo too.
        if (slot.classList.contains("time-card-photo")) {
            // A partial set would leave one card out of alignment.
            for (const photo of slot.closest(".time-order")?.querySelectorAll(".time-card-photo") ?? []) photo.remove();
        } else slot.remove();
    }
}

function ageText(scene, i) {
    return `${scene.names[i]} is ${scene.years[i]} jaar.`;
}

const SKY = {
    ochtend: icon("i-sunrise"),
    middag: icon("i-sun"),
    avond: icon("i-sunset"),
    nacht: icon("i-moon"),
};

function timeStep(label) {
    return `<span class="time-mark" aria-hidden="true">${SKY[label] ?? ""}</span><span class="time-word">${escapeHtml(label)}</span>`;
}

function sceneHtml(scene, fill = "") {
    if (scene.years) {
        const rows = scene.years.map(
            (age, i) =>
                `<div><span>${escapeHtml(ageText(scene, i))}</span><span class="time-dots" aria-hidden="true">${"<i></i>".repeat(age)}</span></div>`,
        );
        return `<div class="time-lives">${rows.join("")}</div>`;
    }
    if (scene.captions) {
        const days = scene.labels.map((day, i) => {
            const caption = scene.captions[i];
            const value =
                day === "?" ? `<span class="time-gap" aria-live="polite">${escapeHtml(fill)}</span>` : escapeHtml(day);
            return `<div><span class="time-caption">${escapeHtml(caption)}</span><span class="time-date">${value}</span></div>`;
        });
        return `<div class="time-calendar">${days.join("")}</div>`;
    }
    if (!scene.labels) return "";
    const [before, , after] = scene.labels;
    return `<div class="time-strip${PARTS.includes(before) ? " time-sky" : ""}">
        <div>${timeStep(before)}</div>
        <div class="time-gap" aria-live="polite">${timeStep(fill)}</div>
        <div>${timeStep(after)}</div>
    </div>`;
}

const GROUPS = {
    near: ["near", "far"],
    month: ["month", "season"],
    life: ["life", "generations"],
};

const FIELDS = [
    { field: "practice", type: "checkboxes", key: "kinds" },
    { field: "photos", type: "checkbox", key: "photos" },
    { field: "hints", type: "checkbox", key: "hints" },
    { field: "num-exercises", type: "number", key: "numExercises" },
];

function sceneText(scene) {
    if (scene.years) return scene.years.map((_, i) => ageText(scene, i)).join(" ");
    if (scene.captions) return scene.captions.map((caption, i) => `${caption} ${scene.labels[i]}`).join(" → ");
    return scene.labels?.join(" → ") ?? "";
}

function promptHtml(q, fill) {
    if (q.scene.labels) return `<p class="time-question">${escapeHtml(q.ask)}</p>${sceneHtml(q.scene, fill)}`;
    return `${q.context ? `<p class="time-context">${escapeHtml(q.context)}</p>` : ""}
        ${sceneHtml(q.scene)}
        <p class="time-question">${escapeHtml(q.ask)}</p>`;
}

const POSITIONS = ["eerste", "tweede", "derde", "vierde", "vijfde", "zesde", "zevende"];

function orderCards(q, review) {
    const growth = q.kind === "growthOrder";
    const labels = ["eerst", "dan", "laatst"];
    function content(word) {
        const photo = q.photos ? '<span class="time-card-photo"></span>' : "";
        return `${photo}<span class="time-card-word">${escapeHtml(word)}</span>`;
    }
    const cells = q.scene.order.map((word, i) => {
        const given = review || q.fixed?.[i];
        return `<div class="time-cell">
            <span class="time-index">${growth ? labels[i] : POSITIONS[i]}</span>
            <div class="${given ? "time-given" : "time-slot"}">${given ? content(word) : ""}</div>
        </div>`;
    });
    const cards = review
        ? ""
        : q.options
              .map(
                  (word) =>
                      `<div class="time-home"><button type="button" class="default-button time-card">${content(word)}</button></div>`,
              )
              .join("");
    return `<div class="time-order ${growth ? "time-growth" : "time-week"}" role="group" aria-labelledby="time-question">
        <div class="time-table">${cells.join("")}</div>
        ${review ? "" : `<div class="time-bank">${cards}</div><span class="visually-hidden" aria-live="polite"></span>`}
    </div>`;
}

// Each movable card keeps its own space in the bank. Tapping fills the
// next empty cell; dragging also lets a child start in the middle or swap.
function wireOrder(root) {
    const check = document.getElementById("button-check");
    const table = root.querySelector(".time-order");
    const slots = [...table.querySelectorAll(".time-slot")];
    const homes = new Map([...table.querySelectorAll(".time-card")].map((card) => [card, card.parentElement]));
    const cleanupHint = wireHint(root);
    check.disabled = true;

    function place(card, target) {
        const source = card.parentElement;
        if (!target || target === source) return;
        const other = target.firstElementChild;
        if (other) (source.matches(".time-slot") ? source : homes.get(other)).append(other);
        target.append(card);
        check.disabled = slots.some((slot) => !slot.firstElementChild);
        const words = [...table.querySelectorAll(".time-table .time-card-word")].map((el) => el.textContent);
        table.querySelector("[aria-live]").textContent = words.join(", ");
        card.focus({ preventScroll: true });
    }

    let drag;
    let dropped = false;
    function move(event) {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.active && Math.hypot(dx, dy) < 6) return;
        drag.active = true;
        drag.card.classList.add("moving");
        drag.card.style.transform = `translate(${dx}px,${dy}px)`;
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        drag.target?.classList.remove("over");
        drag.target = hit?.closest(".time-slot") ?? (hit?.closest(".time-bank") ? homes.get(drag.card) : null);
        drag.target?.classList.add("over");
    }
    function end(event) {
        if (!drag || drag.id !== event.pointerId) return;
        const { card, active, target } = drag;
        drag = null;
        card.classList.remove("moving");
        card.style.removeProperty("transform");
        target?.classList.remove("over");
        if (event.type !== "pointerup" || !active) return;
        place(card, target);
        dropped = true;
    }
    for (const [card, home] of homes) {
        card.addEventListener("click", (event) => {
            // A pointer drop can emit a click too. Keyboard activation has no click count.
            if (dropped && event.detail) return;
            place(card, card.parentElement === home ? slots.find((slot) => !slot.firstElementChild) : home);
        });
        card.addEventListener("pointerdown", (event) => {
            if (drag || event.button !== 0 || !event.isPrimary) return;
            dropped = false;
            card.setPointerCapture(event.pointerId);
            drag = { card, id: event.pointerId, x: event.clientX, y: event.clientY };
        });
        card.addEventListener("pointermove", move);
        for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) card.addEventListener(type, end);
    }
    return {
        getAnswer: () =>
            check.disabled
                ? null
                : [...table.querySelectorAll(".time-table .time-card-word")].map((el) => el.textContent).join(" → "),
        cleanup() {
            check.disabled = false;
            cleanupHint?.();
        },
    };
}

function exerciseHtml(q, mode) {
    const review = mode.kind === "review";
    const choices = q.scene.order
        ? orderCards(q, review)
        : review
          ? buildReviewOptionList(
                q.options.map((label) => ({ label })),
                (o) => o.label === q.answer,
                (o) => o.label === mode.given,
            )
          : optionListHtml(q.options, String);
    return `<div class="time-task">
        ${q.photos && !q.scene.order ? '<div class="time-photo"></div>' : ""}
        <div id="time-question">${review && q.scene.order ? '<p class="time-question">Zo is de volgorde.</p>' : promptHtml(q, review ? q.answer : "")}</div>
        ${
            !review && q.hints
                ? `<button type="button" class="time-help" aria-label="Help mij" popovertarget="time-tip"><span aria-hidden="true">?</span></button>
            <div id="time-tip" popover="auto" role="note">${escapeHtml(q.hint)}</div>`
                : ""
        }
        ${choices}
    </div>`;
}

// Native click, Escape and light dismiss also work without a mouse. Delay
// hover so moving across the button on the way to an answer does nothing.
function wireHint(root) {
    const tip = root.querySelector("#time-tip");
    const help = root.querySelector(".time-help");
    if (!tip?.showPopover) return;
    // Keep the bubble above the question whenever possible. Its pointer
    // tracks the button even if the viewport edge shifts the bubble sideways.
    function position() {
        if (!tip.matches(":popover-open")) return;
        const rect = help.getBoundingClientRect();
        const center = rect.left + rect.width / 2;
        const left = Math.max(12, Math.min(rect.right - tip.offsetWidth, window.innerWidth - tip.offsetWidth - 12));
        const above = rect.top >= tip.offsetHeight + 12;
        tip.classList.toggle("below", !above);
        tip.style.left = `${left}px`;
        tip.style.top = `${above ? rect.top - tip.offsetHeight : rect.bottom}px`;
        tip.style.setProperty("--pointer", `${center - left}px`);
    }
    const observer = new ResizeObserver(position);
    tip.addEventListener("beforetoggle", () => {
        tip.removeAttribute("data-positioned");
    });
    tip.addEventListener("toggle", () => {
        if (tip.matches(":popover-open")) {
            position();
            tip.setAttribute("data-positioned", "");
            observer.observe(tip);
            window.addEventListener("scroll", position, true);
            window.addEventListener("resize", position);
        } else detach();
    });
    function detach() {
        observer.disconnect();
        window.removeEventListener("scroll", position, true);
        window.removeEventListener("resize", position);
    }
    if (!window.matchMedia("(hover: hover)").matches) return detach;
    let timer;
    let preview = false;
    const cancel = () => clearTimeout(timer);
    const leave = () => {
        cancel();
        if (preview) timer = setTimeout(() => tip.hidePopover(), 250);
    };
    help.addEventListener("mouseenter", () => {
        cancel();
        timer = setTimeout(() => {
            if (!tip.isConnected || tip.matches(":popover-open")) return;
            preview = true;
            tip.showPopover();
        }, 500);
    });
    help.addEventListener("mouseleave", leave);
    tip.addEventListener("mouseenter", cancel);
    tip.addEventListener("mouseleave", leave);
    tip.addEventListener("beforetoggle", (event) => {
        if (event.newState === "closed") preview = false;
    });
    help.addEventListener("click", (event) => {
        cancel();
        if (preview) event.preventDefault();
        preview = false;
    });
    return () => {
        cancel();
        detach();
    };
}

document.querySelector("#photo-sources").innerHTML = Object.entries(PHOTOS)
    .map(
        ([label, [file, author, license]]) =>
            `<div><a href="https://commons.wikimedia.org/wiki/${file.replaceAll(" ", "_")}">${label}</a> — ${author} (<a href="${LICENSES[license]}">${license}</a>)</div>`,
    )
    .join("");

function paperQuestion(q, mode) {
    if (q.scene.order) {
        const cells = q.fixed.map((word, i) => `<span><small>${POSITIONS[i]}</small>${escapeHtml(word ?? "")}</span>`);
        const words = q.options.map((word) => `<span>${escapeHtml(word)}</span>`).join("");
        return `<div class="time-bank-paper">${words}</div>
            <div class="time-paper-order">${cells.join("")}</div>`;
    }
    const response =
        mode === "write"
            ? '<span class="time-line"></span>'
            : `<div class="time-paper-options">${q.options.map((word) => `<span>${escapeHtml(word)}</span>`).join("")}</div>`;
    const { labels, captions, anchor, before } = q.scene;
    if (captions) {
        const days = labels.map(
            (day, i) =>
                `<div><span class="time-caption">${escapeHtml(captions[i])}</span>
            <div class="time-date">${day === "?" ? `<div class="time-gap">${response}</div>` : escapeHtml(day)}</div></div>`,
        );
        return `<div class="time-calendar">${days.join("")}</div>`;
    }
    if (labels || anchor) {
        const sequence = labels ?? (before ? ["?", anchor] : [anchor, "?"]);
        const steps = sequence.map((word) => (word === "?" ? response : `<strong>${escapeHtml(word)}</strong>`));
        return `<div class="time-run">${steps.join('<span aria-hidden="true">→</span>')}</div>`;
    }
    const context = q.context ? `<p>${escapeHtml(q.context)}</p>` : "";
    const ask = `<p class="time-question">${escapeHtml(q.ask)}</p>`;
    return `<div class="time-pair"><div>${context}${ask}${sceneHtml(q.scene)}</div>${response}</div>`;
}

runExercise({
    id: "time-sense",
    label: "tijdsbegrip",
    onHistoryLoaded,
    loadConfig(form, saved) {
        const kinds = saved.kinds?.map((kind) => Object.keys(GROUPS).find((key) => GROUPS[key].includes(kind)) ?? kind);
        loadFields(form, FIELDS, { ...saved, kinds });
    },
    readConfig(form) {
        const cfg = readFields(form, FIELDS);
        cfg.kinds = cfg.kinds.flatMap((kind) => GROUPS[kind] ?? [kind]);
        return cfg;
    },
    validateConfig(cfg) {
        if (cfg.kinds.length === 0 || !cfg.kinds.every((k) => Object.hasOwn(TOPICS, k)))
            return "Kies minstens één onderwerp.";
        if (!Number.isInteger(cfg.numExercises) || cfg.numExercises < 1 || cfg.numExercises > 200)
            return "Kies 1 tot 200 oefeningen.";
        return null;
    },
    buildDeck,
    renderQuestion(q, root, mode) {
        root.innerHTML = exerciseHtml(q, mode);
        if (q.scene.order) {
            const review = mode.kind === "review";
            root.querySelectorAll(".time-card-photo").forEach((slot) => {
                addPhoto(slot, slot.nextElementSibling.textContent);
            });
            if (review) return;
            return wireOrder(root);
        }
        if (q.photos) addPhoto(root.querySelector(".time-photo"), q.scene.photo);
        if (mode.kind === "review") return;
        root.querySelector(".option-list").setAttribute("aria-labelledby", "time-question");
        const getAnswer = wireOptions(root);
        const gap = root.querySelector(".time-gap");
        if (gap) {
            root.querySelector(".option-list").addEventListener("click", () => {
                const answer = getAnswer();
                if (!answer) return;
                if (q.scene.captions) gap.textContent = answer;
                else gap.innerHTML = timeStep(answer);
            });
        }
        return { getAnswer, cleanup: wireHint(root) };
    },
    isCorrect(q, given) {
        return q.answer === given;
    },
    describe(q) {
        return [q.context, sceneText(q.scene), q.ask, `→ ${q.answer}`].filter(Boolean).join(" ");
    },
    printModes(cfg) {
        if (cfg.kinds.every((kind) => kind === "growthOrder" || kind === "weekOrder")) return [];
        return [
            { value: "circle", label: "bolletjes kleuren" },
            { value: "write", label: "zelf invullen" },
        ];
    },
    prepareDeck(deck, mode) {
        if (mode !== "print") return deck;
        // Keep the action and the reading pattern stable on paper.
        const kinds = Object.keys(TOPICS);
        const pattern = (q) => (q.scene.captions ? 1 : q.scene.labels || q.scene.anchor ? 0 : 2);
        const sorted = [...deck].sort(
            (a, b) => pattern(a) - pattern(b) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind),
        );
        return [sorted.filter((q) => !q.scene.order), sorted.filter((q) => q.scene.order)].filter(
            (group) => group.length,
        );
    },
    renderPrint(group, root, { mode, index, deck }) {
        const first = index ? deck[0].length + 1 : 1;
        const instruction = group[0].scene.order
            ? "Schrijf de woorden in de juiste volgorde."
            : mode === "write"
              ? "Schrijf het antwoord op de lijn."
              : "Kleur het bolletje naast het juiste antwoord.";
        root.innerHTML = `<div class="time-section" data-print-split>${group
            .map(
                (q, i) =>
                    `<div class="time-paper">
                <strong class="time-direction">${instruction}</strong>
                <div class="time-row">
                    <span class="time-number">${first + i}.</span>
                    <div>${paperQuestion(q, mode)}</div>
                </div>
            </div>`,
            )
            .join("")}</div>`;
        return { count: group.length };
    },
});
