// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use std::{convert::Infallible, sync::Arc};

use rama::{
    Layer as _, Service,
    error::extra::OpaqueError,
    http::{
        Body, HeaderName, HeaderValue, Request, Response,
        headers::{
            ContentSecurityPolicy, PermissionsPolicy, ReferrerPolicy, SourceList,
            StrictTransportSecurity, XContentTypeOptions, exotic::XClacksOverhead,
        },
        layer::{
            compression::CompressionLayer, error_handling::ErrorHandlerLayer,
            map_response_body::MapResponseBodyLayer, match_redirect::UriMatchRedirectLayer,
            required_header::AddRequiredResponseHeadersLayer, set_header::SetResponseHeaderLayer,
            trace::TraceLayer,
        },
        service::{
            redirect::RedirectHttpToHttps,
            web::{Router, response::Redirect},
        },
    },
    net::uri::UriMatchReplaceDomain,
};

mod assets;
pub mod csp;
mod exercises;
mod icons;
mod json_ld;
mod language_banner;
mod layout;
mod pages;
mod social;

fn apply_common_middleware(
    service: impl Service<Request, Output = Response, Error = Infallible>,
) -> impl Service<Request, Output = Response, Error = Infallible> + Clone {
    Arc::new(
        (
            MapResponseBodyLayer::new(Body::new),
            TraceLayer::new_for_http(),
            SetResponseHeaderLayer::<XClacksOverhead>::if_not_present_default_typed(),
            AddRequiredResponseHeadersLayer::default(),
            SetResponseHeaderLayer::overriding(
                HeaderName::from_static("x-sponsored-by"),
                HeaderValue::from_static("fly.io"),
            ),
            SetResponseHeaderLayer::if_not_present_typed(XContentTypeOptions::nosniff()),
            // Compress text/* responses (HTML, CSS, JS, SVG, JSON, XML)
            // for clients that advertise it. Fly's edge proxy may already
            // re-compress with Brotli; this layer guarantees we ship at
            // least gzip everywhere — meaningful on dev (no Fly in front)
            // and a no-op-or-better in prod. `DefaultPredicate` skips
            // already-compressed media (PNG/WebP/AVIF/WOFF2/etc.).
            CompressionLayer::new(),
            // No CorsLayer: this app is intentionally same-origin only. The
            // PWA manifest, icons, JS, and HTML are all loaded from this
            // origin; opening it up with `Access-Control-Allow-Origin: *`
            // would let arbitrary third-party origins embed and read our
            // assets in ways the privacy story doesn't promise.
        )
            .into_layer(service),
    )
}

/// HTTP-only service: redirects every request to the HTTPS equivalent and
/// strips a leading `www.` from the host.
pub async fn load_http_redirect_service()
-> Result<impl Service<Request, Output = Response, Error = Infallible> + Clone, OpaqueError> {
    let app =
        RedirectHttpToHttps::new().with_rewrite_uri_rule(UriMatchReplaceDomain::drop_prefix_www());
    Ok(apply_common_middleware(app))
}

// Paths are English, like the rest of the site; these two utilities first
// went out under Dutch ones. The old addresses stay as permanent redirects,
// so bookmarks, shared links and home-screen shortcuts keep working. The
// browser keeps the `#…` part, so `#zoek/koe` or `#bewerk-…` still lands.
async fn moved_woordenboek() -> Redirect {
    Redirect::permanent(exercises::woordenboek::INFO.path)
}

async fn moved_leeskaarten() -> Redirect {
    Redirect::permanent(exercises::leeskaarten::INFO.path)
}

async fn moved_leeskaarten_import() -> Redirect {
    Redirect::permanent(exercises::leeskaarten::IMPORT_PATH)
}

/// Full application service used on the HTTPS port (and on the plain-HTTP port
/// when TLS is disabled, e.g. in local development).
///
/// NOTE: every HTML PAGE route that should work offline must also appear in
/// the PRECACHE list in `src/service/assets/service-worker.js`. Crawler-only
/// routes (`/robots.txt`, `/sitemap.xml`, `/.well-known/security.txt`) are
/// not intercepted by the service worker and don't need to be precached.
/// Similarly, every exercise route must be registered in
/// `src/service/exercises/mod.rs::all_exercises()` to appear in the catalogue.
pub async fn load_https_app_service()
-> Result<impl Service<Request, Output = Response, Error = Infallible> + Clone, OpaqueError> {
    let mut app = Router::new()
        .with_get("/", pages::home::home)
        .with_get("/about", pages::about::about)
        .with_get("/privacy", pages::privacy::privacy)
        .with_get("/offline", pages::offline::offline)
        .with_get("/theme.css", assets::theme_css)
        .with_get("/homework.js", assets::homework_js)
        .with_get("/flashcards-data.js", assets::flashcards_data_js)
        .with_get("/flashcards-search.js", assets::flashcards_search_js)
        .with_get("/woordenboek-data.js", assets::woordenboek_data_js)
        .with_get("/leeskaarten-data.js", assets::leeskaarten_data_js)
        .with_get(
            assets::SCHRIJFLETTERS_FONT_PATH,
            assets::schrijfletters_woff2,
        )
        .with_get(
            "/woordenboek-woordenlijst.txt",
            assets::woordenboek_woordenlijst_txt,
        )
        .with_get("/service-worker.js", assets::service_worker_js)
        .with_get("/manifest.webmanifest", assets::manifest)
        .with_get("/favicon.svg", assets::favicon_svg)
        .with_get("/icon.svg", assets::icon_svg)
        .with_get("/apple-touch-icon.png", assets::apple_touch_icon_png)
        .with_get("/icon-192.png", assets::icon_192_png)
        .with_get("/icon-512.png", assets::icon_512_png)
        .with_get("/robots.txt", assets::robots_txt)
        .with_get("/sitemap.xml", assets::sitemap_xml)
        .with_get("/.well-known/security.txt", assets::security_txt)
        .with_get("/1/mathbox", exercises::mathbox::handler)
        .with_get("/1/multiplications", exercises::multiplications::handler)
        .with_get("/1/thermometer", exercises::thermometer::handler)
        .with_get("/1/time-sense", exercises::time_sense::handler)
        .with_get("/2/clock", exercises::clock::handler)
        .with_get("/2/digital-clock", exercises::digital_clock::handler)
        .with_get("/2/fraction-sense", exercises::fraction_sense::handler)
        .with_get("/2/fractions", exercises::fractions::handler)
        .with_get("/2/percentages", exercises::percentages::handler)
        .with_get(
            "/3/written-arithmetic",
            exercises::written_arithmetic::handler,
        )
        .with_get("/3/decimals", exercises::decimals::handler)
        .with_get("/3/advanced-mathbox", exercises::advanced_mathbox::handler)
        .with_get("/extra/flashcards", exercises::flashcards::handler)
        .with_get(
            "/extra/flashcards/import",
            pages::flashcards_import::handler,
        )
        .with_get("/extra/dictionary", exercises::woordenboek::handler)
        .with_get("/extra/reading-cards", exercises::leeskaarten::handler)
        .with_get(
            exercises::leeskaarten::IMPORT_PATH,
            exercises::leeskaarten::import_handler,
        )
        .with_get("/extra/woordenboek", moved_woordenboek)
        .with_get("/extra/leeskaarten", moved_leeskaarten)
        .with_get("/extra/leeskaarten/import", moved_leeskaarten_import)
        .with_not_found(pages::offline::not_found);

    for card in social::cards() {
        app = app.with_get(&card.path, move || card.response());
    }

    let middlewares = (
        // `with_preload(true)` opts the domain in for HSTS preload-list
        // submission at https://hstspreload.org/. One-way commitment: once
        // the domain ships in the preload list every `*.elementary.training`
        // (current AND future) must serve HTTPS. We own only the apex +
        // `www`, both already HTTPS-only, so this is safe.
        SetResponseHeaderLayer::if_not_present_typed(
            StrictTransportSecurity::including_subdomains_for_max_seconds(31536000)
                .with_preload(true),
        ),
        // CSP fallback: applied only to responses that didn't set their
        // own header. HTML pages all route through `layout::page()`, which
        // attaches a per-response CSP that whitelists exactly the inline
        // hashes that page emits — see `service::csp`. Static-asset routes
        // (`/theme.css`, icons, `/robots.txt` etc.) don't go through
        // `page()`; for them the deny-all baseline below is correct,
        // since none of them load other resources.
        SetResponseHeaderLayer::if_not_present_typed(
            ContentSecurityPolicy::empty()
                .with_default_src(SourceList::none())
                .with_frame_ancestors(SourceList::none()),
        ),
        // Don't leak the full URL to third parties on outbound link clicks;
        // only send the origin when crossing origins, and nothing when
        // downgrading to HTTP.
        SetResponseHeaderLayer::if_not_present_typed(
            ReferrerPolicy::STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
        ),
        // Disable powerful features we never use, in this document and any
        // iframe it embeds. Both `interest-cohort` (FLoC) and the newer
        // `browsing-topics` (Topics API) are denied — FLoC is deprecated
        // but worth denying for older browsers; Topics is its successor.
        SetResponseHeaderLayer::if_not_present_typed(
            PermissionsPolicy::empty()
                .with_deny_camera()
                .with_deny_microphone()
                .with_deny_geolocation()
                .with_deny_payment()
                .with_deny_usb()
                .with_deny_interest_cohort()
                .with_deny_browsing_topics(),
        ),
        UriMatchRedirectLayer::permanent(UriMatchReplaceDomain::drop_prefix_www()),
        // Collapse `Router`'s `RouterError` (e.g. `MethodNotAllowed` with
        // its `Allow` header from rama's 405-fix) into a plain `Response`
        // so the outer middleware stack and `apply_common_middleware` see
        // `Error = Infallible`. Innermost middleware (closest to the
        // Router) so the conversion happens before any header-setting
        // layer above it.
        ErrorHandlerLayer::new(),
    );

    Ok(apply_common_middleware(middlewares.into_layer(app)))
}
