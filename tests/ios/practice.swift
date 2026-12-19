// Copyright (C) 2024-2026 Plabayo
// See LICENSE in the repository root for details.
// Source-available; non-commercial use only.

import Foundation
import Vision

// Run against regular Safari. Browser automation can focus a field with the
// software keyboard suppressed, which misses the iOS touch-submit regression.
let udid = CommandLine.arguments[1]
let baseURL = CommandLine.arguments[2]
let axe = ProcessInfo.processInfo.environment["AXE"] ?? "axe"
let screenshot = URL(fileURLWithPath: ProcessInfo.processInfo.environment["RUNNER_TEMP"] ?? NSTemporaryDirectory())
    .appendingPathComponent("practice-screen.png")

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

@discardableResult
func run(_ args: [String]) throws -> Data {
    let proc = Process(), pipe = Pipe()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    proc.arguments = args
    proc.standardOutput = pipe
    try proc.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    proc.waitUntilExit()
    guard proc.terminationStatus == 0 else { throw Failure("Failed: \(args.joined(separator: " "))") }
    return data
}

// A cold or busy simulator answers late: its tooling fails for a moment, or a
// key is not in the accessibility tree yet. Such a call is made again; one
// that keeps failing still fails the test.
@discardableResult
func retrying<T>(_ attempts: Int, every delay: TimeInterval, _ body: () throws -> T) throws -> T {
    var attempt = 1
    while true {
        do {
            return try body()
        } catch {
            if attempt >= attempts { throw error }
            fputs("Attempt \(attempt) of \(attempts) failed, trying again: \(error)\n", stderr)
            attempt += 1
            Thread.sleep(forTimeInterval: delay)
        }
    }
}

struct Displays: Decodable {
    struct Screen: Decodable { let width, height: CGFloat }
    struct Result: Decodable { let activeScreen: Screen }
    struct DataEnvelope: Decodable { let result: Result }
    let data: DataEnvelope
}
let screen = try retrying(6, every: 5) {
    try JSONDecoder().decode(Displays.self, from: run([axe, "--output", "json", "displays", "--udid", udid])).data.result.activeScreen
}

struct Label {
    let text: String
    let x, y: CGFloat
}

func labels() throws -> [Label] {
    try run(["xcrun", "simctl", "io", udid, "screenshot", screenshot.path])
    let request = VNRecognizeTextRequest()
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(url: screenshot).perform([request])
    return (request.results ?? []).compactMap { item in
        guard let text = item.topCandidates(1).first?.string.lowercased() else { return nil }
        return Label(text: text, x: item.boundingBox.midX * screen.width, y: (1 - item.boundingBox.midY) * screen.height)
    }
}

func tap(x: CGFloat, y: CGFloat) throws {
    // AXe's automatic tap inspects the target through accessibility first.
    // A screenshot already gives us the point, even when that lookup fails.
    try run([axe, "touch", "--udid", udid, "-x", String(Int(x)), "-y", String(Int(y)), "--down", "--up"])
}

func tap(_ label: Label) throws {
    try tap(x: label.x, y: label.y)
}

struct Node: Decodable {
    let AXLabel: String?
    let children: [Node]?
    func contains(_ label: String) -> Bool {
        AXLabel == label || children?.contains(where: { $0.contains(label) }) == true
    }
}

func nativeControls() throws -> [Node] {
    let tree = try run([axe, "describe-ui", "--minimal-keys", "--udid", udid])
    return try JSONDecoder().decode([Node].self, from: tree)
}

func nativeControlsInclude(_ labels: [String]) throws -> Bool {
    let roots = try nativeControls()
    return labels.allSatisfy { label in roots.contains(where: { $0.contains(label) }) }
}

func openSafari() throws {
    // The tip's close button sits directly over a deck's delete button.
    // On slow runners the tip may vanish between screenshot and touch.
    // Handle first launch on a plain text page with no controls underneath.
    try run(["xcrun", "simctl", "openurl", udid, baseURL + "/robots.txt"])

    // AXe reads the application frame to orient even a coordinate touch.
    // On a cold runner the screen can be visible before that read works.
    // Wait here, before locating a target that might move during startup.
    try retrying(8, every: 3) {
        guard try !nativeControls().isEmpty else {
            throw Failure("Waiting for the simulator accessibility tree.")
        }
    }
    try retrying(10, every: 2) {
        let visible = try labels()
        if let tip = visible.first(where: { $0.text.contains("view bookmarks") }) {
            try tap(x: screen.width * 0.90, y: tip.y)
            throw Failure("Waiting for Safari's first-run tip to close.")
        }
        guard visible.contains(where: { $0.text.contains("sitemap") || $0.text.contains("allow") || $0.text.contains("user-agent") }) else {
            throw Failure("Waiting for Safari to display robots.txt.")
        }
    }
}

func startPractice() throws {
    let deadline = Date().addingTimeInterval(5 * 60)
    var lastLabels: [String] = []
    var deckReady = false
    while Date() < deadline {
        let visible = try labels()
        lastLabels = visible.map { $0.text }
        // The server-rendered “flitskaarten” breadcrumb appears before the
        // deck loads. Wait for the deck or its controls before swiping, then
        // keep scrolling even when the heading has moved off screen.
        if lastLabels.contains(where: { $0.contains("woordjes") || $0.contains("oefen") }) {
            deckReady = true
        }
        guard deckReady else {
            Thread.sleep(forTimeInterval: 1)
            continue
        }
        if let start = visible.first(where: { $0.text.contains("start met oefenen") && $0.y < screen.height - 100 }) {
            try tap(start)
            return
        }
        try retrying(3, every: 1) {
            try run([axe, "swipe", "--udid", udid, "--start-x", "170", "--start-y", "570", "--end-x", "170", "--end-y", "305", "--duration", "0.4"])
        }
        Thread.sleep(forTimeInterval: 0.8)
    }
    throw Failure("Could not start practice in Safari. Found \(lastLabels). Screenshot: \(screenshot.path)")
}

let answers = ["chat":"kat", "chien":"hond", "maison":"huis", "école":"school",
               "livre":"boek", "ami":"vriend", "eau":"water", "rouge":"rood"]

func checkQuestion(_ index: Int) throws -> String {
    var lastLabels: [String] = []
    // By the clock, not by a number of looks: one look takes a screenshot
    // and reads it, which is slow on a busy machine.
    let deadline = Date().addingTimeInterval(60)
    while Date() < deadline {
        let visible = try labels()
        lastLabels = visible.map { $0.text }
        // A new simulator shows Apple's slide-to-type tutorial on first use.
        if let intro = visible.first(where: { $0.text == "continue" }) {
            try tap(intro)
        } else if visible.contains(where: { $0.text.contains("oefening \(index) van") }),
                  let answer = visible.compactMap({ answers[$0.text] }).first,
                  visible.contains(where: { $0.text == "antwoord" }),
                  visible.contains(where: { $0.text.contains("jouw antwoord") }),
                  (try? nativeControlsInclude(["q", "p", "delete"])) == true {
            return answer
        }
        Thread.sleep(forTimeInterval: 0.3)
    }
    throw Failure("Question \(index), answer field, submit and native keyboard must be visible together. Found \(lastLabels). Screenshot: \(screenshot.path)")
}

do {
    try openSafari()
    try run(["xcrun", "simctl", "openurl", udid, baseURL + "/extra/flashcards#deck=__example_french__"])
    try startPractice()
    for index in 1...2 {
        let answer = try checkQuestion(index)
        // AXe's 'type' simulates a hardware keyboard. Tap the native software
        // keys so a collapsed keyboard or a covered submit button fails the test.
        // A key that is not found was not tapped, so asking again types
        // nothing twice. A keyboard that collapsed stays gone and still fails.
        for letter in answer {
            try retrying(10, every: 1) {
                try run([axe, "tap", "--udid", udid, "--label", String(letter)])
            }
        }
        // Safari can scroll the focused field as the keyboard changes during
        // typing. Locate the button at the moment of the touch.
        let submit = try retrying(5, every: 0.3) {
            guard let button = try labels().first(where: { $0.text == "antwoord" }) else {
                throw Failure("Submit button must remain visible after typing.")
            }
            return button
        }
        try tap(submit)
    }
    _ = try checkQuestion(3)
    print("Two correct touch submissions kept the next question, field, button and iOS keyboard visible.")
} catch {
    fputs("\(error)\n", stderr)
    exit(1)
}
