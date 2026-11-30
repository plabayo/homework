// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, inject_deck_json, poll_until, set_input_value, wait_for_css, wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, check_a11y};

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn flashcards_search_offline_in_selected_decks() -> TestResult<()> {
    let mut app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let timeout = Duration::from_secs(10);
    driver.goto(app.url("/extra/flashcards")).await?;
    wait_for_css(driver, "#fc-search", timeout).await?;
    poll_until("service worker controls flashcards", timeout, || async {
        Ok(driver
            .execute("return !!navigator.serviceWorker.controller", vec![])
            .await?
            .json()
            == true)
    })
    .await?;
    inject_deck_json(
        driver,
        r#"{id:"verbs",name:"Werkwoorden",cards:[
        {front:"lopen",parts:["liep","gelopen"],hintReverse:"wandelen"},
        ...Array.from({length:50},(_,i)=>({front:"woord " + i,back:"antwoord " + i}))]}"#,
    )
    .await?;
    app.stop();
    driver.refresh().await?;
    wait_for_css(driver, "[data-deck-id='verbs'] .deck-select-btn", timeout).await?;
    click(driver, "[data-deck-id='verbs'] .deck-select-btn").await?;
    click(driver, "#fc-toggle-multiple").await?;
    click(driver, "input[data-deck-id='__example_french__']").await?;
    click(driver, "#fc-search").await?;
    let status = ".fc-search-dialog [role='status']";
    wait_for_text(driver, status, "48 van 63", timeout).await?;
    driver
        .find(By::Css("[data-scope] option[value='selected']"))
        .await?
        .click()
        .await?;
    wait_for_text(driver, status, "48 van 59", timeout).await?;
    click(driver, ".fc-search-dialog [data-more]").await?;
    wait_for_text(driver, status, "59 kaarten gevonden", timeout).await?;
    let search = ".fc-search-dialog input";
    set_input_value(driver, search, "wandlen gelopen").await?;
    wait_for_text(driver, status, "1 kaart gevonden", timeout).await?;
    wait_for_text(driver, ".fc-search-grid", "lopen", timeout).await?;
    driver
        .find(By::Css("[data-field] option[value='hint']"))
        .await?
        .click()
        .await?;
    wait_for_text(driver, status, "Geen kaarten", timeout).await?;
    set_input_value(driver, search, "wandlen").await?;
    wait_for_text(driver, status, "1 kaart gevonden", timeout).await?;
    check_a11y(driver).await?;

    // A front-only deck removes the hints filter and searches all its cards.
    driver
        .find(By::Css("[data-scope]"))
        .await?
        .send_keys("De seizoenen")
        .await?;
    set_input_value(driver, search, " ").await?;
    wait_for_text(driver, status, "4 kaarten gevonden", timeout).await?;
    assert!(
        !driver
            .find(By::Css("[data-field]"))
            .await?
            .is_displayed()
            .await?
    );
    let grid = "const grid = document.querySelector('.fc-search-grid'); return getComputedStyle(grid).gridTemplateColumns.split(' ').length";
    assert!(
        driver
            .execute(grid, vec![])
            .await?
            .json()
            .as_u64()
            .unwrap_or(0)
            >= 3
    );
    driver.set_window_rect(0, 0, 360, 820).await?;
    let dialog_fits = driver.execute("const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().width <= innerWidth;", vec![]).await?;
    assert_eq!(dialog_fits.json().as_bool(), Some(true));
    // A phone keyboard leaves little room: the search box shares a row with
    // "Sluiten", and the controls stay pinned while results scroll.
    let compact = r#"
        const dialog = document.querySelector('dialog[open]');
        const header = dialog.querySelector('header');
        const input = header.querySelector('input').getBoundingClientRect();
        const close = header.querySelector('[data-close]').getBoundingClientRect();
        dialog.scrollTop = dialog.scrollHeight;
        return header.offsetHeight <= 150 && Math.abs(input.top - close.top) < 4
            && header.getBoundingClientRect().top === dialog.getBoundingClientRect().top;
    "#;
    // The window resize lands asynchronously; wait for the narrow layout.
    poll_until("compact, pinned search controls", timeout, || async {
        Ok(driver.execute(compact, vec![]).await?.json() == true)
    })
    .await?;
    // Cards keep a readable width; a wider phone may fit a second column.
    let readable = "return [...document.querySelectorAll('.fc-search-grid > li')].every((li) => li.getBoundingClientRect().width >= 14 * parseFloat(getComputedStyle(document.documentElement).fontSize) - 1)";
    assert_eq!(
        driver.execute(readable, vec![]).await?.json().as_bool(),
        Some(true)
    );
    // The seasons deck is outside the practice selection. Drill into its
    // third card, then navigate the viewer using its breadcrumb and history.
    click(driver, ".fc-search-dialog li:nth-child(3) button").await?;
    wait_for_text(driver, ".fc-review-face-front", "herfst", timeout).await?;
    wait_for_text(driver, ".fc-review-counter", "3 / 4", timeout).await?;
    let card_crumb = ".fc-breadcrumb li:nth-child(3)[aria-current='page']";
    wait_for_text(driver, card_crumb, "kaart 3", timeout).await?;
    driver.refresh().await?;
    wait_for_text(driver, ".fc-review-face-front", "herfst", timeout).await?;
    wait_for_text(driver, card_crumb, "kaart 3", timeout).await?;
    click(driver, "#fc-review-next").await?;
    wait_for_text(driver, card_crumb, "kaart 4", timeout).await?;
    click(driver, "#fc-review-prev").await?;
    wait_for_text(driver, card_crumb, "kaart 3", timeout).await?;
    let deck_link = ".exercise-meta nav a[href^='#kaarten']";
    wait_for_text(
        driver,
        deck_link,
        "Kaarten bekijken · De seizoenen",
        timeout,
    )
    .await?;
    assert!(
        !driver
            .find(By::Css(".exercise-meta .button-reset"))
            .await?
            .is_displayed()
            .await?
    );
    click(driver, deck_link).await?;
    wait_for_text(
        driver,
        ".exercise-meta nav [aria-current='page']",
        "Kaarten bekijken · De seizoenen",
        timeout,
    )
    .await?;
    wait_for_css(driver, ".fc-review-viewer .fc-search-grid", timeout).await?;
    assert_eq!(
        driver
            .find_all(By::Css(".fc-review-viewer .fc-grid-card"))
            .await?
            .len(),
        4
    );
    click(driver, ".fc-review-viewer li:nth-child(2) button").await?;
    wait_for_text(driver, ".fc-review-face-front", "zomer", timeout).await?;
    driver.back().await?;
    wait_for_css(driver, ".fc-review-viewer .fc-search-grid", timeout).await?;
    driver.forward().await?;
    wait_for_text(driver, ".fc-review-face-front", "zomer", timeout).await?;
    click(driver, ".exercise-meta nav a[href='/extra/flashcards']").await?;
    wait_for_css(driver, "#page-setup:not([hidden])", timeout).await?;
    assert_eq!(
        driver
            .find_all(By::Css(".fc-deck-check input:checked"))
            .await?
            .len(),
        2
    );
    driver.clone().quit().await?;
    Ok(())
}
