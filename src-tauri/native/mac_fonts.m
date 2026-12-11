#import <Foundation/Foundation.h>
#import <CoreText/CoreText.h>

int al_font_families(void *context, void (*add)(void *, const char *, int)) {
    @autoreleasepool {
        CTFontCollectionRef collection = CTFontCollectionCreateFromAvailableFonts(NULL);
        if (!collection) return 0;
        NSArray *faces = CFBridgingRelease(CTFontCollectionCreateMatchingFontDescriptors(collection));
        CFRelease(collection);
        for (id face in faces) {
            CTFontDescriptorRef desc = (__bridge CTFontDescriptorRef)face;
            NSString *family = CFBridgingRelease(CTFontDescriptorCopyAttribute(desc, kCTFontFamilyNameAttribute));
            NSDictionary *traits = CFBridgingRelease(CTFontDescriptorCopyAttribute(desc, kCTFontTraitsAttribute));
            unsigned flags = [traits[(__bridge NSString *)kCTFontSymbolicTrait] unsignedIntValue];
            if (family.length && ![family hasPrefix:@"."]) add(context, family.UTF8String, (flags & kCTFontMonoSpaceTrait) != 0);
        }
        return faces.count > 0;
    }
}
