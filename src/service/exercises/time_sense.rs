// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use rama::http::Request;
use rama::http::protocols::html::{
    IntoHtml, button, div, fieldset, input, label, legend, p, strong,
};
use rama::http::service::web::response::IntoResponse;

use super::{
    Checked, ExerciseInfo, PageKind, exercise_breadcrumb, exercise_scaffold, practice_checkbox,
    time_mode_fieldset,
};
use crate::service::icons::Icon;
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "time-sense",
    path: "/1/time-sense",
    preview: &[
        ("Dagen van de week", "maandag, ?, woensdag"),
        (
            "Terug en vooruit",
            "Het is zondag. Welke dag is het morgen?",
        ),
        ("Op de tijdlijn", "vroeger, nu, later"),
        ("Zet op volgorde", "kuiken, kip, ei"),
        ("Hoe lang?", "een dag, een week, een maand of een jaar"),
    ],
    label: "tijdsbegrip",
    icon: Icon::EX_TIME_SENSE,
    level: 1,
    kind: PageKind::Exercise,
};
const DESCRIPTION: &str = "Oefen de dagen van de week, vroeger en later, de tijdlijn, maanden en seizoenen zonder te hoeven kloklezen.";

crate::inline_style!(STYLE, "time_sense.css", EXERCISES_TIME_SENSE_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "time_sense.js", EXERCISES_TIME_SENSE_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    page(
        PageMeta {
            title: "tijdsbegrip — Oefeningen Basisschool",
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
        (
            exercise_breadcrumb(INFO),
            exercise_scaffold(
                INFO,
                "De oefeningen passen zich aan je laatste resultaten aan.",
                config_fields(),
                photo_credits(),
            ),
        ),
        lang_banner(req.headers()),
    )
}

fn photo_credits() -> impl IntoHtml {
    div!(
        class = "time-sources",
        button!(
            r#type = "button",
            popovertarget = "time-credits",
            "Fotobronnen"
        ),
        div!(
            id = "time-credits",
            popover = "auto",
            strong!("Foto’s van Wikimedia Commons"),
            div!(id = "photo-sources"),
            p!("Je browser haalt de foto’s rechtstreeks op en bewaart ze op dit toestel."),
        ),
    )
}

fn config_fields() -> impl IntoHtml {
    (
        fieldset!(
            legend!("Wat wil je oefenen?"),
            div!(
                class = "time-topics",
                div!(
                    strong!("Dag en week"),
                    practice_checkbox("day", "delen van de dag", Checked::Yes),
                    practice_checkbox("week", "dagen van de week", Checked::Yes),
                    practice_checkbox("near", "dagen terug en vooruit", Checked::Yes),
                ),
                div!(
                    strong!("Tijd en kalender"),
                    practice_checkbox("life", "jong en oud, toen en nu", Checked::No),
                    practice_checkbox("length", "hoe lang duurt het?", Checked::No),
                    practice_checkbox("month", "maanden en seizoenen", Checked::No),
                ),
                div!(
                    strong!("Volgorde"),
                    practice_checkbox("story", "wat komt eerst?", Checked::Yes),
                    practice_checkbox("weekOrder", "dagen op volgorde", Checked::No),
                    practice_checkbox("growthOrder", "kip en plant op volgorde", Checked::No),
                ),
            ),
        ),
        label!(
            class = "time-count",
            input!(
                inputmode = "numeric",
                pattern = "[0-9]+",
                id = "num-exercises",
                name = "num-exercises",
                min = "1",
                max = "200",
                value = "10",
                required? = true
            ),
            " oefeningen"
        ),
        fieldset!(
            class = "time-support",
            legend!("Hulp bij het oefenen"),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "photos",
                    id = "photos",
                    checked? = true
                ),
                " foto’s bij kip en plant"
            ),
            label!(
                input!(
                    r#type = "checkbox",
                    name = "hints",
                    id = "hints",
                    checked? = true
                ),
                " tips bij de vragen"
            ),
        ),
        time_mode_fieldset(),
    )
}
