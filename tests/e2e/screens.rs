// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

//! The contract every screen a page's script swaps in must keep, checked
//! for all of them from one table. A new screen gets a row here.
//!
//! - It has an address of its own (`#…`), so Back returns to the page's
//!   main screen instead of leaving the page.
//! - The breadcrumb names it, and the page crumb turns into a link back to
//!   the main screen; back there, the page crumb is plain text again.
//! - A screen that can be resumed comes back with Forward and opens from a
//!   link to its address. One that cannot (a practice round that was left)
//!   is not resumed.

use super::helpers::{click, text_of, wait_for_css, wait_for_text};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver};

const TIMEOUT: Duration = Duration::from_secs(10);
const CURRENT: &str = ".exercise-bar .breadcrumb li[aria-current='page']";

struct Screen {
    page: &'static str,
    /// The page crumb.
    page_label: &'static str,
    /// Matches only while the page's main screen shows.
    main: &'static str,
    /// Clicks that open the screen from the main screen.
    open: &'static [&'static str],
    /// Matches only while the screen shows.
    screen: &'static str,
    /// The start of its address.
    address: &'static str,
    /// Its crumb.
    label: &'static str,
    /// Forward and a link to its address bring it back.
    resumes: bool,
}

const SCREENS: &[Screen] = &[
    Screen {
        page: "/1/mathbox",
        page_label: "rekendoos",
        main: "#page-setup:not([hidden])",
        open: &["#form-setup button[type='submit']"],
        screen: "#page-exercises:not([hidden])",
        address: "#oefenen",
        label: "oefenen",
        resumes: false,
    },
    Screen {
        page: "/2/clock",
        page_label: "analoge klok",
        main: "#page-setup:not([hidden])",
        open: &["#freeplay-open"],
        screen: "#page-freeplay:not([hidden])",
        address: "#verkennen",
        label: "vrij verkennen",
        resumes: true,
    },
    Screen {
        page: "/extra/flashcards",
        page_label: "flitskaarten",
        main: "#deck-manager .deck-list",
        open: &["#fc-new-deck"],
        screen: "#deck-manager .deck-editor",
        address: "#new",
        label: "nieuw deck",
        resumes: true,
    },
    Screen {
        page: "/extra/flashcards",
        page_label: "flitskaarten",
        main: "#deck-manager .deck-list",
        open: &["#deck-manager button[data-action='edit'][data-deck-id='__example_french__']"],
        screen: "#deck-manager .deck-editor",
        address: "#edit-",
        label: "bewerken",
        resumes: true,
    },
    Screen {
        page: "/extra/flashcards",
        page_label: "flitskaarten",
        main: "#page-setup:not([hidden])",
        open: &[
            "#deck-manager .deck-select-btn[data-deck-id='__example_french__']",
            "#fc-start-review",
        ],
        screen: "#page-exercises:not([hidden])",
        address: "#kaarten",
        label: "kaarten",
        resumes: true,
    },
    Screen {
        page: "/extra/reading-cards",
        page_label: "leeskaarten",
        main: "#lk-home:not([hidden])",
        open: &["#lk-home button[data-action='edit']"],
        screen: "#lk-editor:not([hidden])",
        address: "#bewerk-",
        label: "bewerken",
        resumes: true,
    },
    Screen {
        page: "/extra/reading-cards",
        page_label: "leeskaarten",
        main: "#lk-home:not([hidden])",
        open: &[".lk-start"],
        screen: "#lk-play:not([hidden])",
        address: "#oefenen",
        label: "lezen",
        resumes: false,
    },
];

async fn hash(driver: &WebDriver) -> TestResult<String> {
    let value = driver.execute("return location.hash;", vec![]).await?;
    Ok(value.json().as_str().unwrap_or_default().to_owned())
}

async fn page_crumb_links(driver: &WebDriver) -> TestResult<usize> {
    Ok(driver
        .find_all(By::Css(".exercise-bar a.page-crumb"))
        .await?
        .len())
}

/// The page's main screen, with its crumb as plain text.
async fn expect_main(driver: &WebDriver, s: &Screen) -> TestResult<()> {
    wait_for_css(driver, s.main, TIMEOUT).await?;
    wait_for_text(driver, CURRENT, s.page_label, TIMEOUT).await?;
    assert_eq!(text_of(driver, CURRENT).await?, s.page_label, "{}", s.label);
    assert_eq!(
        page_crumb_links(driver).await?,
        0,
        "{}: no link to where you are",
        s.label
    );
    assert_eq!(
        hash(driver).await?,
        "",
        "{}: the main screen has no address",
        s.label
    );
    Ok(())
}

/// The screen, named in the breadcrumb, with the page crumb as a link back.
async fn expect_screen(driver: &WebDriver, s: &Screen) -> TestResult<()> {
    wait_for_css(driver, s.screen, TIMEOUT).await?;
    wait_for_text(driver, CURRENT, s.label, TIMEOUT).await?;
    let link = format!(".exercise-bar a.page-crumb[href='{}']", s.page);
    wait_for_css(driver, &link, TIMEOUT).await?;
    let address = hash(driver).await?;
    assert!(
        address.starts_with(s.address),
        "{}: expected an address starting with {}, got {address:?}",
        s.label,
        s.address
    );
    Ok(())
}

async fn open(driver: &WebDriver, s: &Screen) -> TestResult<()> {
    for selector in s.open {
        wait_for_css(driver, selector, TIMEOUT).await?;
        click(driver, selector).await?;
    }
    expect_screen(driver, s).await
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn every_swapped_in_screen_has_an_address_and_a_crumb() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    for s in SCREENS {
        driver.goto(app.url(s.page)).await?;
        expect_main(driver, s).await?;

        // Back returns to the main screen, not out of the page.
        open(driver, s).await?;
        let address = hash(driver).await?;
        driver.back().await?;
        expect_main(driver, s).await?;

        if s.resumes {
            driver.forward().await?;
            expect_screen(driver, s).await?;
            driver
                .goto(app.url(&format!("{}{address}", s.page)))
                .await?;
            driver.refresh().await?;
            expect_screen(driver, s).await?;
        } else {
            open(driver, s).await?;
        }

        // The page crumb leads back too.
        click(driver, ".exercise-bar a.page-crumb").await?;
        expect_main(driver, s).await?;
    }

    driver.clone().quit().await?;
    Ok(())
}
