// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use thirtyfour::prelude::Key;

use super::helpers::{click, set_checkbox, set_input_value, wait_for_css, wait_for_text};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver, check_a11y};

const TIMEOUT: Duration = Duration::from_secs(10);
const FRENCH: &str = "input[name='clock-language'][value='fr']";
const DUTCH: &str = "input[name='clock-language'][value='nl']";
const START: &str = "#form-setup button[type='submit']";
const CHECK: &str = "#button-check";
const WORD_INPUT: &str = "#answer-words[lang='fr-BE']";
const INSTRUCTION: &str = "#exercise-feedback button.clock-instruction";
const FRENCH_INSTRUCTION: &str =
    "#exercise-feedback .clock-instruction [lang='fr-BE']:not([hidden])";
const DUTCH_INSTRUCTION: &str =
    "#exercise-feedback .clock-instruction [lang='nl-BE']:not([hidden])";

async fn check_instruction_translation(
    driver: &WebDriver,
    french: &str,
    dutch: &str,
) -> TestResult<()> {
    wait_for_text(driver, FRENCH_INSTRUCTION, french, TIMEOUT).await?;
    click(driver, INSTRUCTION).await?;
    wait_for_text(driver, DUTCH_INSTRUCTION, dutch, TIMEOUT).await?;
    driver
        .find(By::Css(INSTRUCTION))
        .await?
        .send_keys(Key::Enter)
        .await?;
    wait_for_text(driver, FRENCH_INSTRUCTION, french, TIMEOUT).await?;
    Ok(())
}

async fn configure_french(driver: &WebDriver) -> TestResult<()> {
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    assert!(driver.find(By::Css(DUTCH)).await?.is_selected().await?);
    wait_for_css(
        driver,
        "#form-setup > fieldset:last-of-type input[name='clock-language']",
        TIMEOUT,
    )
    .await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    click(driver, FRENCH).await?;
    // Leave the deck's shuffle in order so the target is predictable.
    driver
        .execute("Math.random = () => 0.99999;", vec![])
        .await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn analog_clock_french_typing_choices_and_retry() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/2/clock")).await?;
    configure_french(driver).await?;
    click(driver, "input[name='granularity'][value='quarter']").await?;
    set_checkbox(driver, "input[name='ck'][value='zet']", false).await?;
    set_checkbox(driver, "input[name='ck'][value='zet-woorden']", false).await?;
    click(driver, "input[name='answer'][value='fill']").await?;
    click(driver, START).await?;
    wait_for_css(driver, WORD_INPUT, TIMEOUT).await?;
    check_instruction_translation(driver, "Quelle heure est-il ?", "Hoe laat is het?").await?;
    check_a11y(driver).await?;

    set_input_value(driver, WORD_INPUT, "onze heures moins le quart").await?;
    for _ in 0..3 {
        click(driver, CHECK).await?;
    }
    let correction = "#exercise-content .clock-word-correction li:first-child";
    wait_for_text(
        driver,
        correction,
        "Il est douze heures moins le quart",
        TIMEOUT,
    )
    .await?;
    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "0 / 1", TIMEOUT).await?;

    click(driver, "#review-button-repeat").await?;
    wait_for_css(driver, WORD_INPUT, TIMEOUT).await?;
    set_input_value(driver, WORD_INPUT, "douze heurs moins le quart").await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, "#exercise-feedback", "Goed!", TIMEOUT).await?;
    wait_for_text(
        driver,
        correction,
        "Il est douze heures moins le quart",
        TIMEOUT,
    )
    .await?;
    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    assert!(driver.find(By::Css(FRENCH)).await?.is_selected().await?);
    click(driver, "input[name='answer'][value='multiple']").await?;
    click(driver, START).await?;
    let option = "#exercise-content .option[lang='fr-BE'][data-value='%7B%22h%22%3A11%2C%22m%22%3A45%2C%22s%22%3A0%7D']";
    wait_for_text(driver, option, "Il est", TIMEOUT).await?;
    click(driver, option).await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    set_checkbox(driver, "input[name='ck'][value='lees']", false).await?;
    set_checkbox(driver, "input[name='ck'][value='zet-woorden']", true).await?;
    click(driver, "input[name='granularity'][value='hour']").await?;
    click(driver, START).await?;
    check_instruction_translation(driver, "Place les aiguilles.", "Zet de wijzers.").await?;
    click(driver, CHECK).await?;
    click(driver, INSTRUCTION).await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, DUTCH_INSTRUCTION, "Zet de wijzers.", TIMEOUT).await?;
    wait_for_text(
        driver,
        "#exercise-feedback > [lang='fr-BE']",
        "Il est onze heures",
        TIMEOUT,
    )
    .await?;
    for _ in 0..5 {
        click(driver, "#hour-inc").await?;
    }
    click(driver, CHECK).await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    set_checkbox(driver, "input[name='ck'][value='lees']", true).await?;
    set_checkbox(driver, "input[name='ck'][value='zet-woorden']", false).await?;
    click(driver, "#button-print").await?;
    wait_for_text(
        driver,
        "#print-sheet .print-prompt[lang='fr-BE']",
        "Quelle heure est-il ?",
        TIMEOUT,
    )
    .await?;
    wait_for_css(driver, "#print-sheet .print-write-line", TIMEOUT).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn digital_clock_french_choices_typing_and_numeric_entry() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/2/digital-clock")).await?;
    wait_for_css(driver, "#french-word-options[hidden]", TIMEOUT).await?;
    configure_french(driver).await?;
    wait_for_css(
        driver,
        "#french-word-options:not([hidden]):not([disabled])",
        TIMEOUT,
    )
    .await?;
    set_checkbox(driver, "input[name='dir'][value='words-to-digital']", false).await?;
    click(driver, START).await?;
    check_instruction_translation(driver, "Quelle heure est-il ?", "Hoe laat is het?").await?;
    wait_for_text(driver, "#exercise-content .dclock", "00:00", TIMEOUT).await?;
    click(
        driver,
        ".option[lang='fr-BE'][data-value='Il%20est%20minuit']",
    )
    .await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    click(driver, "input[name='french-answer'][value='fill']").await?;
    click(driver, START).await?;
    wait_for_css(driver, WORD_INPUT, TIMEOUT).await?;
    set_input_value(driver, WORD_INPUT, "zero heure").await?;
    click(driver, CHECK).await?;
    wait_for_text(
        driver,
        ".clock-word-correction li:first-child",
        "Il est zéro heure",
        TIMEOUT,
    )
    .await?;
    click(driver, "#button-next").await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    set_checkbox(driver, "input[name='dir'][value='digital-to-words']", false).await?;
    set_checkbox(driver, "input[name='dir'][value='words-to-digital']", true).await?;
    wait_for_css(driver, "#french-word-options[hidden][disabled]", TIMEOUT).await?;
    click(driver, "input[name='answer'][value='fill']").await?;
    click(driver, START).await?;
    check_instruction_translation(
        driver,
        "Écris l’heure en chiffres.",
        "Schrijf de tijd in cijfers.",
    )
    .await?;
    click(driver, INSTRUCTION).await?;
    wait_for_text(
        driver,
        ".dclock-label[lang='fr-BE']",
        "Il est zéro heure",
        TIMEOUT,
    )
    .await?;
    set_input_value(driver, "#answer-h", "99").await?;
    set_input_value(driver, "#answer-m", "00").await?;
    click(driver, CHECK).await?;
    wait_for_text(
        driver,
        "#exercise-feedback",
        "Geef een geldige tijd in",
        TIMEOUT,
    )
    .await?;
    set_input_value(driver, "#answer-h", "00").await?;
    wait_for_text(
        driver,
        DUTCH_INSTRUCTION,
        "Schrijf de tijd in cijfers.",
        TIMEOUT,
    )
    .await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    click(driver, "#result .button-reset").await?;
    click(driver, "input[name='answer'][value='multiple']").await?;
    click(driver, START).await?;
    check_instruction_translation(driver, "Choisis la bonne heure.", "Kies de juiste tijd.")
        .await?;
    wait_for_text(driver, "#exercise-content .option", "00:00", TIMEOUT).await?;
    click(driver, "#exercise-content .option").await?;
    click(driver, CHECK).await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;

    driver.goto(app.url("/2/digital-clock")).await?;
    assert!(driver.find(By::Css(FRENCH)).await?.is_selected().await?);
    set_checkbox(driver, "input[name='dir'][value='digital-to-words']", true).await?;
    wait_for_css(driver, "#french-word-options:not([hidden])", TIMEOUT).await?;
    assert!(
        driver
            .find(By::Css("input[name='french-answer'][value='fill']"))
            .await?
            .is_selected()
            .await?
    );

    driver.clone().quit().await?;
    Ok(())
}
