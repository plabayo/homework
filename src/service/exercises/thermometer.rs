// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use crate::service::icons::Icon;
use rama::http::Request;
use rama::http::protocols::html::{div, fieldset, input, label, legend};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{ExerciseInfo, exercise_breadcrumb, exercise_scaffold};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "thermometer",
    path: "/1/thermometer",
    preview: &[
        ("Lees af", "Hoeveel graden is het?"),
        ("Kleur de thermometer", "Tot 3 °C onder nul"),
    ],
    label: "thermometer",
    icon: Icon::EX_THERMOMETER,
    level: 1,
    kind: super::PageKind::Exercise,
};
const DESCRIPTION: &str = "Oefen het lezen en kleuren van een analoge thermometer.";

crate::inline_style!(STYLE, "thermometer.css", EXERCISES_THERMOMETER_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "thermometer.js", EXERCISES_THERMOMETER_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = (
        exercise_breadcrumb(INFO),
        exercise_scaffold(
            INFO,
            "Leer werken met een analoge thermometer: kleur of lees de temperatuur. Optioneel ook met negatieve temperaturen.",
            config_fields(),
            (),
        ),
    );

    page(
        PageMeta {
            title: "thermometer — Oefeningen Basisschool",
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
            label!(r#for = "vmax", "Bovengrens (hoogste temperatuur)"),
            input!(
                inputmode = "numeric",
                pattern = "[0-9]+",
                id = "vmax",
                name = "vmax",
                min = "3",
                max = "100",
                value = "20",
                required? = true,
            ),
        ),
        fieldset!(
            legend!("Negatieve temperaturen"),
            label!(
                input!(
                    r#type = "checkbox",
                    id = "allow-negative",
                    name = "allow-negative"
                ),
                " ook onder 0 °C oefenen",
            ),
            div!(
                id = "vmin-neg-field",
                class = "field",
                hidden? = true,
                label!(
                    r#for = "vmin-neg",
                    "Hoe diep onder 0 mag de thermometer gaan?"
                ),
                input!(
                    inputmode = "numeric",
                    pattern = "[0-9]+",
                    id = "vmin-neg",
                    name = "vmin-neg",
                    min = "1",
                    max = "50",
                    value = "10",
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
                max = "100",
                value = "10",
                required? = true,
            ),
        ),
        fieldset!(
            "data-weights" = "tk",
            legend!("Welke types?"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "tk",
                    value = "teken",
                    checked? = true
                ),
                " kleur de thermometer",
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "tk",
                    value = "schrijf",
                    checked? = true
                ),
                " lees de temperatuur",
            ),
        ),
    )
}
