#include "shell.h"

#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>
#import <WebKit/WebKit.h>

static NSWindow *window;
static WKWebView *view;
static NSStatusItem *item;
static NSMenuItem *clockLine, *toggleLine;
static NSEvent *lastPress;
static id<NSObject> awake;
static BOOL hides, seen = YES, leaving;
static NSMutableSet<NSSound *> *playing;
static EventHotKeyRef keys[2];

static void tell(char what, NSString *text) {
    NSData *d = [text dataUsingEncoding:NSUTF8StringEncoding];
    tide_tell(what, d.bytes, d.length);
}

static void tellPaths(char what, NSArray<NSURL *> *urls) {
    NSMutableData *all = [NSMutableData data];
    for (NSURL *u in urls) {
        const char *path = u.fileSystemRepresentation;
        if (path) [all appendBytes:path length:strlen(path) + 1];
    }
    tide_tell(what, all.bytes, all.length);
}

static void showWindow(void) {
    if (window.miniaturized) [window deminiaturize:nil];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

// Tells the page when nobody can see it, so it can stop drawing.
static void checkSeen(void) {
    BOOL now = window.visible && !window.miniaturized && window.occlusionState & NSWindowOcclusionStateVisible;
    if (now == seen) return;
    seen = now;
    tide_tell('v', now ? "1" : "0", 1);
}

// The web page, which also takes files dropped on it.
@interface TidePage : WKWebView
@end
@implementation TidePage
- (NSArray<NSURL *> *)files:(id<NSDraggingInfo>)info {
    return [info.draggingPasteboard readObjectsForClasses:@[ NSURL.class ]
                                                  options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)info {
    return [self files:info].count ? NSDragOperationCopy : [super draggingEntered:info];
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)info {
    return [self files:info].count ? NSDragOperationCopy : [super draggingUpdated:info];
}
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)info {
    return [self files:info].count ? YES : [super prepareForDragOperation:info];
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)info {
    NSArray<NSURL *> *urls = [self files:info];
    if (!urls.count) return [super performDragOperation:info];
    tellPaths('d', urls);
    return YES;
}
// The first click on the window should also press the button under it.
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}
@end

@interface Tide : NSObject <NSApplicationDelegate, NSWindowDelegate, NSSoundDelegate, WKScriptMessageHandler,
                            WKURLSchemeHandler, WKNavigationDelegate, UNUserNotificationCenterDelegate>
@end
@implementation Tide
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    (void)c;
    if (m.frameInfo.mainFrame && [m.body isKindOfClass:NSString.class]) tell('c', m.body);
}

- (void)webView:(WKWebView *)v startURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)v;
    NSURL *url = task.request.URL;
    char path[4600];
    NSData *data = nil;
    if (tide_ui_path(path, sizeof path, url.path.UTF8String)) data = [NSData dataWithContentsOfFile:@(path)];
    NSDictionary *head = data ? @{
        @"Content-Type" : @(tide_mime(path)),
        @"Content-Length" : [NSString stringWithFormat:@"%lu", (unsigned long)data.length],
        @"Content-Security-Policy" : @(TIDE_CSP)
    } : @{};
    [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:url statusCode:data ? 200 : 404
                                                        HTTPVersion:@"HTTP/1.1" headerFields:head]];
    [task didReceiveData:data ?: [NSData data]];
    [task didFinish];
}
- (void)webView:(WKWebView *)v stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)v, (void)task;
}

// The window only ever shows the app's own page.
- (void)webView:(WKWebView *)v decidePolicyForNavigationAction:(WKNavigationAction *)a
    decisionHandler:(void (^)(WKNavigationActionPolicy))answer {
    (void)v;
    BOOL ok = a.targetFrame && (!a.targetFrame.mainFrame || [a.request.URL.scheme isEqualToString:@"tauri"]);
    answer(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)v {
    [v reload];
}

- (BOOL)windowShouldClose:(NSWindow *)w {
    if (hides) {
        [w orderOut:nil];
        checkSeen();
    } else {
        tide_tell('q', NULL, 0);
    }
    return NO;
}
- (void)windowDidMiniaturize:(NSNotification *)n {
    (void)n;
    checkSeen();
}
- (void)windowDidDeminiaturize:(NSNotification *)n {
    (void)n;
    checkSeen();
}
- (void)windowDidChangeOcclusionState:(NSNotification *)n {
    (void)n;
    checkSeen();
}
- (void)windowDidEnterFullScreen:(NSNotification *)n {
    (void)n;
    tide_tell('f', "1", 1);
}
- (void)windowDidExitFullScreen:(NSNotification *)n {
    (void)n;
    tide_tell('f', "0", 1);
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)a hasVisibleWindows:(BOOL)has {
    (void)a, (void)has;
    showWindow();
    checkSeen();
    return NO;
}
// Blood saves the timer first, and then says when to go.
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)a {
    (void)a;
    leaving = YES;
    tide_tell('q', NULL, 0);
    return NSTerminateLater;
}

- (void)toggle:(id)s {
    (void)s;
    tell('k', @"toggle");
}
- (void)skip:(id)s {
    (void)s;
    tell('k', @"skip");
}
- (void)reset:(id)s {
    (void)s;
    tell('k', @"reset");
}
- (void)open:(id)s {
    (void)s;
    showWindow();
    checkSeen();
}

- (void)sound:(NSSound *)s didFinishPlaying:(BOOL)ok {
    (void)ok;
    [playing removeObject:s];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)c willPresentNotification:(UNNotification *)n
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))answer {
    (void)c, (void)n;
    answer(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)c didReceiveNotificationResponse:(UNNotificationResponse *)r
         withCompletionHandler:(void (^)(void))done {
    (void)c, (void)r;
    dispatch_async(dispatch_get_main_queue(), ^{
        showWindow();
        checkSeen();
    });
    done();
}
@end

static Tide *tide;

static NSMenuItem *line(NSMenu *menu, NSString *title, SEL action, NSString *key, id target) {
    NSMenuItem *i = [menu addItemWithTitle:title action:action keyEquivalent:key];
    i.target = target;
    return i;
}

static NSMenu *part(NSMenu *bar, NSString *title) {
    NSMenuItem *i = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
    i.submenu = [[NSMenu alloc] initWithTitle:title];
    return i.submenu;
}

// Without the Edit menu, copy and paste would not work in the text boxes.
static void makeMenus(void) {
    NSMenu *bar = [[NSMenu alloc] init];
    NSMenu *m = part(bar, @"Tidemark");
    line(m, @"About Tidemark", @selector(orderFrontStandardAboutPanel:), @"", nil);
    [m addItem:NSMenuItem.separatorItem];
    line(m, @"Hide Tidemark", @selector(hide:), @"h", nil);
    line(m, @"Hide Others", @selector(hideOtherApplications:), @"h", nil).keyEquivalentModifierMask =
        NSEventModifierFlagCommand | NSEventModifierFlagOption;
    line(m, @"Show All", @selector(unhideAllApplications:), @"", nil);
    [m addItem:NSMenuItem.separatorItem];
    line(m, @"Quit Tidemark", @selector(terminate:), @"q", nil);

    m = part(bar, @"Edit");
    line(m, @"Undo", @selector(undo:), @"z", nil);
    line(m, @"Redo", @selector(redo:), @"Z", nil);
    [m addItem:NSMenuItem.separatorItem];
    line(m, @"Cut", @selector(cut:), @"x", nil);
    line(m, @"Copy", @selector(copy:), @"c", nil);
    line(m, @"Paste", @selector(paste:), @"v", nil);
    line(m, @"Select All", @selector(selectAll:), @"a", nil);

    m = part(bar, @"Window");
    line(m, @"Minimize", @selector(performMiniaturize:), @"m", nil);
    line(m, @"Zoom", @selector(performZoom:), @"", nil);
    line(m, @"Close", @selector(performClose:), @"w", nil);
    [m addItem:NSMenuItem.separatorItem];
    line(m, @"Enter Full Screen", @selector(toggleFullScreen:), @"f", nil).keyEquivalentModifierMask =
        NSEventModifierFlagCommand | NSEventModifierFlagControl;
    NSApp.windowsMenu = m;
    NSApp.mainMenu = bar;

    NSMenu *tray = [[NSMenu alloc] init];
    clockLine = line(tray, @"Tidemark", nil, @"", nil);
    clockLine.enabled = NO;
    [tray addItem:NSMenuItem.separatorItem];
    toggleLine = line(tray, @"Start", @selector(toggle:), @"", tide);
    line(tray, @"Skip", @selector(skip:), @"", tide);
    line(tray, @"Reset", @selector(reset:), @"", tide);
    [tray addItem:NSMenuItem.separatorItem];
    line(tray, @"Open Tidemark", @selector(open:), @"", tide);
    line(tray, @"Quit Tidemark", @selector(terminate:), @"", nil);
    item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    item.button.toolTip = @"Tidemark";
    item.button.imagePosition = NSImageLeft;
    item.button.font = [NSFont monospacedDigitSystemFontOfSize:NSFont.systemFontSize weight:NSFontWeightRegular];
    item.menu = tray;
}

static void setPicture(const uint8_t *rgba) {
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:32 pixelsHigh:32
        bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace
         bitmapFormat:NSBitmapFormatAlphaNonpremultiplied bytesPerRow:128 bitsPerPixel:32];
    memcpy(rep.bitmapData, rgba, 32 * 32 * 4);
    NSImage *image = [[NSImage alloc] initWithSize:NSMakeSize(18, 18)];
    [image addRepresentation:rep];
    // macOS gives it the menu bar's own colour.
    image.template = YES;
    item.button.image = image;
}

static OSStatus onKey(EventHandlerCallRef next, EventRef event, void *data) {
    (void)next, (void)data;
    EventHotKeyID id;
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof id, NULL, &id) == noErr)
        tell('k', id.id == 1 ? @"toggle" : @"skip");
    return noErr;
}

// "CmdOrCtrl+Alt+Space" as a key number and its modifiers. False if it is not known.
static BOOL readKeys(NSString *text, UInt32 *code, UInt32 *mods) {
    static const struct { const char *name; UInt32 code; } names[] = {
        {"A", 0}, {"S", 1}, {"D", 2}, {"F", 3}, {"H", 4}, {"G", 5}, {"Z", 6}, {"X", 7}, {"C", 8}, {"V", 9}, {"B", 11},
        {"Q", 12}, {"W", 13}, {"E", 14}, {"R", 15}, {"Y", 16}, {"T", 17}, {"1", 18}, {"2", 19}, {"3", 20}, {"4", 21},
        {"6", 22}, {"5", 23}, {"9", 25}, {"7", 26}, {"8", 28}, {"0", 29}, {"O", 31}, {"U", 32}, {"I", 34}, {"P", 35},
        {"L", 37}, {"J", 38}, {"K", 40}, {"N", 45}, {"M", 46}, {"Space", 49}, {"ArrowLeft", 123}, {"ArrowRight", 124},
        {"ArrowDown", 125}, {"ArrowUp", 126}, {"F1", 122}, {"F2", 120}, {"F3", 99}, {"F4", 118}, {"F5", 96},
        {"F6", 97}, {"F7", 98}, {"F8", 100}, {"F9", 101}, {"F10", 109}, {"F11", 103}, {"F12", 111}, {"F13", 105},
        {"F14", 107}, {"F15", 113}, {"F16", 106}, {"F17", 64}, {"F18", 79}, {"F19", 80}, {"F20", 90},
    };
    *mods = 0;
    NSArray<NSString *> *all = [text componentsSeparatedByString:@"+"];
    for (NSString *p in [all subarrayWithRange:NSMakeRange(0, all.count - 1)]) {
        if ([p isEqual:@"CmdOrCtrl"] || [p isEqual:@"Super"]) *mods |= cmdKey;
        else if ([p isEqual:@"Ctrl"]) *mods |= controlKey;
        else if ([p isEqual:@"Alt"]) *mods |= optionKey;
        else if ([p isEqual:@"Shift"]) *mods |= shiftKey;
        else return NO;
    }
    for (size_t i = 0; i < sizeof names / sizeof *names; i++) {
        if (![all.lastObject isEqual:@(names[i].name)]) continue;
        *code = names[i].code;
        return YES;
    }
    return NO;
}

static void setKeys(const char *text) {
    NSMutableData *bad = [NSMutableData data];
    for (UInt32 i = 0; i < 2; i++, text += strlen(text) + 1) {
        if (keys[i]) UnregisterEventHotKey(keys[i]);
        keys[i] = NULL;
        if (!*text) continue;
        UInt32 code = 0, mods = 0;
        EventHotKeyID id = {'tide', i + 1};
        if (!readKeys(@(text), &code, &mods) ||
            RegisterEventHotKey(code, mods, id, GetApplicationEventTarget(), 0, &keys[i]) != noErr)
            [bad appendBytes:text length:strlen(text) + 1];
    }
    tide_tell('e', bad.bytes, bad.length);
}

static void notify(NSString *title, NSString *body) {
    // Only a real app, not a bare program, may send these.
    if (!NSBundle.mainBundle.bundleIdentifier) return;
    UNUserNotificationCenter *c = UNUserNotificationCenter.currentNotificationCenter;
    [c requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL ok, NSError *e) {
        (void)e;
        if (!ok) return;
        UNMutableNotificationContent *n = [[UNMutableNotificationContent alloc] init];
        n.title = title;
        n.body = body;
        [c addNotificationRequest:[UNNotificationRequest requestWithIdentifier:@"session" content:n trigger:nil]
            withCompletionHandler:nil];
    }];
}

static void pick(const char *kind) {
    const char *title = kind + strlen(kind) + 1;
    const char *start = title + strlen(title) + 1;
    const char *endings = start + strlen(start) + 1;
    BOOL folder = !strcmp(kind, "folder");
    NSOpenPanel *p = [NSOpenPanel openPanel];
    p.message = @(title);
    p.canChooseDirectories = folder;
    p.canChooseFiles = !folder;
    p.allowsMultipleSelection = !strcmp(kind, "files");
    if (*start) p.directoryURL = [NSURL fileURLWithPath:@(start) isDirectory:YES];
    if (*endings) {
        NSMutableArray<UTType *> *types = [NSMutableArray array];
        for (NSString *e in [@(endings) componentsSeparatedByString:@","]) {
            UTType *t = [UTType typeWithFilenameExtension:e];
            if (t) [types addObject:t];
        }
        p.allowedContentTypes = types;
    }
    [p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r) {
        tellPaths('p', r == NSModalResponseOK ? p.URLs : @[]);
    }];
}

int32_t tide_open(const uint8_t *ui, size_t ui_len, const uint8_t *data, size_t data_len, const uint8_t *script,
                  size_t script_len) {
    // The web view keeps its own files where macOS puts them for this app.
    (void)data, (void)data_len;
    @autoreleasepool {
        char *folder = tide_copy(ui, ui_len);
        strlcpy(tide_ui, folder, sizeof tide_ui);
        free(folder);

        NSString *name = NSBundle.mainBundle.bundleIdentifier;
        for (NSRunningApplication *a in name ? [NSRunningApplication runningApplicationsWithBundleIdentifier:name] : @[]) {
            if (a.processIdentifier == NSProcessInfo.processInfo.processIdentifier) continue;
            [a activateWithOptions:NSApplicationActivateAllWindows];
            return 0;
        }

        [NSApplication sharedApplication];
        NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
        tide = [[Tide alloc] init];
        playing = [NSMutableSet set];
        NSApp.delegate = tide;
        if (name) UNUserNotificationCenter.currentNotificationCenter.delegate = tide;
        makeMenus();

        WKWebViewConfiguration *c = [[WKWebViewConfiguration alloc] init];
        // The same address as the Tauri version, so what wallpapers saved is still there.
        [c setURLSchemeHandler:tide forURLScheme:@"tauri"];
        c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
        c.preferences.elementFullscreenEnabled = YES;
        c.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
        [c.userContentController addScriptMessageHandler:tide name:@"tide"];
        NSString *js = [[NSString alloc] initWithBytes:script length:script_len encoding:NSUTF8StringEncoding];
        [c.userContentController addUserScript:[[WKUserScript alloc] initWithSource:js
            injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];

        NSRect size = NSMakeRect(0, 0, 1120, 720);
        view = [[TidePage alloc] initWithFrame:size configuration:c];
        view.navigationDelegate = tide;
        // To WebKit a window behind others is hidden, and YouTube then stops its
        // music. checkSeen stops the background instead. Not a public function,
        // so it may go away.
        SEL watch = NSSelectorFromString(@"_setWindowOcclusionDetectionEnabled:");
        if ([view respondsToSelector:watch]) ((void (*)(id, SEL, BOOL))[view methodForSelector:watch])(view, watch, NO);
        view.inspectable = getenv("TIDEMARK_DEV") != NULL;
        NSColor *sea = [NSColor colorWithSRGBRed:0x0d / 255.0 green:0x22 / 255.0 blue:0x26 / 255.0 alpha:1];
        view.underPageBackgroundColor = sea;
        [view registerForDraggedTypes:@[ NSPasteboardTypeFileURL ]];

        window = [[NSWindow alloc] initWithContentRect:size
            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable |
                      NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView
              backing:NSBackingStoreBuffered defer:NO];
        window.releasedWhenClosed = NO;
        window.title = @"Tidemark";
        window.titleVisibility = NSWindowTitleHidden;
        window.titlebarAppearsTransparent = YES;
        window.backgroundColor = sea;
        window.contentMinSize = NSMakeSize(720, 520);
        window.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
        window.contentView = view;
        window.delegate = tide;
        [window center];

        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown handler:^NSEvent *(NSEvent *e) {
            lastPress = e;
            return e;
        }];
        EventTypeSpec kind = {kEventClassKeyboard, kEventHotKeyPressed};
        InstallApplicationEventHandler(&onKey, 1, &kind, NULL, NULL);
    }
    return 1;
}

void tide_run(void) {
    @autoreleasepool {
        [view loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"tauri://localhost/"]]];
        showWindow();
    }
    [NSApp run];
}

static void order(uint32_t what, const char *text, size_t len) {
    BOOL on = text[0] == '1';
    switch (what) {
    case 'j': {
        NSString *js = [[NSString alloc] initWithBytes:text length:len encoding:NSUTF8StringEncoding];
        if (js) [view evaluateJavaScript:js completionHandler:nil];
        break;
    }
    case 's':
        showWindow();
        checkSeen();
        break;
    case 'f':
        if (on != ((window.styleMask & NSWindowStyleMaskFullScreen) != 0)) [window toggleFullScreen:nil];
        break;
    case 't': {
        const char *clock = text + strlen(text) + 1;
        clockLine.title = @(text);
        item.button.toolTip = @(text);
        item.button.title = @(clock);
        toggleLine.title = @(clock + strlen(clock) + 1);
        break;
    }
    case 'i':
        if (len == 32 * 32 * 4) setPicture((const uint8_t *)text);
        break;
    case 'n': notify(@(text), @(text + strlen(text) + 1)); break;
    case 'o': pick(text); break;
    case 'k': setKeys(text); break;
    case 'u': [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:@(text)]]; break;
    case 'a':
        // Keeps the timer exact while the window is hidden. The Mac may still sleep.
        if (on == (awake != nil)) break;
        if (on) {
            awake = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
                                                                 reason:@"A timer is running"];
        } else {
            [NSProcessInfo.processInfo endActivity:awake];
            awake = nil;
        }
        break;
    case 'h': hides = on; break;
    case 'm':
        if (on) [window performZoom:nil];
        else if (lastPress && NSEvent.pressedMouseButtons & 1) [window performWindowDragWithEvent:lastPress];
        break;
    case 'w': {
        NSSound *s = [[NSSound alloc] initWithData:[NSData dataWithBytes:text length:len]];
        if (!s) break;
        s.delegate = tide;
        [playing addObject:s];
        [s play];
        break;
    }
    case 'q':
        if (leaving) [NSApp replyToApplicationShouldTerminate:YES];
        exit(0);
    }
}

void tide_send(uint32_t what, const uint8_t *bytes, size_t len) {
    char *text = tide_copy(bytes, len);
    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool { order(what, text, len); }
        free(text);
    });
}
