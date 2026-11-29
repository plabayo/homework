#!/usr/bin/env bash
# Copyright (C) 2024-2026 Plabayo
# See LICENSE in the repository root for details.
# Source-available; non-commercial use only.
set -euo pipefail

: "${AXE:=axe}"
command -v "$AXE" >/dev/null
export AXE
cargo build --locked

runtime=$(xcrun simctl list runtimes --json | jq -er '
  [.runtimes[] | select(.isAvailable and (.identifier | contains(".iOS-26-")))]
  | sort_by(.version | split(".") | map(tonumber)) | last.identifier')
device=$(xcrun simctl create "Homework keyboard test" com.apple.CoreSimulator.SimDeviceType.iPhone-16e "$runtime")
addr="127.0.0.1:${HOMEWORK_IOS_PORT:-57823}"
cleanup() {
  if [[ -n "${server_pid:-}" ]]; then kill "$server_pid" 2>/dev/null || true; fi
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
target/debug/homework --http "$addr" >"${TMPDIR:-/tmp}/homework-ios-$device.log" 2>&1 &
server_pid=$!
curl --retry 60 --retry-delay 1 --retry-connrefused -fsS "http://$addr/" -o /dev/null
kill -0 "$server_pid"
xcrun swift tests/ios/practice.swift "$device" "http://$addr"
