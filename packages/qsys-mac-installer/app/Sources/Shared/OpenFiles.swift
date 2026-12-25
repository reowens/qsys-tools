// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// OpenFiles — designs opened from Finder, the Dock or `open`.
//
// macOS sends these as an event, and Designer reads only its command line. The launcher becomes
// Wine with execve, and an instance that has already checked in with AppKit cannot take events
// again until Wine's own AppKit is up, many seconds later: macOS reports error -600 for a file
// opened meanwhile. So the first instance only collects files. It starts a new instance for each
// one, with the path as an argument, and exits. The new instance goes straight to Wine without
// AppKit, and macOS holds later files until Wine is ready. lib/appmenu.m does the same for files
// that arrive in a running Designer.

import AppKit

enum OpenFiles {
    /// First argument of an instance that must become Wine at once. Keep in sync with lib/appmenu.m.
    static let handOffFlag = "--hand-off"

    /// Start one new instance per file, or a single one when there is no file.
    static func start(_ files: [String], completion: @escaping () -> Void = {}) {
        let group = DispatchGroup()
        for arguments in files.isEmpty ? [[handOffFlag]] : files.map({ [handOffFlag, $0] }) {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.createsNewApplicationInstance = true
            configuration.arguments = arguments
            group.enter()
            NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: configuration) { app, error in
                DispatchQueue.main.async {
                    if app == nil {
                        alert("Q-SYS Designer couldn’t start", error?.localizedDescription ?? "Try opening it again.")
                    }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main, execute: completion)
    }

    /// Designer takes Windows paths. Wine maps Z: to the root of the Mac's file system.
    static func designerArgument(_ argument: String) -> String {
        guard argument.hasPrefix("/") else { return argument }
        return "Z:" + argument.replacingOccurrences(of: "/", with: "\\")
    }

    /// Why Designer could not read this file, or nil if it can. Opening it is also what lets macOS
    /// ask for access to a protected folder, under this app's name.
    static func problem(with path: String) -> String? {
        let descriptor = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK)
        guard descriptor < 0 else { close(descriptor); return nil }
        switch errno {
        case ENOENT, ENOTDIR: return "The file isn’t there any more, or its disk isn’t connected."
        case EACCES, EPERM: return "Q-SYS Designer isn’t allowed to read this file. Check its permissions, or allow access in System Settings ▸ Privacy & Security ▸ Files and Folders."
        default: return String(cString: strerror(errno))
        }
    }

    static func alert(_ title: String, _ text: String) {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.alertStyle = .warning
        alert.addButton(withTitle: "OK")
        alert.runModal()
    }
}

/// The first instance: hands every file on, then exits once nothing is outstanding.
final class FirstInstance: NSObject, NSApplicationDelegate {
    private var files: [String] = []
    private var launched = false
    private var outstanding = 0

    func application(_ application: NSApplication, open urls: [URL]) {
        let paths = urls.filter(\.isFileURL).map(\.path)
        if !launched { files += paths } else if !paths.isEmpty { start(paths) }
    }

    // macOS delivers the files an app was launched with before this call.
    func applicationDidFinishLaunching(_ notification: Notification) {
        launched = true
        // macOS reports the new instance as started only once Wine is up. Leave the Dock to it.
        NSApp.setActivationPolicy(.accessory)
        start(files)
    }

    private func start(_ paths: [String]) {
        outstanding += 1
        OpenFiles.start(paths) {
            self.outstanding -= 1
            if self.outstanding == 0 { exit(0) }
        }
    }
}

/// The reaper, while it holds the app's registration for a Designer that macOS does not know about.
final class ReaperDelegate: NSObject, NSApplicationDelegate {
    private var outstanding = 0
    /// The reaper must not exit before the new instance has been started. Read on the main thread.
    var isPassingFilesOn: Bool { outstanding > 0 }

    func application(_ application: NSApplication, open urls: [URL]) {
        let paths = urls.filter(\.isFileURL).map(\.path)
        guard !paths.isEmpty else { return }
        outstanding += 1
        OpenFiles.start(paths) { self.outstanding -= 1 }
    }
}
