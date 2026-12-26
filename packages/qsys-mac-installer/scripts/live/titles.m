// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// Loaded beside the menu shim by scripts/test-live.sh. Logs each Designer's window title, which
// carries the design's name once it has loaded, and keeps a file per process with the time and the
// title showing now. This needs no screen recording permission.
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
    NSString *now = [NSString stringWithFormat:@"%@.now/%d", log, getpid()];
    [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationDidFinishLaunchingNotification
                                                      object:nil queue:nil usingBlock:^(NSNotification *note) {
        NSTimer *timer = [NSTimer timerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
            static NSString *last;
            for (NSWindow *window in NSApp.windows) {
                if (!window.isVisible || ![window.title containsString:@" - Q-SYS Designer"]) continue;
                NSString *line = [NSString stringWithFormat:@"%ld\t%@\n", time(NULL), window.title];
                [line writeToFile:now atomically:YES encoding:NSUTF8StringEncoding error:nil];
                if ([window.title isEqualToString:last]) return;
                last = window.title;
                FILE *file = fopen(log.fileSystemRepresentation, "a");
                if (file) { fprintf(file, "%d\t%s\n", getpid(), last.UTF8String); fclose(file); }
                return;
            }
        }];
        [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
    }];
}
