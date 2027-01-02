// Temporary: does YouTube keep playing when the window is covered or hidden?
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
static NSString *phase = @"front";
static CFAbsoluteTime began;
@interface Ear : NSObject <WKScriptMessageHandler>
@end
@implementation Ear
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    printf("%5.1f %-9s %s\n", CFAbsoluteTimeGetCurrent() - began, phase.UTF8String, [[m.body description] UTF8String]);
    fflush(stdout);
}
@end
int main(int argc, char **argv) {
    @autoreleasepool {
        BOOL fix = argc > 1;
        [NSApplication sharedApplication];
        NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
        began = CFAbsoluteTimeGetCurrent();
        WKWebViewConfiguration *c = [[WKWebViewConfiguration alloc] init];
        c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
        if (fix) c.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
        Ear *ear = [[Ear alloc] init];
        [c.userContentController addScriptMessageHandler:ear name:@"tide"];
        NSRect r = NSMakeRect(100, 100, 700, 500);
        NSWindow *w = [[NSWindow alloc] initWithContentRect:r styleMask:15 backing:NSBackingStoreBuffered defer:NO];
        WKWebView *v = [[WKWebView alloc] initWithFrame:r configuration:c];
        SEL s = NSSelectorFromString(@"_setWindowOcclusionDetectionEnabled:");
        printf("fix %d, has selector %d\n", fix, [v respondsToSelector:s]);
        if (fix && [v respondsToSelector:s]) ((void (*)(id, SEL, BOOL))[v methodForSelector:s])(v, s, NO);
        w.contentView = v;
        [v loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"http://localhost:1420/page.html"]]];
        [w makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        NSWindow *cover = [[NSWindow alloc] initWithContentRect:NSScreen.mainScreen.frame styleMask:0 backing:NSBackingStoreBuffered defer:NO];
        cover.backgroundColor = NSColor.redColor;
        void (^at)(double, NSString *, void (^)(void)) = ^(double t, NSString *name, void (^go)(void)) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(t * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ phase = name; go(); });
        };
        at(15, @"covered", ^{ [cover orderFront:nil]; });
        at(30, @"front", ^{ [cover orderOut:nil]; });
        at(36, @"minimised", ^{ [w miniaturize:nil]; });
        at(51, @"front", ^{ [w deminiaturize:nil]; });
        at(57, @"hidden", ^{ [w orderOut:nil]; });
        at(72, @"end", ^{ exit(0); });
        [NSApp run];
    }
}
