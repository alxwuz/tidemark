#include "shell.h"

#include <windows.h>
#include <ole2.h>

#include <WebView2.h>
#include <dwmapi.h>
#include <mmsystem.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <windowsx.h>

#define SITE L"http://tauri.localhost/"
#define CLASS_NAME L"TidemarkWindow"
enum { ORDER = WM_APP + 1, TRAY, SHOW };
enum { TOGGLE = 1, SKIP, RESET, OPEN, QUIT };

static HWND window;
static ICoreWebView2Environment *environment;
static ICoreWebView2Controller *controller;
static ICoreWebView2 *view;
static wchar_t *data_folder, *start_script;
static NOTIFYICONDATAW tray = {.cbSize = sizeof tray, .uID = 1, .uCallbackMessage = TRAY};
static wchar_t clock_line[128] = L"Tidemark", toggle_line[32] = L"Start";
static BOOL hides, seen = TRUE, full;
static WINDOWPLACEMENT before_full = {.length = sizeof before_full};
static UINT taskbar_made;

static wchar_t *wide(const char *text) {
    int n = MultiByteToWideChar(CP_UTF8, 0, text, -1, NULL, 0);
    wchar_t *out = calloc((size_t)n + 1, sizeof *out);
    if (!out) abort();
    MultiByteToWideChar(CP_UTF8, 0, text, -1, out, n);
    return out;
}

static char *narrow(const wchar_t *text) {
    int n = WideCharToMultiByte(CP_UTF8, 0, text, -1, NULL, 0, NULL, NULL);
    char *out = calloc((size_t)n + 1, 1);
    if (!out) abort();
    WideCharToMultiByte(CP_UTF8, 0, text, -1, out, n, NULL, NULL);
    return out;
}

static void tell(char what, const char *text) { tide_tell(what, text, strlen(text)); }

// ---- lists of paths, each closed by a zero byte ----

struct Paths {
    char *bytes;
    size_t len;
};

static void add_path(struct Paths *p, const wchar_t *path) {
    char *text = narrow(path);
    size_t n = strlen(text) + 1;
    // Blood splits paths at "/".
    for (char *c = text; *c; c++) if (*c == '\\') *c = '/';
    p->bytes = realloc(p->bytes, p->len + n);
    if (!p->bytes) abort();
    memcpy(p->bytes + p->len, text, n);
    p->len += n;
    free(text);
}

static void tell_paths(char what, struct Paths *p) {
    tide_tell(what, p->bytes, p->len);
    free(p->bytes);
}

// ---- the window ----

static void check_seen(void) {
    BOOL now = IsWindowVisible(window) && !IsIconic(window);
    if (now == seen) return;
    seen = now;
    tell('v', now ? "1" : "0");
}

static void show_window(void) {
    ShowWindow(window, IsIconic(window) ? SW_RESTORE : SW_SHOW);
    SetForegroundWindow(window);
    check_seen();
}

static void fit(void) {
    RECT r;
    if (!controller || IsIconic(window)) return;
    GetClientRect(window, &r);
    ICoreWebView2Controller_put_Bounds(controller, r);
}

static void set_full(BOOL on) {
    if (on == full) return;
    full = on;
    LONG_PTR style = GetWindowLongPtrW(window, GWL_STYLE);
    if (on) {
        MONITORINFO m = {.cbSize = sizeof m};
        GetWindowPlacement(window, &before_full);
        GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &m);
        SetWindowLongPtrW(window, GWL_STYLE, style & ~(LONG_PTR)WS_OVERLAPPEDWINDOW);
        SetWindowPos(window, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left,
                     m.rcMonitor.bottom - m.rcMonitor.top, SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    } else {
        SetWindowLongPtrW(window, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
        SetWindowPlacement(window, &before_full);
        SetWindowPos(window, NULL, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    }
    tell('f', on ? "1" : "0");
}

// The title bar follows Windows' own light or dark setting.
static void colour_title(void) {
    DWORD light = 1, size = sizeof light;
    RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                 L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &light, &size);
    BOOL dark = !light;
    DwmSetWindowAttribute(window, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof dark);
}

// ---- the tray ----

static HICON make_icon(const uint8_t *rgba) {
    BITMAPINFO info = {.bmiHeader = {.biSize = sizeof info.bmiHeader, .biWidth = 32, .biHeight = -32, .biPlanes = 1,
                                     .biBitCount = 32, .biCompression = BI_RGB}};
    uint8_t *px = NULL;
    HBITMAP colour = CreateDIBSection(NULL, &info, DIB_RGB_COLORS, (void **)&px, NULL, 0);
    HBITMAP mask = CreateBitmap(32, 32, 1, 1, NULL);
    HICON icon = NULL;
    if (colour && mask) {
        for (int i = 0; i < 32 * 32 * 4; i += 4) {
            px[i] = rgba[i + 2];
            px[i + 1] = rgba[i + 1];
            px[i + 2] = rgba[i];
            px[i + 3] = rgba[i + 3];
        }
        icon = CreateIconIndirect(&(ICONINFO){.fIcon = TRUE, .hbmMask = mask, .hbmColor = colour});
    }
    DeleteObject(colour);
    DeleteObject(mask);
    return icon;
}

static void set_picture(const uint8_t *rgba) {
    HICON old = tray.hIcon, icon = make_icon(rgba);
    if (!icon) return;
    tray.hIcon = icon;
    tray.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    if (!Shell_NotifyIconW(NIM_MODIFY, &tray)) Shell_NotifyIconW(NIM_ADD, &tray);
    if (old) DestroyIcon(old);
}

static void tray_menu(void) {
    HMENU m = CreatePopupMenu();
    AppendMenuW(m, MF_STRING | MF_GRAYED, 0, clock_line);
    AppendMenuW(m, MF_SEPARATOR, 0, NULL);
    AppendMenuW(m, MF_STRING, TOGGLE, toggle_line);
    AppendMenuW(m, MF_STRING, SKIP, L"Skip");
    AppendMenuW(m, MF_STRING, RESET, L"Reset");
    AppendMenuW(m, MF_SEPARATOR, 0, NULL);
    AppendMenuW(m, MF_STRING, OPEN, L"Open Tidemark");
    AppendMenuW(m, MF_STRING, QUIT, L"Quit Tidemark");
    POINT at;
    GetCursorPos(&at);
    // Without this, the menu would stay open when somebody clicks elsewhere.
    SetForegroundWindow(window);
    int pick = TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, at.x, at.y, 0, window, NULL);
    DestroyMenu(m);
    switch (pick) {
    case TOGGLE: tell('k', "toggle"); break;
    case SKIP: tell('k', "skip"); break;
    case RESET: tell('k', "reset"); break;
    case OPEN: show_window(); break;
    case QUIT: tell('q', ""); break;
    }
}

static void notify(const char *text) {
    wchar_t *title = wide(text), *body = wide(text + strlen(text) + 1);
    NOTIFYICONDATAW n = tray;
    n.uFlags = NIF_INFO;
    n.dwInfoFlags = NIIF_USER | NIIF_NOSOUND;
    lstrcpynW(n.szInfoTitle, title, ARRAYSIZE(n.szInfoTitle));
    lstrcpynW(n.szInfo, body, ARRAYSIZE(n.szInfo));
    Shell_NotifyIconW(NIM_MODIFY, &n);
    free(title);
    free(body);
}

// ---- shortcuts ----

// "CmdOrCtrl+Alt+Space" as a key and its modifiers. False if it is not known.
static BOOL read_keys(const char *text, UINT *key, UINT *mods) {
    *mods = MOD_NOREPEAT;
    for (const char *plus; (plus = strchr(text, '+')); text = plus + 1) {
        size_t n = (size_t)(plus - text);
#define IS(name) (n == sizeof name - 1 && !memcmp(text, name, n))
        if (IS("CmdOrCtrl") || IS("Ctrl")) *mods |= MOD_CONTROL;
        else if (IS("Super")) *mods |= MOD_WIN;
        else if (IS("Alt")) *mods |= MOD_ALT;
        else if (IS("Shift")) *mods |= MOD_SHIFT;
        else return FALSE;
#undef IS
    }
    // Letters and digits are their own key numbers.
    if (strlen(text) == 1 && ((*text >= 'A' && *text <= 'Z') || (*text >= '0' && *text <= '9'))) *key = (UINT)*text;
    else if (!strcmp(text, "Space")) *key = VK_SPACE;
    else if (!strcmp(text, "ArrowLeft")) *key = VK_LEFT;
    else if (!strcmp(text, "ArrowRight")) *key = VK_RIGHT;
    else if (!strcmp(text, "ArrowUp")) *key = VK_UP;
    else if (!strcmp(text, "ArrowDown")) *key = VK_DOWN;
    else if (*text == 'F' && atoi(text + 1) >= 1 && atoi(text + 1) <= 24) *key = VK_F1 + (UINT)atoi(text + 1) - 1;
    else return FALSE;
    return TRUE;
}

static void set_keys(const char *text) {
    char bad[512];
    size_t len = 0;
    for (int i = 1; i <= 2; i++, text += strlen(text) + 1) {
        UINT key = 0, mods = 0;
        UnregisterHotKey(window, i);
        if (!*text || (read_keys(text, &key, &mods) && RegisterHotKey(window, i, mods, key))) continue;
        size_t n = strlen(text) + 1;
        if (len + n > sizeof bad) continue;
        memcpy(bad + len, text, n);
        len += n;
    }
    tide_tell('e', bad, len);
}

// ---- dialogs ----

static void pick(const char *kind) {
    const char *title = kind + strlen(kind) + 1;
    const char *start = title + strlen(title) + 1;
    const char *endings = start + strlen(start) + 1;
    struct Paths paths = {0};
    IFileOpenDialog *d = NULL;
    IShellItem *folder = NULL;
    IShellItemArray *all = NULL;
    wchar_t *name = wide(title), *types = NULL;
    if (FAILED(CoCreateInstance(&CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileOpenDialog, (void **)&d))) goto done;
    IFileOpenDialog_SetTitle(d, name);
    IFileOpenDialog_SetOptions(d, FOS_FORCEFILESYSTEM | (strcmp(kind, "files") ? 0 : FOS_ALLOWMULTISELECT) |
                                      (strcmp(kind, "folder") ? 0 : FOS_PICKFOLDERS));
    if (*start) {
        wchar_t *path = wide(start);
        for (wchar_t *c = path; *c; c++) if (*c == L'/') *c = L'\\';
        if (SUCCEEDED(SHCreateItemFromParsingName(path, NULL, &IID_IShellItem, (void **)&folder)))
            IFileOpenDialog_SetFolder(d, folder);
        free(path);
    }
    if (*endings) {
        // "mp4,png" becomes "*.mp4;*.png".
        char list[512] = "*.";
        size_t n = 2;
        for (const char *c = endings; *c && n < sizeof list - 4; c++) {
            if (*c == ',') memcpy(list + n, ";*.", 3), n += 3;
            else list[n++] = *c;
        }
        list[n] = 0;
        types = wide(list);
        IFileOpenDialog_SetFileTypes(d, 1, (&(COMDLG_FILTERSPEC){types, types}));
    }
    DWORD count = 0;
    if (SUCCEEDED(IFileOpenDialog_Show(d, window)) && SUCCEEDED(IFileOpenDialog_GetResults(d, &all)))
        IShellItemArray_GetCount(all, &count);
    for (DWORD i = 0; i < count; i++) {
        IShellItem *one = NULL;
        LPWSTR path = NULL;
        if (SUCCEEDED(IShellItemArray_GetItemAt(all, i, &one))) {
            if (SUCCEEDED(IShellItem_GetDisplayName(one, SIGDN_FILESYSPATH, &path))) add_path(&paths, path);
            CoTaskMemFree(path);
            IShellItem_Release(one);
        }
    }
done:
    if (all) IShellItemArray_Release(all);
    if (folder) IShellItem_Release(folder);
    if (d) IFileOpenDialog_Release(d);
    free(name);
    free(types);
    tell_paths('p', &paths);
}

// ---- objects that Windows calls back ----

// These live as long as the app, so nobody counts who uses them.
static ULONG STDMETHODCALLTYPE keep(void *self) {
    (void)self;
    return 1;
}

typedef struct {
    void **table;
    const IID *id;
} Object;

static HRESULT STDMETHODCALLTYPE ask(Object *self, REFIID id, void **out) {
    BOOL known = IsEqualIID(id, &IID_IUnknown) || IsEqualIID(id, self->id);
    *out = known ? self : NULL;
    return known ? S_OK : E_NOINTERFACE;
}

#define OBJECT(name, type, ...)                                                        \
    static void *name##_table[] = {(void *)ask, (void *)keep, (void *)keep, __VA_ARGS__}; \
    static Object name = {name##_table, &IID_##type}

// Files dropped anywhere on the window, also on a wallpaper.
static BOOL has_files(IDataObject *data) {
    return IDataObject_QueryGetData(data, (&(FORMATETC){CF_HDROP, NULL, DVASPECT_CONTENT, -1, TYMED_HGLOBAL})) == S_OK;
}
static BOOL files_over;
static HRESULT STDMETHODCALLTYPE drag_enter(void *self, IDataObject *data, DWORD keys, POINTL at, DWORD *effect) {
    (void)self, (void)keys, (void)at;
    files_over = has_files(data);
    *effect = files_over ? DROPEFFECT_COPY : DROPEFFECT_NONE;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE drag_over(void *self, DWORD keys, POINTL at, DWORD *effect) {
    (void)self, (void)keys, (void)at;
    *effect = files_over ? DROPEFFECT_COPY : DROPEFFECT_NONE;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE drag_leave(void *self) {
    (void)self;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE drag_drop(void *self, IDataObject *data, DWORD keys, POINTL at, DWORD *effect) {
    (void)self, (void)keys, (void)at;
    STGMEDIUM m;
    *effect = DROPEFFECT_NONE;
    if (FAILED(IDataObject_GetData(data, (&(FORMATETC){CF_HDROP, NULL, DVASPECT_CONTENT, -1, TYMED_HGLOBAL}), &m))) return S_OK;
    HDROP drop = (HDROP)m.hGlobal;
    struct Paths paths = {0};
    UINT count = DragQueryFileW(drop, 0xffffffff, NULL, 0);
    for (UINT i = 0; i < count; i++) {
        UINT n = DragQueryFileW(drop, i, NULL, 0) + 1;
        wchar_t *path = calloc(n, sizeof *path);
        if (path && DragQueryFileW(drop, i, path, n)) add_path(&paths, path);
        free(path);
    }
    ReleaseStgMedium(&m);
    *effect = DROPEFFECT_COPY;
    if (paths.len) tell_paths('d', &paths);
    return S_OK;
}
OBJECT(on_drop, IDropTarget, (void *)drag_enter, (void *)drag_over, (void *)drag_leave, (void *)drag_drop);

static BOOL CALLBACK take_drops(HWND child, LPARAM unused) {
    (void)unused;
    RevokeDragDrop(child);
    RegisterDragDrop(child, (IDropTarget *)&on_drop);
    return TRUE;
}

static BOOL is_own(const wchar_t *address) { return address && !wcsncmp(address, SITE, wcslen(SITE)); }

static HRESULT STDMETHODCALLTYPE page_message(void *self, ICoreWebView2 *v, ICoreWebView2WebMessageReceivedEventArgs *args) {
    (void)self, (void)v;
    LPWSTR source = NULL, text = NULL;
    if (SUCCEEDED(ICoreWebView2WebMessageReceivedEventArgs_get_Source(args, &source)) && is_own(source) &&
        SUCCEEDED(ICoreWebView2WebMessageReceivedEventArgs_TryGetWebMessageAsString(args, &text))) {
        char *json = narrow(text);
        tell('c', json);
        free(json);
    }
    CoTaskMemFree(source);
    CoTaskMemFree(text);
    return S_OK;
}
OBJECT(on_message, ICoreWebView2WebMessageReceivedEventHandler, (void *)page_message);

static IStream *read_file(const char *path) {
    wchar_t *name = wide(path);
    IStream *file = NULL;
    if (FAILED(SHCreateStreamOnFileEx(name, STGM_READ | STGM_SHARE_DENY_WRITE, 0, FALSE, NULL, &file))) file = NULL;
    free(name);
    return file;
}

static HRESULT STDMETHODCALLTYPE page_file(void *self, ICoreWebView2 *v, ICoreWebView2WebResourceRequestedEventArgs *args) {
    (void)self, (void)v;
    ICoreWebView2WebResourceRequest *request = NULL;
    ICoreWebView2WebResourceResponse *response = NULL;
    LPWSTR address = NULL;
    if (FAILED(ICoreWebView2WebResourceRequestedEventArgs_get_Request(args, &request))) return S_OK;
    ICoreWebView2WebResourceRequest_get_Uri(request, &address);
    if (is_own(address)) {
        char *url = narrow(address + wcslen(SITE) - 1);
        url[strcspn(url, "?#")] = 0;
        char path[4600], head[1024] = "";
        IStream *file = tide_ui_path(path, sizeof path, url) ? read_file(path) : NULL;
        if (file) snprintf(head, sizeof head, "Content-Type: %s\r\nContent-Security-Policy: %s", tide_mime(path), TIDE_CSP);
        wchar_t *wide_head = wide(head);
        if (SUCCEEDED(ICoreWebView2Environment_CreateWebResourceResponse(environment, file, file ? 200 : 404,
                                                                         file ? L"OK" : L"Not Found", wide_head, &response))) {
            ICoreWebView2WebResourceRequestedEventArgs_put_Response(args, response);
            ICoreWebView2WebResourceResponse_Release(response);
        }
        if (file) IStream_Release(file);
        free(wide_head);
        free(url);
    }
    CoTaskMemFree(address);
    ICoreWebView2WebResourceRequest_Release(request);
    return S_OK;
}
OBJECT(on_file, ICoreWebView2WebResourceRequestedEventHandler, (void *)page_file);

// The window only ever shows the app's own page.
static HRESULT STDMETHODCALLTYPE page_leaves(void *self, ICoreWebView2 *v, ICoreWebView2NavigationStartingEventArgs *args) {
    (void)self, (void)v;
    LPWSTR address = NULL;
    ICoreWebView2NavigationStartingEventArgs_get_Uri(args, &address);
    if (!is_own(address)) ICoreWebView2NavigationStartingEventArgs_put_Cancel(args, TRUE);
    CoTaskMemFree(address);
    return S_OK;
}
OBJECT(on_leave, ICoreWebView2NavigationStartingEventHandler, (void *)page_leaves);

static HRESULT STDMETHODCALLTYPE page_opens(void *self, ICoreWebView2 *v, ICoreWebView2NewWindowRequestedEventArgs *args) {
    (void)self, (void)v;
    return ICoreWebView2NewWindowRequestedEventArgs_put_Handled(args, TRUE);
}
OBJECT(on_new_window, ICoreWebView2NewWindowRequestedEventHandler, (void *)page_opens);

static HRESULT STDMETHODCALLTYPE page_dies(void *self, ICoreWebView2 *v, ICoreWebView2ProcessFailedEventArgs *args) {
    (void)self;
    COREWEBVIEW2_PROCESS_FAILED_KIND kind;
    if (SUCCEEDED(ICoreWebView2ProcessFailedEventArgs_get_ProcessFailedKind(args, &kind)) &&
        kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED)
        ICoreWebView2_Reload(v);
    return S_OK;
}
OBJECT(on_death, ICoreWebView2ProcessFailedEventHandler, (void *)page_dies);

static void give_up(void) {
    if (MessageBoxW(window, L"Tidemark needs Microsoft Edge WebView2, which could not be started. Get it from Microsoft now?",
                    L"Tidemark", MB_YESNO | MB_ICONERROR) == IDYES)
        ShellExecuteW(NULL, L"open", L"https://go.microsoft.com/fwlink/p/?LinkId=2124703", NULL, NULL, SW_SHOWNORMAL);
    tell('q', "");
}

// The page may load only once its script is in place.
static HRESULT STDMETHODCALLTYPE script_ready(void *self, HRESULT hr, LPCWSTR id) {
    (void)self, (void)id;
    if (FAILED(hr) || FAILED(ICoreWebView2_Navigate(view, SITE))) give_up();
    return S_OK;
}
OBJECT(on_script, ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler, (void *)script_ready);

static HRESULT STDMETHODCALLTYPE controller_ready(void *self, HRESULT hr, ICoreWebView2Controller *made) {
    (void)self;
    if (FAILED(hr) || !made || FAILED(ICoreWebView2Controller_get_CoreWebView2(made, &view))) return give_up(), S_OK;
    controller = made;
    ICoreWebView2Controller_AddRef(controller);
    ICoreWebView2Controller2 *c2 = NULL;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(controller, &IID_ICoreWebView2Controller2, (void **)&c2))) {
        ICoreWebView2Controller2_put_DefaultBackgroundColor(c2, ((COREWEBVIEW2_COLOR){255, 0x0d, 0x22, 0x26}));
        ICoreWebView2Controller2_Release(c2);
    }
    ICoreWebView2Controller4 *c4 = NULL;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(controller, &IID_ICoreWebView2Controller4, (void **)&c4))) {
        ICoreWebView2Controller4_put_AllowExternalDrop(c4, FALSE);
        ICoreWebView2Controller4_Release(c4);
    }
    RegisterDragDrop(window, (IDropTarget *)&on_drop);
    EnumChildWindows(window, take_drops, 0);
    ICoreWebView2Settings *s = NULL;
    if (SUCCEEDED(ICoreWebView2_get_Settings(view, &s))) {
        ICoreWebView2Settings_put_AreDevToolsEnabled(s, GetEnvironmentVariableW(L"TIDEMARK_DEV", NULL, 0) > 0);
        ICoreWebView2Settings_put_IsStatusBarEnabled(s, FALSE);
        ICoreWebView2Settings_put_IsZoomControlEnabled(s, FALSE);
        ICoreWebView2Settings_Release(s);
    }
    EventRegistrationToken t;
    ICoreWebView2_add_WebMessageReceived(view, (ICoreWebView2WebMessageReceivedEventHandler *)&on_message, &t);
    ICoreWebView2_AddWebResourceRequestedFilter(view, SITE L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    ICoreWebView2_add_WebResourceRequested(view, (ICoreWebView2WebResourceRequestedEventHandler *)&on_file, &t);
    ICoreWebView2_add_NavigationStarting(view, (ICoreWebView2NavigationStartingEventHandler *)&on_leave, &t);
    ICoreWebView2_add_NewWindowRequested(view, (ICoreWebView2NewWindowRequestedEventHandler *)&on_new_window, &t);
    ICoreWebView2_add_ProcessFailed(view, (ICoreWebView2ProcessFailedEventHandler *)&on_death, &t);
    fit();
    ICoreWebView2Controller_MoveFocus(controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    ICoreWebView2_AddScriptToExecuteOnDocumentCreated(
        view, start_script, (ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler *)&on_script);
    return S_OK;
}
OBJECT(on_controller, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, (void *)controller_ready);

static HRESULT STDMETHODCALLTYPE environment_ready(void *self, HRESULT hr, ICoreWebView2Environment *made) {
    (void)self;
    if (FAILED(hr) || !made) return give_up(), S_OK;
    environment = made;
    ICoreWebView2Environment_AddRef(environment);
    if (FAILED(ICoreWebView2Environment_CreateCoreWebView2Controller(
            environment, window, (ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *)&on_controller)))
        give_up();
    return S_OK;
}
OBJECT(on_environment, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, (void *)environment_ready);

static HRESULT give_text(const wchar_t *text, LPWSTR *out) { return SHStrDupW(text, out); }
static HRESULT STDMETHODCALLTYPE get_switches(void *self, LPWSTR *out) {
    (void)self;
    // Music and wallpaper sounds start without a click.
    return give_text(L"--autoplay-policy=no-user-gesture-required "
                     L"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection", out);
}
static HRESULT STDMETHODCALLTYPE get_language(void *self, LPWSTR *out) {
    (void)self;
    *out = NULL;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE get_oldest(void *self, LPWSTR *out) {
    (void)self;
    return give_text(L"86.0.616.0", out);
}
static HRESULT STDMETHODCALLTYPE get_sign_in(void *self, BOOL *out) {
    (void)self;
    *out = FALSE;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE put_text(void *self, LPCWSTR text) {
    (void)self, (void)text;
    return E_NOTIMPL;
}
static HRESULT STDMETHODCALLTYPE put_flag(void *self, BOOL on) {
    (void)self, (void)on;
    return E_NOTIMPL;
}
OBJECT(options, ICoreWebView2EnvironmentOptions, (void *)get_switches, (void *)put_text, (void *)get_language,
       (void *)put_text, (void *)get_oldest, (void *)put_text, (void *)get_sign_in, (void *)put_flag);

// Microsoft's loader does this too, but it is a compiled file of its own. The
// runtime's installer writes its folder into the registry, for everybody or
// only for this person.
typedef HRESULT(STDMETHODCALLTYPE *Create)(bool, int, PCWSTR, IUnknown *, IUnknown *);

static Create find_runtime(void) {
    HKEY roots[] = {HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER};
    for (int i = 0; i < 2; i++) {
        wchar_t folder[MAX_PATH] = L"", file[MAX_PATH + 64];
        DWORD size = sizeof folder;
        if (RegGetValueW(roots[i], L"SOFTWARE\\Microsoft\\EdgeUpdate\\ClientState\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
                         L"EBWebView", RRF_RT_REG_SZ | RRF_SUBKEY_WOW6432KEY, NULL, folder, &size) || !folder[0])
            continue;
        _snwprintf(file, ARRAYSIZE(file), L"%ls\\EBWebView\\x64\\EmbeddedBrowserWebView.dll", folder);
        file[ARRAYSIZE(file) - 1] = 0;
        HMODULE lib = LoadLibraryExW(file, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
        Create create = lib ? (Create)(void *)GetProcAddress(lib, "CreateWebViewEnvironmentWithOptionsInternal") : NULL;
        if (create) return create;
    }
    return NULL;
}

// ---- messages ----

struct Order {
    uint32_t what;
    size_t len;
    char *text;
};

static void carry_out(struct Order *o) {
    const char *text = o->text;
    BOOL on = text[0] == '1';
    switch (o->what) {
    case 'j':
        if (view) {
            wchar_t *js = wide(text);
            ICoreWebView2_ExecuteScript(view, js, NULL);
            free(js);
        }
        break;
    case 's': show_window(); break;
    case 'f': set_full(on); break;
    case 't': {
        const char *button = text + strlen(text) + 1;
        button += strlen(button) + 1;
        wchar_t *line = wide(text), *name = wide(button);
        lstrcpynW(clock_line, line, ARRAYSIZE(clock_line));
        lstrcpynW(toggle_line, name, ARRAYSIZE(toggle_line));
        // The picture always follows, and brings this text along.
        lstrcpynW(tray.szTip, line, ARRAYSIZE(tray.szTip));
        free(line);
        free(name);
        break;
    }
    case 'i':
        if (o->len == 32 * 32 * 4) set_picture((const uint8_t *)text);
        break;
    case 'n': notify(text); break;
    case 'o': pick(text); break;
    case 'k': set_keys(text); break;
    case 'u': {
        wchar_t *address = wide(text);
        ShellExecuteW(window, L"open", address, NULL, NULL, SW_SHOWNORMAL);
        free(address);
        break;
    }
    case 'h': hides = on; break;
    case 'm':
        if (on) ShowWindow(window, IsZoomed(window) ? SW_RESTORE : SW_MAXIMIZE);
        else if (GetAsyncKeyState(VK_LBUTTON) < 0) {
            ReleaseCapture();
            PostMessageW(window, WM_NCLBUTTONDOWN, HTCAPTION, 0);
        }
        break;
    case 'w': {
        // Windows reads the sound while it plays, so it stays until the next one.
        static char *playing;
        PlaySoundW(NULL, NULL, 0);
        free(playing);
        playing = o->text;
        o->text = NULL;
        PlaySoundW((LPCWSTR)playing, NULL, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
        break;
    }
    case 'q':
        Shell_NotifyIconW(NIM_DELETE, &tray);
        if (controller) ICoreWebView2Controller_Close(controller);
        ExitProcess(0);
    }
    free(o->text);
    free(o);
}

void tide_send(uint32_t what, const uint8_t *bytes, size_t len) {
    struct Order *o = malloc(sizeof *o);
    if (!o) abort();
    *o = (struct Order){what, len, tide_copy(bytes, len)};
    PostMessageW(window, ORDER, 0, (LPARAM)o);
}

static LRESULT CALLBACK on_window(HWND w, UINT what, WPARAM a, LPARAM b) {
    switch (what) {
    case ORDER: carry_out((struct Order *)b); return 0;
    case SHOW: show_window(); return 0;
    case TRAY:
        if (LOWORD(b) == WM_LBUTTONUP || LOWORD(b) == NIN_BALLOONUSERCLICK) show_window();
        if (LOWORD(b) == WM_RBUTTONUP) tray_menu();
        return 0;
    case WM_HOTKEY: tell('k', a == 1 ? "toggle" : "skip"); return 0;
    case WM_SIZE:
        fit();
        check_seen();
        return 0;
    case WM_MOVE:
        if (controller) ICoreWebView2Controller_NotifyParentWindowPositionChanged(controller);
        return 0;
    case WM_SETFOCUS:
        if (controller) ICoreWebView2Controller_MoveFocus(controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_DPICHANGED: {
        const RECT *r = (const RECT *)b;
        SetWindowPos(w, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_GETMINMAXINFO: {
        UINT dpi = GetDpiForWindow(w);
        RECT r = {0, 0, MulDiv(720, (int)dpi, 96), MulDiv(520, (int)dpi, 96)};
        AdjustWindowRectExForDpi(&r, WS_OVERLAPPEDWINDOW, FALSE, 0, dpi);
        ((MINMAXINFO *)b)->ptMinTrackSize = (POINT){r.right - r.left, r.bottom - r.top};
        return 0;
    }
    case WM_SETTINGCHANGE: colour_title(); break;
    case WM_CLOSE:
        if (hides) {
            ShowWindow(w, SW_HIDE);
            check_seen();
        } else {
            tell('q', "");
        }
        return 0;
    // Windows is shutting down. Blood saves the timer and then ends the app.
    case WM_QUERYENDSESSION: return TRUE;
    case WM_ENDSESSION:
        if (a) {
            tell('q', "");
            Sleep(700);
        }
        return 0;
    }
    if (what == taskbar_made && tray.hIcon) Shell_NotifyIconW(NIM_ADD, &tray);
    return DefWindowProcW(w, what, a, b);
}

int32_t tide_open(const uint8_t *ui, size_t ui_len, const uint8_t *data, size_t data_len, const uint8_t *script,
                  size_t script_len) {
    (void)data, (void)data_len;
    CreateMutexW(NULL, FALSE, L"com.tidemark.desktop");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND other = FindWindowW(CLASS_NAME, NULL);
        DWORD process = 0;
        GetWindowThreadProcessId(other, &process);
        AllowSetForegroundWindow(process);
        if (other) PostMessageW(other, SHOW, 0, 0);
        return 0;
    }
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if (FAILED(OleInitialize(NULL))) return -1;

    char *text = tide_copy(ui, ui_len);
    lstrcpynA(tide_ui, text, sizeof tide_ui);
    free(text);
    text = tide_copy(script, script_len);
    start_script = wide(text);
    free(text);
    // The same place as the Tauri version, so what wallpapers saved is still there.
    PWSTR base = NULL;
    if (FAILED(SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, NULL, &base))) return -1;
    size_t room = wcslen(base) + 32;
    data_folder = calloc(room, sizeof *data_folder);
    if (!data_folder) return -1;
    _snwprintf(data_folder, room - 1, L"%ls\\com.tidemark.desktop", base);
    CoTaskMemFree(base);

    HINSTANCE self = GetModuleHandleW(NULL);
    taskbar_made = RegisterWindowMessageW(L"TaskbarCreated");
    WNDCLASSEXW kind = {
        .cbSize = sizeof kind, .lpfnWndProc = on_window, .hInstance = self, .lpszClassName = CLASS_NAME,
        .hIcon = LoadIconW(self, MAKEINTRESOURCEW(1)), .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW),
        .hbrBackground = CreateSolidBrush(RGB(0x0d, 0x22, 0x26)),
    };
    RegisterClassExW(&kind);
    UINT dpi = GetDpiForSystem();
    RECT r = {0, 0, MulDiv(1120, (int)dpi, 96), MulDiv(720, (int)dpi, 96)};
    AdjustWindowRectExForDpi(&r, WS_OVERLAPPEDWINDOW, FALSE, 0, dpi);
    window = CreateWindowExW(0, CLASS_NAME, L"Tidemark", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                             r.right - r.left, r.bottom - r.top, NULL, NULL, self, NULL);
    if (!window) return -1;
    tray.hWnd = window;
    lstrcpynW(tray.szTip, L"Tidemark", ARRAYSIZE(tray.szTip));
    colour_title();
    return 1;
}

void tide_run(void) {
    ShowWindow(window, SW_SHOWNORMAL);
    Create create = find_runtime();
    if (!create || FAILED(create(true, 0, data_folder, (IUnknown *)&options, (IUnknown *)&on_environment))) give_up();
    MSG m;
    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
}
