// audiocap.exe - captura o audio do Windows SEM o Discord (process loopback, Win10 2004+)
// Saida: PCM 16 bits, 48000 Hz, 2 canais, pelo stdout. Mensagens de status pelo stderr.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <initguid.h>
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <tlhelp32.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <cstring>
#include <vector>

static const GUID MY_IID_Handler = {0x41D949AB, 0x9862, 0x444A, {0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB}};
static const GUID MY_IID_Agile   = {0x94ea2b94, 0xe9cc, 0x49e0, {0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}};

struct ActParams { int ActivationType; DWORD TargetProcessId; int ProcessLoopbackMode; };

typedef HRESULT (WINAPI *ActivateFn)(LPCWSTR, REFIID, PROPVARIANT*,
                                     IActivateAudioInterfaceCompletionHandler*,
                                     IActivateAudioInterfaceAsyncOperation**);

class Handler : public IActivateAudioInterfaceCompletionHandler {
public:
    HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HRESULT result = E_FAIL;
    IUnknown* unk = nullptr;
    LONG refs = 1;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID r, void** o) override {
        if (IsEqualIID(r, IID_IUnknown) || IsEqualIID(r, MY_IID_Handler) || IsEqualIID(r, MY_IID_Agile)) {
            *o = static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
            AddRef();
            return S_OK;
        }
        *o = nullptr;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
    ULONG STDMETHODCALLTYPE Release() override { return InterlockedDecrement(&refs); }
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) override {
        HRESULT hr = E_FAIL;
        IUnknown* u = nullptr;
        op->GetActivateResult(&hr, &u);
        result = hr;
        unk = u;
        SetEvent(done);
        return S_OK;
    }
};

// Acha o processo "raiz" do Discord (o que nao tem um Discord como pai)
static DWORD findDiscordRoot() {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return 0;
    std::vector<PROCESSENTRY32W> ds;
    PROCESSENTRY32W pe;
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            if (!_wcsicmp(pe.szExeFile, L"Discord.exe") || !_wcsicmp(pe.szExeFile, L"DiscordPTB.exe") ||
                !_wcsicmp(pe.szExeFile, L"DiscordCanary.exe"))
                ds.push_back(pe);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    for (auto& d : ds) {
        bool parentIsDiscord = false;
        for (auto& o : ds) if (o.th32ProcessID == d.th32ParentProcessID) parentIsDiscord = true;
        if (!parentIsDiscord) return d.th32ProcessID;
    }
    return 0;
}

// Se o app principal fechar (stdin fecha), encerra junto
static DWORD WINAPI watchStdin(LPVOID) {
    char b[64];
    DWORD n;
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    while (ReadFile(in, b, sizeof(b), &n, nullptr) && n > 0) {}
    ExitProcess(0);
    return 0;
}

static ActivateFn g_activate = nullptr;
static const char* g_stage = "";

#define F_LOOPBACK 0x00020000
#define F_EVENT    0x00040000
#define F_AUTO     0x80000000
#define F_SRC      0x08000000

static WAVEFORMATEX mkfmt(bool flt) {
    WAVEFORMATEX f;
    ZeroMemory(&f, sizeof(f));
    f.wFormatTag = flt ? 3 /*IEEE_FLOAT*/ : WAVE_FORMAT_PCM;
    f.nChannels = 2;
    f.nSamplesPerSec = 48000;
    f.wBitsPerSample = flt ? 32 : 16;
    f.nBlockAlign = f.nChannels * f.wBitsPerSample / 8;
    f.nAvgBytesPerSec = f.nSamplesPerSec * f.nBlockAlign;
    return f;
}

// Captura por processo (exclui o Discord)
static IAudioClient* attempt(DWORD target, const WAVEFORMATEX& fmt, DWORD flags, HRESULT& hrOut) {
    ActParams params = {1 /*PROCESS_LOOPBACK*/, target, 1 /*EXCLUDE_TARGET_PROCESS_TREE*/};
    PROPVARIANT pv;
    ZeroMemory(&pv, sizeof(pv));
    pv.vt = VT_BLOB;
    pv.blob.cbSize = sizeof(params);
    pv.blob.pBlobData = (BYTE*)&params;

    Handler* h = new Handler();
    IActivateAudioInterfaceAsyncOperation* op = nullptr;
    g_stage = "ativar";
    HRESULT hr = g_activate(L"VAD\\Process_Loopback", IID_IAudioClient, &pv, h, &op);
    if (FAILED(hr)) { hrOut = hr; return nullptr; }
    if (WaitForSingleObject(h->done, 5000) != WAIT_OBJECT_0) { hrOut = HRESULT_FROM_WIN32(WAIT_TIMEOUT); return nullptr; }
    if (FAILED(h->result) || !h->unk) { hrOut = FAILED(h->result) ? h->result : E_FAIL; return nullptr; }
    g_stage = "interface";
    IAudioClient* c = nullptr;
    hr = h->unk->QueryInterface(IID_IAudioClient, (void**)&c);
    if (FAILED(hr)) { hrOut = hr; return nullptr; }
    g_stage = "formato";
    hr = c->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 200000, 0, &fmt, nullptr);
    if (FAILED(hr)) { hrOut = hr; c->Release(); return nullptr; }
    return c;
}

// Plano B: loopback do dispositivo de saida padrao (nao da para excluir o Discord)
static IAudioClient* attemptSystem(HRESULT& hrOut) {
    IMMDeviceEnumerator* en = nullptr;
    g_stage = "enumerador";
    HRESULT hr = CoCreateInstance(CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, IID_IMMDeviceEnumerator, (void**)&en);
    if (FAILED(hr)) { hrOut = hr; return nullptr; }
    IMMDevice* dev = nullptr;
    g_stage = "dispositivo";
    hr = en->GetDefaultAudioEndpoint(eRender, eConsole, &dev);
    if (FAILED(hr)) { hrOut = hr; return nullptr; }
    IAudioClient* c = nullptr;
    g_stage = "ativar";
    hr = dev->Activate(IID_IAudioClient, CLSCTX_ALL, nullptr, (void**)&c);
    if (FAILED(hr)) { hrOut = hr; return nullptr; }
    WAVEFORMATEX f = mkfmt(false);
    g_stage = "formato";
    hr = c->Initialize(AUDCLNT_SHAREMODE_SHARED, F_LOOPBACK | F_AUTO | F_SRC, 200000, 0, &f, nullptr);
    if (FAILED(hr)) { hrOut = hr; c->Release(); return nullptr; }
    return c;
}

int main() {
    _setmode(_fileno(stdout), _O_BINARY);
    setvbuf(stderr, nullptr, _IONBF, 0);
    CreateThread(nullptr, 0, watchStdin, nullptr, 0, nullptr);
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);

    DWORD discord = findDiscordRoot();
    // Sem Discord: "exclui" o proprio processo, o que equivale a capturar todo o audio
    DWORD target = discord ? discord : GetCurrentProcessId();

    HMODULE mm = LoadLibraryW(L"mmdevapi.dll");
    g_activate = mm ? (ActivateFn)GetProcAddress(mm, "ActivateAudioInterfaceAsync") : nullptr;

    const struct { bool flt; DWORD flags; bool ev; const char* nome; } tries[] = {
        {false, F_LOOPBACK | F_EVENT,          true,  "pcm16-evento"},
        {false, F_LOOPBACK,                    false, "pcm16-leitura"},
        {false, F_LOOPBACK | F_AUTO | F_SRC,   false, "pcm16-auto"},
        {true,  F_LOOPBACK | F_EVENT,          true,  "float-evento"},
        {true,  F_LOOPBACK,                    false, "float-leitura"},
        {true,  F_LOOPBACK | F_AUTO | F_SRC,   false, "float-auto"}
    };
    IAudioClient* client = nullptr;
    bool isFloat = false, useEvent = false, systemMode = false;

    if (!g_activate) {
        fprintf(stderr, "ERR sem ActivateAudioInterfaceAsync (Windows antigo?)\n");
    } else {
        for (int i = 0; i < 6 && !client; i++) {
            HRESULT hr = E_FAIL;
            WAVEFORMATEX f = mkfmt(tries[i].flt);
            client = attempt(target, f, tries[i].flags, hr);
            if (client) { isFloat = tries[i].flt; useEvent = tries[i].ev; }
            else fprintf(stderr, "ERR proc %s etapa=%s hr=0x%08lX\n", tries[i].nome, g_stage, (unsigned long)hr);
        }
    }
    if (!client) {
        HRESULT hr = E_FAIL;
        client = attemptSystem(hr);
        if (client) { systemMode = true; }
        else { fprintf(stderr, "ERR sistema etapa=%s hr=0x%08lX\n", g_stage, (unsigned long)hr); return 1; }
    }

    HANDLE evt = nullptr;
    if (useEvent) {
        evt = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        client->SetEventHandle(evt);
    }
    IAudioCaptureClient* cap = nullptr;
    HRESULT hr = client->GetService(IID_IAudioCaptureClient, (void**)&cap);
    if (FAILED(hr)) { fprintf(stderr, "ERR GetService hr=0x%08lX\n", (unsigned long)hr); return 1; }
    hr = client->Start();
    if (FAILED(hr)) { fprintf(stderr, "ERR Start hr=0x%08lX\n", (unsigned long)hr); return 1; }

    if (systemMode) fprintf(stderr, "OK discord=sistema\n");
    else if (discord) fprintf(stderr, "OK discord=%lu\n", (unsigned long)discord);
    else fprintf(stderr, "OK discord=none\n");

    std::vector<BYTE> tmp;
    for (;;) {
        if (useEvent) { if (WaitForSingleObject(evt, 200) == WAIT_FAILED) break; }
        else Sleep(10);
        UINT32 pkt = 0;
        while (SUCCEEDED(cap->GetNextPacketSize(&pkt)) && pkt > 0) {
            BYTE* data = nullptr;
            UINT32 frames = 0;
            DWORD flags = 0;
            if (FAILED(cap->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) break;
            size_t outBytes = (size_t)frames * 4;
            tmp.assign(outBytes, 0);
            if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) {
                if (isFloat) {
                    const float* f = (const float*)data;
                    short* o = (short*)tmp.data();
                    for (size_t i = 0; i < (size_t)frames * 2; i++) {
                        float v = f[i];
                        if (v > 1.0f) v = 1.0f;
                        if (v < -1.0f) v = -1.0f;
                        o[i] = (short)(v * 32767.0f);
                    }
                } else {
                    memcpy(tmp.data(), data, outBytes);
                }
            }
            size_t written = fwrite(tmp.data(), 1, outBytes, stdout);
            fflush(stdout);
            cap->ReleaseBuffer(frames);
            if (written != outBytes) return 0; // o app principal fechou
        }
    }
    return 0;
}
