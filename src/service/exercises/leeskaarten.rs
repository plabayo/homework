// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use std::borrow::Cow;

use rama::http::Request;
use rama::http::headers::{
    AllowlistSource, HeaderMapExt, PermissionsPolicy, PermissionsPolicyDirective,
    PermissionsPolicyDirectiveName,
};
use rama::http::protocols::html::{
    IntoHtml, a, button, code, dialog, div, h1, h2, h3, header, input, label, li, nav, ol, p, pre,
    section, span, textarea, ul,
};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{
    ExerciseInfo, PageKind, breadcrumb_level_label, exercise_breadcrumb,
};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, ai_prompt, page, theme_toggle_button};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "leeskaarten",
    path: "/extra/reading-cards",
    label: "leeskaarten",
    icon: "🔤",
    code_label: "🔤",
    level: 10,
    kind: PageKind::Practice,
};
const DESCRIPTION: &str =
    "Lees letters, klanken en woorden één voor één, samen met een volwassene, met eigen opnames.";

crate::inline_style!(STYLE, "leeskaarten.css", EXERCISES_LEESKAARTEN_CSS_HASH_B64);
crate::inline_module_script!(SCRIPT, "leeskaarten.js", EXERCISES_LEESKAARTEN_JS_HASH_B64);

pub async fn handler(req: Request) -> impl IntoResponse {
    let banner = lang_banner(req.headers());
    let mut res = page(
        PageMeta {
            title: "leeskaarten — Oefeningen Basisschool",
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
        (
            exercise_breadcrumb(INFO),
            section!(
                id = "leeskaarten",
                class = "lk",
                containers(),
                p!(id = "lk-status", class = "lk-status", role = "status"),
            ),
            recorder(),
        ),
        banner,
    )
    .into_response();
    // The only page that may use the microphone: parents record a card's
    // sound in the deck editor. Everything else matches the site-wide policy
    // in `service::mod`, which only applies when a response sets none.
    res.headers_mut().typed_insert(
        PermissionsPolicy::empty()
            .with_deny_camera()
            .with_directive(PermissionsPolicyDirective::allow(
                PermissionsPolicyDirectiveName::Microphone,
                AllowlistSource::SelfOrigin,
            ))
            .with_deny_geolocation()
            .with_deny_payment()
            .with_deny_usb()
            .with_deny_interest_cohort()
            .with_deny_browsing_topics(),
    );
    res
}

/// Empty containers that `leeskaarten.js` fills: the deck list with the
/// practice setup, the editor, the practice screen and the end screen. The
/// import page carries them too, hidden, so the one script runs on both.
fn containers() -> impl IntoHtml {
    (
        div!(id = "lk-home"),
        div!(id = "lk-editor", hidden? = true),
        div!(id = "lk-play", hidden? = true),
        div!(id = "lk-done", hidden? = true),
    )
}

fn recorder() -> impl IntoHtml {
    dialog!(
        id = "lk-recorder",
        class = "lk-recorder",
        "aria-labelledby" = "lk-rec-title"
    )
}

pub const IMPORT_PATH: &str = "/extra/reading-cards/import";
const IMPORT_DESCRIPTION: &str = "Voeg een leesdeck toe uit een .zip met opnames of uit JSON, zelf geschreven of door een AI-assistent.";

/// Importing a deck, kept off the main page: most parents never need it.
/// Picking a file or pasting JSON on top, and below it, always open, what
/// a .zip and a JSON deck are for and how a JSON deck is written.
pub async fn import_handler(req: Request) -> impl IntoResponse {
    page(
        PageMeta {
            title: "leeskaarten importeren — Oefeningen Basisschool",
            description: IMPORT_DESCRIPTION,
            og_path: Cow::Borrowed(IMPORT_PATH),
            favicon_emoji: INFO.icon,
            structured_data: None,
        },
        PageInlines {
            style: Some(&STYLE),
            module_script: Some(&SCRIPT),
            ..Default::default()
        },
        (
            import_bar(),
            section!(
                id = "leeskaarten",
                class = "lk",
                "data-view" = "import",
                containers(),
                a!(class = "lk-back", href = INFO.path, "← Terug naar je decks"),
                p!(
                    class = "page-intro",
                    "Een deck van een ander toestel, van de juf of meester, of zelf geschreven als JSON? Voeg het hier toe."
                ),
                import_form(),
                json_docs(),
            ),
            recorder(),
        ),
        lang_banner(req.headers()),
    )
}

fn import_bar() -> impl IntoHtml {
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
                li!(a!(href = INFO.path, INFO.label)),
                li!("aria-current" = "page", h1!("importeren")),
            ),
        ),
        theme_toggle_button(),
    )
}

/// A file dropped on (or picked through) a big drop area, or JSON pasted
/// instead: two radios switch the panels in CSS, so the toggle needs no
/// script. The drop area is the file field's label, so a tap or click on it
/// opens the file picker and keyboard focus shows on the whole area.
fn import_form() -> impl IntoHtml {
    section!(
        class = "lk-import",
        "aria-labelledby" = "lk-import-title",
        h2!(id = "lk-import-title", "Voeg een deck toe"),
        div!(
            class = "lk-import-mode",
            role = "radiogroup",
            "aria-label" = "Hoe voeg je het deck toe?",
            label!(
                input!(
                    r#type = "radio",
                    name = "lk-import-mode",
                    id = "lk-mode-file",
                    value = "file",
                    checked? = true,
                ),
                span!("Bestand"),
            ),
            label!(
                input!(
                    r#type = "radio",
                    name = "lk-import-mode",
                    id = "lk-mode-json",
                    value = "json",
                ),
                span!("JSON plakken"),
            ),
        ),
        div!(
            class = "lk-drop",
            id = "lk-drop",
            label!(
                r#for = "lk-import-file",
                class = "lk-drop-label",
                span!(class = "lk-drop-icon", "aria-hidden" = "true", "⇪"),
                span!(
                    class = "lk-drop-title",
                    "Sleep een .zip- of .json-bestand hierheen"
                ),
                span!(class = "lk-drop-or", "of tik hier om een bestand te kiezen"),
            ),
            input!(
                r#type = "file",
                id = "lk-import-file",
                class = "lk-drop-input",
                accept = ".zip,.json,application/zip,application/json",
                "aria-describedby" = "lk-import-note",
            ),
        ),
        div!(
            class = "lk-paste",
            id = "lk-paste",
            label!(r#for = "lk-json-text", "JSON van je deck"),
            textarea!(
                id = "lk-json-text",
                rows = "9",
                spellcheck = "false",
                autocapitalize = "off",
                autocomplete = "off",
                placeholder = "{ \"name\": \"…\", \"cards\": [\"…\"] }",
            ),
            button!(
                r#type = "button",
                id = "lk-json-import",
                class = "default-button primary",
                "Importeer deze JSON"
            ),
        ),
        p!(
            id = "lk-import-note",
            class = "lk-hint",
            "Een .zip uit ⇩ Exporteer heeft de opnames erbij. Importeren voegt altijd een nieuw deck toe: er wordt niets overschreven. 🔒 Het bestand blijft op dit toestel."
        ),
        p!(id = "lk-status", class = "lk-status", role = "status"),
        a!(
            id = "lk-open-deck",
            class = "default-button primary",
            href = INFO.path,
            hidden? = true,
            "Naar je decks →"
        ),
    )
}

const JSON_EXAMPLE: &str = r#"{
  "name": "Dieren",
  "forms": ["woord", "met lidwoord"],
  "groups": [
    {
      "name": "Huisdieren",
      "cards": [["kat", "de kat"], ["hond", "de hond"]]
    },
    {
      "name": "Op de boerderij",
      "cards": [["koe", "de koe"], ["schaap", "het schaap"]]
    }
  ],
  "cards": [["vis", "de vis"]]
}"#;

/// The request `ai_prompt` copies: what leeskaarten is, the format and its
/// rules, with the example above at the end.
const AI_PROMPT: &str =
    const_format::concatcp!(include_str!("leeskaarten_ai_prompt.txt"), JSON_EXAMPLE);

fn json_docs() -> impl IntoHtml {
    section!(
        class = "lk-json-docs",
        "aria-labelledby" = "lk-json-title",
        h2!(id = "lk-json-title", "Een leesdeck maken met JSON"),
        h3!("Waarvoor?"),
        ul!(
            li!(
                "Veel kaarten in één keer: de woordenlijst van deze week, met groepen en vormen, zonder elke kaart apart te typen."
            ),
            li!(
                "Een AI-assistent laten helpen: geef de woorden en het voorbeeld hieronder, en plak wat de assistent teruggeeft."
            ),
            li!(
                "Daarna neem je in ✏️ Bewerk de geluiden op. Een JSON-deck heeft nog geen geluiden; een .zip uit ⇩ Exporteer wel."
            ),
        ),
        h3!("Zo ziet het eruit"),
        pre!(
            class = "lk-json-example",
            tabindex = "0",
            code!(id = "lk-json-example", JSON_EXAMPLE)
        ),
        button!(
            r#type = "button",
            class = "lk-link",
            id = "lk-json-copy",
            "Kopieer het voorbeeld"
        ),
        ul!(
            class = "lk-json-rules",
            li!(code!("name"), ": de naam van het deck."),
            li!(
                code!("forms"),
                ": de namen van de vormen, zoals klein en hoofdletter. Laat je dit weg, dan heeft elke kaart één tekst."
            ),
            li!(
                code!("groups"),
                ": groepen met elk een ",
                code!("name"),
                " en hun ",
                code!("cards"),
                "."
            ),
            li!(code!("cards"), " helemaal onderaan: kaarten zonder groep."),
            li!(
                "Een kaart is één tekst (\"kat\") of een lijstje met een tekst per vorm, in de volgorde van de vormen ([\"kat\", \"de kat\"])."
            ),
        ),
        h3!("Laat een AI-assistent het deck schrijven"),
        p!(
            "Kopieer deze vraag en plak ze in een AI-assistent. Vul bovenaan aan wat je kind leert lezen, of voeg een foto van de woordenlijst toe. Alles over het formaat staat erin; plak de JSON die terugkomt bovenaan deze pagina."
        ),
        ai_prompt("lk-ai-prompt", AI_PROMPT),
    )
}

#[cfg(test)]
mod tests {
    use crate::service::assets::SCHRIJFLETTERS_FONT_PATH;

    /// The handwriting font is cached forever under a path carrying its
    /// version. Changing the font means a new path, and the stylesheet, the
    /// route and the service worker's precache must all move together.
    #[test]
    fn schrijfletters_font_path_is_the_same_everywhere() {
        let quoted = format!("\"{SCHRIJFLETTERS_FONT_PATH}\"");
        assert!(
            include_str!("leeskaarten.css").contains(&format!("url({quoted})")),
            "leeskaarten.css must load {SCHRIJFLETTERS_FONT_PATH}"
        );
        let service_worker = include_str!("../assets/service-worker.js");
        assert!(
            service_worker.matches(&quoted).count() >= 2,
            "the service worker must precache {SCHRIJFLETTERS_FONT_PATH} and treat it as a static asset"
        );
        assert!(
            SCHRIJFLETTERS_FONT_PATH.contains(char::is_numeric),
            "the path must carry the font version, so a new font busts the cache"
        );
    }
}
