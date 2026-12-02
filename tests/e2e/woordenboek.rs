// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{click, poll_until, set_input_value, text_of, wait_for_css, wait_for_text};
use super::{BrowserHarness, Duration, TestApp, TestResult, check_a11y};

const TIMEOUT: Duration = Duration::from_secs(10);

/// Fresh cache records for "koe", in the shape the page stores parsed
/// lookups. With these in place the page never reaches woorden.org or
/// Wiktionary, so the test is independent of the network.
const SEED_KOE: &str = r#"
const now = Date.now();
const record = (key, value) => ({ key, value, fetchedAt: now, usedAt: now, size: 100 });
const records = [
    record("wo-w:koe", { term: "koe", article: "de", plural: "koeien", pos: null,
        meanings: ["groot dier dat melk geeft"], synonyms: ["rund"], antonyms: [] }),
    record("wo-s:koe", [
        { text: "de koe bij de horens vatten", meaning: "met de lastige zaak beginnen" },
        { text: "een heilige koe", meaning: "iets waar je niet aan mag komen" },
    ]),
    record("wk-p:koe", [
        { term: "koe", article: "de", plural: "koeien", pos: "noun", meanings: ["wijfje van het huisrund"] },
        { term: "koek", article: "de", plural: "koeken", pos: "noun", meanings: ["plat, zoet gebak"] },
    ]),
    record("wk-w:koe", { term: "koe", article: "de", plural: "koeien", pos: "noun",
        meanings: ["wijfje van het huisrund"], synonyms: [], antonyms: [] }),
];
const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("woordenboek", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("lookups", { keyPath: "key" }).createIndex("usedAt", "usedAt");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});
await new Promise((resolve, reject) => {
    const tx = db.transaction("lookups", "readwrite");
    for (const r of records) tx.objectStore("lookups").put(r);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
});
db.close();
return true;
"#;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn woordenboek_search_word_page_and_back() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/extra/dictionary")).await?;
    wait_for_css(driver, "#wb-query", TIMEOUT).await?;
    wait_for_text(driver, "#wb-status", "Typ een woord", TIMEOUT).await?;
    check_a11y(driver).await?;

    driver.execute(SEED_KOE, vec![]).await?;
    // The old Dutch address still works: a permanent redirect, and the
    // browser keeps the search in the `#…` part.
    driver.goto(app.url("/extra/woordenboek#zoek/koe")).await?;
    driver.refresh().await?;
    let address = driver
        .execute("return location.pathname + location.hash", vec![])
        .await?;
    assert_eq!(address.json(), "/extra/dictionary#zoek/koe");

    // The word first, then a saying with the whole word, then other words.
    wait_for_text(driver, "#wb-status", "resultaten", TIMEOUT).await?;
    assert_eq!(
        text_of(driver, ".wb-hit.is-best .wb-hit-link").await?,
        "koe"
    );
    wait_for_text(driver, "#wb-results > li:nth-child(2)", "gezegde", TIMEOUT).await?;
    check_a11y(driver).await?;

    // The source mark only names its source; the named pill is the link.
    click(driver, ".wb-hit.is-best .wb-src-mark").await?;
    wait_for_css(
        driver,
        ".wb-hit.is-best a.wb-src-pill:not([hidden])",
        TIMEOUT,
    )
    .await?;
    let href = driver
        .execute(
            "return document.querySelector('.wb-hit.is-best a.wb-src-pill').href",
            vec![],
        )
        .await?
        .json()
        .clone();
    assert_eq!(href, "https://www.woorden.org/woord/koe");

    // Typing on narrows the list to the matching saying, from the cache.
    set_input_value(driver, "#wb-query", "koe bij de").await?;
    wait_for_text(driver, "#wb-status", "1 resultaat", TIMEOUT).await?;
    assert_eq!(
        text_of(driver, ".wb-hit.is-best .wb-hit-link").await?,
        "de koe bij de horens vatten"
    );

    // A saying opens its own page: its meaning, its words, related sayings.
    click(driver, ".wb-hit.is-best .wb-hit-link").await?;
    wait_for_text(
        driver,
        "#wb-entry-word",
        "de koe bij de horens vatten",
        TIMEOUT,
    )
    .await?;
    wait_for_text(driver, ".wb-defs", "met de lastige zaak beginnen", TIMEOUT).await?;
    wait_for_text(driver, ".wb-words", "horens", TIMEOUT).await?;
    wait_for_text(driver, "#wb-entry .is-saying", "een heilige koe", TIMEOUT).await?;
    let hash = driver
        .execute("return location.hash", vec![])
        .await?
        .json()
        .clone();
    assert_eq!(hash, "#gezegde/de%20koe%20bij%20de%20horens%20vatten");
    check_a11y(driver).await?;

    // A word of the saying opens that word's page.
    click(driver, ".wb-words a[data-word='koe']").await?;
    wait_for_text(driver, "#wb-entry-word", "koe", TIMEOUT).await?;
    wait_for_text(driver, ".wb-defs", "groot dier dat melk geeft", TIMEOUT).await?;
    wait_for_text(driver, ".wb-words", "rund", TIMEOUT).await?;
    wait_for_text(driver, ".exercise-bar .screen-crumb", "koe", TIMEOUT).await?;
    check_a11y(driver).await?;

    // The woordenboek crumb leads back to the search too, as does the
    // button above the word, ready to type.
    click(driver, ".exercise-bar a.page-crumb").await?;
    wait_for_text(driver, "#wb-status", "1 resultaat", TIMEOUT).await?;
    driver.back().await?;
    wait_for_text(driver, ".exercise-bar .screen-crumb", "koe", TIMEOUT).await?;
    click(driver, "#wb-again").await?;
    wait_for_text(driver, "#wb-status", "1 resultaat", TIMEOUT).await?;
    poll_until("the search box has focus", TIMEOUT, || async {
        Ok(driver
            .execute(
                "return document.activeElement === document.getElementById('wb-query')",
                vec![],
            )
            .await?
            .json()
            == true)
    })
    .await?;
    driver.back().await?;
    wait_for_text(driver, "#wb-entry-word", "koe", TIMEOUT).await?;

    // Back steps through the saying to the search as it was.
    driver.back().await?;
    wait_for_text(
        driver,
        "#wb-entry-word",
        "de koe bij de horens vatten",
        TIMEOUT,
    )
    .await?;
    driver.back().await?;
    wait_for_text(driver, "#wb-status", "1 resultaat", TIMEOUT).await?;
    // Back on the search, the woordenboek crumb is where you are again.
    wait_for_text(
        driver,
        ".exercise-bar li[aria-current='page']",
        "woordenboek",
        TIMEOUT,
    )
    .await?;
    poll_until("the search box shows the query again", TIMEOUT, || async {
        Ok(driver
            .execute("return document.getElementById('wb-query').value", vec![])
            .await?
            .json()
            == "koe bij de")
    })
    .await?;

    // Credits open from the ⓘ button and close on a tap elsewhere.
    click(driver, "#wb-info").await?;
    let credits_open = "return document.getElementById('wb-credits').matches(':popover-open')";
    poll_until("the credits open", TIMEOUT, || async {
        Ok(driver.execute(credits_open, vec![]).await?.json() == true)
    })
    .await?;
    wait_for_text(driver, "#wb-credits", "woorden.org", TIMEOUT).await?;
    click(driver, "#wb-results").await?;
    poll_until("the credits close", TIMEOUT, || async {
        Ok(driver.execute(credits_open, vec![]).await?.json() == false)
    })
    .await?;

    driver.clone().quit().await?;
    Ok(())
}
