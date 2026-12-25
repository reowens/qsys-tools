// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
// Runs inside the test copy's Wine for scripts/test-live.sh and types into its Designer windows.
// Input sent this way stays inside Wine, so macOS needs to allow nothing.
//
//   drive list                       every visible window: process, handle, title
//   drive keys <title start> <key>…  bring the window up, then press keys: ctrl+a, delete, f6, x
//
// Build: x86_64-w64-mingw32-gcc -municode -O2 -o drive.exe drive.c
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

static const wchar_t *wanted;
static HWND found;

static BOOL CALLBACK each(HWND window, LPARAM list) {
    wchar_t title[512];
    DWORD process = 0;
    if (!IsWindowVisible(window)) return TRUE;
    GetWindowTextW(window, title, 512);
    GetWindowThreadProcessId(window, &process);
    if (list) {
        char utf8[1536];
        RECT r;
        GetWindowRect(window, &r);
        WideCharToMultiByte(CP_UTF8, 0, title, -1, utf8, sizeof utf8, NULL, NULL);
        printf("%lu\t%p\t%ld,%ld %ldx%ld\t%s\n", process, (void *)window, r.left, r.top, r.right - r.left, r.bottom - r.top, utf8);
        return TRUE;
    }
    if (wcsncmp(title, wanted, wcslen(wanted)) == 0) { found = window; return FALSE; }
    return TRUE;
}

static void press(WORD key, BOOL up) {
    INPUT input = { .type = INPUT_KEYBOARD };
    input.ki.wVk = key;
    input.ki.wScan = (WORD)MapVirtualKeyW(key, MAPVK_VK_TO_VSC);
    input.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
    if (key == VK_DELETE) input.ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
    SendInput(1, &input, sizeof input);
    Sleep(40);
}

static WORD key_code(const wchar_t *name) {
    static const struct { const wchar_t *name; WORD key; } names[] = {
        { L"ctrl", VK_CONTROL }, { L"shift", VK_SHIFT }, { L"alt", VK_MENU }, { L"delete", VK_DELETE },
        { L"enter", VK_RETURN }, { L"escape", VK_ESCAPE }, { L"tab", VK_TAB }, 
    };
    for (size_t i = 0; i < sizeof names / sizeof *names; i++) if (!wcscmp(name, names[i].name)) return names[i].key;
    if (name[0] == L'f' && name[1]) return (WORD)(VK_F1 + _wtoi(name + 1) - 1);
    return name[1] ? 0 : (WORD)towupper(name[0]);
}

static int press_all(wchar_t *chord) {
    WORD keys[4];
    int count = 0;
    wchar_t *state = NULL;
    for (wchar_t *part = wcstok(chord, L"+", &state); part && count < 4; part = wcstok(NULL, L"+", &state))
        if (!(keys[count++] = key_code(part))) return 0;
    for (int i = 0; i < count; i++) press(keys[i], FALSE);
    while (count--) press(keys[count], TRUE);
    return 1;
}

// Windows lets only the program in front hand the front over, so join its input first.
static void bring_up(HWND window) {
    for (int i = 0; i < 10 && GetForegroundWindow() != window; i++) {
        DWORD front = GetWindowThreadProcessId(GetForegroundWindow(), NULL), mine = GetCurrentThreadId();
        BOOL joined = front && front != mine && AttachThreadInput(mine, front, TRUE);
        SetWindowPos(window, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        SetForegroundWindow(window);
        if (joined) AttachThreadInput(mine, front, FALSE);
        Sleep(300);
    }
    Sleep(300);
}

int wmain(int count, wchar_t **arguments) {
    if (count == 2 && !wcscmp(arguments[1], L"list")) { EnumWindows(each, 1); return 0; }
    if (count < 4 || wcscmp(arguments[1], L"keys")) return 2;
    wanted = arguments[2];
    EnumWindows(each, 0);
    if (!found) { fprintf(stderr, "no such window\n"); return 3; }
    bring_up(found);
    if (GetForegroundWindow() != found) { fprintf(stderr, "the window did not come to the front\n"); return 4; }
    for (int i = 3; i < count; i++) if (!press_all(arguments[i])) return 2;
    return 0;
}
