// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use crate::service::icons::{self, Icon};
use rama::http::Request;
use rama::http::protocols::html::{button, div, fieldset, input, label, legend, p, section, span};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{
    ExerciseInfo, clock_language_fields, exercise_breadcrumb, exercise_scaffold,
};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "clock",
    path: "/2/clock",
    preview: &[
        ("Lees de wijzers", "kwart over drie"),
        ("Zet de klok", "half acht"),
        ("Ook in het Frans", "trois heures et quart"),
    ],
    label: "analoge klok",
    icon: Icon::EX_CLOCK,
    level: 2,
    kind: super::PageKind::Exercise,
};
const DESCRIPTION: &str = "Oefen het lezen en zetten van een analoge klok.";

crate::inline_style!(STYLE, "clock.css", EXERCISES_CLOCK_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "clock.js", EXERCISES_CLOCK_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = (
        exercise_breadcrumb(INFO),
        freeplay_section(),
        exercise_scaffold(
            INFO,
            "Leer de analoge klok lezen en zetten. Kies het soort oefening en de moeilijkheidsgraad.",
            config_fields(),
            freeplay_entry(),
        ),
    );

    page(
        PageMeta {
            title: "analoge klok — Oefeningen Basisschool",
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
                input!(
                    r#type = "radio",
                    name = "granularity",
                    value = "hour",
                    checked? = true
                ),
                " volle uren (12:00)",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "half"),
                " half uur (12:30)",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "quarter"),
                " kwartier (12:15, 12:30, 12:45)",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "five"),
                " vijf minuten",
            ),
            label!(
                input!(r#type = "radio", name = "granularity", value = "one"),
                " elke minuut (moeilijk)",
            ),
        ),
        fieldset!(
            "data-weights" = "ck",
            legend!("Welke oefeningen?"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "ck",
                    value = "lees",
                    checked? = true
                ),
                " lees de klok",
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "ck",
                    value = "zet",
                    checked? = true
                ),
                " zet de klok vanuit een digitale tijd",
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "ck",
                    value = "zet-woorden",
                    checked? = true
                ),
                " zet de klok vanuit woorden (\"kwart voor vier\")",
            ),
        ),
        fieldset!(
            legend!("Hoe antwoord je bij \"lees de klok\"?"),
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
                " typ de tijd zelf in",
            ),
        ),
        fieldset!(
            legend!("Extra opties (gevorderd)"),
            label!(
                input!(r#type = "checkbox", name = "hide-numbers", value = "1",),
                " verberg de getallen op de wijzerplaat",
            ),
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
        clock_language_fields(()),
    )
}

fn freeplay_entry() -> impl rama::http::protocols::html::IntoHtml {
    div!(
        class = "freeplay-entry",
        p!(
            class = "freeplay-entry-hint",
            "Wil je de klok verkennen zonder oefeningen? Gebruik de vrije modus — handig om de klok samen uit te leggen.",
        ),
        button!(
            r#type = "button",
            id = "freeplay-open",
            class = "btn-lift",
            "vrij verkennen",
        ),
    )
}

fn freeplay_section() -> impl rama::http::protocols::html::IntoHtml {
    section!(
        id = "page-freeplay",
        hidden? = true,
        div!(
            class = "exercise-meta",
            button!(
                r#type = "button",
                id = "freeplay-back",
                // Not `button-reset`: that class is the exercise framework's
                // "terug naar menu", which would step back in history again.
                class = "default-button tertiary",
                icons::icon(Icon::CHEVRON_LEFT),
                " terug naar menu",
            ),
            // Decorative title for the free-play page. Must NOT use the
            // `exercise-title` id — that one belongs to the play-page
            // scaffold (homework.js writes `oefening N van M` into it),
            // and two same-id elements in the DOM means the wrong one
            // wins via getElementById.
            p!(id = "freeplay-title", "vrij verkennen"),
        ),
        div!(id = "freeplay-clock"),
        div!(
            class = "freeplay-time",
            p!(class = "time-readout", id = "freeplay-digital", "06:00"),
            p!(class = "freeplay-phrase", id = "freeplay-phrase", "zes uur"),
        ),
        label!(
            class = "freeplay-seconds-toggle",
            input!(r#type = "checkbox", id = "freeplay-seconds"),
            " toon seconden (gevorderd)",
        ),
        div!(
            class = "clock-controls",
            div!(
                class = "clock-control-row",
                span!(class = "label", "uur"),
                div!(
                    class = "button-pair",
                    button!(
                        r#type = "button",
                        id = "freeplay-hour-dec",
                        "aria-label" = "uur terug",
                        icons::icon(Icon::MINUS),
                    ),
                    button!(
                        r#type = "button",
                        id = "freeplay-hour-inc",
                        "aria-label" = "uur vooruit",
                        icons::icon(Icon::PLUS),
                    ),
                ),
            ),
            div!(
                class = "clock-control-row",
                span!(class = "label", "minuut"),
                div!(
                    class = "button-pair",
                    button!(
                        r#type = "button",
                        id = "freeplay-min-dec",
                        "aria-label" = "minuut terug",
                        icons::icon(Icon::MINUS),
                    ),
                    button!(
                        r#type = "button",
                        id = "freeplay-min-inc",
                        "aria-label" = "minuut vooruit",
                        icons::icon(Icon::PLUS),
                    ),
                ),
            ),
            div!(
                class = "clock-control-row",
                id = "freeplay-second-controls",
                hidden? = true,
                span!(class = "label", "seconde"),
                div!(
                    class = "button-pair",
                    button!(
                        r#type = "button",
                        id = "freeplay-sec-dec",
                        "aria-label" = "seconde terug",
                        icons::icon(Icon::MINUS),
                    ),
                    button!(
                        r#type = "button",
                        id = "freeplay-sec-inc",
                        "aria-label" = "seconde vooruit",
                        icons::icon(Icon::PLUS),
                    ),
                ),
            ),
        ),
    )
}
