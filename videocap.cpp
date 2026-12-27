// videocap.exe - captura um monitor ou uma janela e entrega a imagem ao Peagate pela placa de video.
//
// Por que existe: o Chrome captura no maximo a cada 16,7 ms. Num monitor de 75 Hz isso vira um
// quadro sim, um nao (37 fps), mesmo pedindo 60. Aqui o intervalo minimo e desligado.
//
// Uso: videocap.exe --pai=PID --fps=60 (--janela=HWND | --x=N --y=N, um ponto do monitor)
//      videocap.exe --escondidas   so lista as janelas que nao sao programas (ver notProgram)
// Saida:   F <vaga> <handle em hexa> <largura> <altura>   um quadro pronto (o handle ja vale no pai)
//          ACABOU   a janela foi fechada
// Entrada: R <vaga>  o quadro foi usado, a vaga pode ser reaproveitada
//          FPS <n>   muda os quadros por segundo
//          FIM       encerra
// Se sair sozinho sem ACABOU, deu erro, e o Chrome captura no lugar
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <roapi.h>
#include <winstring.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <algorithm>
#include <atomic>
#include <vector>
#include <windows.graphics.capture.h>
#include <windows.graphics.capture.interop.h>

namespace WGC = ABI::Windows::Graphics::Capture;
namespace WGD = ABI::Windows::Graphics::DirectX;
using ABI::Windows::Foundation::TimeSpan;

// o cabecalho do MinGW ainda nao tem estas interfaces
MIDL_INTERFACE("67c0ea62-1f85-5061-925a-239be0ac09cb") ISession5 : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_MinUpdateInterval(TimeSpan*) = 0;
    virtual HRESULT STDMETHODCALLTYPE put_MinUpdateInterval(TimeSpan) = 0;
};
MIDL_INTERFACE("a9b3d012-3df2-4ee3-b8d1-8695f457d3c1") IDxgiAccess : public IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetInterface(REFIID, void**) = 0;
};
__CRT_UUID_DECL(ISession5, 0x67c0ea62, 0x1f85, 0x5061, 0x92, 0x5a, 0x23, 0x9b, 0xe0, 0xac, 0x09, 0xcb)
__CRT_UUID_DECL(IDxgiAccess, 0xa9b3d012, 0x3df2, 0x4ee3, 0xb8, 0xd1, 0x86, 0x95, 0xf4, 0x57, 0xd3, 0xc1)
typedef HRESULT (WINAPI* MakeDeviceFn)(IDXGIDevice*, IInspectable**);

template <class T> struct Ref { // solta sozinho
    T* p = nullptr;
    ~Ref() { drop(); }
    void drop() { if (p) p->Release(); p = nullptr; }
    T** out() { drop(); return &p; }
    T* operator->() const { return p; }
    explicit operator bool() const { return p; }
};
#define NEED(etapa, expr) { HRESULT hr_ = (expr); if (FAILED(hr_)) { fprintf(stderr, "ERR %s hr=0x%08lX\n", etapa, (unsigned long)hr_); ExitProcess(1); } }

const int SLOTS = 6;
const double REPEAT = 0.2;  // com a tela parada, repete a imagem: quem entra agora precisa ve-la
// Pedir mais quadros ao Windows do que o necessario tira fps do jogo, mesmo jogando fora os que
// sobram. Esta folga ainda da 75 quadros num monitor de 75 Hz, para escolher 60 entre eles.
const double SPARE = 0.55;
const double KEEP_OLD = 1.5;  // segundos ate soltar as vagas antigas, que podem ainda estar em uso
struct Slot { int id; ID3D11Texture2D* tex; HANDLE inParent; std::atomic<bool> busy; } g_slots[SLOTS];
std::atomic<int> g_fps{60};
std::atomic<bool> g_quit{false};

DWORD WINAPI readInput(LPVOID) {
    char line[64];
    while (fgets(line, sizeof line, stdin)) {
        int n = 0;
        if (sscanf(line, "R %d", &n) == 1) { for (Slot& s : g_slots) if (s.id == n) s.busy = false; }
        else if (!strncmp(line, "FIM", 3)) g_quit = true;
        else if (sscanf(line, "FPS %d", &n) == 1 && n > 0) g_fps = n;
    }
    ExitProcess(0); // o Peagate fechou
}
template <class T> HRESULT factory(const wchar_t* name, T** out) {
    HSTRING s;
    HRESULT hr = WindowsCreateString(name, (UINT32)wcslen(name), &s);
    if (SUCCEEDED(hr)) { hr = RoGetActivationFactory(s, __uuidof(T), (void**)out); WindowsDeleteString(s); }
    return hr;
}

// Avisos do Windows e sobreposicoes: ficam fora do Alt+Tab, ou por cima de tudo sem aceitar o foco.
// Um jogo, mesmo sem borda, nao tem essas marcas
BOOL CALLBACK notProgram(HWND w, LPARAM) {
    LONG_PTR s = GetWindowLongPtrW(w, GWL_EXSTYLE);
    bool overlay = (s & WS_EX_NOACTIVATE) && (s & WS_EX_TOPMOST);
    if (IsWindowVisible(w) && !(s & WS_EX_APPWINDOW) && ((s & WS_EX_TOOLWINDOW) || overlay)) printf("%llu\n", (unsigned long long)(ULONG_PTR)w);
    return TRUE;
}

int main(int argc, char** argv) {
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (argc == 2 && !strcmp(argv[1], "--escondidas")) { EnumWindows(notProgram, 0); return 0; }
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    DWORD parent = 0; HWND window = nullptr; POINT at = {0, 0};
    for (int i = 1; i < argc; i++) {
        const char* v = strchr(argv[i], '=');
        if (!v++) continue;
        if (!strncmp(argv[i], "--pai=", 6)) parent = strtoul(v, nullptr, 10);
        if (!strncmp(argv[i], "--fps=", 6)) g_fps = atoi(v) > 0 ? atoi(v) : 60;
        if (!strncmp(argv[i], "--janela=", 9)) window = (HWND)(ULONG_PTR)strtoull(v, nullptr, 10);
        if (!strncmp(argv[i], "--x=", 4)) at.x = atol(v);
        if (!strncmp(argv[i], "--y=", 4)) at.y = atol(v);
    }
    HANDLE owner = OpenProcess(PROCESS_DUP_HANDLE, FALSE, parent);
    if (!owner) { fprintf(stderr, "ERR abrir o Peagate\n"); return 1; }
    CreateThread(nullptr, 0, readInput, nullptr, 0, nullptr);
    NEED("RoInitialize", RoInitialize(RO_INIT_MULTITHREADED));

    Ref<ID3D11Device> dev; Ref<ID3D11DeviceContext> ctx;
    NEED("D3D11", D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, dev.out(), nullptr, ctx.out()));
    Ref<IDXGIDevice> dxgi;
    NEED("DXGI", dev->QueryInterface(__uuidof(IDXGIDevice), (void**)dxgi.out()));
    dxgi->SetGPUThreadPriority(7); // o jogo ocupa a placa toda; sem isso a copia espera por ele
    MakeDeviceFn makeDevice = (MakeDeviceFn)GetProcAddress(LoadLibraryW(L"d3d11.dll"), "CreateDirect3D11DeviceFromDXGIDevice");
    if (!makeDevice) { fprintf(stderr, "ERR Windows antigo\n"); return 1; }
    Ref<IInspectable> insp; Ref<WGD::Direct3D11::IDirect3DDevice> rtDev;
    NEED("dispositivo", makeDevice(dxgi.p, insp.out()));
    NEED("dispositivo", insp->QueryInterface(__uuidof(WGD::Direct3D11::IDirect3DDevice), (void**)rtDev.out()));

    Ref<IGraphicsCaptureItemInterop> interop; Ref<WGC::IGraphicsCaptureItem> item;
    NEED("captura", factory(L"Windows.Graphics.Capture.GraphicsCaptureItem", interop.out()));
    if (window) NEED("janela", interop->CreateForWindow(window, __uuidof(WGC::IGraphicsCaptureItem), (void**)item.out()))
    else NEED("monitor", interop->CreateForMonitor(MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST), __uuidof(WGC::IGraphicsCaptureItem), (void**)item.out()))

    ABI::Windows::Graphics::SizeInt32 size{};
    NEED("tamanho", item->get_Size(&size));
    Ref<WGC::IDirect3D11CaptureFramePoolStatics2> pools; Ref<WGC::IDirect3D11CaptureFramePool> pool; Ref<WGC::IGraphicsCaptureSession> session;
    const auto BGRA = WGD::DirectXPixelFormat_B8G8R8A8UIntNormalized;
    NEED("fila", factory(L"Windows.Graphics.Capture.Direct3D11CaptureFramePool", pools.out()));
    NEED("fila", pools->CreateFreeThreaded(rtDev.p, BGRA, 3, size, pool.out()));
    NEED("sessao", pool->CreateCaptureSession(item.p, session.out()));
    { Ref<WGC::IGraphicsCaptureSession3> s; if (SUCCEEDED(session->QueryInterface(__uuidof(WGC::IGraphicsCaptureSession3), (void**)s.out()))) s->put_IsBorderRequired(false); }
    Ref<ISession5> pace; int paced = 0;
    session->QueryInterface(__uuidof(ISession5), (void**)pace.out());
    auto setPace = [&] { paced = g_fps; if (pace) pace->put_MinUpdateInterval(TimeSpan{(INT64)(1e7 / paced * SPARE)}); };
    setPace();
    NEED("comecar", session->StartCapture());

    timeBeginPeriod(1);
    LARGE_INTEGER freq; QueryPerformanceFrequency(&freq);
    auto now = [&] { LARGE_INTEGER t; QueryPerformanceCounter(&t); return (double)t.QuadPart / freq.QuadPart; };
    Ref<ID3D11Query> done; D3D11_QUERY_DESC qd = {D3D11_QUERY_EVENT, 0};
    dev->CreateQuery(&qd, done.out());
    double next = 0, last = 0; UINT w = 0, h = 0; int slot = 0, ids = 0;
    ID3D11Texture2D* still = nullptr; // a vaga com a ultima imagem, para repetir
    struct Old { HANDLE h; double t; };
    std::vector<Old> old;
    auto closeOld = [&](bool all) {
        for (size_t i = 0; i < old.size();) {
            if (!all && now() - old[i].t < KEEP_OLD) { i++; continue; }
            DuplicateHandle(owner, old[i].h, nullptr, nullptr, 0, FALSE, DUPLICATE_CLOSE_SOURCE);
            old.erase(old.begin() + i);
        }
    };
    // copia a imagem para uma vaga livre e avisa o Peagate. Sem vaga, ele esta atrasado: pula
    auto send = [&](ID3D11Texture2D* src, double t) {
        for (int i = 0; i < SLOTS; i++) {
            Slot& s = g_slots[(slot + i) % SLOTS];
            if (s.busy) continue;
            D3D11_BOX box = {0, 0, 0, w, h, 1};
            if (s.tex != src) ctx->CopySubresourceRegion(s.tex, 0, 0, 0, 0, src, 0, &box);
            still = s.tex;
            ctx->End(done.p);
            ctx->Flush();
            while (ctx->GetData(done.p, nullptr, 0, 0) == S_FALSE && now() - t < 0.05) Sleep(1); // com 0, gastava um terco de um nucleo
            s.busy = true;
            slot = (slot + i + 1) % SLOTS;
            printf("F %d %llx %u %u\n", s.id, (unsigned long long)(ULONG_PTR)s.inParent, w, h);
            fflush(stdout);
            last = t;
            return;
        }
    };
    fprintf(stderr, "OK\n");
    UINT code = 0;
    while (!g_quit) {
        if (!old.empty()) closeOld(false);
        if (paced != g_fps) setPace();
        Ref<WGC::IDirect3D11CaptureFrame> frame;
        pool->TryGetNextFrame(frame.out());
        if (!frame) {
            if (window && !IsWindow(window)) { code = 2; break; }
            if (still && now() - last > REPEAT) {
                NEED("placa de video", dev->GetDeviceRemovedReason()); // reiniciou: repetiria a mesma imagem para sempre
                send(still, now());
            }
            Sleep(1);
            continue;
        }
        const double t = now(), step = 1.0 / g_fps;
        ABI::Windows::Graphics::SizeInt32 real{};
        frame->get_ContentSize(&real);
        const bool resized = real.Width != size.Width || real.Height != size.Height;
        // 75 quadros viram 60 pulando um de vez em quando; a folga evita pular por pouco
        if (t >= next - 0.002 || resized) {
            next = t - next > step ? t + step : next + step;
            Ref<WGD::Direct3D11::IDirect3DSurface> surf; Ref<IDxgiAccess> access; Ref<ID3D11Texture2D> src;
            if (SUCCEEDED(frame->get_Surface(surf.out())) && SUCCEEDED(surf->QueryInterface(__uuidof(IDxgiAccess), (void**)access.out()))
                && SUCCEEDED(access->GetInterface(__uuidof(ID3D11Texture2D), (void**)src.out()))) {
                D3D11_TEXTURE2D_DESC d; src->GetDesc(&d);
                const UINT cw = std::min((UINT)std::max(real.Width, 2), d.Width) & ~1u, ch = std::min((UINT)std::max(real.Height, 2), d.Height) & ~1u;
                if (cw != w || ch != h) { // vagas novas do tamanho certo
                    w = cw; h = ch;
                    d.Width = w; d.Height = h; d.MipLevels = d.ArraySize = 1; d.SampleDesc = {1, 0}; d.Usage = D3D11_USAGE_DEFAULT; d.CPUAccessFlags = 0;
                    d.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
                    still = nullptr;
                    d.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
                    for (Slot& s : g_slots) {
                        if (s.tex) s.tex->Release();
                        if (s.inParent) old.push_back({s.inParent, t});
                        s.tex = nullptr; s.inParent = nullptr; s.id = ++ids; s.busy = false;
                        NEED("textura", dev->CreateTexture2D(&d, nullptr, &s.tex));
                        Ref<IDXGIResource1> res; HANDLE mine = nullptr;
                        NEED("textura", s.tex->QueryInterface(__uuidof(IDXGIResource1), (void**)res.out()));
                        NEED("partilha", res->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr, &mine));
                        DuplicateHandle(GetCurrentProcess(), mine, owner, &s.inParent, 0, FALSE, DUPLICATE_SAME_ACCESS);
                        CloseHandle(mine);
                    }
                }
                send(src.p, t);
            }
        }
        { // devolve o quadro ao Windows; se o tamanho mudou, a fila tambem muda
            Ref<ABI::Windows::Foundation::IClosable> c;
            if (SUCCEEDED(frame->QueryInterface(__uuidof(ABI::Windows::Foundation::IClosable), (void**)c.out()))) c->Close();
        }
        frame.drop();
        if (resized) { size = real; pool->Recreate(rtDev.p, BGRA, 3, size); }
    }
    if (code) { printf("ACABOU\n"); fflush(stdout); }
    // o Peagate ainda pode estar usando os ultimos quadros
    for (Slot& s : g_slots) if (s.inParent) old.push_back({s.inParent, 0});
    Sleep((DWORD)(KEEP_OLD * 1000));
    closeOld(true);
    ExitProcess(code);
}
