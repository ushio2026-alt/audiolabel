#import <AppKit/AppKit.h>
#import <CoreServices/CoreServices.h>

// Both the menu and the picker resolve associations for the actual file URL.
static NSArray<NSURL *> *candidates(NSURL *file) {
    if (@available(macOS 12.0, *))
        return [NSWorkspace.sharedWorkspace URLsForApplicationsToOpenURL:file];
    return CFBridgingRelease(LSCopyApplicationURLsForURL((__bridge CFURLRef)file, kLSRolesAll)) ?: @[];
}

static NSString *iconData(NSURL *app) {
    NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:app.path];
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:32 pixelsHigh:32 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [icon drawInRect:NSMakeRect(0, 0, 32, 32) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1];
    [NSGraphicsContext restoreGraphicsState];
    NSData *data = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [@"data:image/png;base64," stringByAppendingString:[data base64EncodedStringWithOptions:0]];
}

char *al_application_list(const char *path) {
    @autoreleasepool {
        NSURL *file = [NSURL fileURLWithPath:@(path)];
        NSURL *preferred = [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:file];
        NSMutableArray *items = [NSMutableArray array];
        NSMutableSet *seen = [NSMutableSet set];
        NSArray *apps = candidates(file);
        if (preferred) apps = [@[preferred] arrayByAddingObjectsFromArray:apps];
        for (NSURL *app in apps) {
            NSString *key = app.URLByResolvingSymlinksInPath.path;
            if (!key || [seen containsObject:key]) continue;
            [seen addObject:key];
            NSString *name = [[NSFileManager defaultManager] displayNameAtPath:app.path];
            if ([name.pathExtension.lowercaseString isEqual:@"app"]) name = name.stringByDeletingPathExtension;
            [items addObject:@{@"id": key, @"name": name, @"icon": iconData(app),
                               @"preferred": @([key isEqual:preferred.URLByResolvingSymlinksInPath.path])}];
            if (items.count == 64) break;
        }
        NSData *data = [NSJSONSerialization dataWithJSONObject:items options:0 error:NULL];
        return strdup([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String ?: "[]");
    }
}

@interface ALApplicationFilter : NSObject<NSOpenSavePanelDelegate>
@property (copy) NSSet<NSString *> *recommended;
@property (weak) NSOpenPanel *panel;
@property BOOL showAll;
@end
@implementation ALApplicationFilter
- (BOOL)panel:(id)sender shouldEnableURL:(NSURL *)url {
    if (![url.pathExtension.lowercaseString isEqual:@"app"]) return YES; // Folder navigation
    return self.showAll || [self.recommended containsObject:url.URLByResolvingSymlinksInPath.path];
}
- (void)chooseScope:(NSPopUpButton *)sender {
    self.showAll = sender.indexOfSelectedItem == 1;
    [self.panel validateVisibleColumns];
}
@end

// Called on a worker; AppKit owns presentation and event handling on the main thread.
char *al_choose_application(const char *path, bool chinese) {
    @autoreleasepool {
        NSURL *file = [NSURL fileURLWithPath:@(path)];
        __block char *selected = NULL;
        dispatch_sync(dispatch_get_main_queue(), ^{
            NSOpenPanel *panel = [NSOpenPanel openPanel];
            panel.title = chinese ? @"选择打开此文件的应用程序" : @"Choose an application to open this file";
            panel.message = file.lastPathComponent;
            panel.prompt = chinese ? @"打开" : @"Open";
            panel.directoryURL = [NSURL fileURLWithPath:@"/Applications" isDirectory:YES];
            panel.allowedFileTypes = @[@"app"];
            panel.treatsFilePackagesAsDirectories = NO;
            panel.canChooseDirectories = NO;
            panel.canChooseFiles = YES;
            panel.allowsMultipleSelection = NO;
            __attribute__((objc_precise_lifetime)) ALApplicationFilter *filter = [ALApplicationFilter new];
            NSMutableSet *paths = [NSMutableSet set];
            for (NSURL *url in candidates(file)) [paths addObject:url.URLByResolvingSymlinksInPath.path];
            filter.recommended = paths;
            filter.showAll = paths.count == 0;
            filter.panel = panel;
            panel.delegate = filter;
            NSPopUpButton *scope = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
            [scope addItemsWithTitles:chinese ? @[@"推荐的应用程序", @"所有应用程序"] : @[@"Recommended Applications", @"All Applications"]];
            [scope selectItemAtIndex:filter.showAll ? 1 : 0];
            scope.target = filter;
            scope.action = @selector(chooseScope:);
            [scope sizeToFit];
            panel.accessoryView = scope;
            panel.accessoryViewDisclosed = YES;
            if ([panel runModal] == NSModalResponseOK && panel.URL) selected = strdup(panel.URL.path.UTF8String);
            panel.delegate = nil;
        });
        return selected;
    }
}

// Validate a menu selection against the current associations before launching.
bool al_handles_file(const char *path, const char *application) {
    @autoreleasepool {
        NSURL *file = [NSURL fileURLWithPath:@(path)];
        if ([[NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:file].URLByResolvingSymlinksInPath.path isEqual:@(application)]) return true;
        for (NSURL *url in candidates(file))
            if ([url.URLByResolvingSymlinksInPath.path isEqual:@(application)]) return true;
        return false;
    }
}
void al_free_string(char *value) { free(value); }
