// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

use super::Card;
use crate::service::{assets::ICON_SVG, exercises::ExerciseInfo, icons};

const BLUE: &str = "#245fcc";

fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn template(heading: &str, subtitle: &str, art: &str, home: bool, github: bool) -> String {
    let (width, height) = if github { (1280, 640) } else { (1200, 630) };
    let logo = ICON_SVG
        .split_once("</title>")
        .and_then(|(_, body)| body.split_once("</svg>"))
        .map_or("", |(body, _)| body);
    let baseline = if home { 454 } else { 411 };
    let subtitle_size = 36.min(1100 / subtitle.chars().count().max(1));
    let subtitle = escape(subtitle);
    format!(
        include_str!("card.svg"),
        width = width,
        height = height,
        logo = logo,
        heading = heading,
        baseline = baseline,
        subtitle_size = subtitle_size,
        subtitle = subtitle,
        art = art
    )
}

fn clock(x: u32, y: u32, scale: f32) -> String {
    let ticks = (0..60).map(|i| {
        let angle = i * 6;
        if i % 5 == 0 {
            let hour = if i == 0 {12} else {i / 5};
            let radians = (angle as f64).to_radians();
            let x = 117.0 * radians.sin();
            let y = 117.0_f64.mul_add(-radians.cos(), 10.0);
            format!(r#"<path transform="rotate({angle})" d="M0 -158V-142" stroke-width="5"/><text x="{x}" y="{y}" stroke="none">{hour}</text>"#)
        } else {
            format!(r##"<path transform="rotate({angle})" d="M0 -158V-152" stroke="#92aecc" stroke-width="2.5"/>"##)
        }
    }).collect::<String>();
    format!(
        r##"<g transform="translate({x} {y}) scale({scale})" stroke-linecap="round">
      <circle r="175" fill="white" stroke="{BLUE}" stroke-width="14"/>
      <g text-anchor="middle" font-size="29" stroke="#122b49">{ticks}</g>
      <path d="M0 0L-64 -45" stroke="#122b49" stroke-width="14"/>
      <path d="M0 0L81 -47" stroke="{BLUE}" stroke-width="10"/>
      <circle r="12" fill="{BLUE}"/><circle r="4" fill="white"/></g>"##
    )
}

fn quarters(x: u32, y: u32, scale: f32) -> String {
    format!(
        r#"<g transform="translate({x} {y}) scale({scale})">
        <rect width="256" height="52" stroke="{BLUE}" stroke-width="4" fill="white"/>
        <rect width="192" height="52" fill="{BLUE}"/>
        <path d="M64 1V51M128 1V51" stroke="white" stroke-width="3"/></g>"#
    )
}

pub(super) fn home(github: bool) -> Card {
    let heading = r#"<text x="68" y="284" font-size="78">Oefenen voor</text>
                    <text x="68" y="373" font-size="78">de basisschool</text>"#;
    let art = format!(
        r#"{}<text x="913" y="420" font-size="63" text-anchor="middle">7 × 8 = ?</text>{}"#,
        clock(986, 198, 0.73),
        quarters(785, 480, 1.0)
    );
    Card::new(if github {"github"} else {"home"},
        "Oefenen voor de basisschool. Een klok, 7 × 8 en een strook met drie van de vier delen gekleurd.".into(),
        template(heading,"Rekenen, kloklezen en taal.",&art,true,github))
}

fn centered(y: u32, size: u32, text: &str) -> String {
    format!(
        r#"<text x="942" y="{y}" text-anchor="middle" font-size="{size}">{}</text>"#,
        escape(text)
    )
}

fn thermometer() -> String {
    let ticks = (0..=20)
        .map(|i| {
            let y = 145 + 14 * i;
            if i % 5 == 0 {
                format!(
                    r#"<path d="M922 {y}h34"/><text x="976" y="{}" stroke="none">{}</text>"#,
                    y + 12,
                    20 - i
                )
            } else {
                format!(r#"<path d="M922 {y}h15"/>"#)
            }
        })
        .collect::<String>();
    format!(
        r##"<rect x="850" y="104" width="56" height="380" rx="28" fill="white" stroke="#122b49" stroke-width="8"/>
    <circle cx="878" cy="480" r="48" stroke="#122b49" stroke-width="8" fill="white"/>
    <path d="M878 243V480" stroke="{BLUE}" stroke-width="32"/><circle cx="878" cy="480" r="35" fill="{BLUE}"/>
    <g font-size="36" stroke="#122b49" stroke-width="4">{ticks}</g><text x="1050" y="157" font-size="36">°C</text>"##
    )
}

fn fallback(info: &ExerciseInfo, example: &str) -> String {
    let (view, body) = icons::symbol(info.icon.id()).unwrap_or(("0 0 24 24", ""));
    let size = 68.min(600 / example.chars().count().max(1));
    format!(
        r#"<svg x="834" y="132" width="216" height="216" viewBox="{view}" fill="none"
        stroke="{BLUE}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">{body}</svg>
        <text x="942" y="437" text-anchor="middle" font-size="{size}">{}</text>"#,
        escape(example)
    )
}

pub(super) fn exercise(info: &ExerciseInfo) -> Card {
    let mut chars = info.label.chars();
    let title = chars
        .next()
        .map(|c| c.to_uppercase().to_string())
        .unwrap_or_default()
        + chars.as_str();
    let size = 80.min(1050 / title.chars().count().max(1));
    let heading = format!(
        r#"<text x="68" y="334" font-size="{size}">{}</text>"#,
        escape(&title)
    );
    let (task, example) = info
        .preview
        .first()
        .copied()
        .unwrap_or(("Oefen mee", info.label));
    let card_description;
    let (prompt, description, art) = match info.id {
        "clock" => (
            "Hoe laat is het?",
            "Een analoge klok met de wijzers op tien over tien.",
            clock(939, 317, 1.08),
        ),
        "digital-clock" => (
            "Hoe zeg je deze tijd?",
            "15:15",
            format!(
                r##"<rect x="755" y="212" width="375" height="206" rx="25" fill="#122b49"/><g fill="white">{}</g>"##,
                centered(352, 108, "15:15")
            ),
        ),
        "thermometer" => (
            "Hoeveel graden is het?",
            "Een thermometer met de vloeistof tot drie streepjes boven 10 °C.",
            thermometer(),
        ),
        "advanced-mathbox" => (
            "Wat is de waarde van de 2?",
            "12 030 met de 2 onderstreept.",
            format!(
                r#"<g font-size="108" transform="translate(758 296)">
          <text>1</text><text x="72" fill="{BLUE}">2</text><text x="168" letter-spacing="12">030</text>
          <path d="M76 20H127M102 40V93m-13 -13 13 13 13 -13" stroke="{BLUE}" stroke-width="6" fill="none"/>
          <text x="102" y="173" font-size="65" text-anchor="middle" fill="{BLUE}">?</text></g>"#
            ),
        ),
        "written-arithmetic" => (
            "Tel op onder elkaar.",
            "248 + 175",
            format!(
                r#"<g text-anchor="end" font-size="93" letter-spacing="16">
          <text x="1100" y="234">248</text><text x="1100" y="335">175</text><text x="885" y="335">+</text>
          <path d="M790 367H1095" stroke="{BLUE}" stroke-width="7"/><text x="1100" y="465" fill="{BLUE}">?</text></g>"#
            ),
        ),
        "fractions" => (
            "Hoeveel is drie vierde van 20?",
            "Een strook met drie van de vier delen gekleurd.",
            quarters(771, 210, 1.34) + &centered(421, 62, "¾ van 20 = ?"),
        ),
        "fraction-sense" => (
            "Welke breuk is groter?",
            "Een half of een derde?",
            format!(
                r#"<g stroke="{BLUE}" stroke-width="6" fill="white">
            <rect x="780" y="173" width="324" height="64"/><rect x="780" y="396" width="324" height="64"/>
            <path d="M780 173h162v64H780zM780 396h108v64H780z" fill="{BLUE}"/><path d="M996 396v64"/></g>{}"#,
                centered(344, 76, "½  ?  ⅓")
            ),
        ),
        "percentages" => (
            "Hoeveel procent is gekleurd?",
            "Een kwart van een cirkel is gekleurd.",
            format!(
                r#"<circle cx="942" cy="286" r="134" fill="white" stroke="{BLUE}" stroke-width="6"/>
          <path d="M942 286V152A134 134 0 0 1 1076 286Z" fill="{BLUE}"/>{}"#,
                centered(510, 68, "? %")
            ),
        ),
        "decimals" => (
            "Welk getal ontbreekt?",
            "0,2 en 0,4 met een vraagteken ertussen.",
            format!(
                r##"<path d="M764 309H1120M804 284V334M1080 284V334" stroke="#122b49" stroke-width="7"/>
          <path d="M942 284V334" stroke="{BLUE}" stroke-width="7"/><g font-size="58" text-anchor="middle"><text x="804" y="404">0,2</text>
          <text x="1080" y="404">0,4</text><text x="942" y="247" fill="{BLUE}" font-size="83">?</text></g>"##
            ),
        ),
        "multiplications" => ("Ken jij de tafels?", example, centered(348, 86, example)),
        "mathbox" => ("Welk getal ontbreekt?", example, centered(348, 74, example)),
        "flashcards" if let [(_, front), (_, back), ..] = info.preview => {
            card_description = format!("Voorkant: {front} Achterkant: {back}.");

            (
                "Oefen met je eigen kaartjes.",
                card_description.as_str(),
                format!(
                    r##"<g transform="rotate(-6 923 207)">
                    <rect x="755" y="106" width="336" height="202" rx="18" fill="white" stroke="{BLUE}" stroke-width="6"/>
                    <text x="923" y="229" font-size="66" text-anchor="middle">{}</text>
                    </g>
                    <g transform="rotate(5 952 430)">
                    <rect x="784" y="329" width="336" height="202" rx="18" fill="{BLUE}"/>
                    <text x="952" y="452" font-size="64" text-anchor="middle" fill="white">{}</text>
                    </g>
                    <path d="M1088 255q80 45 11 113m-2 -37 2 37 36 -6" stroke="#122b49" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"##,
                    escape(front),
                    escape(back)
                ),
            )
        }
        "leeskaarten" => (
            "Lees de klank en het woord.",
            example,
            format!(
                r#"<g text-anchor="middle" font-size="104"><text x="942" y="254" fill="{BLUE}">oe</text><text x="942" y="400">b<tspan fill="{BLUE}">oe</tspan>k</text></g>"#
            ),
        ),
        "woordenboek" => (
            "Zoek een woord of gezegde.",
            example,
            fallback(info, example),
        ),
        _ => (task, example, fallback(info, example)),
    };
    Card::new(
        info.id,
        format!("{title}. {prompt} {description}"),
        template(&heading, prompt, &art, false, false),
    )
}
