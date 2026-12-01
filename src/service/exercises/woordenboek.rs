// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use std::borrow::Cow;

use rama::http::Request;
use rama::http::protocols::html::{
    IntoHtml, a, article, button, div, form, h1, header, input, label, li, nav, ol, p, section,
    span,
};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{ExerciseInfo, breadcrumb_level_label};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page, theme_toggle_button};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "woordenboek",
    path: "/extra/woordenboek",
    label: "woordenboek",
    icon: "📖",
    code_label: "📖",
    level: 10,
    kind: super::PageKind::Reference,
};
const DESCRIPTION: &str =
    "Zoek rustig de betekenis van een woord of gezegde, met synoniemen en uitdrukkingen.";

crate::inline_style!(STYLE, "woordenboek.css", EXERCISES_WOORDENBOEK_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "woordenboek.js", EXERCISES_WOORDENBOEK_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    page(
        PageMeta {
            title: "woordenboek — Oefeningen Basisschool",
            description: DESCRIPTION,
            og_path: Cow::Borrowed(INFO.path),
            favicon_emoji: INFO.icon,
            structured_data: Some(json_ld::exercise(INFO, DESCRIPTION)),
        },
        PageInlines {
            style: Some(&STYLE),
            module_script: Some(&SCRIPT),
            ..Default::default()
        },
        (bar(), search(), credits()),
        banner,
    )
}

/// The exercise breadcrumb bar, plus the credits button and a slot for the
/// word that is open. `woordenboek.js` turns the leaf into a link back to the
/// search while a word page shows; the "Zoek een ander woord" button above
/// the word does the same, more visibly.
fn bar() -> impl IntoHtml {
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
                li!(a!(
                    href = format!("/#niveau-{}", INFO.level),
                    breadcrumb_level_label(INFO.level)
                )),
                li!(
                    id = "wb-crumb-search",
                    "aria-current" = "page",
                    h1!(
                        a!(
                            id = "wb-crumb-back",
                            href = INFO.path,
                            hidden? = true,
                            INFO.label
                        ),
                        span!(id = "wb-crumb-title", INFO.label),
                    ),
                ),
                li!(id = "wb-crumb-word", hidden? = true),
            ),
        ),
        button!(
            class = "wb-info",
            id = "wb-info",
            r#type = "button",
            popovertarget = "wb-credits",
            "aria-expanded" = "false",
            "aria-label" = "Waar komen deze woorden vandaan?",
            span!(class = "wb-info-glyph", "aria-hidden" = "true", "i"),
        ),
        theme_toggle_button(),
    )
}

fn search() -> impl IntoHtml {
    section!(
        id = "woordenboek",
        class = "wb",
        form!(
            id = "wb-form",
            role = "search",
            action = INFO.path,
            label!(
                r#for = "wb-query",
                class = "visually-hidden",
                "Zoek een woord of gezegde"
            ),
            input!(
                id = "wb-query",
                name = "q",
                r#type = "search",
                autocomplete = "off",
                autocapitalize = "none",
                spellcheck = "false",
                enterkeyhint = "search",
                maxlength = "80",
                placeholder = "Typ een woord of gezegde",
            ),
        ),
        // Shown on a word page only, where the search box is hidden.
        a!(
            id = "wb-again",
            class = "default-button wb-again",
            href = INFO.path,
            hidden? = true,
            span!("aria-hidden" = "true", "🔍 "),
            "Zoek een ander woord",
        ),
        p!(id = "wb-status", class = "wb-status", role = "status"),
        div!(id = "wb-offline", class = "wb-offline", hidden? = true),
        div!(id = "wb-suggest", class = "wb-suggest", hidden? = true),
        ol!(id = "wb-results", class = "wb-results"),
        article!(
            id = "wb-entry",
            class = "wb-entry",
            tabindex = "-1",
            "aria-labelledby" = "wb-entry-word",
            hidden? = true,
        ),
    )
}

/// Credits popover: which sources the words come from, and why they are
/// shown here. Light-dismiss closes it on any tap outside.
fn credits() -> impl IntoHtml {
    div!(
        id = "wb-credits",
        class = "wb-credits",
        popover = "auto",
        p!(
            "Woordenboek zoekt voor jou in ",
            a!(
                href = "https://www.woorden.org",
                "data-src" = "wo",
                target = "_blank",
                rel = "noopener",
                "woorden.org"
            ),
            " en ",
            a!(
                href = "https://nl.wiktionary.org",
                "data-src" = "wk",
                target = "_blank",
                rel = "noopener",
                "Wiktionary"
            ),
            ", en zonder internet in de ",
            a!(
                href = "https://opentaal.org",
                "data-src" = "off",
                target = "_blank",
                rel = "noopener",
                "OpenTaal"
            ),
            "-woordenlijst. Kijk daar voor meer. We tonen het hier om kinderen rustig te helpen met hun huiswerk.",
        ),
    )
}
