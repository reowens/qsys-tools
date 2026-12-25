// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// Print the ID of each process whose program is inside one of the given folders. Most of Wine's
// processes show only a Windows path in their command line, so scripts/test-live.sh cannot use that.
#include <libproc.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int count, char **folders) {
    static pid_t pids[65536];
    int found = proc_listallpids(pids, sizeof pids);
    if (found <= 0 || count < 2) return 1;
    for (int i = 0; i < found; i++) {
        char program[PROC_PIDPATHINFO_MAXSIZE], folder[PATH_MAX];
        if (proc_pidpath(pids[i], program, sizeof program) <= 0) continue;
        for (int j = 1; j < count; j++) {
            if (!realpath(folders[j], folder)) continue;
            size_t length = strlen(folder);
            if (!strncmp(program, folder, length) && program[length] == '/') { printf("%d\n", pids[i]); break; }
        }
    }
    return 0;
}
