// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

//! The app's one icon set: UI icons, exercise pictograms and the companion.
//!
//! Every symbol lives in `assets/icons.svg`, drawn for this app in one line
//! grammar (see the comment at the top of that file). [`page`] inlines the
//! whole sprite once per page, hidden, so markup anywhere on the page —
//! server-rendered here or built by a script — shows an icon with
//! `<svg class="icon"><use href="#i-trash"></use></svg>`. Inline rather than
//! a separate file: no extra request, no CSP source, nothing to precache,
//! and printed sheets get the icons too.
//!
//! [`Icon`] is the registry: one constant per symbol, one meaning per
//! constant. Scripts use the same ids through `icon()` in `homework.js`. A
//! test below checks that every id used in Rust or JavaScript exists in the
//! sprite. Emoji are not icons: see `guidelines/design.md#iconography`.
//!
//! [`page`]: crate::service::layout::page

use rama::http::protocols::html::{IntoHtml, PreEscaped};

/// The sprite, inlined once at the top of every page's body.
const SPRITE: &str = include_str!("assets/icons.svg");

/// One symbol of the sprite, named by its id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Icon(&'static str);

impl Icon {
    // ---- UI icons: one meaning each ----
    /// The home page.
    pub const HOME: Self = Self("i-home");
    /// Light theme (shown while the light theme is on).
    pub const SUN: Self = Self("i-sun");
    /// Dark theme (shown while the dark theme is on).
    pub const MOON: Self = Self("i-moon");
    /// Print a worksheet.
    pub const PRINTER: Self = Self("i-printer");
    /// Practise again (recent mistakes, the same round).
    pub const REPEAT: Self = Self("i-repeat");
    /// Delete.
    pub const TRASH: Self = Self("i-trash");
    /// Edit.
    pub const PENCIL: Self = Self("i-pencil");
    /// Share by link.
    pub const LINK: Self = Self("i-link");
    /// Export to a file.
    pub const DOWNLOAD: Self = Self("i-download");
    /// Import from a file.
    pub const UPLOAD: Self = Self("i-upload");
    /// Search.
    pub const SEARCH: Self = Self("i-search");
    /// Add one more; step a value up.
    pub const PLUS: Self = Self("i-plus");
    /// Step a value down.
    pub const MINUS: Self = Self("i-minus");
    /// Close; a part that was missed.
    pub const X: Self = Self("i-x");
    /// Done; a part that was found.
    pub const CHECK: Self = Self("i-check");
    /// Previous.
    pub const CHEVRON_LEFT: Self = Self("i-chevron-left");
    /// Next.
    pub const CHEVRON_RIGHT: Self = Self("i-chevron-right");
    /// Show more.
    pub const CHEVRON_DOWN: Self = Self("i-chevron-down");
    /// Time taken.
    pub const TIMER: Self = Self("i-timer");
    /// A time limit.
    pub const HOURGLASS: Self = Self("i-hourglass");
    /// Play a recorded sound.
    pub const VOLUME: Self = Self("i-volume");
    /// Record a sound.
    pub const MIC: Self = Self("i-mic");
    /// Copy: to the clipboard, or a duplicate of a deck.
    pub const COPY: Self = Self("i-copy");
    /// No connection.
    pub const OFFLINE: Self = Self("i-offline");
    /// Drag handle.
    pub const GRIP: Self = Self("i-grip");
    /// More actions.
    pub const MORE: Self = Self("i-more");
    /// Another way to say the same thing.
    pub const SWAP: Self = Self("i-swap");
    /// Clear what was typed.
    pub const ERASER: Self = Self("i-eraser");

    // ---- exercise pictograms: the material in miniature ----
    pub const EX_MATHBOX: Self = Self("ex-mathbox");
    pub const EX_ADVANCED_MATHBOX: Self = Self("ex-advanced-mathbox");
    pub const EX_MULTIPLICATIONS: Self = Self("ex-multiplications");
    pub const EX_THERMOMETER: Self = Self("ex-thermometer");
    pub const EX_TIME_SENSE: Self = Self("ex-time-sense");
    pub const EX_CLOCK: Self = Self("ex-clock");
    pub const EX_DIGITAL_CLOCK: Self = Self("ex-digital-clock");
    pub const EX_FRACTION_SENSE: Self = Self("ex-fraction-sense");
    pub const EX_FRACTIONS: Self = Self("ex-fractions");
    pub const EX_PERCENTAGES: Self = Self("ex-percentages");
    pub const EX_WRITTEN_ARITHMETIC: Self = Self("ex-written-arithmetic");
    pub const EX_DECIMALS: Self = Self("ex-decimals");
    pub const EX_FLASHCARDS: Self = Self("ex-flashcards");
    pub const EX_WOORDENBOEK: Self = Self("ex-woordenboek");
    pub const EX_LEESKAARTEN: Self = Self("ex-leeskaarten");

    /// The symbol id, as used in `<use href="#…">` and `data-icon`.
    pub const fn id(self) -> &'static str {
        self.0
    }
}

/// The hidden sprite, rendered once per page by `layout::page`.
pub fn sprite() -> impl IntoHtml {
    PreEscaped(SPRITE)
}

/// A decorative icon: hidden from assistive tech, so the text or the
/// `aria-label` beside it carries the meaning.
pub fn icon(icon: Icon) -> impl IntoHtml {
    PreEscaped(format!(
        r##"<svg class="icon" aria-hidden="true" focusable="false"><use href="#{}"></use></svg>"##,
        icon.id()
    ))
}

/// An exercise pictogram at card size. `.icon-picto` draws a thinner
/// line, so the stroke on screen stays as heavy as on a small icon.
pub fn picto(icon: Icon) -> impl IntoHtml {
    PreEscaped(format!(
        r##"<svg class="icon icon-picto" aria-hidden="true" focusable="false"><use href="#{}"></use></svg>"##,
        icon.id()
    ))
}

/// A favicon drawn from one symbol, as a `data:` URI. The page's CSP
/// already allows `data:` images. The stroke follows the light and dark
/// accent of `theme.css`, so the tab icon reads on either browser theme.
pub fn favicon_data_uri(icon: Icon) -> String {
    let (view_box, body) = symbol(icon.id()).unwrap_or(("0 0 24 24", ""));
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='{view_box}' fill='none' \
         stroke='#1d4ed8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>\
         <style>@media (prefers-color-scheme: dark) {{ svg {{ stroke: #93c5fd }} }}</style>\
         {body}</svg>"
    );
    let mut uri = String::from("data:image/svg+xml,");
    for c in svg.chars() {
        match c {
            '#' => uri.push_str("%23"),
            '<' => uri.push_str("%3C"),
            '>' => uri.push_str("%3E"),
            '"' => uri.push_str("%22"),
            '\n' => {}
            c => uri.push(c),
        }
    }
    uri
}

/// The `viewBox` and inner markup of one `<symbol>` in the sprite.
pub(super) fn symbol(id: &str) -> Option<(&'static str, &'static str)> {
    let open = format!(r#"<symbol id="{id}" viewBox=""#);
    let start = SPRITE.find(&open)? + open.len();
    let rest = &SPRITE[start..];
    let view_box_end = rest.find('"')?;
    let view_box = &rest[..view_box_end];
    let body_start = rest.find('>')? + 1;
    let body_end = rest.find("</symbol>")?;
    Some((view_box, rest[body_start..body_end].trim()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn sprite_ids() -> Vec<&'static str> {
        SPRITE
            .match_indices(r#"<symbol id=""#)
            .map(|(i, m)| {
                let rest = &SPRITE[i + m.len()..];
                &rest[..rest.find('"').unwrap()]
            })
            .collect()
    }

    #[test]
    fn every_registered_icon_is_in_the_sprite() {
        let registered = [
            Icon::HOME,
            Icon::SUN,
            Icon::MOON,
            Icon::PRINTER,
            Icon::REPEAT,
            Icon::TRASH,
            Icon::PENCIL,
            Icon::LINK,
            Icon::DOWNLOAD,
            Icon::UPLOAD,
            Icon::SEARCH,
            Icon::PLUS,
            Icon::MINUS,
            Icon::X,
            Icon::CHECK,
            Icon::CHEVRON_LEFT,
            Icon::CHEVRON_RIGHT,
            Icon::CHEVRON_DOWN,
            Icon::TIMER,
            Icon::HOURGLASS,
            Icon::VOLUME,
            Icon::MIC,
            Icon::COPY,
            Icon::OFFLINE,
            Icon::GRIP,
            Icon::MORE,
            Icon::SWAP,
            Icon::ERASER,
            Icon::EX_MATHBOX,
            Icon::EX_ADVANCED_MATHBOX,
            Icon::EX_MULTIPLICATIONS,
            Icon::EX_THERMOMETER,
            Icon::EX_CLOCK,
            Icon::EX_DIGITAL_CLOCK,
            Icon::EX_FRACTION_SENSE,
            Icon::EX_FRACTIONS,
            Icon::EX_PERCENTAGES,
            Icon::EX_WRITTEN_ARITHMETIC,
            Icon::EX_DECIMALS,
            Icon::EX_FLASHCARDS,
            Icon::EX_WOORDENBOEK,
            Icon::EX_LEESKAARTEN,
        ];
        let ids = sprite_ids();
        for icon in registered {
            assert!(
                ids.contains(&icon.id()),
                "{} missing from icons.svg",
                icon.id()
            );
            assert!(symbol(icon.id()).is_some(), "{} does not parse", icon.id());
        }
    }

    #[test]
    fn sprite_ids_are_unique() {
        let mut ids = sprite_ids();
        let n = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), n, "duplicate symbol id in icons.svg");
    }

    /// Scripts name icons by id (`icon("i-trash")`, `iconNode("i-mic")`);
    /// a typo there would render an empty box, so check every literal.
    #[test]
    fn every_icon_a_script_names_is_in_the_sprite() {
        let ids = sprite_ids();
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/src/service");
        let mut stack = vec![std::path::PathBuf::from(root)];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                if path.extension().is_none_or(|e| e != "js") {
                    continue;
                }
                let src = std::fs::read_to_string(&path).unwrap();
                for (call, quote) in [("icon(\"", '"'), ("iconNode(\"", '"')] {
                    for (i, m) in src.match_indices(call) {
                        let rest = &src[i + m.len()..];
                        let name = &rest[..rest.find(quote).unwrap()];
                        assert!(
                            ids.contains(&name),
                            "{} names icon {name:?}, which is not in icons.svg",
                            path.display()
                        );
                    }
                }
            }
        }
    }

    /// Emoji are not icons (guidelines/design.md#iconography). This keeps
    /// them out of everything the app serves: markup, scripts, styles and
    /// data, comments included, so a copied snippet can't bring one back.
    /// Typographic signs stay allowed: arrows (← → ↔ ↗), maths (− × ÷),
    /// geometric shapes (● ■ ▸ ▾). Text people type is theirs and never
    /// passes through this source tree.
    #[test]
    fn no_emoji_in_the_interface() {
        fn is_emoji(c: char) -> bool {
            matches!(c as u32,
                0x1F000..=0x1FAFF // pictographs, emoticons, flags
                | 0x2300..=0x23FF // watches, alarm clocks, hourglasses
                | 0x2600..=0x27BF // misc symbols, dingbats: heavy plus, sparkles
                | 0x2B00..=0x2BFF // heavy arrows, stars
                | 0xFE0F          // emoji presentation selector
                | 0x20E3          // keycap, as in the emoji digit one
            )
        }
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
        let mut stack = vec![std::path::PathBuf::from(root)];
        let mut found = Vec::new();
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                let served = ["rs", "js", "css", "svg", "txt", "json", "webmanifest"];
                if path
                    .extension()
                    .is_none_or(|e| !served.iter().any(|s| e == *s))
                {
                    continue;
                }
                let Ok(src) = std::fs::read_to_string(&path) else {
                    continue;
                };
                for (n, line) in src.lines().enumerate() {
                    if let Some(c) = line.chars().find(|&c| is_emoji(c)) {
                        found.push(format!("{}:{}: {c:?}", path.display(), n + 1));
                    }
                }
            }
        }
        assert!(found.is_empty(), "emoji found:\n{}", found.join("\n"));
    }

    #[test]
    fn favicon_is_an_escaped_data_uri() {
        let uri = favicon_data_uri(Icon::EX_CLOCK);
        assert!(uri.starts_with("data:image/svg+xml,%3Csvg"));
        assert!(uri.contains("viewBox='0 0 24 24'"));
        assert!(uri.contains("circle"));
        assert!(!uri.contains('#') && !uri.contains('<') && !uri.contains('"'));
    }
}
