// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, follow_link, parse_product_answer, poll_until, selector_has_disabled, set_checkbox,
    set_input_value, text_of, wait_for_css, wait_for_nonempty_text, wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver};

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn multiplications_happy_path_reaches_finish() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    let prompt =
        wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
    let answer = parse_product_answer(&prompt)?;
    set_input_value(driver, "#answer", &answer.to_string()).await?;
    click(driver, "#button-check").await?;

    wait_for_text(driver, "#result h3", "1 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

/// Finishing a session replaces it with its result in history: "terug naar
/// menu" lands on the setup screen with no `#oefenen` left behind, and
/// Forward brings the result back. The leave guard's extra history entry
/// (armed by the first answer) used to make the menu step land on the
/// finished session's address instead.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn finished_session_leaves_no_session_address_in_history() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let hash = || async {
        let value = driver.execute("return location.hash;", vec![]).await?;
        TestResult::Ok(value.json().as_str().unwrap_or_default().to_owned())
    };

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    set_input_value(driver, "#num-exercises", "2").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    for number in 1..=2 {
        wait_for_text(
            driver,
            "#exercise-title",
            &format!("oefening {number} van 2"),
            Duration::from_secs(10),
        )
        .await?;
        let prompt =
            wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
        let answer = parse_product_answer(&prompt)?;
        set_input_value(driver, "#answer", &answer.to_string()).await?;
        click(driver, "#button-check").await?;
    }
    wait_for_text(driver, "#result h3", "2 / 2", Duration::from_secs(10)).await?;
    poll_until("the result's address", Duration::from_secs(5), || async {
        Ok(hash().await? == "#resultaat")
    })
    .await?;

    click(driver, "#page-result .button-reset").await?;
    wait_for_css(driver, "#page-setup:not([hidden])", Duration::from_secs(10)).await?;
    poll_until(
        "the setup screen's address",
        Duration::from_secs(5),
        || async { Ok(hash().await?.is_empty()) },
    )
    .await?;

    driver.forward().await?;
    wait_for_css(
        driver,
        "#page-result:not([hidden])",
        Duration::from_secs(10),
    )
    .await?;
    assert_eq!(hash().await?, "#resultaat");
    // Nothing of the finished session is left ahead of the result either.
    driver.forward().await?;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(hash().await?, "#resultaat");
    wait_for_css(
        driver,
        "#page-result:not([hidden])",
        Duration::from_secs(10),
    )
    .await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn screen_wake_lock_is_scoped_to_active_exercise() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    // Stub the browser API after the shared runner is mounted. Its controller
    // feature-detects at request time, so starting the exercise should use this
    // fake and finishing should release the returned sentinel.
    driver
        .execute(
            r#"
            window.__wakeLockRequests = 0;
            window.__wakeLockReleases = 0;
            Object.defineProperty(navigator, "wakeLock", {
                configurable: true,
                value: {
                    request(type) {
                        if (type !== "screen") throw new Error("unexpected wake-lock type");
                        window.__wakeLockRequests += 1;
                        let released = false;
                        let releaseListener = null;
                        return Promise.resolve({
                            get released() { return released; },
                            addEventListener(event, listener) {
                                if (event === "release") releaseListener = listener;
                            },
                            release() {
                                if (released) return Promise.resolve();
                                released = true;
                                window.__wakeLockReleases += 1;
                                if (releaseListener) releaseListener();
                                return Promise.resolve();
                            },
                        });
                    },
                },
            });
            "#,
            vec![],
        )
        .await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    let active_counts = driver
        .execute(
            "return [window.__wakeLockRequests, window.__wakeLockReleases];",
            vec![],
        )
        .await?;
    assert_eq!(
        active_counts.json(),
        &serde_json::json!([1, 0]),
        "active exercise should hold one screen wake lock",
    );

    let prompt =
        wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
    let answer = parse_product_answer(&prompt)?;
    set_input_value(driver, "#answer", &answer.to_string()).await?;
    click(driver, "#button-check").await?;
    wait_for_text(driver, "#result h3", "1 / 1", Duration::from_secs(10)).await?;

    let finished_counts = driver
        .execute(
            "return [window.__wakeLockRequests, window.__wakeLockReleases];",
            vec![],
        )
        .await?;
    assert_eq!(
        finished_counts.json(),
        &serde_json::json!([1, 1]),
        "finishing the exercise should release its screen wake lock",
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn mathbox_term_ranges_apply_and_persist() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/mathbox")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    for selector in [
        "#min-first-term",
        "#max-first-term",
        "#min-second-term",
        "#max-second-term",
    ] {
        let initial = driver.find(By::Css(selector)).await?;
        assert_eq!(
            initial.prop("value").await?.unwrap_or_default(),
            "",
            "the optional {selector} bound should be blank by default",
        );
    }

    // The maximum only caps the answer, so the first number may exceed it.
    set_input_value(driver, "#count-until", "10").await?;
    set_input_value(driver, "#min-first-term", "11").await?;
    set_input_value(driver, "#max-first-term", "20").await?;
    set_input_value(driver, "#min-second-term", "2").await?;
    set_input_value(driver, "#max-second-term", "5").await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "input[name='practice'][value='som']", false).await?;
    set_checkbox(driver, "input[name='practice'][value='splitsen']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    let prompt =
        wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
    let terms = prompt
        .split(|character: char| !character.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .map(str::parse::<u16>)
        .collect::<Result<Vec<_>, _>>()?;
    assert!(terms.len() >= 2, "expected two terms in {prompt:?}");
    assert!(
        (11..=20).contains(&terms[0]),
        "first term {} outside 11..=20",
        terms[0]
    );
    assert!(
        (2..=5).contains(&terms[1]),
        "second term {} outside 2..=5",
        terms[1]
    );

    // Starting a session persists the optional values. Return without
    // answering and make sure the setup form restores every bound.
    click(driver, "#page-exercises .button-reset").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    for (selector, expected) in [
        ("#count-until", "10"),
        ("#min-first-term", "11"),
        ("#max-first-term", "20"),
        ("#min-second-term", "2"),
        ("#max-second-term", "5"),
    ] {
        let field = driver.find(By::Css(selector)).await?;
        assert_eq!(
            field.prop("value").await?.unwrap_or_default(),
            expected,
            "{selector} was not restored",
        );
    }

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn mathbox_impossible_ranges_explain_which_kind() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/mathbox")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    // 15 + 10 never stays within 20, while 15 − 10 does.
    set_input_value(driver, "#count-until", "20").await?;
    set_input_value(driver, "#min-first-term", "15").await?;
    set_input_value(driver, "#min-second-term", "10").await?;
    set_checkbox(driver, "input[name='practice'][value='splitsen']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_text(
        driver,
        "#config-error",
        "Met deze grenzen bestaat er geen oefening voor optellen.",
        Duration::from_secs(5),
    )
    .await?;
    let setup = driver.find(By::Css("#form-setup")).await?;
    assert!(
        setup.is_displayed().await?,
        "setup form should stay visible"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn timeout_locks_question_and_shows_correct_answer() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-3", true).await?;
    set_checkbox(driver, "#time-mode", true).await?;
    set_checkbox(driver, "#deadline-on", true).await?;
    set_input_value(driver, "#deadline-seconds", "1").await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    wait_for_text(
        driver,
        "#exercise-feedback",
        "te traag",
        Duration::from_secs(10),
    )
    .await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(10)).await?;
    wait_for_css(
        driver,
        "#exercise-content .box.bad",
        Duration::from_secs(10),
    )
    .await?;

    let answer_text = text_of(driver, "#exercise-content .box.bad").await?;
    assert!(
        answer_text.chars().any(|c| c.is_ascii_digit()),
        "expected the timed-out screen to show the correct answer, got: {answer_text:?}"
    );
    assert!(
        driver
            .find_all(By::Css("#exercise-content #answer"))
            .await?
            .is_empty(),
        "expected the answer input to be replaced by the correction view",
    );

    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "0 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn wrong_answer_creates_reviewable_result_and_history() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-4", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(10)).await?;
    click(driver, "#button-skip").await?;

    // Skip now shows the correct answer — advance past it before checking the result.
    wait_for_css(driver, "#button-next", Duration::from_secs(10)).await?;
    click(driver, "#button-next").await?;

    wait_for_css(driver, "#review-button-repeat", Duration::from_secs(10)).await?;

    click(driver, "#page-result .button-reset").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    wait_for_css(driver, ".history-session", Duration::from_secs(10)).await?;

    let practice_enabled = !selector_has_disabled(
        driver,
        "[data-action='practice-mistakes']",
        Duration::from_secs(10),
    )
    .await?;
    assert!(
        practice_enabled,
        "expected practice-mistakes to be enabled after a wrong answer"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn exercise_home_link_warns_before_losing_progress() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/")).await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;
    follow_link(driver, "a[data-exercise-id='multiplications']").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Record progress (wrong answer then skip) so the guard activates.
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(5)).await?;
    click(driver, "#button-skip").await?;
    // Skip shows the correct answer; we are still on the play page with progress recorded.
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    click(driver, ".home-link").await?;
    wait_for_css(
        driver,
        "dialog.leave-guard-dialog[open]",
        Duration::from_secs(10),
    )
    .await?;
    wait_for_text(
        driver,
        "dialog.leave-guard-dialog .muted",
        "De voltooide oefeningen worden opgeslagen, de rest wordt weggelaten.",
        Duration::from_secs(10),
    )
    .await?;

    click(driver, "#leave-stay").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    click(driver, ".home-link").await?;
    wait_for_css(
        driver,
        "dialog.leave-guard-dialog[open]",
        Duration::from_secs(10),
    )
    .await?;
    click(driver, "#leave-leave").await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;

    // Regression: choosing "Stop oefening" via the home link must save the
    // partial session, not silently drop it. Re-visit the exercise and confirm
    // the answered question shows up in the history block.
    follow_link(driver, "a[data-exercise-id='multiplications']").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    wait_for_css(driver, ".history-session", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn exercise_browser_back_warns_before_losing_progress() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/")).await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;
    follow_link(driver, "a[data-exercise-id='multiplications']").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-3", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Record progress (wrong answer then skip) so the guard and its back-button
    // sentinel both activate before we try to navigate away.
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(5)).await?;
    click(driver, "#button-skip").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    driver.back().await?;
    wait_for_css(
        driver,
        "dialog.leave-guard-dialog[open]",
        Duration::from_secs(5),
    )
    .await?;
    click(driver, "#leave-stay").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    driver.clone().quit().await?;
    Ok(())
}

// Separate test (not chained off a prior "Blijf hier") so the popstate
// sentinel is freshly armed when we click back — chaining two driver.back()
// calls is racy because the sentinel re-push after "stay" happens inside
// an async block.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn exercise_browser_back_stop_saves_partial_session() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/")).await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;
    follow_link(driver, "a[data-exercise-id='multiplications']").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-5", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(5)).await?;
    click(driver, "#button-skip").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    driver.back().await?;
    wait_for_css(
        driver,
        "dialog.leave-guard-dialog[open]",
        Duration::from_secs(5),
    )
    .await?;
    click(driver, "#leave-leave").await?;

    // Back out of a session returns to the exercise's own setup screen, and
    // choosing "Stop oefening" there must persist the partial session, not
    // silently discard it.
    wait_for_css(driver, "#page-setup:not([hidden])", Duration::from_secs(10)).await?;
    wait_for_css(driver, ".history-session", Duration::from_secs(10)).await?;
    // The guard is free again for the next session.
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(5)).await?;
    click(driver, "#button-skip").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;
    driver.back().await?;
    wait_for_css(
        driver,
        "dialog.leave-guard-dialog[open]",
        Duration::from_secs(5),
    )
    .await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn no_leave_guard_before_any_answer_home_link() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Click home without answering anything — no dialog should appear.
    click(driver, ".home-link").await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;

    let dialogs = driver
        .find_all(By::Css("dialog.leave-guard-dialog"))
        .await?;
    assert!(
        dialogs.is_empty(),
        "expected no leave-guard dialog when no answers have been given"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn no_leave_guard_before_any_answer_back_button() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    // Navigate from home so there is a real back-destination in history.
    driver.goto(app.url("/")).await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;
    follow_link(driver, "a[data-exercise-id='multiplications']").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Navigate back without answering anything — no sentinel was pushed, so
    // Back returns to the setup screen without any dialog, and the next Back
    // leaves the exercise.
    driver.back().await?;
    wait_for_css(driver, "#page-setup:not([hidden])", Duration::from_secs(10)).await?;
    driver.back().await?;
    wait_for_css(driver, ".exercise-list", Duration::from_secs(10)).await?;

    let dialogs = driver
        .find_all(By::Css("dialog.leave-guard-dialog"))
        .await?;
    assert!(
        dialogs.is_empty(),
        "expected no leave-guard dialog when no answers have been given"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn stop_with_no_answers_goes_to_setup_not_result() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-4", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Click "terug naar menu" before answering anything.  No stop-dialog should
    // appear, and the result screen (with a nonsensical 0 / 0 score) must not
    // be shown — we should land directly back on the setup form.
    click(driver, "#page-exercises .button-reset").await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    let result_headings = driver.find_all(By::Css("#result h3")).await?;
    assert!(
        result_headings.is_empty(),
        "expected no result screen when no answers have been given"
    );
    let dialogs = driver
        .find_all(By::Css("dialog.leave-guard-dialog"))
        .await?;
    assert!(
        dialogs.is_empty(),
        "expected no stop-dialog when no answers have been given"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn clock_set_mode_renders_interactive_widget() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/2/clock")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "input[name='ck'][value='lees']", false).await?;
    set_checkbox(driver, "input[name='ck'][value='zet']", true).await?;
    set_checkbox(driver, "input[name='ck'][value='zet-woorden']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, ".clock.interactive", Duration::from_secs(10)).await?;
    wait_for_css(driver, "#hour-inc", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

// Open the clock page in "zet" mode and return once the interactive clock is ready.
async fn open_clock_zet(driver: &thirtyfour::WebDriver, app: &TestApp) -> TestResult<()> {
    driver.goto(app.url("/2/clock")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "input[name='ck'][value='lees']", false).await?;
    set_checkbox(driver, "input[name='ck'][value='zet']", true).await?;
    set_checkbox(driver, "input[name='ck'][value='zet-woorden']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, ".clock.interactive", Duration::from_secs(10)).await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn clock_hand_drag_minute_hand_moves_correctly() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    open_clock_zet(driver, &app).await?;

    // Verify that tip circles exist for both hands, and that dragging the minute
    // tip to 3-o'clock (SVG 86, 50) moves only the minute — hour stays at 6.
    // We dispatch pointerdown directly on the tip element so the test is not
    // sensitive to which SVG element happens to be on top at pixel-level coords.
    let result = driver
        .execute(
            r#"
            const svg  = document.querySelector('.clock.interactive svg');
            const rect = svg.getBoundingClientRect();
            const scale = rect.width / 100;

            const minuteTip = svg.querySelector('.hand-hit-tip[data-hand="minute"]');
            const hourTip   = svg.querySelector('.hand-hit-tip[data-hand="hour"]');
            if (!minuteTip || !hourTip) return { error: 'tip elements missing' };

            // Drag minute hand to 3 o'clock: SVG (86, 50) → angle=90° → minute=15.
            const mRect = minuteTip.getBoundingClientRect();
            const startX = (mRect.left + mRect.right)  / 2;
            const startY = (mRect.top  + mRect.bottom) / 2;
            const newX = rect.left + 86 * scale;
            const newY = rect.top  + 50 * scale;

            minuteTip.dispatchEvent(new PointerEvent('pointerdown', {
                clientX: startX, clientY: startY,
                bubbles: true, cancelable: true, pointerId: 1, isPrimary: true,
            }));
            window.dispatchEvent(new PointerEvent('pointermove', {
                clientX: newX, clientY: newY,
                bubbles: true, pointerId: 1, isPrimary: true,
            }));
            window.dispatchEvent(new PointerEvent('pointerup', {
                bubbles: true, pointerId: 1, isPrimary: true,
            }));

            const clock = document.querySelector('.clock.interactive');
            return {
                minuteTipHand: minuteTip.dataset.hand,
                hourTipHand:   hourTip.dataset.hand,
                m: parseInt(clock.dataset.m ?? '-1', 10),
                h: parseInt(clock.dataset.h ?? '-1', 10),
            };
            "#,
            vec![],
        )
        .await?;

    let result = result.json();
    assert!(
        result.get("error").is_none(),
        "expected tip elements to be present, got: {:?}",
        result["error"]
    );
    assert_eq!(
        result["minuteTipHand"].as_str().unwrap_or(""),
        "minute",
        "minute tip circle must carry data-hand='minute'"
    );
    assert_eq!(
        result["hourTipHand"].as_str().unwrap_or(""),
        "hour",
        "hour tip circle must carry data-hand='hour'"
    );
    let m = result["m"].as_i64().unwrap_or(-1);
    let h = result["h"].as_i64().unwrap_or(-1);
    assert_eq!(
        m, 15,
        "dragging minute tip to 3-o'clock must set m=15, got {m}"
    );
    assert_eq!(
        h, 6,
        "dragging minute hand must not change the hour (expected 6), got {h}"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn clock_hand_drag_hour_hand_moves_independently() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    open_clock_zet(driver, &app).await?;

    // Drag the hour-hand tip to 3 o'clock (SVG 86, 50 → angle=90° → h=3).
    // The minute must remain unchanged at 0.
    let result = driver
        .execute(
            r#"
            const svg  = document.querySelector('.clock.interactive svg');
            const rect = svg.getBoundingClientRect();
            const scale = rect.width / 100;

            const hourTip = svg.querySelector('.hand-hit-tip[data-hand="hour"]');
            if (!hourTip) return { error: 'hour tip element missing' };

            const hRect  = hourTip.getBoundingClientRect();
            const startX = (hRect.left + hRect.right)  / 2;
            const startY = (hRect.top  + hRect.bottom) / 2;

            // 3 o'clock = SVG (86, 50) → angle=90° → h = round(90/30) = 3
            const newX = rect.left + 86 * scale;
            const newY = rect.top  + 50 * scale;

            hourTip.dispatchEvent(new PointerEvent('pointerdown', {
                clientX: startX, clientY: startY,
                bubbles: true, cancelable: true, pointerId: 1, isPrimary: true,
            }));
            window.dispatchEvent(new PointerEvent('pointermove', {
                clientX: newX, clientY: newY,
                bubbles: true, pointerId: 1, isPrimary: true,
            }));
            window.dispatchEvent(new PointerEvent('pointerup', {
                bubbles: true, pointerId: 1, isPrimary: true,
            }));

            const clock = document.querySelector('.clock.interactive');
            return {
                h: parseInt(clock.dataset.h ?? '-1', 10),
                m: parseInt(clock.dataset.m ?? '-1', 10),
            };
            "#,
            vec![],
        )
        .await?;

    let result = result.json();
    assert!(
        result.get("error").is_none(),
        "expected hour tip element, got: {:?}",
        result["error"]
    );
    let h = result["h"].as_i64().unwrap_or(-1);
    let m = result["m"].as_i64().unwrap_or(-1);
    assert_eq!(h, 3, "dragging hour tip to 3-o'clock must set h=3, got {h}");
    assert_eq!(
        m, 0,
        "dragging hour hand must not change the minute (expected 0), got {m}"
    );

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn thermometer_draw_mode_renders_interactive_widget() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/thermometer")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "input[name='tk'][value='teken']", true).await?;
    set_checkbox(driver, "input[name='tk'][value='schrijf']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(
        driver,
        ".thermo-svg-host.interactive",
        Duration::from_secs(10),
    )
    .await?;
    wait_for_css(driver, "#thermo-inc", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn skip_shows_correct_answer() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    // One wrong answer to reveal the skip button, then skip.
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_css(driver, "#button-skip", Duration::from_secs(10)).await?;
    click(driver, "#button-skip").await?;

    // The question must now be locked with the correct answer visible.
    wait_for_css(driver, "#exercise-content.locked", Duration::from_secs(5)).await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;
    let answer_text =
        wait_for_nonempty_text(driver, "#exercise-content .box", Duration::from_secs(5)).await?;
    assert!(
        answer_text.chars().any(|c| c.is_ascii_digit()),
        "expected the skip screen to show the correct answer, got: {answer_text:?}"
    );
    assert!(
        driver
            .find_all(By::Css("#exercise-content #answer"))
            .await?
            .is_empty(),
        "expected the answer input to be replaced by the review",
    );

    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "0 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

async fn skip_state(driver: &WebDriver) -> TestResult<String> {
    Ok(driver
        .find(By::Css("#button-skip"))
        .await?
        .attr("data-skip-state")
        .await?
        .unwrap_or_default())
}

async fn wait_for_skip_state(
    driver: &WebDriver,
    expected: &str,
    timeout: Duration,
) -> TestResult<()> {
    poll_until(
        &format!("#button-skip to reach data-skip-state={expected:?}"),
        timeout,
        || async { Ok(skip_state(driver).await? == expected) },
    )
    .await
}

/// Layout box of the skip button (offset* ignores transforms, so the
/// btn-lift hover nudge under the WebDriver cursor doesn't count as a move).
async fn skip_layout_box(driver: &WebDriver) -> TestResult<serde_json::Value> {
    Ok(driver
        .execute(
            "const b = document.getElementById('button-skip'); \
             return [b.offsetLeft, b.offsetTop, b.offsetWidth, b.offsetHeight];",
            vec![],
        )
        .await?
        .json()
        .clone())
}

async fn start_single_multiplication(app: &TestApp, driver: &WebDriver) -> TestResult<()> {
    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn skip_before_first_try_needs_a_second_press() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    start_single_multiplication(&app, driver).await?;

    // Available straight away — no wrong answer needed — but quiet.
    // (Polled: the play section fades in, and WebDriver counts opacity 0 as
    // not displayed.)
    let skip = driver.find(By::Css("#button-skip")).await?;
    poll_until(
        "#button-skip to be displayed before any attempt",
        Duration::from_secs(3),
        || async { Ok(skip.is_displayed().await?) },
    )
    .await?;
    assert_eq!(skip_state(driver).await?, "quiet");
    let quiet_box = skip_layout_box(driver).await?;

    // First press only arms it: nothing is revealed yet.
    click(driver, "#button-skip").await?;
    wait_for_skip_state(driver, "armed", Duration::from_secs(2)).await?;
    wait_for_text(
        driver,
        "#button-skip",
        "toon antwoord",
        Duration::from_secs(2),
    )
    .await?;
    assert!(
        driver.find_all(By::Css("#button-next")).await?.is_empty(),
        "a single press must not reveal the answer"
    );
    // Same slot, same size: arming never reflows the action row.
    assert_eq!(
        quiet_box,
        skip_layout_box(driver).await?,
        "skip button moved or resized when armed"
    );

    // Second press reveals the answer and records the question as missed.
    click(driver, "#button-skip").await?;
    wait_for_css(driver, "#exercise-content.locked", Duration::from_secs(5)).await?;
    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "0 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn armed_skip_stands_down_then_goes_one_press_after_wrong_answer() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    start_single_multiplication(&app, driver).await?;

    // Typing means the child is having a go: disarm.
    click(driver, "#button-skip").await?;
    wait_for_skip_state(driver, "armed", Duration::from_secs(2)).await?;
    set_input_value(driver, "#answer", "1").await?;
    wait_for_skip_state(driver, "quiet", Duration::from_secs(2)).await?;

    // Left alone, the armed state times out (3s for a pointer press).
    click(driver, "#button-skip").await?;
    wait_for_skip_state(driver, "armed", Duration::from_secs(2)).await?;
    wait_for_skip_state(driver, "quiet", Duration::from_secs(6)).await?;

    // After a real wrong attempt it is the plain one-press button again.
    set_input_value(driver, "#answer", "999").await?;
    click(driver, "#button-check").await?;
    wait_for_skip_state(driver, "full", Duration::from_secs(5)).await?;
    click(driver, "#button-skip").await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn max_attempts_forces_correct_answer() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-3", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // Submit three wrong answers — the third must trigger the forced review.
    for _ in 0..3 {
        set_input_value(driver, "#answer", "999").await?;
        click(driver, "#button-check").await?;
    }

    // Content must be locked with the correct answer shown and no answer input.
    wait_for_css(driver, "#exercise-content.locked", Duration::from_secs(5)).await?;
    wait_for_css(driver, "#button-next", Duration::from_secs(5)).await?;
    let answer_text = text_of(driver, "#exercise-content .box").await?;
    assert!(
        answer_text.chars().any(|c| c.is_ascii_digit()),
        "expected the forced review to show the correct answer, got: {answer_text:?}"
    );
    assert!(
        driver
            .find_all(By::Css("#exercise-content #answer"))
            .await?
            .is_empty(),
        "expected the answer input to be replaced after max attempts",
    );

    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "0 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn timeout_with_correct_typed_answer_counts_as_correct() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    set_checkbox(driver, "#time-mode", true).await?;
    set_checkbox(driver, "#deadline-on", true).await?;
    set_input_value(driver, "#deadline-seconds", "3").await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    let prompt =
        wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
    let answer = parse_product_answer(&prompt)?;
    set_input_value(driver, "#answer", &answer.to_string()).await?;

    // Deliberately do not click "antwoord" — the kid had the right value
    // typed but ran out of time. The deadline must still credit them.
    wait_for_css(driver, "#button-next", Duration::from_secs(10)).await?;

    let feedback = text_of(driver, "#exercise-feedback").await?;
    assert!(
        feedback.contains("tijd op"),
        "expected friendly 'tijd op' feedback, got: {feedback:?}"
    );
    assert!(
        !feedback.contains("te traag"),
        "should not show punitive 'te traag' when the typed answer was correct, got: {feedback:?}"
    );

    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "1 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn clear_chip_resets_and_refocuses_answer_input() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;

    // The wis chip floats absolutely in the exercise card's top-right
    // corner — it must NEVER wrap or touch the inputs themselves (that
    // disturbed layouts like splitsen's symmetric two-box row).
    wait_for_css(driver, "#exercise > .input-clear", Duration::from_secs(5)).await?;
    // Fresh question, nothing typed → chip is dormant (no `is-active`).
    assert!(
        driver
            .find_all(By::Css("#exercise > .input-clear.is-active"))
            .await?
            .is_empty(),
        "chip should be dormant before the child types anything",
    );
    // Crucial UX assertions: the chip must NOT live next to or inside
    // anything that affects inline layout, and must NOT sit in the action
    // row next to "antwoord".
    assert!(
        driver
            .find_all(By::Css(".exercise-actions .input-clear"))
            .await?
            .is_empty(),
        "the clear chip must not sit in the action row next to antwoord",
    );
    assert!(
        driver
            .find_all(By::Css(
                "#exercise-content .input-clear, #exercise-content .input-with-clear"
            ))
            .await?
            .is_empty(),
        "the clear chip must not be inside #exercise-content and must not wrap any input",
    );

    // Typing activates the chip.
    set_input_value(driver, "#answer", "42").await?;
    wait_for_css(
        driver,
        "#exercise > .input-clear.is-active",
        Duration::from_secs(5),
    )
    .await?;

    click(driver, "#exercise > .input-clear").await?;

    // After clicking, the input should be empty, the chip should go dormant
    // again, and focus should return to the answer field.
    let answer = driver.find(By::Css("#answer")).await?;
    let value = answer.prop("value").await?.unwrap_or_default();
    assert_eq!(value, "", "expected the answer input to be empty after wis");
    assert!(
        driver
            .find_all(By::Css("#exercise > .input-clear.is-active"))
            .await?
            .is_empty(),
        "chip should go dormant once the input is empty",
    );
    let focused_id = driver
        .execute("return document.activeElement?.id || '';", vec![])
        .await?
        .json()
        .as_str()
        .unwrap_or("")
        .to_owned();
    assert_eq!(
        focused_id, "answer",
        "expected the answer input to be focused after wis"
    );

    driver.clone().quit().await?;
    Ok(())
}

/// On a screen past setup, the bar's page crumb is a link back and the
/// screen has a crumb of its own; the link leaves like "terug naar menu",
/// asking first once a question is answered, and from the result. Back on setup, the page crumb
/// is where you are again, and no link.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn breadcrumb_names_each_screen_and_leads_back() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let timeout = Duration::from_secs(10);
    let page_crumb = ".exercise-bar a.page-crumb[href='/1/multiplications']";
    let current = ".exercise-bar .breadcrumb li[aria-current='page']";

    driver.goto(app.url("/1/multiplications")).await?;
    wait_for_css(driver, "#form-setup", timeout).await?;
    assert_eq!(text_of(driver, current).await?, "maaltafels");
    assert!(driver.find_all(By::Css(page_crumb)).await?.is_empty());

    set_input_value(driver, "#num-exercises", "2").await?;
    set_checkbox(driver, "#table-2", true).await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_text(driver, current, "oefenen", timeout).await?;
    let prompt = wait_for_nonempty_text(driver, "#exercise-content p", timeout).await?;
    let answer = parse_product_answer(&prompt)?;
    set_input_value(driver, "#answer", &answer.to_string()).await?;
    click(driver, "#button-check").await?;
    wait_for_text(driver, "#exercise-title", "oefening 2 van 2", timeout).await?;

    click(driver, page_crumb).await?;
    click(driver, "#stop-stay").await?;
    assert_eq!(text_of(driver, current).await?, "oefenen");
    // Stopping keeps the answered question: its result has a crumb too.
    click(driver, page_crumb).await?;
    click(driver, "#stop-confirm").await?;
    wait_for_text(driver, current, "resultaat", timeout).await?;
    click(driver, page_crumb).await?;
    wait_for_css(driver, "#page-setup:not([hidden])", timeout).await?;
    wait_for_text(driver, current, "maaltafels", timeout).await?;
    assert!(driver.find_all(By::Css(page_crumb)).await?.is_empty());
    assert!(
        driver
            .find_all(By::Css(".exercise-bar .screen-crumb"))
            .await?
            .is_empty()
    );

    driver.clone().quit().await?;
    Ok(())
}
