// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use std::borrow::Cow;

use rama::http::Request;
use rama::http::headers::{
    AllowlistSource, HeaderMapExt, PermissionsPolicy, PermissionsPolicyDirective,
    PermissionsPolicyDirectiveName,
};
use rama::http::protocols::html::{IntoHtml, dialog, div, input, p, section};
use rama::http::service::web::response::IntoResponse;

use crate::service::exercises::{ExerciseInfo, PageKind, exercise_breadcrumb};
use crate::service::json_ld;
use crate::service::language_banner::lang_banner;
use crate::service::layout::{PageInlines, PageMeta, page};

pub const INFO: ExerciseInfo = ExerciseInfo {
    id: "leeskaarten",
    path: "/extra/leeskaarten",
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
        (exercise_breadcrumb(INFO), body()),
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
/// practice setup, the editor, the practice screen and the end screen, plus
/// the recording dialog.
fn body() -> impl IntoHtml {
    (
        section!(
            id = "leeskaarten",
            class = "lk",
            div!(id = "lk-home"),
            div!(id = "lk-editor", hidden? = true),
            div!(id = "lk-play", hidden? = true),
            div!(id = "lk-done", hidden? = true),
            p!(id = "lk-status", class = "lk-status", role = "status"),
            input!(
                r#type = "file",
                id = "lk-import-file",
                accept = ".zip,.json,application/zip,application/json",
                hidden? = true,
            ),
        ),
        dialog!(
            id = "lk-recorder",
            class = "lk-recorder",
            "aria-labelledby" = "lk-rec-title"
        ),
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
