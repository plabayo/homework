// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

//! Only catalogue data enters the SVG. Requests select a registered route,
//! never arbitrary text or dimensions. Each card owns one cached PNG.

mod artwork;

use rama::http::{
    Response, StatusCode,
    headers::{ContentType, HeaderMapExt},
    service::web::response::IntoResponse,
};
use resvg::{tiny_skia, usvg};
use std::sync::LazyLock;
use tokio::sync::OnceCell;

use super::{assets, exercises::all_exercises};
use crate::utils::info::ASSET_VERSION;

pub(super) struct Card {
    pub path: String,
    pub alt: String,
    svg: String,
    png: OnceCell<Vec<u8>>,
}

impl Card {
    fn new(name: &str, alt: String, svg: String) -> Self {
        Self {
            path: format!("/social/{name}.png"),
            alt,
            svg,
            png: OnceCell::new(),
        }
    }

    pub fn url(&self) -> String {
        format!(
            "{}{}?v={ASSET_VERSION}",
            assets::CANONICAL_ORIGIN,
            self.path
        )
    }

    pub async fn response(&'static self) -> Response {
        let png = self
            .png
            .get_or_try_init(|| async {
                tokio::task::spawn_blocking(|| render(&self.svg))
                    .await
                    .map_err(|e| e.to_string())?
            })
            .await;
        match png {
            Ok(bytes) => {
                let mut res = bytes.as_slice().into_response();
                res.headers_mut().typed_insert(ContentType::png());
                res.headers_mut().typed_insert(assets::cache_immutable());
                res
            }
            Err(error) => {
                rama::telemetry::tracing::error!(path = %self.path, %error, "could not render social image");
                StatusCode::INTERNAL_SERVER_ERROR.into_response()
            }
        }
    }
}

static HOME: LazyLock<Card> = LazyLock::new(|| artwork::home(false));
static GITHUB: LazyLock<Card> = LazyLock::new(|| artwork::home(true));
static EXERCISES: LazyLock<Vec<Card>> =
    LazyLock::new(|| all_exercises().iter().map(artwork::exercise).collect());

pub(super) fn cards() -> impl Iterator<Item = &'static Card> {
    [&*HOME, &*GITHUB].into_iter().chain(EXERCISES.iter())
}

pub(super) fn for_page(path: &str) -> &'static Card {
    let path = path.split_once('?').map_or(path, |(page, _)| page);
    let path = path.strip_suffix("/import").unwrap_or(path);
    all_exercises()
        .iter()
        .position(|info| info.path == path)
        .map_or(&HOME, |index| &EXERCISES[index])
}

// Use the same two faces on developer machines and in the minimal Fly image.
struct Fonts;

impl usvg::FontResolver for Fonts {
    fn select_font(&self, font: &usvg::Font) -> Option<usvg::FontKey> {
        Some(usvg::FontKey(u64::from(font.weight() >= 600)))
    }

    fn select_fallback(
        &self,
        _: char,
        _: &usvg::Font,
        _: &[usvg::FontKey],
    ) -> Option<usvg::FontKey> {
        None
    }

    fn load(&self, key: usvg::FontKey) -> Option<usvg::FontData> {
        let bytes: &'static [u8] = match key.0 {
            0 => include_bytes!("LiberationSans-Regular.ttf"),
            1 => include_bytes!("LiberationSans-Bold.ttf"),
            _ => return None,
        };
        Some(usvg::FontData::new(bytes, 0))
    }
}

fn render(svg: &str) -> Result<Vec<u8>, String> {
    let resolvers = usvg::Resolvers {
        font: &Fonts,
        ..Default::default()
    };
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default(), &resolvers)
        .map_err(|e| e.to_string())?;
    let size = tree.size().to_int_size();
    let mut image =
        tiny_skia::Pixmap::new(size.width(), size.height()).ok_or("invalid card size")?;
    resvg::render(&tree, tiny_skia::Transform::default(), &mut image.as_mut());
    image.encode_png().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogue_and_import_links_get_the_right_card() {
        for info in all_exercises() {
            let card = for_page(info.path);
            assert_eq!(card.path, format!("/social/{}.png", info.id));
            assert!(!card.alt.is_empty());
        }
        assert_eq!(
            for_page("/extra/reading-cards/import").path,
            "/social/leeskaarten.png"
        );
        assert_eq!(
            for_page("/extra/flashcards?import=example").url(),
            for_page("/extra/flashcards").url()
        );
        assert_eq!(for_page("/about").url(), HOME.url());
    }

    #[test]
    fn github_export_and_new_exercise_fallback_render() -> Result<(), String> {
        let png = render(&GITHUB.svg)?;
        assert_eq!(&png[16..20], &1280u32.to_be_bytes());
        assert_eq!(&png[20..24], &640u32.to_be_bytes());
        let mut info = all_exercises()[0];
        info.id = "new-exercise";
        info.label = "toen & nu";
        info.preview = &[("Wat komt eerst?", "1 < 2")];
        let card = artwork::exercise(&info);
        assert!(card.alt.contains("1 < 2"));
        render(&card.svg)?;
        Ok(())
    }
}
