// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, collect_hrefs, poll_until, set_checkbox, set_phone_viewport, wait_for_css, wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, WebDriver};

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and its driver; run via `just test-e2e`"]
async fn every_exercise_keeps_practice_in_the_visible_viewport() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    let timeout = Duration::from_secs(5);
    set_phone_viewport(driver).await?;
    driver.goto(app.url("/")).await?;
    let routes = collect_hrefs(
        driver
            .find_all(By::Css(".exercise-list a[data-exercise-id]"))
            .await?,
    )
    .await?;
    assert!(!routes.is_empty());
    for route in routes {
        driver.goto(app.url(&route)).await?;
        wait_for_css(driver, "#form-setup", timeout).await?;
        if route.ends_with("/multiplications") {
            set_checkbox(driver, "#table-2", true).await?;
        } else if route.ends_with("/flashcards") {
            click(
                driver,
                "[data-deck-id='__example_french__'] .deck-select-btn",
            )
            .await?;
        } else if route.ends_with("/clock") {
            set_checkbox(driver, "input[value='zet']", false).await?;
            set_checkbox(driver, "input[value='zet-woorden']", false).await?;
            click(driver, "input[name=answer][value=fill]").await?;
        } else if route.ends_with("/thermometer") {
            set_checkbox(driver, "input[value='teken']", false).await?;
        } else if route.ends_with("/mathbox") {
            set_checkbox(driver, "input[value='som']", false).await?;
            set_checkbox(driver, "input[value='verschil']", false).await?;
        }
        click(driver, "#form-setup button[type=submit]").await?;
        wait_for_css(
            driver,
            "#page-exercises:not([hidden]) #exercise-content > *",
            timeout,
        )
        .await?;
        for (height, offset) in [(760, 0), (362, 0), (362, 35)] {
            set_visual_viewport(driver, height, offset).await?;
            if height == 362 && offset == 0 {
                // UIKit can pan to the focused field after its final viewport
                // event. No resize fires after this document-only scroll.
                driver
                    .execute_async(
                        r#"
                    const done = arguments[arguments.length - 1];
                    setTimeout(() => { window.scrollTo(0, 0); done(); }, 120);
                "#,
                        vec![],
                    )
                    .await?;
            }
            check_practice_layout(driver, &route, offset).await?;
        }

        // Advance while the keyboard is still up, then dismiss it on the
        // next question. A correct first layout alone cannot catch stale positions.
        click(driver, "#button-skip").await?;
        click(driver, "#button-skip").await?;
        click(driver, "#button-next").await?;
        wait_for_text(driver, "#exercise-title", "oefening 2 van", timeout).await?;
        check_practice_layout(driver, &route, 35).await?;
        set_visual_viewport(driver, 760, 0).await?;
        check_practice_layout(driver, &route, 0).await?;
    }
    driver.clone().quit().await?;
    Ok(())
}

/// Safari can resize and then pan the visual viewport independently of
/// layout. A desktop window resize changes both and misses this regression.
async fn set_visual_viewport(driver: &WebDriver, height: u32, offset: u32) -> TestResult<()> {
    driver
        .execute(
            r#"
        const [height, offset] = arguments;
        Object.defineProperties(visualViewport, {
            height: { configurable: true, value: height },
            // On iOS offsetTop can still include the previous document scroll.
            offsetTop: { configurable: true, value: offset > 0 ? offset + 107 : 0 },
            pageTop: { configurable: true, get: () => scrollY + offset }
        });
        visualViewport.dispatchEvent(new Event(offset ? 'scroll' : 'resize'));
    "#,
            vec![height.into(), offset.into()],
        )
        .await?;
    Ok(())
}

async fn check_practice_layout(driver: &WebDriver, route: &str, top: u32) -> TestResult<()> {
    const VISIBLE: &str = r#"
        const box = document.querySelector('#exercise').getBoundingClientRect();
        const content = document.querySelector('#exercise-content');
        const submit = document.querySelector('#button-check');
        const action = submit.getBoundingClientRect();
        const top = arguments[0], bottom = top + visualViewport.height;
        if (!submit.hidden && (action.top < top - 1 || action.bottom > bottom + 1)) return false;
        const input = content.contains(document.activeElement)
            ? document.activeElement : content.querySelector('input:not([type=hidden])');
        if (input) {
            const field = input.getBoundingClientRect();
            if (field.top < top - 1 || field.bottom > (submit.hidden ? bottom : action.top) + 1) return false;
        }
        // Require the whole card for compact questions and for the text,
        // split, clock-reading and thermometer-reading keyboard regressions.
        if (box.height + 8 <= visualViewport.height
            || content.querySelector('.flash-question,.split-stack,.time-pair,.thermo-input')) {
            return box.top >= top - 1 && box.bottom <= bottom + 1;
        }
        const question = content.getBoundingClientRect();
        return question.bottom > top && question.top < bottom;
    "#;
    let label = format!("the question, answer and submit to be visible on {route}");
    let visible = poll_until(&label, Duration::from_secs(5), || async {
        Ok(driver.execute(VISIBLE, vec![top.into()]).await?.json() == true)
    })
    .await;
    if let Err(error) = visible {
        let bounds = driver
            .execute(
                r#"
            const bounds = { offsetTop: visualViewport.offsetTop, pageTop: visualViewport.pageTop, scrollY, height: visualViewport.height };
            for (const selector of ['#exercise', '#exercise-feedback', '#exercise-content',
                     '#exercise-content .clock', '#exercise-content .thermo', 'input:focus', '#button-check']) {
                const rect = document.querySelector(selector)?.getBoundingClientRect();
                if (rect) bounds[selector] = [rect.top, rect.bottom];
            }
            return bounds;
        "#,
                vec![],
            )
            .await?;
        return Err(format!("{error}: {}", bounds.json()).into());
    }
    Ok(())
}
