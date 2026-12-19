// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use rama::http::Request;
use rama::http::protocols::html::{
    IntoHtml, a, button, dialog, footer, h2, li, p, section, small, span, ul,
};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{EXERCISE_LEVELS, ExerciseInfo, all_exercises, level_label};
use crate::service::icons;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page, page_header};

// Prefetch every exercise route from the home page. Bodies stay in the
// browser's per-document in-memory cache, so when the kid taps through
// to an exercise the HTML is already there. `eagerness: moderate` waits
// for hover / pointerdown — kid-friendly latency without burning data on
// just-scanning-the-page visits.
crate::inline_speculation_rules!(
    SPECULATION,
    "home_speculation.json",
    PAGES_HOME_SPECULATION_JSON_HASH_B64
);

pub async fn home(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let body = page_body();

    page(
        PageMeta {
            title: "Oefeningen Basisschool",
            description: "Gratis huiswerk middel voor de basisschool.",
            og_path: "/".into(),
            favicon: None,
            structured_data: None,
        },
        PageInlines {
            speculation_rules: Some(&SPECULATION),
            ..Default::default()
        },
        body,
        banner,
    )
}

fn page_body() -> impl IntoHtml {
    (
        page_header("Oefeningen Basisschool"),
        section!(
            class = "page-intro",
            p!("Kies een oefening en ga meteen aan de slag.",),
        ),
        levels(),
        site_footer(),
    )
}

fn site_footer() -> impl IntoHtml {
    footer!(
        class = "site-footer",
        p!(small!(
            "© 2024–2026 ",
            a!(href = "https://plabayo.tech", "Plabayo"),
            " · door ouders, voor ouders · ",
            a!(href = "/about", "Over ons"),
            " · ",
            a!(href = "/privacy", "Privacy"),
        )),
    )
}

fn levels() -> impl IntoHtml {
    let exercises = all_exercises();
    EXERCISE_LEVELS
        .iter()
        .filter_map(|&lvl| {
            let items: Vec<_> = exercises.iter().filter(|e| e.level == lvl).collect();
            (!items.is_empty()).then(|| {
                // `id="niveau-N"` is the anchor target for the matching
                // exercise-page breadcrumbs and the typed BreadcrumbList
                // JSON-LD builder; both derive the same level value.
                let anchor = format!("niveau-{lvl}");
                (
                    h2!(id = anchor, level_label(lvl)),
                    ul!(
                        class = "exercise-list",
                        items
                            .iter()
                            .map(|e| li!(exercise_link(e), exercise_preview(e)))
                            .collect::<Vec<_>>(),
                    ),
                )
            })
        })
        .collect::<Vec<_>>()
}

fn standalone_subtitle(info: &ExerciseInfo) -> &'static str {
    match (info.is_standalone(), info.id) {
        (true, "woordenboek") => "woorden en gezegden",
        (true, "leeskaarten") => "samen lezen, met geluid",
        _ => " ",
    }
}

fn exercise_link(info: &ExerciseInfo) -> impl IntoHtml {
    // Standalone pages keep no practice history, so they get no stats line
    // and a separate data attribute: exercise-only code keys on
    // `data-exercise-id`.
    let (exercise_id, standalone_id) = if info.is_standalone() {
        (None, Some(info.id))
    } else {
        (Some(info.id), None)
    };
    a!(
        href = info.path,
        "data-exercise-id"? = exercise_id,
        "data-standalone-id"? = standalone_id,
        span!(class = "exercise-icon", icons::picto(info.icon)),
        span!(
            class = "exercise-meta",
            span!(class = "exercise-label", info.label),
            // A standalone page shows what it does where an exercise shows
            // its stats, so cards in one row keep the same height.
            small!(
                class = "exercise-stats",
                "data-stats-for"? = (!info.is_standalone()).then_some(info.id),
                standalone_subtitle(info),
            ),
        ),
    )
}

fn exercise_preview(info: &ExerciseInfo) -> impl IntoHtml {
    (
        button!(
            r#type = "button",
            class = "preview-toggle",
            "aria-label" = format!("Voorbeelden van {}", info.label),
            "aria-haspopup" = "dialog",
            hidden? = true,
            "?",
        ),
        dialog!(
            class = "exercise-preview",
            id = format!("preview-{}", info.id),
            "aria-label" = format!("Voorbeelden van {}", info.label),
            span!(
                class = "preview-heading",
                info.label,
                button!(r#type = "button", class = "preview-close", "Sluiten"),
            ),
            info.preview
                .iter()
                .map(|&(task, example)| span!(class = "preview-row", small!(task), span!(example),))
                .collect::<Vec<_>>(),
        ),
    )
}
