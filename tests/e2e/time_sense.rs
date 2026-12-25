// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::helpers::{
    click, set_checkbox, set_input_value, wait_for_css, wait_for_css_count, wait_for_text,
};
use super::{BrowserHarness, By, Duration, TestApp, TestResult, check_a11y};

const TIMEOUT: Duration = Duration::from_secs(10);
const PAGE: &str = "/1/time-sense";

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_hints_choices_and_saved_settings() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    for kind in ["day", "week", "near", "story"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    set_checkbox(driver, "input[name=practice][value=near]", true).await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    click(driver, "#form-setup button[type=submit]").await?;
    wait_for_css_count(driver, ".time-task .option", 2, TIMEOUT).await?;
    assert!(
        !driver
            .find(By::Css("#time-tip"))
            .await?
            .is_displayed()
            .await?
    );
    wait_for_text(driver, "#button-check", "antwoord", TIMEOUT).await?;
    let option = driver.find(By::Css(".time-task .option")).await?;
    let before = option.rect().await?;
    // The browser can paint the top layer before it dispatches toggle.
    // Check the first opening and a reopening with stale coordinates.
    for _ in 0..2 {
        let hidden = driver
            .execute(
                r#"
            const tip = document.querySelector('#time-tip');
            tip.showPopover();
            return getComputedStyle(tip).visibility === 'hidden';
        "#,
                vec![],
            )
            .await?;
        assert_eq!(hidden.json(), true);
        wait_for_css(driver, "#time-tip[data-positioned]", TIMEOUT).await?;
        assert!(
            driver
                .find(By::Css("#time-tip"))
                .await?
                .is_displayed()
                .await?
        );
        driver
            .execute("document.querySelector('#time-tip').hidePopover()", vec![])
            .await?;
    }
    click(driver, ".time-help").await?;
    wait_for_text(driver, "#time-tip", "Ga ", TIMEOUT).await?;
    assert!(
        driver
            .find_all(By::Css(".time-task .selected"))
            .await?
            .is_empty()
    );
    assert_eq!(before.y, option.rect().await?.y);
    check_a11y(driver).await?;
    driver
        .find(By::Css(".time-help"))
        .await?
        .send_keys(thirtyfour::prelude::Key::Escape)
        .await?;
    assert!(
        !driver
            .find(By::Css("#time-tip"))
            .await?
            .is_displayed()
            .await?
    );
    let days = [
        "maandag",
        "dinsdag",
        "woensdag",
        "donderdag",
        "vrijdag",
        "zaterdag",
        "zondag",
    ];
    let today = driver
        .find(By::XPath(
            "//span[@class='time-caption' and text()='vandaag']/following-sibling::span",
        ))
        .await?
        .text()
        .await?;
    let index = days
        .iter()
        .position(|&day| today.contains(day))
        .ok_or("weekday missing")?;
    let ask = driver.find(By::Css(".time-question")).await?.text().await?;
    let answer = days[(index
        + if ask.contains("eergisteren") {
            5
        } else if ask.contains("gisteren") {
            6
        } else if ask.contains("overmorgen") {
            2
        } else {
            1
        })
        % 7];
    click(driver, &format!(".option[data-value='{answer}']")).await?;
    wait_for_text(driver, ".time-calendar .time-gap", answer, TIMEOUT).await?;
    assert_eq!(before.y, option.rect().await?.y);
    click(driver, "#button-check").await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "input[name=practice][value=near]:checked", TIMEOUT).await?;
    set_checkbox(driver, "#hints", false).await?;
    click(driver, "#form-setup button[type=submit]").await?;
    wait_for_css_count(driver, ".time-task .option", 2, TIMEOUT).await?;
    assert!(driver.find_all(By::Css(".time-help")).await?.is_empty());
    click(driver, "#button-skip").await?;
    click(driver, "#button-skip").await?;
    wait_for_css(driver, ".time-task .review-correct", TIMEOUT).await?;
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_print_has_material_and_no_hints() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#button-print:not([hidden])", TIMEOUT).await?;
    // Include a three-choice prompt alongside the beginner questions.
    driver.execute_async(r#"
        const done = arguments[arguments.length - 1];
        const open = indexedDB.open("homework", 1);
        open.onsuccess = () => {
            const tx = open.result.transaction("sessions", "readwrite");
            const questions = Array.from({length: 4}, () => ({question: {kind: "generations"}, correct: true}));
            tx.objectStore("sessions").put({id: "time-print", exerciseId: "time-sense",
                finishedAt: Date.now(), total: 4, correct: 4, questions});
            tx.oncomplete = () => done(null);
        };
    "#, vec![]).await?;
    driver
        .execute(
            "document.dispatchEvent(new CustomEvent('homework:refresh-history'))",
            vec![],
        )
        .await?;
    wait_for_css(driver, ".history-recent .history-session", TIMEOUT).await?;
    let boxes = driver.find_all(By::Css("input[name=practice]")).await?;
    assert_eq!(boxes.len(), 9);
    let variants = 12;
    for item in &boxes {
        if !item.is_selected().await? {
            item.click().await?;
        }
    }
    set_input_value(driver, "#num-exercises", &variants.to_string()).await?;
    click(driver, "#button-print").await?;
    wait_for_css_count(driver, ".time-paper", variants, TIMEOUT).await?;
    wait_for_css_count(
        driver,
        ".time-paper-options span",
        2 * (variants - 2) + 1,
        TIMEOUT,
    )
    .await?;
    wait_for_css_count(driver, ".time-paper-order", 2, TIMEOUT).await?;
    wait_for_css(driver, ".time-paper .time-lives", TIMEOUT).await?;
    wait_for_css_count(driver, ".time-paper .time-calendar .time-gap", 2, TIMEOUT).await?;
    wait_for_text(
        driver,
        ".time-direction",
        "Kleur het bolletje naast het juiste antwoord.",
        TIMEOUT,
    )
    .await?;
    wait_for_text(driver, ".print-total", "12", TIMEOUT).await?;
    wait_for_css_count(driver, ".time-paper-options", variants - 2, TIMEOUT).await?;
    wait_for_css_count(driver, ".time-bank-paper span:nth-child(2)", 2, TIMEOUT).await?;
    let marked_choices = driver
        .execute(
            r#"
        return [...document.querySelectorAll(".time-paper-options")].every(options => {
            const first = options.firstElementChild.getBoundingClientRect();
            const horizontal = options.closest(".time-pair");
            return [...options.children].every(choice => {
                const mark = getComputedStyle(choice, "::before");
                return mark.content !== "none" && mark.borderRadius === "50%"
                    && mark.width === mark.height && parseFloat(mark.width) >= 18
                    && mark.borderTopStyle === "solid"
                    && (horizontal ? choice.getBoundingClientRect().top === first.top
                        : choice.getBoundingClientRect().left === first.left);
            });
        });
    "#,
            vec![],
        )
        .await?;
    assert_eq!(marked_choices.json(), true);
    for mode in ["circle", "write"] {
        if mode == "write" {
            click(driver, "input[name=print-mode][value=write]").await?;
            wait_for_text(
                driver,
                ".time-direction",
                "Schrijf het antwoord op de lijn.",
                TIMEOUT,
            )
            .await?;
        }
        let fits = driver.execute(r#"
            const papers = [...document.querySelectorAll(".time-paper")];
            return !document.querySelector(".print-sheet .time-help, .print-sheet #time-tip")
                && [...document.querySelectorAll(".time-bank-paper")].every(bank =>
                    bank.scrollWidth <= bank.clientWidth + 1
                    && bank.firstElementChild.offsetTop === bank.lastElementChild.offsetTop)
                && [...document.querySelectorAll(".time-pair")].every(pair => {
                    const number = pair.closest(".time-row").querySelector(".time-number").getBoundingClientRect();
                    const prompt = pair.firstElementChild.getBoundingClientRect();
                    const answer = pair.lastElementChild.getBoundingClientRect();
                    const gap = answer.top - prompt.bottom;
                    return Math.abs(number.top - prompt.top) < 1 && Math.abs(answer.left - prompt.left) < 1
                        && gap > 0 && gap < parseFloat(getComputedStyle(pair.closest(".time-row")).paddingBottom);
                })
                && [...document.querySelectorAll(".time-run, .time-calendar .time-gap")].every(step =>
                    step.querySelectorAll(".time-paper-options, .time-line").length === 1
                    && !step.textContent.includes("?"))
                && papers.every((row, i) => row.querySelector(".time-number").textContent === (i+1) + "."
                    && row.scrollWidth <= row.clientWidth + 1
                    && row.getBoundingClientRect().bottom <= row.closest(".print-page-body").getBoundingClientRect().bottom + 1)
                && [...document.querySelectorAll(".time-section")].every(section => {
                    const heading = section.querySelector(".time-direction");
                    return heading.offsetHeight > 0 && (!section.querySelector(".time-paper-order")
                        || heading.textContent.includes("volgorde"));
                });
        "#,vec![]).await?;
        assert_eq!(fits.json(), true, "{mode}");
    }
    wait_for_css_count(driver, ".time-line", variants - 2, TIMEOUT).await?;
    wait_for_css_count(driver, ".time-paper-order", 2, TIMEOUT).await?;
    assert!(
        driver
            .find_all(By::Css(".time-paper-options"))
            .await?
            .is_empty()
    );
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_commons_photos_use_the_browser_cache() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url(PAGE)).await?;
    set_checkbox(driver, "#time-mode", true).await?;
    let timer = driver.find(By::Css("#time-mode")).await?.rect().await?;
    let limit = driver.find(By::Css("#deadline-on")).await?.rect().await?;
    assert_eq!(timer.x, limit.x);
    assert!(limit.y > timer.y + timer.height);
    set_checkbox(driver, "#time-mode", false).await?;
    let credits = driver.find(By::Css("#time-credits")).await?;
    assert!(!credits.is_displayed().await?);
    click(driver, ".time-sources button").await?;
    wait_for_css_count(
        driver,
        "#time-credits:popover-open #photo-sources div",
        6,
        TIMEOUT,
    )
    .await?;
    assert!(credits.is_displayed().await?);
    click(driver, ".time-sources button").await?;
    assert!(!credits.is_displayed().await?);
    for kind in ["day", "week", "near"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    mock_commons(driver).await?;
    click(driver, "#form-setup button[type=submit]").await?;
    wait_for_css_count(driver, ".time-photo img[src^='blob:']", 1, TIMEOUT).await?;
    let image = driver
        .find(By::Css(".time-photo img"))
        .await?
        .rect()
        .await?;
    let task = driver.find(By::Css(".time-task")).await?.rect().await?;
    assert!((image.x + image.width / 2.0 - task.x - task.width / 2.0).abs() < 1.0);
    let cached = driver
        .execute(
            r#"
        return import("@homework").then(async ({wmLoad,wmRevokeExcept}) => {
            wmRevokeExcept([]);
            const files = [...new Set(window.titles)];
            window.fetch = () => { throw Error("offline"); };
            const urls = await Promise.all(files.map(wmLoad));
            return files.length === 1 && urls.every(url => url.startsWith("blob:"));
        });
    "#,
            vec![],
        )
        .await?;
    assert_eq!(cached.json(), true);
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_age_choices_fit_on_mobile() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.set_window_rect(0, 0, 360, 800).await?;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    for kind in ["day", "week", "near", "story"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    set_checkbox(driver, "input[name=practice][value=life]", true).await?;
    set_input_value(driver, "#num-exercises", "2").await?;
    click(driver, "#form-setup button[type=submit]").await?;
    wait_for_css(driver, ".time-task .option", TIMEOUT).await?;
    if driver.find_all(By::Css(".time-lives")).await?.is_empty() {
        click(driver, "#button-skip").await?;
        click(driver, "#button-skip").await?;
        click(driver, "#button-next").await?;
    }
    wait_for_css_count(driver, ".time-lives > div", 2, TIMEOUT).await?;
    wait_for_css_count(driver, ".time-task .option", 2, TIMEOUT).await?;
    click(driver, ".time-help").await?;
    wait_for_css(driver, "#time-tip:popover-open[style]", TIMEOUT).await?;
    let fits=driver.execute(r#"
        const tip = document.querySelector('#time-tip').getBoundingClientRect();
        const help = document.querySelector('.time-help').getBoundingClientRect();
        const answers = document.querySelector('.time-task .option-list').getBoundingClientRect();
        return tip.bottom <= help.top + 1 && help.bottom <= answers.top && tip.top >= 0 && [...document.querySelectorAll(".time-lives, .time-task, #time-tip")].every(el => {
            const rect = el.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1;
        });
    "#,vec![]).await?;
    assert_eq!(fits.json(), true);
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_sequence_previews_each_choice() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    for kind in ["week", "near", "story"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    click(driver, "#form-setup button[type=submit]").await?;
    // Four out of the eight distinct day questions use the timeline.
    for _ in 0..4 {
        if !driver.find_all(By::Css(".time-sky")).await?.is_empty() {
            break;
        }
        click(driver, "#button-skip").await?;
        click(driver, "#button-skip").await?;
        click(driver, "#button-next").await?;
    }
    wait_for_css_count(driver, ".time-sky .icon", 2, TIMEOUT).await?;
    let options = driver.find_all(By::Css(".time-task .option")).await?;
    assert_eq!(options.len(), 2);
    let before = options[0].rect().await?;
    for option in &options {
        let word = option.text().await?;
        option.click().await?;
        wait_for_text(driver, ".time-gap .time-word", &word, TIMEOUT).await?;
        assert_eq!(before.y, options[0].rect().await?.y);
    }
    wait_for_css_count(driver, ".time-sky .icon", 3, TIMEOUT).await?;
    driver.clone().quit().await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_order_cards_can_be_corrected_before_submitting() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.set_window_rect(0, 0, 390, 844).await?;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    for kind in ["day", "week", "near", "story"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    set_checkbox(driver, "input[name=practice][value=weekOrder]", true).await?;
    set_input_value(driver, "#num-exercises", "1").await?;
    click(driver, "#form-setup button[type=submit]").await?;
    wait_for_css(driver, ".time-bank .time-card", TIMEOUT).await?;
    wait_for_text(
        driver,
        ".time-cell:first-child .time-index",
        "eerste",
        TIMEOUT,
    )
    .await?;
    wait_for_text(
        driver,
        ".time-cell:nth-child(2) .time-index",
        "tweede",
        TIMEOUT,
    )
    .await?;
    let check = driver.find(By::Css("#button-check")).await?;
    assert!(!check.is_enabled().await?);
    let cards = driver.find_all(By::Css(".time-bank .time-card")).await?;
    let slots = driver.find_all(By::Css(".time-slot")).await?;
    assert_eq!(cards.len(), slots.len());
    assert!(slots.len() >= 2);
    driver
        .action_chain()
        .drag_and_drop_element(&cards[0], &slots[1])
        .perform()
        .await?;
    assert_eq!(slots[1].text().await?, cards[0].text().await?);
    cards[0].click().await?;
    wait_for_css_count(driver, ".time-bank .time-card", cards.len(), TIMEOUT).await?;
    check_a11y(driver).await?;
    for day in [
        "maandag",
        "dinsdag",
        "woensdag",
        "donderdag",
        "vrijdag",
        "zaterdag",
        "zondag",
    ] {
        let matches = driver
            .find_all(By::XPath(format!("//button[span[text()='{day}']]")))
            .await?;
        if let Some(card) = matches.first() {
            card.click().await?;
        }
    }
    assert!(check.is_enabled().await?);
    check.click().await?;
    wait_for_text(driver, "#result h3", "1 / 1", TIMEOUT).await?;
    driver.clone().quit().await?;
    Ok(())
}

async fn mock_commons(driver: &thirtyfour::WebDriver) -> TestResult<()> {
    // Substitute an existing icon for the remote thumbnail. Never call Commons in CI.
    driver.execute(r#"
        const original = window.fetch;
        window.titles = [];
        window.fetch = async (url, opts) => {
            if (String(url).startsWith("https://commons.wikimedia.org/")) {
                window.titles.push(new URL(url).searchParams.get("titles"));
                return Response.json({query:{pages:{1:{imageinfo:[{thumburl:"https://upload.wikimedia.org/test"}]}}}});
            }
            if (url === "https://upload.wikimedia.org/test") return original("/icon-192.png");
            return original(url, opts);
        };
    "#, vec![]).await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a browser and driver"]
async fn time_sense_growth_review_shows_the_photos_in_order() -> TestResult<()> {
    let app = TestApp::spawn()?;
    let browser = BrowserHarness::spawn().await?;
    let driver = &browser.driver;
    driver.goto(app.url(PAGE)).await?;
    wait_for_css(driver, "#form-setup", TIMEOUT).await?;
    for kind in ["day", "week", "near", "story"] {
        set_checkbox(
            driver,
            &format!("input[name=practice][value='{kind}']"),
            false,
        )
        .await?;
    }
    set_checkbox(driver, "input[name=practice][value=growthOrder]", true).await?;
    mock_commons(driver).await?;
    click(driver, "#form-setup button[type=submit]").await?;
    let mut orders = vec![];
    for _ in 0..2 {
        wait_for_css_count(driver, ".time-growth img", 3, TIMEOUT).await?;
        click(driver, "#button-skip").await?;
        click(driver, "#button-skip").await?;
        wait_for_css_count(driver, ".time-growth .time-given img", 3, TIMEOUT).await?;
        let order=driver.execute("return [...document.querySelectorAll('.time-table .time-card-word')].map(el=>el.textContent).join(' ')",vec![]).await?;
        orders.push(order.json().as_str().ok_or("missing order")?.to_owned());
        click(driver, "#button-next").await?;
    }
    orders.sort();
    assert_eq!(orders, ["ei kuiken kip", "zaadje plantje bloem"]);
    driver.clone().quit().await?;
    Ok(())
}
