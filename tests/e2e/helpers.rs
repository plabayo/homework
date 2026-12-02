// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use thirtyfour::error::WebDriverErrorInner;

use super::{By, Duration, Instant, TestResult, WebDriver, WebElement};

pub(crate) async fn inject_deck(
    driver: &WebDriver,
    id: &str,
    name: &str,
    cards_json: &str,
) -> TestResult<()> {
    let script = format!(
        r#"localStorage.setItem('homework_flashcard_decks',
            JSON.stringify([{{id:'{id}',name:{name:?},cards:{cards_json},createdAt:1}}])
        );"#,
    );
    driver.execute(&script, vec![]).await?;
    Ok(())
}

pub(crate) async fn inject_deck_json(driver: &WebDriver, deck_json: &str) -> TestResult<()> {
    let script =
        format!("localStorage.setItem('homework_flashcard_decks', JSON.stringify([{deck_json}]));");
    driver.execute(&script, vec![]).await?;
    Ok(())
}

pub(crate) async fn generate_import_param(driver: &WebDriver) -> TestResult<String> {
    encode_deck_for_import(
        driver,
        r#"{name:"Gedeeld deck",mode:"two-sided",bidirectional:false,cards:[{front:"huis",back:"maison"}]}"#,
    )
    .await
}

pub(crate) async fn encode_deck_for_import(
    driver: &WebDriver,
    deck_js: &str,
) -> TestResult<String> {
    let script = format!(
        r#"
        const done = arguments[arguments.length - 1];
        const deck = {deck_js};
        const json = JSON.stringify(deck);
        const cs = new CompressionStream("deflate-raw");
        const writer = cs.writable.getWriter();
        writer.write(new TextEncoder().encode(json));
        writer.close();
        new Response(cs.readable).arrayBuffer().then(buf => {{
            let bin = "";
            for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
            done(btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, ""));
        }});
        "#
    );
    let result = driver.execute_async(&script, vec![]).await?;
    Ok(result.json().as_str().unwrap_or("").to_owned())
}

pub(crate) async fn select_deck_and_start(driver: &WebDriver, deck_id: &str) -> TestResult<()> {
    wait_for_css(
        driver,
        &format!(".deck-item[data-deck-id='{deck_id}']"),
        Duration::from_secs(10),
    )
    .await?;
    click(
        driver,
        &format!(".deck-item[data-deck-id='{deck_id}'] .deck-select-btn"),
    )
    .await?;
    click(driver, "#form-setup button[type='submit']").await?;
    Ok(())
}

/// Injects a two-sided multi-part deck, navigates to the flashcards page,
/// and starts the exercise.  `parts` are the answer parts; `parts_required`
/// is `None` for "all required" or `Some(n)` for a partial minimum.
pub(crate) async fn setup_multipart_exercise(
    driver: &WebDriver,
    app_url: &str,
    deck_id: &str,
    front: &str,
    parts: &[&str],
    parts_required: Option<usize>,
) -> TestResult<()> {
    let parts_json = parts
        .iter()
        .map(|p| format!(r#""{p}""#))
        .collect::<Vec<_>>()
        .join(",");
    let parts_required_json = match parts_required {
        Some(n) => format!(r#","partsRequired":{n}"#),
        None => String::new(),
    };
    let deck_json = format!(
        r#"{{"id":"{deck_id}","name":"Multi-deel test","mode":"two-sided",
            "cards":[{{"front":"{front}","parts":[{parts_json}]{parts_required_json}}}],
            "createdAt":1}}"#
    );
    driver.goto(app_url).await?;
    wait_for_css(driver, "#deck-manager", Duration::from_secs(10)).await?;
    inject_deck_json(driver, &deck_json).await?;
    driver.refresh().await?;
    select_deck_and_start(driver, deck_id).await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(5)).await?;
    Ok(())
}

pub(crate) async fn set_phone_viewport(driver: &WebDriver) -> TestResult<()> {
    driver.set_window_rect(0, 0, 390, 844).await?;
    if driver
        .capabilities()
        .get("browserName")
        .and_then(|v| v.as_str())
        == Some("chrome")
    {
        // Headless Chrome clamps desktop window widths to 500px.
        driver
            .cdp()
            .send_raw(
                "Emulation.setDeviceMetricsOverride",
                serde_json::json!({"width":390,"height":760,"deviceScaleFactor":1,"mobile":true}),
            )
            .await?;
    }
    Ok(())
}

pub(crate) async fn collect_hrefs(links: Vec<WebElement>) -> TestResult<Vec<String>> {
    let mut hrefs = Vec::with_capacity(links.len());
    for link in links {
        if let Some(href) = link.attr("href").await? {
            hrefs.push(href);
        }
    }
    Ok(hrefs)
}

pub(crate) async fn wait_for_css(
    driver: &WebDriver,
    selector: &str,
    timeout: Duration,
) -> TestResult<()> {
    poll_until(
        &format!("an element matching {selector:?}"),
        timeout,
        || async {
            let matches = driver.find_all(By::Css(selector)).await?;
            Ok(!matches.is_empty())
        },
    )
    .await
}

/// Wait until `selector` matches at least `min` elements. Used by tests that
/// need to react to the *number* of elements changing (e.g. clicking a "toon
/// meer" button reveals new cards) — `wait_for_css` only proves ≥1 is there.
pub(crate) async fn wait_for_css_count(
    driver: &WebDriver,
    selector: &str,
    min: usize,
    timeout: Duration,
) -> TestResult<()> {
    poll_until(
        &format!("at least {min} elements matching {selector:?}"),
        timeout,
        || async {
            let matches = driver.find_all(By::Css(selector)).await?;
            Ok(matches.len() >= min)
        },
    )
    .await
}

pub(crate) async fn wait_for_text(
    driver: &WebDriver,
    selector: &str,
    expected: &str,
    timeout: Duration,
) -> TestResult<()> {
    let what = format!("{selector:?} to contain {expected:?}");
    let expected = expected.to_owned();
    poll_until(&what, timeout, || async {
        let matches = driver.find_all(By::Css(selector)).await?;
        if matches.is_empty() {
            return Ok(false);
        }
        match matches[0].text().await {
            Ok(text) => Ok(text.contains(&expected)),
            // Re-rendered between finding and reading it (e.g. a carousel
            // swapping its card): not a failure, just look again.
            Err(err)
                if matches!(
                    err.as_inner(),
                    WebDriverErrorInner::StaleElementReference(_)
                ) =>
            {
                Ok(false)
            }
            Err(err) => Err(err.into()),
        }
    })
    .await
}

pub(crate) async fn selector_has_disabled(
    driver: &WebDriver,
    selector: &str,
    timeout: Duration,
) -> TestResult<bool> {
    wait_for_css(driver, selector, timeout).await?;
    let disabled = driver
        .find(By::Css(selector))
        .await?
        .prop("disabled")
        .await?
        .unwrap_or_default();
    Ok(disabled == "true")
}

pub(crate) async fn click(driver: &WebDriver, selector: &str) -> TestResult<()> {
    driver.find(By::Css(selector)).await?.click().await?;
    Ok(())
}

/// Checks a page's `layout::ai_prompt` and returns the request it copies:
/// the button copies the whole text, and without clipboard access the text
/// is selected instead, unfolded, to copy by hand. The clipboard is a
/// stand-in that keeps what is written, so this runs the same in every
/// browser, headless or not, without asking for permissions.
pub(crate) async fn copy_ai_prompt(driver: &WebDriver, id: &str) -> TestResult<String> {
    const CLIPBOARD: &str = r#"
        const fail = arguments[0];
        window.copied = null;
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
                writeText: async (text) => {
                    if (fail) throw new DOMException("No clipboard", "NotAllowedError");
                    window.copied = text;
                },
            },
        });
    "#;
    let button = format!("button[data-copy='{id}']");
    let status = format!("#{id}-status");
    let read = "const el = document.getElementById(arguments[0]); \
                return [window.copied, el.textContent, String(getSelection()), el.closest('details').open];";

    driver
        .execute(CLIPBOARD, vec![serde_json::json!(false)])
        .await?;
    click(driver, &button).await?;
    wait_for_text(driver, &status, "Gekopieerd", Duration::from_secs(5)).await?;
    let state = driver.execute(read, vec![serde_json::json!(id)]).await?;
    let state = state.json();
    let copied = state[0].as_str().unwrap_or_default().to_owned();
    assert_eq!(
        copied,
        state[1].as_str().unwrap_or_default(),
        "copies the whole request"
    );
    assert_eq!(state[3], false, "copying leaves the full text folded away");

    driver
        .execute(CLIPBOARD, vec![serde_json::json!(true)])
        .await?;
    click(driver, &button).await?;
    wait_for_text(driver, &status, "lukte niet", Duration::from_secs(5)).await?;
    let state = driver.execute(read, vec![serde_json::json!(id)]).await?;
    let state = state.json();
    assert_eq!(
        state[2].as_str().unwrap_or_default().trim(),
        copied.trim(),
        "without a clipboard, the request is selected to copy by hand"
    );
    assert_eq!(state[3], true, "and unfolded, so the selection shows");
    Ok(copied)
}

/// Follows a link to another page and waits until that page has settled:
/// loaded, and its cross-document view transition over. While the
/// transition runs its pseudo-elements sit on top, so a click lands on
/// <html> instead ("element click intercepted").
pub(crate) async fn follow_link(driver: &WebDriver, selector: &str) -> TestResult<()> {
    let from = driver.current_url().await?.to_string();
    click(driver, selector).await?;
    poll_until("the next page to settle", Duration::from_secs(10), || async {
        let settled = driver
            .execute(
                r#"let moving = false;
                try { moving = document.documentElement.matches(":active-view-transition"); } catch {}
                return document.readyState === "complete" && !moving ? location.href : null;"#,
                vec![],
            )
            .await?;
        Ok(settled.json().as_str().is_some_and(|href| href != from))
    })
    .await
}

/// Checks a long page's pinned bars (`.pin-bar` and `.pin-subnav`): a tap
/// on the subnav's link to `#id` lands that section just below both bars,
/// which stay stacked at the top, and marks that link as the one being read.
pub(crate) async fn jump_through_pinned_nav(
    driver: &WebDriver,
    id: &str,
    label: &str,
) -> TestResult<()> {
    click(driver, &format!(".pin-subnav a[href='#{id}']")).await?;
    let what = format!("#{id} to land below the pinned bars");
    poll_until(&what, Duration::from_secs(5), || async {
        let state = driver
            .execute(
                r#"const box = (el) => el.getBoundingClientRect();
                const bar = box(document.querySelector(".pin-bar"));
                const nav = box(document.querySelector(".pin-subnav"));
                const section = box(document.getElementById(arguments[0]));
                const current = document.querySelector(".pin-subnav [aria-current]")?.textContent;
                return Math.abs(bar.top) < 1 && Math.abs(nav.top - bar.bottom) < 1
                    && section.top >= nav.bottom && section.top - nav.bottom < 40
                    ? current : null;"#,
                vec![serde_json::json!(id)],
            )
            .await?;
        Ok(state.json().as_str() == Some(label))
    })
    .await
}

pub(crate) async fn set_input_value(
    driver: &WebDriver,
    selector: &str,
    value: &str,
) -> TestResult<()> {
    let input = driver.find(By::Css(selector)).await?;
    input.clear().await?;
    input.send_keys(value).await?;
    Ok(())
}

pub(crate) async fn set_checkbox(
    driver: &WebDriver,
    selector: &str,
    checked: bool,
) -> TestResult<()> {
    let checkbox = driver.find(By::Css(selector)).await?;
    if checkbox.is_selected().await? != checked {
        checkbox.click().await?;
    }
    Ok(())
}

pub(crate) async fn text_of(driver: &WebDriver, selector: &str) -> TestResult<String> {
    Ok(driver.find(By::Css(selector)).await?.text().await?)
}

pub(crate) async fn wait_for_nonempty_text(
    driver: &WebDriver,
    selector: &str,
    timeout: Duration,
) -> TestResult<String> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(el) = driver.find(By::Css(selector)).await {
            let t = el.text().await.unwrap_or_default();
            if !t.trim().is_empty() {
                return Ok(t);
            }
        }
        if Instant::now() >= deadline {
            return Err(format!("no visible text in {selector:?} within {timeout:?}").into());
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

pub(crate) async fn wait_for_enabled(
    driver: &WebDriver,
    selector: &str,
    timeout: Duration,
) -> TestResult<()> {
    let deadline = Instant::now() + timeout;
    let script = format!(
        "var el = document.querySelector({selector:?}); return el != null && !el.disabled;"
    );
    loop {
        let enabled = driver
            .execute(&script, vec![])
            .await
            .ok()
            .and_then(|v| v.json().as_bool())
            .unwrap_or(false);
        if enabled {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!("{selector:?} not enabled within {timeout:?}").into());
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

/// Polls `f` until it reports success or `timeout` elapses. `what` describes
/// what is being waited for and is the only thing a CI log has to go on when
/// the wait times out — always make it identify the exact condition.
pub(crate) async fn poll_until<F, Fut>(what: &str, timeout: Duration, mut f: F) -> TestResult<()>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = TestResult<bool>>,
{
    let deadline = Instant::now() + timeout;
    loop {
        if f().await? {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!("timed out after {timeout:?} waiting for {what}").into());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

pub(crate) fn parse_product_answer(text: &str) -> TestResult<u32> {
    let mut numbers = text
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .map(str::parse::<u32>);

    let a = numbers
        .next()
        .ok_or_else(|| format!("could not parse first number from {text:?}"))??;
    let b = numbers
        .next()
        .ok_or_else(|| format!("could not parse second number from {text:?}"))??;

    Ok(a * b)
}
