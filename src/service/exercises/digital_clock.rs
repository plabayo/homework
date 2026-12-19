// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use crate::service::icons::Icon;
use rama::http::Request;
use rama::http::protocols::html::{div, fieldset, input, label, legend, p};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{
    ExerciseInfo, clock_language_fields, exercise_breadcrumb, exercise_scaffold,
};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "digital-clock",
    path: "/2/digital-clock",
    preview: &[
        ("Zeg de tijd", "15:15 → kwart over drie"),
        ("Schrijf in cijfers", "half acht → 07:30"),
        ("Ook in het Frans", "huit heures → 08:00"),
    ],
    label: "digitale klok",
    icon: Icon::EX_DIGITAL_CLOCK,
    level: 2,
    kind: super::PageKind::Exercise,
};
const DESCRIPTION: &str = "Oefen de digitale tijd in cijfers en in Nederlandse of Franse woorden.";

crate::inline_style!(
    STYLE,
    "digital_clock.css",
    EXERCISES_DIGITAL_CLOCK_CSS_HASH_B64
);
crate::inline_module_script!(
    SCRIPT,
    "digital_clock.js",
    EXERCISES_DIGITAL_CLOCK_JS_HASH_B64
);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = (
        exercise_breadcrumb(INFO),
        exercise_scaffold(
            INFO,
            "Oefen de uitdrukkingen voor tijd: \"kwart over\", \"half\", \"kwart voor\", en het volle uur — vertaal tussen digitale tijd en woorden.",
            config_fields(),
            (),
        ),
    );

    page(
        PageMeta {
            title: "digitale klok — Oefeningen Basisschool",
            description: DESCRIPTION,
            og_path: INFO.path.into(),
            favicon: Some(INFO.icon),
            structured_data: Some(json_ld::exercise(INFO, DESCRIPTION)),
        },
        PageInlines {
            style: Some(&STYLE),
            module_script: Some(&SCRIPT),
            ..Default::default()
        },
        body,
        banner,
    )
}

fn config_fields() -> impl rama::http::protocols::html::IntoHtml {
    (
        div!(
            class = "field",
            label!(r#for = "num-exercises", "Hoeveel oefeningen?"),
            input!(
                inputmode = "numeric",
                pattern = "[0-9]+",
                id = "num-exercises",
                name = "num-exercises",
                min = "1",
                max = "60",
                value = "10",
                required? = true,
            ),
        ),
        fieldset!(
            legend!("Hoe nauwkeurig?"),
            label!(
                input!(r#type = "radio", name = "granularity", value = "uur"),
                " volle uren (5 uur)",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "half"),
                " half uur (half 6)",
            ),
            label!(
                input!(
                    r#type = "radio",
                    name = "granularity",
                    value = "kwart",
                    checked? = true,
                ),
                " kwartieren (kwart over / kwart voor)",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "vijf"),
                " vijf minuten (vijf over, tien voor half, …)",
            ),
        ),
        fieldset!(
            legend!("Tijdnotatie"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "use-24h",
                    id = "use-24h",
                    checked? = true,
                ),
                " ook 24-uurs notatie (14:30 = half drie 's middags)",
            ),
        ),
        fieldset!(
            legend!("Extra opties (gevorderd)"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "include-seconds",
                    id = "include-seconds",
                ),
                " oefen ook seconden",
            ),
            div!(
                id = "second-options",
                class = "nested-options",
                hidden? = true,
                p!(class = "field-hint", "Hoe nauwkeurig zijn de seconden?"),
                label!(
                    input!(
                        r#type = "radio",
                        name = "second-step",
                        value = "5",
                        checked? = true,
                    ),
                    " per 5 seconden (aanbevolen)",
                ),
                label!(
                    input!(r#type = "radio", name = "second-step", value = "1"),
                    " elke seconde (extra moeilijk)",
                ),
            ),
        ),
        fieldset!(
            "data-weights" = "dir",
            legend!("Wat oefen je?"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "dir",
                    value = "digital-to-words",
                    checked? = true
                ),
                " digitale tijd → in woorden",
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "dir",
                    value = "words-to-digital",
                    checked? = true
                ),
                " in woorden → digitale tijd",
            ),
        ),
        fieldset!(
            legend!("Bij \"in woorden → digitale tijd\""),
            label!(
                input!(
                    r#type = "radio",
                    name = "answer",
                    value = "multiple",
                    checked? = true
                ),
                " kies uit meerdere antwoorden",
            ),
            label!(
                input!(r#type = "radio", name = "answer", value = "fill"),
                " typ de tijd zelf in op de klok",
            ),
            p!(
                id = "dutch-word-hint",
                class = "field-hint",
                "Bij \"digitale tijd → in woorden\" wordt altijd uit meerdere keuzes geantwoord — typen ",
                "van zinnen zoals \"half drie\" zou anders te vaak een typo geven.",
            ),
        ),
        clock_language_fields(fieldset!(
            id = "french-word-options",
            class = "nested-options",
            hidden? = true,
            disabled? = true,
            legend!("Bij \"digitale tijd → in Franse woorden\""),
            label!(
                input!(
                    r#type = "radio",
                    name = "french-answer",
                    value = "multiple",
                    checked? = true
                ),
                " kies uit meerdere antwoorden",
            ),
            label!(
                input!(r#type = "radio", name = "french-answer", value = "fill"),
                " typ de tijd zelf in woorden",
            ),
        )),
    )
}
