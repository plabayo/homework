// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, set_checkbox, set_input_value, wait_for_css, wait_for_nonempty_text, wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult};

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser (Chrome/Edge/Firefox) and its driver; run via `just test-e2e`"]
async fn advanced_mathbox_addition_happy_path() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;

    driver.goto(app.url("/3/advanced-mathbox")).await?;
    wait_for_css(driver, "#form-setup", Duration::from_secs(10)).await?;

    set_input_value(driver, "#num-exercises", "1").await?;
    set_checkbox(driver, "input[name='practice'][value='som']", true).await?;
    set_checkbox(driver, "input[name='practice'][value='verschil']", false).await?;
    click(driver, "#form-setup button[type='submit']").await?;

    wait_for_css(driver, "#exercise-content #answer", Duration::from_secs(10)).await?;
    let prompt =
        wait_for_nonempty_text(driver, "#exercise-content p", Duration::from_secs(2)).await?;
    let compact = prompt.replace('\u{202f}', "");
    let terms = compact
        .split(|character: char| !character.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .map(str::parse::<u32>)
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(terms.len(), 2, "expected two terms in {prompt:?}");

    set_input_value(driver, "#answer", &(terms[0] + terms[1]).to_string()).await?;
    click(driver, "#button-check").await?;
    wait_for_text(driver, "#result h3", "1 / 1", Duration::from_secs(10)).await?;

    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn advanced_mathbox_preview_and_decimal_comparison() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let timeout = Duration::from_secs(10);
    driver.goto(app.url("/")).await?;
    let toggle = "[data-exercise-id='advanced-mathbox'] + .preview-toggle";
    wait_for_css(driver, toggle, timeout).await?;
    let before = driver.execute(r#"
        const button = document.querySelector("[data-exercise-id='advanced-mathbox'] + .preview-toggle");
        button.dispatchEvent(new PointerEvent("pointerenter", {pointerType:"mouse"}));
        return document.querySelectorAll(".exercise-preview[open]").length;
    "#, vec![]).await?;
    assert_eq!(before.json(), 0);
    click(driver, toggle).await?;
    wait_for_text(
        driver,
        "#preview-advanced-mathbox[open]",
        "100t + 5E",
        timeout,
    )
    .await?;
    click(driver, "#preview-advanced-mathbox .preview-close").await?;
    click(driver, "[data-exercise-id='advanced-mathbox']").await?;
    wait_for_css(driver, "#form-setup", timeout).await?;
    for kind in ["som", "verschil", "compare"] {
        set_checkbox(
            driver,
            &format!("input[name='practice'][value='{kind}']"),
            kind == "compare",
        )
        .await?;
    }
    click(driver, "input[name='maximum'][value='1000000']").await?;
    click(driver, "#include-decimals").await?;
    click(driver, "input[name='decimal-places'][value='3']").await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    click(driver, "#form-setup button[type='submit']").await?;
    wait_for_css(driver, ".advanced-comparison .option", timeout).await?;
    driver.execute(r#"
        const group = document.querySelector(".advanced-comparison");
        const [a,b] = group.querySelector("p").textContent.replace(/\s/g,"").replaceAll(",",".").split("?").map(Number);
        group.querySelectorAll(".option")[a < b ? 0 : a === b ? 1 : 2].click();
    "#, vec![]).await?;
    click(driver, "#button-check").await?;
    wait_for_text(driver, "#result h3", "1 / 1", timeout).await?;
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn advanced_mathbox_decimal_choices_and_mixed_round() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let timeout = Duration::from_secs(10);
    driver.goto(app.url("/3/advanced-mathbox")).await?;
    wait_for_css(driver, "#form-setup", timeout).await?;
    let digit = "input[name='practice'][value='digit']";
    click(driver, digit).await?;
    assert!(
        !driver
            .find(By::Css("#place-example"))
            .await?
            .is_displayed()
            .await?
    );
    click(driver, "#place-options summary").await?;
    wait_for_text(driver, "#place-example", "42", timeout).await?;
    click(driver, digit).await?;
    click(driver, "input[name='practice'][value='verschil']").await?;
    click(driver, "input[name='practice'][value='delen']").await?;
    click(driver, "#include-decimals").await?;
    let division = "input[name='decimal-kind'][value='delen']";
    assert!(!driver.find(By::Css(division)).await?.is_selected().await?);
    assert!(
        driver
            .find(By::Css("input[name='decimal-kind'][value='som']"))
            .await?
            .is_selected()
            .await?
    );
    assert!(
        !driver
            .find(By::Css("input[name='decimal-kind'][value='digit']"))
            .await?
            .is_displayed()
            .await?
    );
    click(driver, "#include-remainders").await?;
    click(driver, division).await?;
    assert!(
        driver
            .find(By::Css("input[name='decimal-position'][value='mixed']"))
            .await?
            .is_selected()
            .await?
    );
    let second = "input[name='decimal-position'][value='second']";
    click(driver, second).await?;
    let slider = driver.find(By::Css("#decimal-share")).await?;
    wait_for_text(driver, "#share-value", "50%", timeout).await?;
    assert!(
        driver
            .find(By::Css("#include-remainders"))
            .await?
            .is_displayed()
            .await?
    );
    slider.send_keys(thirtyfour::prelude::Key::End).await?;
    wait_for_text(driver, "#share-value", "100%", timeout).await?;
    assert!(
        !driver
            .find(By::Css("#include-remainders"))
            .await?
            .is_displayed()
            .await?
    );
    click(driver, division).await?;
    assert!(
        driver
            .find(By::Css("#include-remainders"))
            .await?
            .is_displayed()
            .await?
    );
    slider.send_keys(thirtyfour::prelude::Key::Left).await?;
    wait_for_text(driver, "#share-value", "95%", timeout).await?;
    set_input_value(driver, "#num-exercises", "4").await?;
    click(driver, "#form-setup button[type='submit']").await?;
    let mut decimals = 0;
    for index in 0..4 {
        wait_for_text(
            driver,
            "#exercise-title",
            &format!("oefening {} van 4", index + 1),
            timeout,
        )
        .await?;
        let prompt = wait_for_nonempty_text(driver, "#exercise-content p", timeout).await?;
        let divide = prompt.contains('÷');
        if prompt.contains(',') {
            assert!(!divide);
            let (left, right) = prompt.split_once('+').ok_or("expected an addition")?;
            assert!(!left.contains(',') && right.contains(','));
            decimals += 1;
        }
        driver
            .execute(
                r#"
            const [a,b] = document.querySelector('#exercise-content p').textContent
                .replace(/\s/g, "").replaceAll(",", ".").replace("=", "").split(/[+÷]/).map(Number);
            document.querySelector('#answer').value = arguments[0] ? String(Math.floor(a/b)) : (a+b).toFixed(arguments[1] ? 1 : 0);
            if (arguments[0]) document.querySelector('#answer-remainder').value = a%b || "";
        "#,
                vec![divide.into(), prompt.contains(',').into()],
            )
            .await?;
        click(driver, "#button-check").await?;
    }
    assert_eq!(decimals, 2);
    wait_for_text(driver, "#result h3", "4 / 4", timeout).await?;
    driver.goto(app.url("/3/advanced-mathbox")).await?;
    wait_for_css(driver, "#decimal-options:not([hidden])", timeout).await?;
    assert!(driver.find(By::Css(second)).await?.is_selected().await?);
    wait_for_text(driver, "#share-value", "95%", timeout).await?;
    assert!(!driver.find(By::Css(division)).await?.is_selected().await?);
    driver.clone().quit().await?;
    Ok(())
}
