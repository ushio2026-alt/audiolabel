#include <windows.h>
#include <dwrite_1.h>
#include <wrl/client.h>
#include <string>
#include <vector>
using Microsoft::WRL::ComPtr;

extern "C" int al_font_families(void *context, void (*add)(void *, const char *, int)) {
    ComPtr<IDWriteFactory> factory;
    if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                   reinterpret_cast<IUnknown **>(factory.GetAddressOf())))) return 0;
    ComPtr<IDWriteFontCollection> fonts;
    if (FAILED(factory->GetSystemFontCollection(&fonts, TRUE))) return 0;
    wchar_t locale[LOCALE_NAME_MAX_LENGTH] = {};
    GetUserDefaultLocaleName(locale, LOCALE_NAME_MAX_LENGTH);
    for (UINT32 i = 0; i < fonts->GetFontFamilyCount(); ++i) {
        ComPtr<IDWriteFontFamily> family;
        ComPtr<IDWriteLocalizedStrings> names;
        if (FAILED(fonts->GetFontFamily(i, &family)) || FAILED(family->GetFamilyNames(&names)) || !names->GetCount()) continue;
        UINT32 index = 0, length = 0;
        BOOL found = FALSE;
        if (FAILED(names->FindLocaleName(locale, &index, &found)) || !found) {
            if (FAILED(names->FindLocaleName(L"en-us", &index, &found)) || !found) index = 0;
        }
        if (FAILED(names->GetStringLength(index, &length)) || !length || length > 512) continue;
        std::vector<wchar_t> name(length + 1);
        if (FAILED(names->GetString(index, name.data(), length + 1))) continue;
        std::string utf8(length * 4 + 1, '\0');
        if (!WideCharToMultiByte(CP_UTF8, 0, name.data(), -1, &utf8[0], static_cast<int>(utf8.size()), nullptr, nullptr)) continue;
        ComPtr<IDWriteFont> face;
        ComPtr<IDWriteFont1> details;
        bool mono = SUCCEEDED(family->GetFirstMatchingFont(DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_STRETCH_NORMAL,
                                                            DWRITE_FONT_STYLE_NORMAL, &face))
                    && SUCCEEDED(face.As(&details)) && details->IsMonospacedFont();
        add(context, utf8.c_str(), mono);
    }
    return 1;
}
