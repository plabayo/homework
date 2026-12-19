// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use crate::service::icons::Icon;
use rama::http::Request;
use rama::http::protocols::html::{
    IntoHtml, details, div, fieldset, input, label, legend, p, span, summary,
};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{
    Checked, ExerciseInfo, exercise_breadcrumb, exercise_scaffold, practice_checkbox,
    time_mode_fieldset,
};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "advanced-mathbox",
    path: "/3/advanced-mathbox",
    preview: &[
        ("Rekenen (+ − × ÷)", "3 200 + 850 = ?"),
        ("Cijfer zoeken", "t in 123,450 → 4"),
        ("Plaatswaarde", "D in 12 030 → 2 000"),
        ("Getal maken", "100t + 5E = ?"),
        ("Vergelijken", "9,7  ?  9,07"),
    ],
    label: "getallenbegrip",
    icon: Icon::EX_ADVANCED_MATHBOX,
    level: 3,
    kind: super::PageKind::Exercise,
};
const DESCRIPTION: &str =
    "Vergelijk getallen, oefen plaatswaarde en reken tot 1 000 000 met of zonder komma.";

crate::inline_style!(
    STYLE,
    "advanced_mathbox.css",
    EXERCISES_ADVANCED_MATHBOX_CSS_HASH_B64
);
crate::inline_module_script!(
    SCRIPT,
    "advanced_mathbox.js",
    EXERCISES_ADVANCED_MATHBOX_JS_HASH_B64
);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = (
        exercise_breadcrumb(INFO),
        exercise_scaffold(
            INFO,
            "Kies één soort oefening of maak een mix.",
            config_fields(),
            (),
        ),
    );

    page(
        PageMeta {
            title: "getallenbegrip — Oefeningen Basisschool",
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

fn config_fields() -> impl IntoHtml {
    (
        fieldset!(
            "data-weights" = "practice",
            legend!("Wat wil je oefenen?"),
            div!(
                class = "number-topics",
                div!(
                    class = "number-group",
                    p!("Getallen"),
                    practice_checkbox("digit", "cijfer zoeken", Checked::No),
                    practice_checkbox("value", "plaatswaarde", Checked::No),
                    practice_checkbox("compose", "getal maken", Checked::No),
                    practice_checkbox("compare", "vergelijken (<, =, >)", Checked::No),
                ),
                div!(
                    class = "number-group",
                    p!("Rekenen"),
                    practice_checkbox("som", "optellen (+)", Checked::Yes),
                    practice_checkbox("verschil", "aftrekken (−)", Checked::Yes),
                    practice_checkbox("vermenigvuldigen", "vermenigvuldigen (×)", Checked::No),
                    practice_checkbox("delen", "delen (÷)", Checked::No),
                ),
            ),
            details!(
                id = "place-options",
                hidden? = true,
                summary!("Wat betekenen de letters?"),
                p!(
                    id = "place-example",
                    "In 42 staat bij T het cijfer 4. De waarde is 40."
                ),
                p!(id = "compose-example", "3T + 5E = 35"),
                p!(
                    class = "field-hint",
                    "E = eenheden · T = tientallen · H = honderdtallen · D = duizendtallen · TD = tienduizendtallen · HD = honderdduizendtallen · M = miljoenen"
                ),
                p!(
                    id = "fraction-places",
                    class = "field-hint",
                    "t = tienden · h = honderdsten · d = duizendsten"
                ),
            ),
        ),
        fieldset!(
            legend!("Met welke getallen?"),
            div!(
                class = "number-limits",
                [
                    ("100", "100"),
                    ("1000", "1 000"),
                    ("10000", "10 000"),
                    ("100000", "100 000"),
                    ("1000000", "1 000 000")
                ]
                .into_iter()
                .map(|(value, text)| label!(
                    input!(
                        r#type = "radio",
                        name = "maximum",
                        value = value,
                        checked? = (value == "10000").then_some("")
                    ),
                    " tot ",
                    text,
                ))
                .collect::<Vec<_>>(),
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    id = "include-decimals",
                    name = "include-decimals"
                ),
                " ook kommagetallen"
            ),
            div!(
                id = "decimal-options",
                hidden? = true,
                div!(
                    role = "group",
                    "aria-labelledby" = "decimal-kinds-label",
                    p!(
                        id = "decimal-kinds-label",
                        "Bij welke oefeningen wil je kommagetallen?"
                    ),
                    p!(
                        class = "field-hint",
                        "Vink aan waar je kommagetallen wilt. De andere oefeningen blijven met hele getallen."
                    ),
                    div!(id = "decimal-kinds", class = "number-topics"),
                    p!(
                        id = "decimal-hint",
                        class = "field-hint",
                        "aria-live" = "polite",
                        hidden? = true
                    ),
                ),
                div!(
                    class = "decimal-share",
                    label!(r#for = "decimal-share", "Hoe vaak kommagetallen?"),
                    div!(
                        class = "share-control",
                        input!(
                            r#type = "range",
                            id = "decimal-share",
                            name = "decimal-share",
                            min = "5",
                            max = "100",
                            step = "5",
                            value = "50"
                        ),
                        span!(id = "share-value", "aria-hidden" = "true", "50%"),
                    ),
                ),
                div!(
                    id = "decimal-positions",
                    role = "group",
                    "aria-labelledby" = "position-label",
                    hidden? = true,
                    p!(id = "position-label", "Welk getal krijgt een komma?"),
                    div!(
                        class = "number-limits",
                        [
                            ("mixed", "gemengd"),
                            ("first", "alleen het eerste"),
                            ("second", "alleen het tweede"),
                            ("both", "allebei")
                        ]
                        .into_iter()
                        .map(|(value, text)| label!(
                            input!(
                                r#type = "radio",
                                name = "decimal-position",
                                value = value,
                                checked? = (value == "mixed").then_some("")
                            ),
                            text
                        ))
                        .collect::<Vec<_>>(),
                    ),
                ),
                div!(
                    role = "group",
                    "aria-labelledby" = "precision-label",
                    p!(id = "precision-label", "Tot hoeveel cijfers na de komma?"),
                    div!(
                        class = "number-limits",
                        label!(
                            input!(
                                r#type = "radio",
                                name = "decimal-places",
                                value = "1",
                                checked? = true
                            ),
                            " 1 cijfer (4,7)"
                        ),
                        label!(
                            input!(r#type = "radio", name = "decimal-places", value = "2"),
                            " 2 cijfers (4,72)"
                        ),
                        label!(
                            input!(r#type = "radio", name = "decimal-places", value = "3"),
                            " 3 cijfers (4,725)"
                        ),
                    ),
                ),
            ),
            div!(
                id = "division-options",
                hidden? = true,
                label!(
                    input!(
                        r#type = "checkbox",
                        id = "include-remainders",
                        name = "include-remainders"
                    ),
                    " ook delingen met rest (hele getallen)"
                ),
            ),
        ),
        div!(
            class = "field",
            label!(r#for = "num-exercises", "Hoeveel oefeningen?"),
            input!(
                inputmode = "numeric",
                pattern = "[0-9]+",
                id = "num-exercises",
                name = "num-exercises",
                min = "1",
                max = "200",
                value = "10",
                required? = true,
            ),
        ),
        time_mode_fieldset(),
    )
}
