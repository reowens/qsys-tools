// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// Ask each process ID to quit, as its Quit menu item does.
import AppKit
for argument in CommandLine.arguments.dropFirst() {
    if let pid = pid_t(argument) { NSRunningApplication(processIdentifier: pid)?.terminate() }
}
