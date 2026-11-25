// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens

#include <windows.h>
#include <stdio.h>
#include <uxtheme.h>
#include <wchar.h>

typedef HRESULT (WINAPI *OpenThemeFileFn)(LPCWSTR, LPCWSTR, LPCWSTR, HANDLE *, DWORD);
typedef HRESULT (WINAPI *ApplyThemeFn)(HANDLE, char *, HWND);
typedef HRESULT (WINAPI *CloseThemeFileFn)(HANDLE);

static BOOL CALLBACK find_shadow(HWND window, LPARAM result)
{
    WCHAR title[64];
    if (IsWindowVisible(window) && GetWindowTextW(window, title, ARRAYSIZE(title)) &&
        wcscmp(title, L"ActiproWindowChromeShadow") == 0) {
        *(HWND *)result = window;
        return FALSE;
    }
    return TRUE;
}

int main(void)
{
    WCHAR path[MAX_PATH], color[MAX_PATH], size[MAX_PATH];
    if (FAILED(GetCurrentThemeName(path, ARRAYSIZE(path), color, ARRAYSIZE(color),
                                   size, ARRAYSIZE(size)))) return 0;
    // Only Aero showed this artifact. Respect Classic and other user-selected themes.
    const WCHAR *file = wcsrchr(path, L'\\');
    if (!file || _wcsicmp(file + 1, L"aero.msstyles") != 0) return 0;

    HMODULE ux = GetModuleHandleW(L"uxtheme.dll");
    // Same Wine uxtheme entry points used by winecfg's Desktop Integration tab.
    OpenThemeFileFn open_theme = (OpenThemeFileFn)GetProcAddress(ux, MAKEINTRESOURCEA(2));
    CloseThemeFileFn close_theme = (CloseThemeFileFn)GetProcAddress(ux, MAKEINTRESOURCEA(3));
    ApplyThemeFn apply_theme = (ApplyThemeFn)GetProcAddress(ux, MAKEINTRESOURCEA(4));
    if (!open_theme || !close_theme || !apply_theme) return 1;

    // Let the first shadow settle. A startup dialog can replace the main window's
    // shadow at the top of the window list while Designer is still starting.
    HWND previous = NULL;
    unsigned int stable = 0;
    for (int attempt = 0; attempt < 150; ++attempt) {
        HWND shadow = NULL;
        EnumWindows(find_shadow, (LPARAM)&shadow);
        stable = shadow && shadow == previous ? stable + 1 : 0;
        previous = shadow;
        if (stable == 5) {
            HANDLE theme;
            if (FAILED(open_theme(path, color, size, &theme, 0))) return 1;
            char empty[] = "";
            HRESULT classic = apply_theme(NULL, empty, NULL);
            HRESULT aero = apply_theme(theme, empty, NULL);
            close_theme(theme);
            if (FAILED(classic) || FAILED(aero)) return 1;
            fputs("q-sys-designer: refreshed the Wine Aero theme\n", stderr);
            return 0;
        }
        Sleep(100);
    }
    return 0;
}
