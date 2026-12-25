// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// Loaded beside the menu shim by scripts/test-live.sh. Logs each Designer's window title, which
// carries the design's name once it has loaded. This needs no screen recording permission.
#import <Cocoa/Cocoa.h>
#import <crt_externs.h>

__attribute__((constructor)) static void start(void) {
    BOOL designer = NO;
    for (int i = 0; i < *_NSGetArgc(); i++) {
        const char *argument = (*_NSGetArgv())[i];
        if (strcasestr(argument, "BrowserSubprocess")) return;
        if (strcasestr(argument, "Q-Sys Designer.exe")) designer = YES;
    }
    const char *path = getenv("QSYS_TITLE_LOG");
    if (!designer || !path) return;
    NSString *log = @(path);
    [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationDidFinishLaunchingNotification
                                                      object:nil queue:nil usingBlock:^(NSNotification *note) {
        [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
            static NSString *last;
            for (NSWindow *window in NSApp.windows) {
                if (!window.isVisible || ![window.title containsString:@"Q-SYS Designer"]) continue;
                if ([window.title isEqualToString:last]) return;
                last = window.title;
                FILE *file = fopen(log.fileSystemRepresentation, "a");
                if (file) { fprintf(file, "%d\t%s\n", getpid(), last.UTF8String); fclose(file); }
                return;
            }
        }];
    }];
}
