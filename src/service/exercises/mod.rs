// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use rama::http::protocols::html::{
    IntoHtml, a, button, div, fieldset, form, h1, header, input, label, legend, li, nav, ol, p,
    section, span,
};

use crate::service::layout::theme_toggle_button;

pub mod advanced_mathbox;
pub mod clock;
pub mod decimals;
pub mod digital_clock;
pub mod flashcards;
pub mod fraction_sense;
pub mod fractions;
pub mod leeskaarten;
pub mod mathbox;
pub mod multiplications;
pub mod percentages;
pub mod thermometer;
pub mod woordenboek;
pub mod written_arithmetic;

fn clock_language_fields(extra: impl IntoHtml) -> impl IntoHtml {
    fieldset!(
        legend!("Taal van de oefening"),
        label!(
            input!(
                r#type = "radio",
                name = "clock-language",
                value = "nl",
                checked? = true
            ),
            " Nederlands",
        ),
        label!(
            input!(r#type = "radio", name = "clock-language", value = "fr"),
            " Frans",
        ),
        extra,
    )
}

#[derive(Debug, Clone, Copy)]
pub struct ExerciseInfo {
    pub id: &'static str,
    pub path: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    /// Short emoji sequence used as a compact visual code for the exercise,
    /// e.g. displayed in share links or notifications. May equal `icon`.
    pub code_label: &'static str,
    pub level: u8,
    pub kind: PageKind,
}

/// What kind of page a catalogue entry is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageKind {
    /// Built on the shared exercise framework: setup form, play loop,
    /// answer checking and practice history.
    Exercise,
    /// Its own practice page (e.g. leeskaarten): practising, but no answer
    /// checking and no practice history.
    Practice,
    /// A lookup tool (e.g. the woordenboek).
    Reference,
}

impl ExerciseInfo {
    /// Outside the shared exercise framework: listed without practice stats,
    /// and skipped by the e2e walks over every exercise's setup form.
    pub fn is_standalone(&self) -> bool {
        self.kind != PageKind::Exercise
    }
}

/// All exercises in catalogue order.
///
/// Each entry references the single `INFO` constant owned by the exercise's
/// own module — that module is the one source of truth for an exercise's
/// id/path/label/icon/level, so the catalogue can't drift out of sync with
/// the page that renders it.
///
/// NOTE: every entry here must also have a matching route in
/// `src/service/mod.rs::load_https_app_service()` and an entry in the
/// PRECACHE list in `src/service/assets/service-worker.js`.
static ALL_EXERCISES: &[ExerciseInfo] = &[
    mathbox::INFO,
    multiplications::INFO,
    thermometer::INFO,
    clock::INFO,
    digital_clock::INFO,
    fraction_sense::INFO,
    fractions::INFO,
    percentages::INFO,
    written_arithmetic::INFO,
    decimals::INFO,
    advanced_mathbox::INFO,
    flashcards::INFO,
    woordenboek::INFO,
    leeskaarten::INFO,
];

pub fn all_exercises() -> &'static [ExerciseInfo] {
    ALL_EXERCISES
}

/// Level values in the order they are displayed on the home page.
///
/// NOTE: when a new level is added, add it here AND add a matching row to
/// `LEVEL_LABELS` below. The `level_label` / `breadcrumb_level_label`
/// accessors both source from that single table.
pub const EXERCISE_LEVELS: &[u8] = &[1, 2, 3, 10];

/// Single source of truth for level naming: `(level, plain, with_emoji)`.
/// Each row pairs the plain form used in `<title>`/breadcrumb/JSON-LD with
/// the emoji-suffixed form used on the home page sectioning. Add a row here
/// whenever you add a new level to `EXERCISE_LEVELS`.
const LEVEL_LABELS: &[(u8, &str, &str)] = &[
    (1, "Niveau 1", "Niveau 1️⃣"),
    (2, "Niveau 2", "Niveau 2️⃣"),
    (3, "Niveau 3", "Niveau 3️⃣"),
    (10, "Extra", "Extra ✨"),
];

fn level_entry(level: u8) -> (&'static str, &'static str) {
    for (k, plain, emoji) in LEVEL_LABELS {
        if *k == level {
            return (plain, emoji);
        }
    }
    // Every `ExerciseInfo::level` in use should have a `LEVEL_LABELS` row;
    // a miss means a level was added to an exercise but not to the table.
    // Fail loud in debug/tests, degrade gracefully in release.
    debug_assert!(false, "level {level} missing from LEVEL_LABELS");
    ("Niveau", "Niveau")
}

/// Home-page level label, with the trailing emoji digit ("Niveau 1️⃣" /
/// "Extra ✨"). For the plain breadcrumb/JSON-LD form use
/// [`breadcrumb_level_label`].
pub fn level_label(level: u8) -> &'static str {
    level_entry(level).1
}

/// Plain-text breadcrumb label for the middle item ("Niveau 1" / "Niveau 2"
/// / "Extra"). Mirrors [`level_label`] minus the trailing emoji digit, so
/// it can be paired with the per-exercise BreadcrumbList JSON-LD bodies
/// (which use the same plain wording).
pub fn breadcrumb_level_label(level: u8) -> &'static str {
    level_entry(level).0
}

/// The header bar shown at the top of every exercise page — one row,
/// breadcrumb on the left and the theme toggle on the right. Replaces
/// the wider `page_header` (🏠 + centered title + toggle) so the screen
/// area below stays free for the exercise itself.
///
///   🏠 start › Niveau 2 › **analoge klok**                    🌙
///
/// The leaf item wraps the page's `<h1>` (kept for SEO/a11y — a page
/// without one is a structural smell) and carries `aria-current="page"`
/// on the `<li>` so screen readers announce it as the current location.
/// The first anchor keeps the `home-link` class for selector parity with
/// `page_header` — keyboard-flow tests that click `.home-link` work on
/// both page styles unchanged.
pub fn exercise_breadcrumb(info: ExerciseInfo) -> impl IntoHtml {
    let niveau_anchor = format!("/#niveau-{}", info.level);
    let niveau_label = breadcrumb_level_label(info.level);
    header!(
        class = "exercise-bar",
        nav!(
            class = "breadcrumb",
            "aria-label" = "kruimelpad",
            ol!(
                li!(a!(
                    class = "home-link",
                    href = "/",
                    span!(class = "icon", "aria-hidden" = "true", "🏠 "),
                    "start",
                )),
                li!(a!(href = niveau_anchor, niveau_label)),
                li!("aria-current" = "page", h1!(info.label)),
            ),
        ),
        theme_toggle_button(),
    )
}

/// The breadcrumb bar of a page that belongs to an exercise but is a page of
/// its own, like a deck import: start › level › exercise › `label`. Such
/// pages are long reads, so the bar stays at the top while you scroll
/// (`.pin-bar` in theme.css).
pub fn sub_page_breadcrumb(info: ExerciseInfo, label: &'static str) -> impl IntoHtml {
    header!(
        class = "exercise-bar pin-bar",
        nav!(
            class = "breadcrumb",
            "aria-label" = "kruimelpad",
            ol!(
                li!(a!(
                    class = "home-link",
                    href = "/",
                    span!(class = "icon", "aria-hidden" = "true", "🏠 "),
                    "start",
                )),
                li!(a!(
                    href = format!("/#niveau-{}", info.level),
                    breadcrumb_level_label(info.level)
                )),
                li!(a!(href = info.path, info.label)),
                li!("aria-current" = "page", h1!(label)),
            ),
        ),
        theme_toggle_button(),
    )
}

/// Whether a checkbox or radio renders pre-checked. A named alternative to
/// a bare `bool` argument so call sites read `Checked::Yes` instead of a
/// `true`/`false` whose meaning isn't clear without checking the signature.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Checked {
    Yes,
    No,
}

impl Checked {
    /// The `checked` attribute value for the html macros: `Some("")` renders
    /// the bare attribute, `None` omits it.
    fn attr(self) -> Option<&'static str> {
        match self {
            Checked::Yes => Some(""),
            Checked::No => None,
        }
    }
}

/// A `name="practice"` checkbox row — an `<input type=checkbox>` followed by
/// its label text. Shared by every exercise whose setup form offers a
/// "what do you want to practice?" multi-select (rekendoos, breukendoos,
/// procenten), which previously each carried an identical copy.
pub fn practice_checkbox(
    value: &'static str,
    text: &'static str,
    checked: Checked,
) -> impl IntoHtml {
    label!(
        input!(
            r#type = "checkbox",
            name = "practice",
            value = value,
            checked? = checked.attr(),
        ),
        " ",
        text,
    )
}

/// Shared "time mode" fieldset. When enabled, the framework shows a session
/// timer during play and per-question elapsed time on the finish page; an
/// optional per-question deadline can also be set. The framework picks
/// these up automatically by ID — exercises just need to render the
/// fieldset somewhere in their setup form.
pub fn time_mode_fieldset() -> impl IntoHtml {
    fieldset!(
        legend!("Tijdsmodus"),
        label!(
            input!(r#type = "checkbox", id = "time-mode", name = "time-mode",),
            " toon een timer en hoe lang elke oefening duurde",
        ),
        div!(
            id = "deadline-section",
            hidden? = true,
            label!(
                input!(
                    r#type = "checkbox",
                    id = "deadline-on",
                    name = "deadline-on",
                ),
                " ⏰ ook een maximumtijd per oefening",
            ),
            div!(
                id = "deadline-field",
                class = "field",
                hidden? = true,
                label!(r#for = "deadline-seconds", "Hoeveel seconden per oefening?",),
                input!(
                    inputmode = "numeric",
                    pattern = "[0-9]+",
                    id = "deadline-seconds",
                    name = "deadline-seconds",
                    min = "1",
                    max = "600",
                    value = "10",
                ),
            ),
        ),
    )
}

/// Render the shared exercise scaffold:
///   - configure section with the given form fields
///   - empty play section (filled in by `homework.js`)
///   - empty result section (filled in by `homework.js`)
///   - history block for parents (also filled in by JS)
pub fn exercise_scaffold(
    info: ExerciseInfo,
    intro: impl IntoHtml,
    config_fields: impl IntoHtml,
    setup_extra: impl IntoHtml,
) -> impl IntoHtml {
    (
        section!(
            id = "page-setup",
            p!(class = "page-intro", intro),
            form!(
                id = "form-setup",
                // Browser autofill dropdowns offering previously-typed values
                // are noise for a learning app — kids should think, not pick
                // from a history list.
                autocomplete = "off",
                config_fields,
                // role=alert + aria-live=assertive so the validation error
                // is announced as soon as setError() reveals it. Hidden
                // until populated; the framework toggles `hidden` via JS.
                p!(
                    id = "config-error",
                    class = "notice",
                    role = "alert",
                    "aria-live" = "assertive",
                    hidden? = true
                ),
                div!(
                    class = "button-row",
                    button!(
                        r#type = "submit",
                        class = "default-button primary btn-lift",
                        "🟢 start met oefenen"
                    ),
                    // Revealed by homework.js for exercises with a paper
                    // version (`renderPrint`).
                    button!(
                        r#type = "button",
                        id = "button-print",
                        class = "default-button btn-lift",
                        hidden? = true,
                        span!("aria-hidden" = "true", "🖨️ "),
                        "afdrukken",
                    ),
                ),
            ),
            setup_extra,
            history_block(info),
        ),
        section!(
            id = "page-exercises",
            hidden? = true,
            div!(
                class = "exercise-meta",
                button!(
                    r#type = "button",
                    class = "default-button button-reset btn-lift",
                    "terug naar menu ↩️"
                ),
                p!(id = "exercise-title"),
                // Filled in by homework.js when the session uses time mode.
                p!(
                    id = "exercise-clock",
                    class = "exercise-clock",
                    hidden? = true
                ),
            ),
            div!(
                id = "exercise",
                class = "box",
                p!(
                    id = "exercise-feedback",
                    role = "status",
                    "aria-live" = "polite",
                    " "
                ),
                form!(
                    id = "form-exercise",
                    autocomplete = "off",
                    div!(id = "exercise-content"),
                    div!(
                        class = "exercise-actions",
                        button!(
                            r#type = "submit",
                            id = "button-check",
                            class = "default-button primary btn-lift",
                            "👉 antwoord",
                        ),
                        // Both labels share one grid cell so the button is
                        // always as wide as the longer one: switching between
                        // them (quiet → armed → full) never reflows the row.
                        // homework.js drives the state via `data-skip-state`.
                        button!(
                            r#type = "reset",
                            id = "button-skip",
                            class = "default-button btn-lift",
                            "data-skip-state" = "quiet",
                            hidden? = true,
                            span!(class = "skip-label skip-label-idle", "🤷 weet het niet"),
                            span!(class = "skip-label skip-label-armed", "👀 toon antwoord?"),
                        ),
                        span!(
                            id = "skip-announce",
                            class = "visually-hidden",
                            role = "status",
                            "aria-live" = "polite",
                        ),
                    ),
                ),
            ),
        ),
        section!(
            id = "page-result",
            hidden? = true,
            div!(
                class = "exercise-meta",
                button!(
                    r#type = "button",
                    class = "default-button button-reset btn-lift",
                    "terug naar menu ↩️"
                ),
            ),
            div!(id = "result"),
        ),
        print_section(info),
    )
}

/// The print view: a paper worksheet built from the setup form, with a
/// toolbar that is never printed. `homework.js` fills `#print-sheet` and
/// reads the icon and label for its heading from the data attributes.
fn print_section(info: ExerciseInfo) -> impl IntoHtml {
    section!(
        id = "page-print",
        "data-icon" = info.icon,
        "data-label" = info.label,
        hidden? = true,
        div!(
            class = "exercise-meta print-toolbar",
            button!(
                r#type = "button",
                class = "default-button button-reset btn-lift",
                "terug naar menu ↩️"
            ),
            div!(
                class = "print-actions",
                button!(
                    r#type = "button",
                    id = "print-reshuffle",
                    class = "default-button btn-lift",
                    "🔀 andere oefeningen",
                ),
                button!(
                    r#type = "button",
                    id = "print-now",
                    class = "default-button primary btn-lift",
                    "🖨️ afdrukken",
                ),
            ),
        ),
        // Filled by homework.js when the exercise offers more than one
        // paper version (flashcards: a test, or cards to cut out).
        div!(
            id = "print-modes",
            class = "print-modes",
            role = "radiogroup",
            "aria-label" = "soort blad",
            hidden? = true,
        ),
        p!(
            class = "field-hint print-hint",
            "Tip: kies \"Opslaan als PDF\" in het afdrukvenster om het blad te bewaren of door te sturen.",
        ),
        div!(id = "print-sheet", class = "print-sheet"),
    )
}

fn history_block(info: ExerciseInfo) -> impl IntoHtml {
    section!(
        id = "history",
        class = "history",
        "data-exercise-id" = info.id,
        div!(
            class = "history-content",
            p!(
                class = "history-intro",
                "Hieronder staan de laatste oefensessies voor ",
                info.label,
                ". Open een sessie om te zien welke vragen moeilijk waren.",
            ),
            div!(
                class = "button-row",
                button!(
                    r#type = "button",
                    class = "default-button btn-lift",
                    "data-action" = "practice-mistakes",
                    disabled? = true,
                    "🔁 oefen recente fouten",
                ),
                button!(
                    r#type = "button",
                    class = "default-button btn-lift",
                    "data-action" = "clear-history",
                    disabled? = true,
                    "🗑️ geschiedenis wissen",
                ),
            ),
        ),
    )
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::Value;

    use super::{EXERCISE_LEVELS, all_exercises};

    #[test]
    fn exercise_catalogue_entries_are_unique_and_use_known_levels() {
        let mut ids = BTreeSet::new();
        let mut paths = BTreeSet::new();
        for exercise in all_exercises() {
            assert!(
                ids.insert(exercise.id),
                "duplicate exercise id: {}",
                exercise.id
            );
            assert!(
                paths.insert(exercise.path),
                "duplicate exercise path: {}",
                exercise.path
            );
            assert!(
                EXERCISE_LEVELS.contains(&exercise.level),
                "{} uses unknown level {}",
                exercise.id,
                exercise.level
            );
        }
    }

    #[test]
    fn exercise_catalogue_stays_in_sync_with_routes_and_offline_lists() {
        let routes = include_str!("../mod.rs");
        let service_worker = include_str!("../assets/service-worker.js");
        let Ok(speculation) =
            serde_json::from_str::<Value>(include_str!("../pages/home_speculation.json"))
        else {
            panic!("home speculation rules should be valid JSON");
        };
        let Some(speculation_urls) = speculation["prefetch"][0]["urls"].as_array() else {
            panic!("home speculation rules should contain prefetch URLs");
        };
        let mut speculation_paths = BTreeSet::new();
        for value in speculation_urls {
            let Some(path) = value.as_str() else {
                panic!("speculation URL should be a string");
            };
            speculation_paths.insert(path);
        }
        let catalogue_paths: BTreeSet<_> = all_exercises().iter().map(|info| info.path).collect();

        assert_eq!(speculation_paths, catalogue_paths);
        for path in catalogue_paths {
            let quoted = format!("\"{path}\"");
            assert!(routes.contains(&quoted), "missing route for {path}");
            assert!(
                service_worker.contains(&quoted),
                "service worker does not precache {path}"
            );
        }
    }
}
