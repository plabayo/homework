// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

pub(crate) use std::time::{Duration, Instant};

pub(crate) use crate::support::a11y::check_a11y;
pub(crate) use crate::support::app::TestApp;
pub(crate) use crate::support::browser::BrowserHarness;
pub(crate) use rama::error::BoxError;
pub(crate) use thirtyfour::prelude::{By, WebDriver, WebElement};

pub(crate) type TestResult<T> = Result<T, BoxError>;

mod a11y;
mod advanced_mathbox;
mod app_shell;
mod clock_freeplay;
mod clock_french;
mod clock_play;
mod clock_seconds;
mod decimals;
mod exercise_flows;
mod flashcards_checking;
mod flashcards_decks;
mod flashcards_json;
mod flashcards_multiple;
mod flashcards_play;
mod flashcards_search;
mod fraction_sense;
mod fractions;
mod helpers;
mod history_view;
mod kind_weights;
mod language_banner;
mod leeskaarten;
mod percentages;
mod practice_viewport;
mod print_sheet;
mod review_context;
mod screens;
mod security_pwa;
mod show_all_outcomes;
mod time_sense;
mod woordenboek;
mod written_arithmetic;
