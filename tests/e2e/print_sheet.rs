// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.
//
// The "afdrukken" worksheet: built from the setup form, made of boxes to
// write in (no inputs, no item numbers, no answer key), and reachable with
// Back and Forward like the other screens.

use super::helpers::{
    click, inject_deck_json, set_checkbox, set_input_value, wait_for_css, wait_for_css_count,
    wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver};

const TIMEOUT: Duration = Duration::from_secs(10);

async fn count(driver: &WebDriver, selector: &str) -> TestResult<usize> {
    Ok(driver.find_all(By::Css(selector)).await?.len())
}

async fn hash(driver: &WebDriver) -> TestResult<String> {
    let value = driver.execute("return location.hash;", vec![]).await?;
    Ok(value.json().as_str().unwrap_or_default().to_owned())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_shows_the_configured_exercises_as_boxes_to_write_in() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/mathbox")).await?;
    wait_for_css(driver, "#button-print:not([hidden])", TIMEOUT).await?;
    set_input_value(driver, "#num-exercises", "6").await?;
    set_checkbox(driver, "input[name='practice'][value='splitsen']", false).await?;
    click(driver, "#button-print").await?;

    wait_for_css_count(driver, "#print-sheet .print-item", 6, TIMEOUT).await?;
    assert_eq!(count(driver, "#print-sheet .print-item").await?, 6);
    assert_eq!(count(driver, "#print-sheet .print-blank").await?, 6);
    assert_eq!(hash(driver).await?, "#afdrukken");
    assert_eq!(
        count(driver, "#print-sheet input, #print-sheet button").await?,
        0,
        "a worksheet holds nothing to type in or tap"
    );
    assert_eq!(count(driver, "#print-sheet .print-num").await?, 0);
    assert_eq!(count(driver, "#print-sheet .print-answers").await?, 0);
    wait_for_text(driver, "#print-sheet .print-total", "6", TIMEOUT).await?;
    // The title reads as the exercise's name alone; its pictogram is
    // drawn, never spelled out as the sprite id.
    let title = driver
        .execute(
            "const t = document.querySelector('#print-sheet .print-title'); \
             return [t.textContent.trim(), t.querySelector('use')?.getAttribute('href')];",
            vec![],
        )
        .await?;
    assert_eq!(
        title.json(),
        &serde_json::json!(["rekendoos", "#ex-mathbox"])
    );
    assert_eq!(
        count(driver, "#print-sheet .print-page").await?,
        count(driver, "#print-sheet .print-page > .print-footer").await?,
        "every page carries the footer"
    );
    wait_for_text(
        driver,
        "#print-sheet .print-footer",
        "elementary.training",
        TIMEOUT,
    )
    .await?;
    wait_for_text(
        driver,
        "#print-sheet .print-footer",
        "plabayo.tech",
        TIMEOUT,
    )
    .await?;

    // Another set keeps the settings.
    click(driver, "#print-reshuffle").await?;
    wait_for_css_count(driver, "#print-sheet .print-item", 6, TIMEOUT).await?;
    assert_eq!(count(driver, "#print-sheet .print-item").await?, 6);

    // Back returns to the setup screen, Forward to the same sheet.
    driver.back().await?;
    wait_for_css(driver, "#page-setup:not([hidden])", TIMEOUT).await?;
    assert_eq!(hash(driver).await?, "");
    driver.forward().await?;
    wait_for_css(driver, "#page-print:not([hidden]) .print-item", TIMEOUT).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_refuses_settings_that_make_no_exercises() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/mathbox")).await?;
    wait_for_css(driver, "#button-print:not([hidden])", TIMEOUT).await?;
    for kind in ["som", "verschil", "splitsen"] {
        set_checkbox(
            driver,
            &format!("input[name='practice'][value='{kind}']"),
            false,
        )
        .await?;
    }
    click(driver, "#button-print").await?;

    wait_for_text(driver, "#config-error", "Kies minstens één soort", TIMEOUT).await?;
    wait_for_css(driver, "#page-setup:not([hidden])", TIMEOUT).await?;
    assert_eq!(hash(driver).await?, "");

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_writes_a_flashcard_fill_in_grid_once() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/extra/flashcards")).await?;
    inject_deck_json(
        driver,
        r#"{id:'seasons',name:'Seizoenen',mode:'one-sided',cards:[{front:'lente'},{front:'zomer'},{front:'herfst'},{front:'winter'}],createdAt:1}"#,
    )
    .await?;
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item[data-deck-id='seasons']", TIMEOUT).await?;
    click(
        driver,
        ".deck-item[data-deck-id='seasons'] .deck-select-btn",
    )
    .await?;
    click(driver, "#button-print").await?;

    wait_for_css(driver, "#print-sheet .print-item", TIMEOUT).await?;
    wait_for_text(driver, "#print-sheet .print-title", "Seizoenen", TIMEOUT).await?;
    assert_eq!(
        count(driver, "#print-sheet .print-item").await?,
        1,
        "the whole grid is one exercise on paper"
    );
    assert_eq!(count(driver, "#print-sheet .print-write-line").await?, 4);

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_flashcards_as_cards_to_cut_out() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/extra/flashcards")).await?;
    inject_deck_json(
        driver,
        r#"{id:'fr',name:'Frans',mode:'two-sided',cards:[{front:'huis',back:'maison'},{front:'kat',back:'chat'},{front:'hond',back:'chien'},{front:'boom',back:'arbre'}],createdAt:1}"#,
    )
    .await?;
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item[data-deck-id='fr']", TIMEOUT).await?;
    click(driver, ".deck-item[data-deck-id='fr'] .deck-select-btn").await?;
    click(driver, "#button-print").await?;

    // A test is the default: one ruled row per card.
    wait_for_css_count(driver, "#print-sheet .fc-print-row", 4, TIMEOUT).await?;
    click(driver, ".print-mode input[value='cards']").await?;
    wait_for_css(
        driver,
        "#print-sheet .fc-card-grid[data-side='back']",
        TIMEOUT,
    )
    .await?;
    assert_eq!(count(driver, "#print-sheet .print-page").await?, 2);
    assert!(
        driver
            .find(By::Css("#print-reshuffle"))
            .await?
            .attr("hidden")
            .await?
            .is_some(),
        "every card prints once, so there is nothing to reshuffle"
    );

    // Backs are mirrored per row: flipped on the long edge, each lands
    // behind its own front.
    let faces = |side: &str| {
        format!(
            "return [...document.querySelectorAll(\"#print-sheet .fc-card-grid[data-side='{side}'] .fc-print-card\")].slice(0, 6).map(c => c.textContent.trim()).join('|');"
        )
    };
    let front = driver.execute(faces("front"), vec![]).await?;
    let back = driver.execute(faces("back"), vec![]).await?;
    assert_eq!(front.json().as_str(), Some("huis|kat|hond|boom||"));
    assert_eq!(back.json().as_str(), Some("chien|chat|maison|||arbre"));

    // The choice is remembered for next time.
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item[data-deck-id='fr']", TIMEOUT).await?;
    click(driver, ".deck-item[data-deck-id='fr'] .deck-select-btn").await?;
    click(driver, "#button-print").await?;
    wait_for_css(driver, "#print-sheet .fc-card-grid", TIMEOUT).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_flashcard_test_from_several_decks() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    // 40 two-way cards: the chance they all show the same side is 2⁻³⁹.
    driver.goto(app.url("/extra/flashcards")).await?;
    driver
        .execute(
            r#"
        const words = Array.from({ length: 40 }, (_, i) => ({ front: `nl${i}`, back: `fr${i}` }));
        localStorage.setItem('homework_flashcard_decks', JSON.stringify([
            {id:'fr',name:'Frans',mode:'two-sided',bidirectional:true,cards:words,createdAt:1},
            {id:'flags',name:'Vlaggen',mode:'two-sided',cards:[
                {front:'België',back:'zwart',parts:['zwart','geel','rood']},
                {front:'Kompas',back:'De naald van het kompas wijst altijd naar het magnetische noorden.'}],createdAt:2}
        ]));
    "#,
            vec![],
        )
        .await?;
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item[data-deck-id='fr']", TIMEOUT).await?;
    click(driver, ".deck-item[data-deck-id='fr'] .deck-select-btn").await?;
    click(driver, "#fc-toggle-multiple").await?;
    click(driver, "input[data-deck-id='flags']").await?;
    wait_for_text(driver, ".fc-selection-count", "2 decks", TIMEOUT).await?;
    click(driver, "#button-print").await?;

    wait_for_css_count(driver, "#print-sheet .fc-print-row", 42, TIMEOUT).await?;
    wait_for_text(
        driver,
        "#print-sheet .print-title",
        "Frans + Vlaggen",
        TIMEOUT,
    )
    .await?;
    // The title names the decks; the rows only hold the questions.
    let fronts = driver
        .execute(
            "return [...document.querySelectorAll('#print-sheet .fc-print-front')].map(e => e.textContent.trim());",
            vec![],
        )
        .await?;
    let fronts: Vec<String> = serde_json::from_value(fronts.json().clone())?;
    assert!(
        fronts
            .iter()
            .all(|f| !f.contains("Frans") && !f.contains("Vlaggen")),
        "no deck name next to a question: {fronts:?}"
    );
    // A two-way deck asks from both sides.
    assert!(fronts.iter().any(|f| f.starts_with("nl")), "{fronts:?}");
    assert!(fronts.iter().any(|f| f.starts_with("fr")), "{fronts:?}");

    assert_eq!(count(driver, ".print-head .fc-face-key").await?, 1);
    let marks = driver
        .execute(
            r#"return [...document.querySelectorAll('.fc-print-front')].every(prompt => {
            const row = prompt.closest('.fc-print-row');
            const corner = row.querySelector('.fc-back-corner');
            const back = prompt.textContent.trim().startsWith('fr');
            return row.dataset.face === (back ? 'back' : 'front')
                && (back ? corner?.getBoundingClientRect().width > 0 && getComputedStyle(corner).position === 'absolute' : !corner);
        });"#,
            vec![],
        )
        .await?;
    assert_eq!(marks.json().as_bool(), Some(true));

    // Several answers take the whole width, one line each, side by side.
    let wide = driver
        .execute(
            "const row = document.querySelector('#print-sheet .fc-print-row:has(.fc-print-hint)');
             const lines = [...row.querySelectorAll('.print-write-line')].map(l => l.getBoundingClientRect().top);
             return [row.closest('.print-item').offsetWidth === row.closest('.print-items').clientWidth, lines.length, new Set(lines).size];",
            vec![],
        )
        .await?;
    assert_eq!(wide.json(), &serde_json::json!([true, 3, 1]));

    let sentence = driver
        .execute(
            "const row = document.querySelector('#print-sheet .fc-print-row:has(.is-long)');
             const lines = [...row.querySelectorAll('.print-write-line')];
             return [row.closest('.print-item').offsetWidth === row.closest('.print-items').clientWidth,
                     lines.length, lines[1].offsetTop > lines[0].offsetTop];",
            vec![],
        )
        .await?;
    assert_eq!(sentence.json(), &serde_json::json!([true, 2, true]));

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn print_sheet_continues_a_long_list_on_the_next_pages() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/extra/flashcards")).await?;
    driver
        .execute(
            "localStorage.setItem('homework_flashcard_decks', JSON.stringify([{id:'long',name:'Lang',mode:'one-sided',
                cards: Array.from({ length: 100 }, (_, i) => ({ front: `een lange zin om te onthouden, nummer ${i + 1}` })),
                createdAt: 1}]));",
            vec![],
        )
        .await?;
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item[data-deck-id='long']", TIMEOUT).await?;
    click(driver, ".deck-item[data-deck-id='long'] .deck-select-btn").await?;
    click(driver, "#button-print").await?;
    wait_for_css(driver, "#print-sheet .print-fill-list", TIMEOUT).await?;

    // Nothing hangs past the bottom of its page, and all 100 rows are there.
    let report = driver
        .execute(
            "const pages = [...document.querySelectorAll('#print-sheet .print-page')];
             const clipped = pages.some(page => {
                 const limit = page.querySelector('.print-page-body').getBoundingClientRect().bottom + 1;
                 return [...page.querySelectorAll('.print-item')].some(item => item.getBoundingClientRect().bottom > limit);
             });
             const rows = document.querySelectorAll('#print-sheet .print-fill-list li').length;
             return `${pages.length > 1}|${clipped}|${rows}`;",
            vec![],
        )
        .await?;
    assert_eq!(report.json().as_str(), Some("true|false|100"));

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn print_sheet_getallenbegrip_leaves_room_for_handwriting() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url("/3/advanced-mathbox")).await?;
    wait_for_css(driver, "#button-print:not([hidden])", TIMEOUT).await?;
    for kind in [
        "digit",
        "value",
        "compose",
        "compare",
        "delen",
        "vermenigvuldigen",
    ] {
        set_checkbox(
            driver,
            &format!("input[name='practice'][value='{kind}']"),
            true,
        )
        .await?;
    }
    click(driver, "input[name='maximum'][value='1000000']").await?;
    click(driver, "#include-remainders").await?;
    click(driver, "#include-decimals").await?;
    click(driver, "input[name='decimal-places'][value='3']").await?;
    set_input_value(driver, "#num-exercises", "50").await?;
    click(driver, "#button-print").await?;
    wait_for_css_count(driver, ".number-paper", 50, TIMEOUT).await?;
    wait_for_text(driver, ".number-instructions", "kladblad", TIMEOUT).await?;
    assert_eq!(count(driver, ".number-instructions").await?, 1);
    wait_for_text(driver, ".print-total", "50", TIMEOUT).await?;
    assert_eq!(count(driver, ".number-group-sheet").await?, 8);
    assert_eq!(count(driver, ".number-paper .print-write-line").await?, 50);
    assert!(count(driver, ".number-sign").await? > 0);
    let headings = driver.execute(r#"
        return [...document.querySelectorAll(".number-direction")].every(heading =>
            !heading.textContent.includes("Bijvoorbeeld") && heading.querySelector("strong").textContent.length > 0);
    "#, vec![]).await?;
    assert_eq!(headings.json(), true);
    let divisions = driver.execute(r#"
        const rows = [...document.querySelectorAll(".number-paper")].filter(row => row.querySelector(".number-sum")?.textContent.includes("÷"));
        return rows.length > 0 && rows.every(row =>
            row.querySelector(".number-direction").textContent.includes("Is er een rest?") &&
            !row.querySelector(".number-sum").textContent.includes("rest") &&
            row.querySelectorAll(".print-write-line").length === 1);
    "#, vec![]).await?;
    assert_eq!(divisions.json(), true);
    let fits = driver.execute(r#"
        return [...document.querySelectorAll(".number-paper")].every(row => {
            const line = row.querySelector(".print-write-line");
            const bottom = row.closest(".print-page-body").getBoundingClientRect().bottom;
            return row.offsetHeight >= 50 && line.offsetHeight >= 35 && line.offsetWidth >= (row.querySelector(".number-sign") ? 50 : 300)
                && row.scrollWidth <= row.clientWidth + 1 && row.getBoundingClientRect().bottom <= bottom + 1;
        });
    "#, vec![]).await?;
    assert_eq!(fits.json(), true);
    // A long section needs its instruction again after each page break.
    driver.back().await?;
    wait_for_css(driver, "#page-setup:not([hidden])", TIMEOUT).await?;
    for kind in [
        "digit",
        "value",
        "compose",
        "compare",
        "delen",
        "vermenigvuldigen",
        "verschil",
    ] {
        set_checkbox(
            driver,
            &format!("input[name='practice'][value='{kind}']"),
            false,
        )
        .await?;
    }
    click(driver, "#button-print").await?;
    wait_for_css_count(driver, ".number-paper", 50, TIMEOUT).await?;
    let decimals = driver.execute(r#"
        return [...document.querySelectorAll(".number-sum")].filter(row => row.textContent.includes(",")).length;
    "#, vec![]).await?;
    assert_eq!(decimals.json(), 25);
    let continued = driver.execute(r#"
        const pages = [...document.querySelectorAll(".print-page")];
        return pages.length > 1 && pages.every(page => {
            const titles = [...page.querySelectorAll(".number-direction")].filter(el => el.offsetHeight > 0);
            return titles.length === 1 && titles[0].textContent === "Tel op.";
        });
    "#, vec![]).await?;
    assert_eq!(continued.json(), true);
    driver.clone().quit().await?;
    Ok(())
}
