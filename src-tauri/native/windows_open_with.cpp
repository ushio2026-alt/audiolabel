// Shell association handlers support classic and packaged applications.
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <gdiplus.h>
#include <wrl/client.h>
#include <memory>
#include <string>
#include <vector>
using Microsoft::WRL::ComPtr;
using AppVisitor = void (*)(void *, const wchar_t *, const wchar_t *, const BYTE *, size_t, bool);

namespace {
struct ShellThread {
    HRESULT status = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    ~ShellThread() { if (SUCCEEDED(status)) CoUninitialize(); }
};
struct ShellString {
    PWSTR value = nullptr;
    ~ShellString() { CoTaskMemFree(value); }
};
std::vector<BYTE> png_data(Gdiplus::Bitmap &image) {
    ComPtr<IStream> stream;
    // System PNG encoder.
    const CLSID png = {0x557cf406,0x1a04,0x11d3,{0x9a,0x73,0x00,0x00,0xf8,0x1e,0xf3,0x2e}};
    if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) || image.Save(stream.Get(), &png) != Gdiplus::Ok) return {};
    STATSTG stat{};
    if (FAILED(stream->Stat(&stat, STATFLAG_NONAME)) || stat.cbSize.QuadPart > 65536) return {};
    std::vector<BYTE> bytes(stat.cbSize.LowPart);
    ULONG copied = 0;
    if (FAILED(stream->Seek({}, STREAM_SEEK_SET, nullptr)) || FAILED(stream->Read(bytes.data(), stat.cbSize.LowPart, &copied)) || copied != bytes.size()) return {};
    return bytes;
}
std::vector<BYTE> icon_png(IAssocHandler *handler, const wchar_t *id) {
    ShellString location; int index = 0;
    if (SUCCEEDED(handler->GetIconLocation(&location.value, &index)) && location.value) {
        if (location.value[0] == L'@') {
            // Shell supplies indirect ms-resource URLs for packaged application artwork.
            WCHAR resolved[4096]{};
            if (SUCCEEDED(SHLoadIndirectString(location.value, resolved, ARRAYSIZE(resolved), nullptr))) {
                Gdiplus::Bitmap source(resolved);
                if (source.GetLastStatus() == Gdiplus::Ok) {
                    Gdiplus::Bitmap thumbnail(32, 32, PixelFormat32bppARGB);
                    {
                        Gdiplus::Graphics g(&thumbnail);
                        g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
                        g.DrawImage(&source, 0, 0, 32, 32);
                    }
                    auto png = png_data(thumbnail);
                    if (!png.empty()) return png;
                }
            }
        }
        HICON icon = nullptr;
        if (SHDefExtractIconW(location.value, index, 0, &icon, nullptr, 32) == S_OK && icon) {
            std::unique_ptr<std::remove_pointer<HICON>::type, decltype(&DestroyIcon)> guard(icon, DestroyIcon);
            Gdiplus::Bitmap image(icon);
            auto png = png_data(image);
            if (!png.empty()) return png;
        }
    }
    // Packaged handlers refer to an app asset instead of an icon in a PE resource.
    const std::wstring app = std::wstring(L"shell:AppsFolder\\") + id;
    ComPtr<IShellItemImageFactory> factory;
    if (FAILED(SHCreateItemFromParsingName(app.c_str(), nullptr, IID_PPV_ARGS(&factory)))) return {};
    HBITMAP bitmap = nullptr;
    if (FAILED(factory->GetImage({32,32}, SIIGBF_ICONONLY, &bitmap)) || !bitmap) return {};
    std::unique_ptr<std::remove_pointer<HBITMAP>::type, decltype(&DeleteObject)> guard(bitmap, DeleteObject);
    BITMAP dimensions{};
    if (!GetObjectW(bitmap, sizeof(dimensions), &dimensions)) return {};
    LONG w = dimensions.bmWidth, h = dimensions.bmHeight;
    if (w < 1 || w > 64 || h < 1 || h > 64) return {};
    BITMAPINFO info{};
    info.bmiHeader = { sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB };
    std::vector<BYTE> pixels(w * h * 4);
    HDC dc = GetDC(nullptr);
    if (!dc) return {};
    int lines = GetDIBits(dc, bitmap, 0, h, pixels.data(), &info, DIB_RGB_COLORS);
    ReleaseDC(nullptr, dc);
    if (lines != h) return {};
    Gdiplus::Bitmap image(w, h, 4 * w, PixelFormat32bppPARGB, pixels.data());
    return png_data(image);
}
HRESULT invoke(IAssocHandler *app, const wchar_t *file) {
    ComPtr<IShellItem> item;
    HRESULT hr = SHCreateItemFromParsingName(file, nullptr, IID_PPV_ARGS(&item));
    if (FAILED(hr)) return hr;
    ComPtr<IDataObject> data;
    hr = item->BindToHandler(nullptr, BHID_DataObject, IID_PPV_ARGS(&data));
    return FAILED(hr) ? hr : app->Invoke(data.Get());
}
}
extern "C" HRESULT al_windows_handlers(const wchar_t *file, const wchar_t *selected, AppVisitor visit, void *context) {
    ShellThread thread;
    if (FAILED(thread.status) && thread.status != RPC_E_CHANGED_MODE) return thread.status;
    LPCWSTR extension = PathFindExtensionW(file);
    ComPtr<IEnumAssocHandlers> items;
    HRESULT hr = SHAssocEnumHandlers(extension, ASSOC_FILTER_RECOMMENDED, &items);
    if (FAILED(hr)) return hr;
    WCHAR preferred[512]{}; DWORD length = ARRAYSIZE(preferred);
    if (FAILED(AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_FRIENDLYAPPNAME, extension, nullptr, preferred, &length))) preferred[0] = 0;
    ULONG_PTR token = 0; Gdiplus::GdiplusStartupInput options;
    bool drawing = !selected && Gdiplus::GdiplusStartup(&token, &options, nullptr) == Gdiplus::Ok;
    HRESULT result = selected ? HRESULT_FROM_WIN32(ERROR_NOT_FOUND) : S_OK;
    for (size_t count = 0; count < 64; ++count) {
        ComPtr<IAssocHandler> handler; ULONG fetched = 0;
        if (items->Next(1, &handler, &fetched) != S_OK || !fetched) break;
        ShellString id, name;
        if (FAILED(handler->GetName(&id.value)) || !id.value) continue;
        if (selected) {
            if (wcscmp(selected, id.value) == 0) { result = invoke(handler.Get(), file); break; }
        } else if (SUCCEEDED(handler->GetUIName(&name.value)) && name.value) {
            auto image = drawing ? icon_png(handler.Get(), id.value) : std::vector<BYTE>();
            visit(context, id.value, name.value, image.data(), image.size(), _wcsicmp(preferred, name.value) == 0);
        }
    }
    if (drawing) Gdiplus::GdiplusShutdown(token);
    return result;
}
extern "C" HRESULT al_windows_choose(const wchar_t *file) {
    ShellThread thread;
    OPENASINFO options{file, nullptr, OAIF_EXEC};
    HRESULT hr = SHOpenWithDialog(nullptr, &options);
    return hr == HRESULT_FROM_WIN32(ERROR_CANCELLED) ? S_OK : hr;
}
