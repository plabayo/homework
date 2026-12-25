// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, copy_ai_prompt, jump_through_pinned_nav, poll_until, text_of, wait_for_css,
    wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver, check_a11y};

const TIMEOUT: Duration = Duration::from_secs(10);

async fn open(driver: &WebDriver, app: &TestApp) -> TestResult<()> {
    driver.goto(app.url("/extra/reading-cards")).await?;
    wait_for_css(driver, ".deck-item", TIMEOUT).await?;
    Ok(())
}

async fn js(driver: &WebDriver, script: &str) -> TestResult<serde_json::Value> {
    Ok(driver.execute(script, vec![]).await?.json().clone())
}

/// Types into a field the way the page sees typing: one `input` event, focus
/// kept. WebDriver's `clear()` blurs the field, and the editor fills an empty
/// name in on blur.
async fn fill(driver: &WebDriver, selector: &str, value: &str) -> TestResult<()> {
    wait_for_css(driver, selector, TIMEOUT).await?;
    driver
        .execute(
            "const el = document.querySelector(arguments[0]); el.focus(); el.value = arguments[1]; el.dispatchEvent(new Event('input', { bubbles: true }));",
            vec![serde_json::json!(selector), serde_json::json!(value)],
        )
        .await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_practises_part_of_the_example_deck() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;

    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Letters en klanken",
        TIMEOUT,
    )
    .await?;
    wait_for_text(driver, ".lk-start", "Start · 48 kaarten", TIMEOUT).await?;
    check_a11y(driver).await?;

    // Keep only the short vowels, then add the capital form shown together.
    for group in [
        "lange-klanken",
        "tweetekenklanken",
        "medeklinkers",
        "medeklinkergroepen",
        "drie-viertekenklanken",
    ] {
        click(driver, &format!("[data-group='{group}']")).await?;
    }
    wait_for_text(driver, ".lk-start", "Start · 5 kaarten", TIMEOUT).await?;
    click(driver, "[data-form='hoofdletter']").await?;
    wait_for_css(
        driver,
        "input[name='together'][value='yes']:checked",
        TIMEOUT,
    )
    .await?;
    click(driver, "#lk-shuffle").await?;
    click(driver, ".lk-start").await?;

    wait_for_text(driver, "#lk-progress", "kaart 1 van 5", TIMEOUT).await?;
    // Both forms, small and capital, side by side (each its own flex item).
    let forms = js(
        driver,
        "return [...document.querySelectorAll('.lk-card-texts > span')].map(s => s.textContent)",
    )
    .await?;
    assert_eq!(forms, serde_json::json!(["a", "A"]));
    check_a11y(driver).await?;

    // "vorige" is there on the first card, but cannot be used yet.
    wait_for_css(driver, "#lk-prev:disabled", TIMEOUT).await?;
    assert_eq!(text_of(driver, "#lk-prev").await?, "‹ vorige");

    // One card on and back again, with the buttons and with the arrow keys;
    // a card stepped back over no longer counts as read.
    click(driver, "#lk-next").await?;
    wait_for_text(driver, "#lk-progress", "kaart 2 van 5", TIMEOUT).await?;
    click(driver, "#lk-prev").await?;
    wait_for_text(driver, "#lk-progress", "kaart 1 van 5", TIMEOUT).await?;
    wait_for_css(driver, "#lk-prev:disabled", TIMEOUT).await?;
    let focused = js(driver, "return document.activeElement.id").await?;
    assert_eq!(
        focused, "lk-next",
        "Space and Enter go on after a step back"
    );
    driver
        .find(By::Css("body"))
        .await?
        .send_keys(thirtyfour::prelude::Key::Right)
        .await?;
    wait_for_text(driver, "#lk-progress", "kaart 2 van 5", TIMEOUT).await?;
    driver
        .find(By::Css("body"))
        .await?
        .send_keys(thirtyfour::prelude::Key::Left)
        .await?;
    wait_for_text(driver, "#lk-progress", "kaart 1 van 5", TIMEOUT).await?;

    // Space on the focused "Volgende" button goes on, like a parent would.
    for n in 2..=5 {
        driver
            .find(By::Css("#lk-next"))
            .await?
            .send_keys(" ")
            .await?;
        wait_for_text(driver, "#lk-progress", &format!("kaart {n} van 5"), TIMEOUT).await?;
    }
    assert_eq!(text_of(driver, "#lk-next").await?, "Klaar");
    click(driver, "#lk-next").await?;
    wait_for_text(driver, ".lk-done-text", "5 kaarten gelezen.", TIMEOUT).await?;
    check_a11y(driver).await?;

    // Back leaves the end screen for the deck list, settings kept.
    driver.back().await?;
    wait_for_text(driver, ".lk-start", "Start · 5 kaarten", TIMEOUT).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_edits_duplicates_imports_and_deletes_decks() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;

    // A new deck with two forms and one card. The bar names the editor,
    // with leeskaarten as the way back.
    click(driver, "#lk-new").await?;
    wait_for_css(driver, "#lk-deck-name", TIMEOUT).await?;
    assert_eq!(
        text_of(driver, ".exercise-bar li[aria-current='page']").await?,
        "bewerken"
    );
    wait_for_css(
        driver,
        ".exercise-bar a.page-crumb[href='/extra/reading-cards']",
        TIMEOUT,
    )
    .await?;
    fill(driver, "#lk-deck-name", "Woorden met ui").await?;
    fill(driver, ".lk-form-input", "woord").await?;
    click(driver, "#lk-add-form").await?;
    wait_for_css(driver, ".lk-form:nth-of-type(2) .lk-form-input", TIMEOUT).await?;
    fill(
        driver,
        ".lk-form:nth-of-type(2) .lk-form-input",
        "met lidwoord",
    )
    .await?;
    fill(driver, ".lk-card-row input:nth-child(1)", "muis").await?;
    fill(driver, ".lk-card-row input:nth-child(2)", "de muis").await?;
    check_a11y(driver).await?;
    click(driver, "#lk-editor-done").await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Woorden met ui",
        TIMEOUT,
    )
    .await?;
    wait_for_text(driver, ".deck-item.selected .deck-meta", "1 kaart", TIMEOUT).await?;

    // It survives a reload.
    driver.refresh().await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Woorden met ui",
        TIMEOUT,
    )
    .await?;

    // Duplicate under a chosen name.
    click(driver, ".deck-item.selected [data-action='duplicate']").await?;
    wait_for_css(driver, "#lk-dup-name", TIMEOUT).await?;
    let suggested = js(
        driver,
        "return document.getElementById('lk-dup-name').value",
    )
    .await?;
    assert_eq!(suggested, "Woorden met ui (kopie)");
    fill(driver, "#lk-dup-name", "Woorden van Lotte").await?;
    click(driver, ".lk-dup button[type='submit']").await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Woorden van Lotte",
        TIMEOUT,
    )
    .await?;

    // Importing is on its own page; the deck list only links there.
    let link = js(
        driver,
        "return document.querySelector('a.lk-btn-new[href=\"/extra/reading-cards/import\"]')?.textContent.trim()",
    )
    .await?;
    assert_eq!(link, "Importeer");
    let underline = js(
        driver,
        "return getComputedStyle(document.querySelector('a.lk-btn-new')).textDecorationLine",
    )
    .await?;
    assert_eq!(
        underline, "none",
        "a link drawn as a button has no underline"
    );
    assert_eq!(
        js(driver, "return !document.getElementById('lk-json')").await?,
        true,
        "the JSON help is no longer on the deck page"
    );
    click(driver, "a.lk-btn-new[href='/extra/reading-cards/import']").await?;
    wait_for_css(driver, "#lk-import-file", TIMEOUT).await?;
    wait_for_text(driver, ".lk-json-docs", "Waarvoor?", TIMEOUT).await?;
    // The big drop area shows by default; the paste box waits behind the toggle.
    wait_for_text(
        driver,
        ".lk-drop-title",
        "Sleep een .zip- of .json-bestand",
        TIMEOUT,
    )
    .await?;
    let shown = js(
        driver,
        "return [getComputedStyle(document.getElementById('lk-drop')).display, getComputedStyle(document.getElementById('lk-paste')).display]",
    )
    .await?;
    assert_eq!(shown[1], "none", "paste box hidden at first: {shown}");
    assert_ne!(shown[0], "none", "drop area shown at first: {shown}");
    check_a11y(driver).await?;

    // Import: a zip exported from this deck comes back as a new deck.
    driver
        .execute_async(
            r#"
            const done = arguments[arguments.length - 1];
            (async () => {
                const map = JSON.parse(document.querySelector('script[type=importmap]').textContent).imports;
                const data = await import(map['@leeskaarten-data']);
                const deck = data.normalizeDeck({
                    name: 'Woorden van Lotte',
                    forms: [{ id: 'w', label: 'woord' }],
                    groups: [{ id: 'g', name: 'Dieren' }],
                    cards: [{ id: 'c1', group: 'g', values: { w: 'kuiken' } }],
                });
                const sounds = new Map([['c1', { bytes: new Uint8Array([1, 2, 3]), type: 'audio/webm', start: 0, end: null }]]);
                const zip = data.deckToArchive(deck, sounds);
                const dt = new DataTransfer();
                dt.items.add(new File([zip], 'woorden.leeskaarten.zip', { type: 'application/zip' }));
                const input = document.getElementById('lk-import-file');
                input.files = dt.files;
                input.dispatchEvent(new Event('change'));
            })().then(() => done(true), (e) => done(String(e)));
            "#,
            vec![],
        )
        .await?;
    wait_for_text(driver, "#lk-status", "geïmporteerd, met 1 opname", TIMEOUT).await?;

    // A file that is not a zip is refused with a message.
    driver
        .execute(
            r#"
            const dt = new DataTransfer();
            dt.items.add(new File(['geen zip'], 'x.zip'));
            const input = document.getElementById('lk-import-file');
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
            "#,
            vec![],
        )
        .await?;
    wait_for_text(driver, "#lk-status.is-error", "geen zip-bestand", TIMEOUT).await?;

    // A JSON file dropped on the drop area imports too.
    driver
        .execute(
            r#"
            const dt = new DataTransfer();
            dt.items.add(new File(['{ "name": "Gesleept", "cards": ["maan", "roos"] }'], 'gesleept.json', { type: 'application/json' }));
            const drop = document.getElementById('lk-drop');
            drop.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
            const highlighted = drop.classList.contains('is-dragging');
            drop.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
            return highlighted;
            "#,
            vec![],
        )
        .await?;
    wait_for_text(
        driver,
        "#lk-status",
        "Deck „Gesleept\" geïmporteerd: 2 kaarten",
        TIMEOUT,
    )
    .await?;
    assert_eq!(
        js(
            driver,
            "return document.getElementById('lk-drop').classList.contains('is-dragging')"
        )
        .await?,
        false,
        "the highlight goes after the drop"
    );

    // Back to the decks, the most recently imported one chosen.
    click(driver, "#lk-open-deck").await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Gesleept",
        TIMEOUT,
    )
    .await?;
    // The zip imported before it kept its recording.
    js(
        driver,
        "[...document.querySelectorAll('.deck-item')].find(d => d.querySelector('.deck-name').textContent === 'Woorden van Lotte (2)').querySelector('[data-action=select]').click(); return true",
    )
    .await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-name",
        "Woorden van Lotte (2)",
        TIMEOUT,
    )
    .await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-meta",
        "1 kaart · 1 met geluid",
        TIMEOUT,
    )
    .await?;

    // Deleting the example deck sticks across a reload.
    js(driver, "window.confirm = () => true; return true").await?;
    let example = "[data-deck-id='voorbeeld-letters-en-klanken']";
    click(driver, &format!("{example} [data-action='delete']")).await?;
    wait_for_text(driver, "#lk-status", "verwijderd", TIMEOUT).await?;
    driver.refresh().await?;
    wait_for_css(driver, ".deck-item", TIMEOUT).await?;
    let gone = js(
        driver,
        &format!("return !document.querySelector(\"{example}\")"),
    )
    .await?;
    assert_eq!(gone, true, "a deleted example deck must not come back");

    driver.clone().quit().await?;
    Ok(())
}

/// A generated tone stands in for the microphone, so recording runs the same
/// on every CI browser without fake-device flags.
const TEST_MICROPHONE: &str = r#"
navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.5;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    return dest.stream;
};
return true;
"#;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_records_a_sound_for_a_card() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;
    js(driver, TEST_MICROPHONE).await?;

    click(driver, ".deck-item.selected [data-action='edit']").await?;
    wait_for_css(driver, "[data-record]", TIMEOUT).await?;
    // A card without a sound is recorded at once, without a second tap.
    click(driver, "[data-record]").await?;
    wait_for_css(driver, "#lk-recorder[open] [data-rec='stop']", TIMEOUT).await?;
    check_a11y(driver).await?;
    wait_for_text(driver, "#lk-rec-time", "Opnemen", TIMEOUT).await?;
    tokio::time::sleep(Duration::from_millis(900)).await;
    click(driver, "[data-rec='stop']").await?;
    wait_for_css(driver, "[data-rec='save']", TIMEOUT).await?;
    click(driver, "[data-rec='save']").await?;

    // One card in the queue: saving closes the dialog and the card shows
    // that it has a sound.
    poll_until("the recorder closes", TIMEOUT, || async {
        Ok(js(driver, "return document.getElementById('lk-recorder').open").await? == false)
    })
    .await?;
    wait_for_css(driver, "[data-record].has", TIMEOUT).await?;
    click(driver, "#lk-editor-done").await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-meta",
        "48 kaarten · 1 met geluid",
        TIMEOUT,
    )
    .await?;

    // Practising in deck order, the first card offers its sound, in the
    // card's top right corner: far from "Volgende" below the card, and clear
    // of the group name on the left.
    click(driver, "#lk-shuffle").await?;
    click(driver, ".lk-start").await?;
    wait_for_css(driver, "#lk-listen", TIMEOUT).await?;
    let place = js(
        driver,
        r#"
        const card = document.getElementById('lk-card').getBoundingClientRect();
        const listen = document.getElementById('lk-listen').getBoundingClientRect();
        const group = document.querySelector('.lk-card-group').getBoundingClientRect();
        return {
            top: listen.top - card.top < card.height / 4,
            right: card.right - listen.right < card.width / 8,
            clearOfGroup: group.right <= listen.left,
            tappable: listen.width >= 44 && listen.height >= 44,
        };
        "#,
    )
    .await?;
    assert_eq!(
        place,
        serde_json::json!({ "top": true, "right": true, "clearOfGroup": true, "tappable": true }),
        "listen button placement"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_alone_may_use_the_microphone() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url("/")).await?;
    wait_for_css(driver, ".exercise-list", TIMEOUT).await?;

    let policies = driver
        .execute_async(
            r#"
            const done = arguments[arguments.length - 1];
            Promise.all(['/extra/reading-cards', '/extra/flashcards', '/'].map((path) =>
                fetch(path, { cache: 'no-store' }).then((res) => res.headers.get('permissions-policy') || '')
            )).then(done, (e) => done(String(e)));
            "#,
            vec![],
        )
        .await?
        .json()
        .clone();
    let Some(policies) = policies.as_array() else {
        return Err("expected three policies".into());
    };
    let leeskaarten = policies[0].as_str().unwrap_or_default();
    assert!(
        leeskaarten.contains("microphone=(self)"),
        "leeskaarten: {leeskaarten}"
    );
    assert!(
        leeskaarten.contains("camera=()"),
        "leeskaarten keeps the rest denied: {leeskaarten}"
    );
    for other in &policies[1..] {
        let other = other.as_str().unwrap_or_default();
        assert!(other.contains("microphone=()"), "other pages: {other}");
    }

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_moves_cards_by_dragging_and_with_the_arrow_keys() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;

    click(driver, ".deck-item.selected [data-action='edit']").await?;
    wait_for_css(driver, "[data-grip]", TIMEOUT).await?;
    // The forms are named above every list of cards.
    let columns = js(
        driver,
        "return [...document.querySelectorAll('[data-section=\"korte-klanken\"] [data-col]')].map(s => s.textContent)",
    )
    .await?;
    assert_eq!(columns, serde_json::json!(["klein", "hoofdletter"]));

    // Drag "e" by its grip onto "ee" in the next group, with the pointer
    // events a mouse sends.
    js(
        driver,
        r#"
        const grip = document.querySelector('[data-grip="korte-klanken-e"]');
        const target = document.querySelector('[data-card-id="lange-klanken-ee"]');
        target.scrollIntoView({ block: 'center' });
        const top = (el) => el.getBoundingClientRect().top + 4;
        const send = (type, y) => grip.dispatchEvent(new PointerEvent(type, {
            bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: y,
        }));
        send('pointerdown', top(grip));
        send('pointermove', top(grip) + 20);
        send('pointermove', top(target));
        send('pointerup', top(target));
        "#,
    )
    .await?;
    wait_for_text(
        driver,
        "#lk-status",
        "staat nu in „Lange klanken\", plaats 2 van 5.",
        TIMEOUT,
    )
    .await?;

    // Arrow up on the grip, twice: first of its group, then back to the end
    // of the group above. The grip keeps the focus.
    let grip = "[data-grip='korte-klanken-e']";
    for place in [
        "in „Lange klanken\", plaats 1 van 5.",
        "in „Korte klanken\", plaats 5 van 5.",
    ] {
        driver
            .find(By::Css(grip))
            .await?
            .send_keys(thirtyfour::prelude::Key::Up)
            .await?;
        wait_for_text(driver, "#lk-status", place, TIMEOUT).await?;
    }
    check_a11y(driver).await?;

    // The new order is what practice shows, also after a reload.
    click(driver, "#lk-editor-done").await?;
    // The deck list is back (the editor saved and stepped back in history)
    // before the reload; reloading sooner would reopen the editor's address.
    wait_for_css(driver, "#lk-editor[hidden]", TIMEOUT).await?;
    wait_for_css(driver, "#lk-home:not([hidden]) .lk-start", TIMEOUT).await?;
    driver.refresh().await?;
    wait_for_css(driver, "[data-toggle-group='korte-klanken']", TIMEOUT).await?;
    click(driver, "[data-toggle-group='korte-klanken']").await?;
    let picks = js(
        driver,
        "return [...document.querySelectorAll('.lk-picks .lk-pick')].map(b => b.textContent).join(' ')",
    )
    .await?;
    assert_eq!(picks, serde_json::json!("a i o u e"));

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_imports_json_and_changes_many_cards_at_once() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;

    // Pasted JSON on the import page, as an AI assistant would write it: no
    // ids anywhere.
    // Through the old Dutch address, which redirects for good.
    driver.goto(app.url("/extra/leeskaarten/import")).await?;
    wait_for_css(driver, "#lk-mode-json", TIMEOUT).await?;
    assert_eq!(
        js(driver, "return location.pathname").await?,
        "/extra/reading-cards/import"
    );
    click(driver, "label:has(#lk-mode-json)").await?;
    wait_for_css(driver, "#lk-json-text", TIMEOUT).await?;
    let shown = js(
        driver,
        "return [getComputedStyle(document.getElementById('lk-drop')).display, getComputedStyle(document.getElementById('lk-paste')).display]",
    )
    .await?;
    assert_eq!(shown[0], "none", "the toggle hides the drop area: {shown}");
    check_a11y(driver).await?;

    // The breadcrumb and the explanation's chapters stay pinned on top.
    jump_through_pinned_nav(driver, "formaat", "Zo ziet het eruit").await?;

    // The request for an AI assistant holds the format and ends with the
    // example, which imports as it is.
    let request = copy_ai_prompt(driver, "lk-ai-prompt").await?;
    assert!(request.starts_with("Maak een deck voor Leeskaarten"));
    let example = js(
        driver,
        "return document.getElementById('lk-json-example').textContent",
    )
    .await?;
    let example = example.as_str().unwrap_or_default();
    assert!(
        request.ends_with(example),
        "the request ends with the example"
    );
    let cards = driver
        .execute_async(
            "const done = arguments[arguments.length - 1]; \
             import('@leeskaarten-data').then((m) => done(m.jsonToDeck(arguments[0]).cards.length));",
            vec![serde_json::json!(example)],
        )
        .await?;
    assert_eq!(cards.json(), 5, "the example deck has five cards");
    fill(driver, "#lk-json-text", "{ \"name\": \"Kapot\", ").await?;
    click(driver, "#lk-json-import").await?;
    wait_for_text(driver, "#lk-status.is-error", "geen geldige JSON", TIMEOUT).await?;
    fill(
        driver,
        "#lk-json-text",
        r#"{
            "name": "Dieren",
            "forms": ["woord", "met lidwoord"],
            "groups": [{ "name": "Huisdieren", "cards": [["kat", "de kat"], ["hond", "de hond"]] }],
            "cards": [["vis", "de vis"], ["koe", "de koe"], ["maan", "de maan"]]
        }"#,
    )
    .await?;
    click(driver, "#lk-json-import").await?;
    wait_for_text(driver, "#lk-status", "geïmporteerd: 5 kaarten", TIMEOUT).await?;
    click(driver, "#lk-open-deck").await?;
    wait_for_text(driver, ".deck-item.selected .deck-name", "Dieren", TIMEOUT).await?;

    // "Zonder groep" gets a name: its three cards are a group now.
    click(driver, ".deck-item.selected [data-action='edit']").await?;
    click(driver, "#lk-name-loose").await?;
    poll_until("the new group's name has the focus", TIMEOUT, || async {
        Ok(js(driver, "return document.activeElement?.value").await? == "Groep 2")
    })
    .await?;
    fill(driver, "[data-group-name]:focus", "Andere").await?;
    let groups = js(
        driver,
        "return [...document.querySelectorAll('.lk-group:not([hidden])')].map(s => s.querySelectorAll('[data-card-id]').length)",
    )
    .await?;
    assert_eq!(groups, serde_json::json!([2, 3]));

    // Choose two cards and put them in the first group in one go.
    click(driver, "#lk-select-toggle").await?;
    // Scrolled clear of the bar that stays at the bottom of the screen.
    for card in ["c3", "c4"] {
        js(
            driver,
            &format!("document.querySelector(\"[data-pick='{card}']\").scrollIntoView({{ block: 'center' }}); return true"),
        )
        .await?;
        click(driver, &format!("[data-pick='{card}']")).await?;
    }
    wait_for_text(driver, "#lk-bulk-count", "2 gekozen", TIMEOUT).await?;
    check_a11y(driver).await?;
    js(
        driver,
        "const s = document.getElementById('lk-bulk-move'); s.value = 'g:g1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true",
    )
    .await?;
    wait_for_text(
        driver,
        "#lk-status",
        "2 kaarten in „Huisdieren\" gezet.",
        TIMEOUT,
    )
    .await?;

    // "kies alle" on the other group, then delete what is chosen.
    js(driver, "window.confirm = () => true; return true").await?;
    js(
        driver,
        "document.querySelector('.lk-group:nth-of-type(2) [data-pick-group]').scrollIntoView({ block: 'center' }); return true",
    )
    .await?;
    click(driver, ".lk-group:nth-of-type(2) [data-pick-group]").await?;
    wait_for_text(driver, "#lk-bulk-count", "1 gekozen", TIMEOUT).await?;
    click(driver, "#lk-bulk-delete").await?;
    wait_for_text(driver, "#lk-status", "1 kaart verwijderd.", TIMEOUT).await?;

    click(driver, "#lk-select-toggle").await?;
    click(driver, "#lk-editor-done").await?;
    wait_for_css(driver, "#lk-editor[hidden]", TIMEOUT).await?;
    wait_for_text(
        driver,
        ".deck-item.selected .deck-meta",
        "4 kaarten",
        TIMEOUT,
    )
    .await?;

    driver.clone().quit().await?;
    Ok(())
}

const LETTERS_SHOWN: &str = "return document.getElementById('leeskaarten').dataset.letters";
const CARD_FONT: &str =
    "return getComputedStyle(document.querySelector('.lk-card-texts')).fontFamily";

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_shows_schrijfletters_and_switches_to_drukletters() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;

    // Schrijfletters by default, once the handwriting font has loaded.
    poll_until("the handwriting font loads", TIMEOUT, || async {
        Ok(js(
            driver,
            "return document.fonts.check('1em \"Leeskaarten Schrijfletters\"', 'aAij')",
        )
        .await?
            == true)
    })
    .await?;
    assert_eq!(js(driver, LETTERS_SHOWN).await?, "schrijf");
    wait_for_css(
        driver,
        "input[name='letters'][value='schrijf']:checked:enabled",
        TIMEOUT,
    )
    .await?;
    check_a11y(driver).await?;

    // The font is served once and cached for good, under a versioned path.
    let font = driver
        .execute_async(
            r#"
            const done = arguments[arguments.length - 1];
            fetch('/playwrite-be-vlg-1.003.woff2', { cache: 'no-store' })
                .then((res) => done([res.status, res.headers.get('content-type'), res.headers.get('cache-control') || '']))
                .catch((e) => done(String(e)));
            "#,
            vec![],
        )
        .await?
        .json()
        .clone();
    assert_eq!(font[0], 200, "{font}");
    assert_eq!(font[1], "font/woff2", "{font}");
    assert!(
        font[2].as_str().unwrap_or_default().contains("immutable"),
        "{font}"
    );

    click(driver, ".lk-start").await?;
    wait_for_css(driver, ".lk-card-texts", TIMEOUT).await?;
    let family = js(driver, CARD_FONT).await?;
    assert!(
        family
            .as_str()
            .unwrap_or_default()
            .starts_with("\"Leeskaarten Schrijfletters\""),
        "card font: {family}"
    );

    // Drukletters, chosen once, stays chosen.
    driver.back().await?;
    wait_for_css(driver, "#lk-letters", TIMEOUT).await?;
    click(driver, "input[name='letters'][value='druk']").await?;
    poll_until("the cards switch to drukletters", TIMEOUT, || async {
        Ok(js(driver, LETTERS_SHOWN).await? == "druk")
    })
    .await?;
    driver.refresh().await?;
    wait_for_css(
        driver,
        "input[name='letters'][value='druk']:checked",
        TIMEOUT,
    )
    .await?;
    assert_eq!(js(driver, LETTERS_SHOWN).await?, "druk");
    click(driver, ".lk-start").await?;
    wait_for_css(driver, ".lk-card-texts", TIMEOUT).await?;
    let family = js(driver, CARD_FONT).await?;
    assert!(
        !family
            .as_str()
            .unwrap_or_default()
            .contains("Schrijfletters"),
        "card font: {family}"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_falls_back_to_drukletters_when_the_font_cannot_load() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    // Block the font before the first page load. Only Chromium speaks CDP;
    // elsewhere this check is skipped.
    let cdp = driver.cdp();
    if cdp
        .send_raw("Network.enable", serde_json::json!({}))
        .await
        .is_err()
    {
        eprintln!("skipping: the browser has no Chrome DevTools Protocol");
        driver.clone().quit().await?;
        return Ok(());
    }
    cdp.send_raw(
        "Network.setBlockedURLs",
        serde_json::json!({ "urls": ["*playwrite-be-vlg*"] }),
    )
    .await?;
    open(driver, &app).await?;

    poll_until("the cards fall back to drukletters", TIMEOUT, || async {
        Ok(js(driver, LETTERS_SHOWN).await? == "druk")
    })
    .await?;
    wait_for_css(
        driver,
        "input[name='letters'][value='schrijf']:disabled",
        TIMEOUT,
    )
    .await?;
    wait_for_css(
        driver,
        "input[name='letters'][value='druk']:checked",
        TIMEOUT,
    )
    .await?;
    wait_for_text(driver, "#lk-letters", "konden niet laden", TIMEOUT).await?;
    check_a11y(driver).await?;

    click(driver, ".lk-start").await?;
    wait_for_css(driver, ".lk-card-texts", TIMEOUT).await?;
    let family = js(driver, CARD_FONT).await?;
    assert!(
        !family
            .as_str()
            .unwrap_or_default()
            .contains("Schrijfletters"),
        "card font: {family}"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn leeskaarten_prints_cut_out_cards_without_changing_practice() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    open(driver, &app).await?;
    click(driver, "[data-group='lange-klanken']").await?;
    wait_for_text(driver, ".lk-start", "44 kaarten", TIMEOUT).await?;
    click(driver, "input[name=use][value=print]").await?;
    let print = "#lk-setup button[type=submit]";
    wait_for_text(driver, print, "48 kaarten af op 2 bladen", TIMEOUT).await?;
    wait_for_css(driver, "[data-form=klein]:checked", TIMEOUT).await?;
    wait_for_css(driver, "[data-form=hoofdletter]:not(:checked)", TIMEOUT).await?;
    click(driver, "[data-form=hoofdletter]").await?;
    wait_for_css(driver, "input[name=together][value=yes]:checked", TIMEOUT).await?;
    check_a11y(driver).await?;
    js(
        driver,
        "window.print = () => document.body.dataset.printed = 'yes'",
    )
    .await?;
    click(driver, print).await?;
    wait_for_css(driver, "body[data-printed] .lk-sheets", TIMEOUT).await?;
    let counts = js(
        driver,
        "return [...document.querySelectorAll('.lk-sheets .print-page')].map(page => page.childElementCount)",
    )
    .await?;
    assert_eq!(counts, serde_json::json!([24, 24]));
    assert_eq!(
        js(
            driver,
            "return [...document.querySelectorAll('.lk-cut:first-child > div > span')].slice(0, 2).map(s => s.textContent).join(' ')"
        )
        .await?,
        "a A"
    );
    let fits = js(
        driver,
        "return [...document.querySelectorAll('.lk-cut > div')].every(face => {
            const [small, capital] = [...face.children].map(el => el.getBoundingClientRect());
            return small.top === capital.top && small.right < capital.left
                && face.scrollHeight <= face.clientHeight && face.scrollWidth <= face.clientWidth;
        })",
    )
    .await?;
    assert_eq!(fits, true);
    js(
        driver,
        "window.dispatchEvent(new Event('afterprint')); delete document.body.dataset.printed",
    )
    .await?;
    click(driver, "[data-group='korte-klanken']").await?;
    click(driver, "[data-toggle-group='lange-klanken']").await?;
    click(driver, "[data-card='lange-klanken-aa']").await?;
    click(driver, "input[name=together][value=no]").await?;
    click(driver, "input[name=letters][value=druk]").await?;
    click(driver, "input[name=layout][value='2']").await?;
    wait_for_text(driver, print, "84 kaarten af op 11 bladen", TIMEOUT).await?;
    click(driver, print).await?;
    wait_for_css(
        driver,
        "body[data-printed] .lk-sheets[data-letters=druk]",
        TIMEOUT,
    )
    .await?;
    let first_pair = js(
        driver,
        "return [...document.querySelectorAll('.lk-cut')].slice(0, 2).map(card => card.textContent)",
    ).await?;
    assert_eq!(first_pair, serde_json::json!(["ee", "Ee"]));
    let last_page = js(
        driver,
        "return document.querySelector('.lk-sheets .print-page:last-child').childElementCount",
    )
    .await?;
    assert_eq!(last_page, 4);
    js(driver, "window.dispatchEvent(new Event('afterprint'))").await?;
    assert!(driver.find_all(By::Css(".lk-sheets")).await?.is_empty());
    click(driver, "input[name=use][value=practice]").await?;
    wait_for_text(driver, ".lk-start", "44 kaarten", TIMEOUT).await?;
    assert_eq!(js(driver, LETTERS_SHOWN).await?, "schrijf");
    driver.clone().quit().await?;
    Ok(())
}
