// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use crate::service::icons::Icon;
use rama::http::Request;
use rama::http::protocols::html::{IntoHtml, div, fieldset, input, label, legend, p};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{
    Checked, ExerciseInfo, exercise_breadcrumb, exercise_scaffold, practice_checkbox,
};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "decimals",
    path: "/3/decimals",
    preview: &[
        ("Plaatswaarde", "4 in 0,04 → 0,04"),
        ("Vergelijken en ordenen", "0,5  ?  0,45"),
        ("Getallenas", "0,2 — ? — 0,4"),
        ("Afronden", "3,78 → 3,8"),
    ],
    label: "kommatrainer",
    icon: Icon::EX_DECIMALS,
    level: 3,
    kind: super::PageKind::Exercise,
};
const DESCRIPTION: &str =
    "Leer kommagetallen begrijpen, vergelijken, ordenen, plaatsen en afronden.";

crate::inline_style!(STYLE, "decimals.css", EXERCISES_DECIMALS_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "decimals.js", EXERCISES_DECIMALS_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = (
        exercise_breadcrumb(INFO),
        exercise_scaffold(
            INFO,
            "Ontdek wat elk cijfer na de komma betekent.",
            config_fields(),
            (),
        ),
    );

    page(
        PageMeta {
            title: "kommatrainer — Oefeningen Basisschool",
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
            legend!("Wat wil je oefenen?"),
            div!(
                class = "kinds",
                practice_checkbox("place-value", "plaatswaarde", Checked::Yes),
                practice_checkbox("compare", "vergelijken (<, =, >)", Checked::Yes),
                practice_checkbox("order", "van klein naar groot", Checked::Yes),
                practice_checkbox("number-line", "getallenas", Checked::Yes),
                practice_checkbox("round", "afronden", Checked::Yes),
            ),
        ),
        fieldset!(
            legend!("Tot hoeveel cijfers na de komma?"),
            div!(
                class = "kinds",
                label!(
                    input!(
                        r#type = "radio",
                        name = "precision",
                        value = "1",
                        checked? = true,
                    ),
                    " tienden (0,1)",
                ),
                label!(
                    input!(r#type = "radio", name = "precision", value = "2",),
                    " honderdsten (0,01)",
                ),
                label!(
                    input!(r#type = "radio", name = "precision", value = "3",),
                    " duizendsten (0,001)",
                ),
            ),
            p!(
                class = "field-hint",
                "Een hoger niveau mengt ook de eerdere stappen.",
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
    )
}
