// audiocap.exe - captura o audio do Windows SEM o Discord e SEM o proprio Peagate
// (process loopback, Win10 2004+). O Peagate fica de fora para nao virar eco quando dois
// amigos transmitem e um assiste ao outro.
// Saida: PCM 16 bits, 48000 Hz, 2 canais, pelo stdout. Mensagens de status pelo stderr.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <initguid.h>
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <audiopolicy.h>
#include <tlhelp32.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <string>
#include <vector>
#include <map>
#include <set>
#include <memory>
#include <mutex>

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

// Captura por processo: tudo menos a arvore de "target", ou so ela (include)
static IAudioClient* attempt(DWORD target, const WAVEFORMATEX& fmt, DWORD flags, HRESULT& hrOut, bool include = false, REFERENCE_TIME buf = 200000) {
    ActParams params = {1 /*PROCESS_LOOPBACK*/, target, include ? 0 : 1 /*EXCLUDE_TARGET_PROCESS_TREE*/};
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
    hr = c->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, buf, 0, &fmt, nullptr);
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

// ---- mistura: com o Discord aberto sao dois programas a deixar de fora, e o Windows so
// exclui um por captura. Entao captura cada programa que faz som, menos esses dois, e soma. ----
struct Proc { DWORD parent; std::wstring exe; };
typedef std::map<DWORD, Proc> Procs;
static Procs listProcs() {
    Procs m;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return m;
    PROCESSENTRY32W pe;
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) do { m[pe.th32ProcessID] = {pe.th32ParentProcessID, pe.szExeFile}; } while (Process32NextW(snap, &pe));
    CloseHandle(snap);
    return m;
}
static ULONGLONG born(DWORD pid) {
    ULONGLONG t = 0;
    if (HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)) {
        FILETIME c, e, k, u;
        if (GetProcessTimes(h, &c, &e, &k, &u)) t = ((ULONGLONG)c.dwHighDateTime << 32) | c.dwLowDateTime;
        CloseHandle(h);
    }
    return t;
}
// O Windows reaproveita numeros de processo: so vale como pai quem nasceu antes do filho
static std::vector<DWORD> ancestors(const Procs& ps, DWORD pid) {
    std::vector<DWORD> out;
    for (int i = 0; i < 32; i++) {
        auto it = ps.find(pid);
        if (it == ps.end() || !it->second.parent || !ps.count(it->second.parent)) break;
        ULONGLONG a = born(it->second.parent), b = born(pid);
        if (a && b && a > b) break;
        pid = it->second.parent;
        out.push_back(pid);
    }
    return out;
}
// Qualquer programa do Discord: em versoes novas a voz da chamada sai por um processo
// separado (discord_media.exe), e nao pelo Discord.exe
static bool isDiscord(const std::wstring& e) {
    return !_wcsnicmp(e.c_str(), L"discord", 7);
}

struct Source {
    IAudioClient* client = nullptr;
    IAudioCaptureClient* cap = nullptr;
    bool isFloat = false, primed = false;
    int slips = 0, turns = 0;
    std::vector<short> fifo;
    size_t low = SIZE_MAX; // o minimo que sobrou na fila
    ~Source() { if (client) client->Stop(); if (cap) cap->Release(); if (client) client->Release(); }
    void drain() {
        UINT32 pkt = 0;
        while (SUCCEEDED(cap->GetNextPacketSize(&pkt)) && pkt > 0) {
            BYTE* d = nullptr; UINT32 n = 0; DWORD fl = 0;
            if (FAILED(cap->GetBuffer(&d, &n, &fl, nullptr, nullptr))) break;
            size_t at = fifo.size();
            fifo.resize(at + n * 2, 0);
            if (!(fl & AUDCLNT_BUFFERFLAGS_SILENT)) {
                if (isFloat) for (size_t i = 0; i < n * 2; i++) {
                    float v = ((const float*)d)[i];
                    fifo[at + i] = (short)((v > 1 ? 1 : v < -1 ? -1 : v) * 32767.0f);
                }
                else memcpy(&fifo[at], d, n * 4);
            }
            cap->ReleaseBuffer(n);
        }
        if (fifo.size() > 4800 * 2) fifo.erase(fifo.begin(), fifo.end() - 1440 * 2); // atrasou: alcanca
    }
    void mixInto(std::vector<int>& mix) {
        if (!primed && fifo.size() < 1440 * 2) return; // folga de 30 ms contra engasgos
        primed = true;
        size_t n = fifo.size() < mix.size() ? fifo.size() : mix.size();
        for (size_t i = 0; i < n; i++) mix[i] += fifo[i];
        fifo.erase(fifo.begin(), fifo.begin() + n);
        if (n < mix.size()) { primed = false; slips++; }
        // o que sobra na fila o tempo todo e so atraso: a cada 2 s, tira
        low = fifo.size() < low ? fifo.size() : low;
        if (++turns < 200) return;
        if (primed && low > 1440 * 2) fifo.erase(fifo.begin(), fifo.begin() + (low - 480 * 2));
        turns = 0;
        low = SIZE_MAX;
    }
};
static std::shared_ptr<Source> openSource(DWORD pid) {
    const struct { bool flt; DWORD flags; } tries[] = {
        {false, F_LOOPBACK}, {false, F_LOOPBACK | F_AUTO | F_SRC}, {true, F_LOOPBACK}, {true, F_LOOPBACK | F_AUTO | F_SRC}};
    for (auto& t : tries) {
        HRESULT hr = E_FAIL;
        IAudioClient* c = attempt(pid, mkfmt(t.flt), t.flags, hr, true, 2000000);
        if (!c) continue;
        auto s = std::make_shared<Source>();
        s->client = c;
        s->isFloat = t.flt;
        if (SUCCEEDED(c->GetService(IID_IAudioCaptureClient, (void**)&s->cap)) && SUCCEEDED(c->Start())) return s;
    }
    return nullptr;
}

static std::mutex g_mx;
static std::map<DWORD, std::shared_ptr<Source>> g_sources;

// Processos com som aberto agora, em qualquer saida de audio. Abrir os gerenciadores e a
// parte cara: a lista de saidas so e refeita de tempos em tempos
static std::vector<IAudioSessionManager2*> g_mgrs;
static void loadManagers(IMMDeviceEnumerator* en) {
    IMMDeviceCollection* devs = nullptr;
    if (FAILED(en->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devs))) return;
    for (auto m : g_mgrs) m->Release();
    g_mgrs.clear();
    UINT nd = 0;
    devs->GetCount(&nd);
    for (UINT i = 0; i < nd; i++) {
        IMMDevice* dev = nullptr;
        IAudioSessionManager2* mgr = nullptr;
        if (FAILED(devs->Item(i, &dev))) continue;
        if (SUCCEEDED(dev->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, (void**)&mgr))) g_mgrs.push_back(mgr);
        dev->Release();
    }
    devs->Release();
}
static std::set<DWORD> soundPids() {
    std::set<DWORD> out;
    for (auto mgr : g_mgrs) {
        IAudioSessionEnumerator* ss = nullptr;
        if (FAILED(mgr->GetSessionEnumerator(&ss))) continue;
        int n = 0;
        ss->GetCount(&n);
        for (int j = 0; j < n; j++) {
            IAudioSessionControl* c = nullptr;
            IAudioSessionControl2* c2 = nullptr;
            AudioSessionState st;
            DWORD pid = 0;
            if (SUCCEEDED(ss->GetSession(j, &c)) && SUCCEEDED(c->GetState(&st)) && st != AudioSessionStateExpired &&
                SUCCEEDED(c->QueryInterface(__uuidof(IAudioSessionControl2), (void**)&c2)) && SUCCEEDED(c2->GetProcessId(&pid)) && pid)
                out.insert(pid);
            if (c2) c2->Release();
            if (c) c->Release();
        }
        ss->Release();
    }
    return out;
}
static DWORD WINAPI watchSessions(LPVOID arg) {
    const DWORD app = (DWORD)(ULONG_PTR)arg;
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    IMMDeviceEnumerator* en = nullptr;
    if (FAILED(CoCreateInstance(CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, IID_IMMDeviceEnumerator, (void**)&en))) return 1;
    std::set<DWORD> last;
    ULONGLONG lastFull = 0, lastDevs = 0;
    for (;; Sleep(200)) {
        if (!lastDevs || GetTickCount64() - lastDevs > 3000) { loadManagers(en); lastDevs = GetTickCount64(); }
        std::set<DWORD> now = soundPids();
        if (now == last && GetTickCount64() - lastFull < 5000) continue;
        last = now;
        lastFull = GetTickCount64();
        Procs ps = listProcs();
        const std::wstring appExe = ps.count(app) ? ps[app].exe : L"";
        // quem tem o Discord ou o Peagate abaixo de si nao pode ser capturado: viriam juntos
        std::set<DWORD> above;
        for (auto& p : ps) if (p.first == app || isDiscord(p.second.exe)) for (DWORD a : ancestors(ps, p.first)) above.insert(a);
        std::set<DWORD> want;
        for (DWORD pid : now) {
            if (!ps.count(pid) || pid == app || above.count(pid) || isDiscord(ps[pid].exe)) continue;
            bool mine = false;
            if (ps[pid].exe == appExe) for (DWORD a : ancestors(ps, pid)) if (a == app) mine = true;
            if (!mine) want.insert(pid);
        }
        // a captura de um programa ja traz os filhos dele: nao somar duas vezes
        std::set<DWORD> final;
        for (DWORD pid : want) {
            bool dup = false;
            for (DWORD a : ancestors(ps, pid)) if (want.count(a)) dup = true;
            if (!dup) final.insert(pid);
        }
        std::vector<DWORD> add;
        {
            std::lock_guard<std::mutex> l(g_mx);
            for (auto it = g_sources.begin(); it != g_sources.end();) it = final.count(it->first) ? std::next(it) : g_sources.erase(it);
            for (DWORD pid : final) if (!g_sources.count(pid)) add.push_back(pid);
        }
        for (DWORD pid : add) {
            auto s = openSource(pid);
            if (!s) { fprintf(stderr, "AVISO sem captura do processo %lu\n", (unsigned long)pid); continue; }
            std::lock_guard<std::mutex> l(g_mx);
            g_sources[pid] = s;
        }
    }
}

// Uso: audiocap.exe [--com-discord] [--app=PID do Peagate]
int main(int argc, char** argv) {
    _setmode(_fileno(stdout), _O_BINARY);
    setvbuf(stderr, nullptr, _IONBF, 0);
    CreateThread(nullptr, 0, watchStdin, nullptr, 0, nullptr);
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);

    bool withDiscord = false;
    DWORD app = 0;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--com-discord")) withDiscord = true;
        if (!strncmp(argv[i], "--app=", 6)) app = strtoul(argv[i] + 6, nullptr, 10);
    }
    DWORD discord = withDiscord ? 0 : findDiscordRoot();
    // Sem Discord para tirar, basta excluir o Peagate. Com ele, a captura de "tudo" serve
    // so de relogio, e o som vem da mistura
    const bool mixMode = discord && app;
    DWORD target = mixMode ? GetCurrentProcessId() : discord ? discord : app ? app : GetCurrentProcessId();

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

    const bool mixing = mixMode && !systemMode;
    if (mixing) CreateThread(nullptr, 0, watchSessions, (LPVOID)(ULONG_PTR)app, 0, nullptr);
    std::vector<int> mix;

    if (systemMode) fprintf(stderr, "OK discord=sistema\n");
    else if (discord) fprintf(stderr, "OK discord=%lu\n", (unsigned long)discord);
    else fprintf(stderr, "OK discord=none\n");

    std::vector<BYTE> tmp;
    ULONGLONG lastCheck = GetTickCount64();
    for (;;) {
        // Discord aberto (ou reaberto) no meio da captura: sai com 3 para o app
        // reiniciar a captura ja com ele de fora
        if (!withDiscord && !systemMode && GetTickCount64() - lastCheck > 1000) {
            lastCheck = GetTickCount64();
            DWORD now = findDiscordRoot();
            if (now && now != discord) return 3;
        }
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
            if (mixing) {
                mix.assign((size_t)frames * 2, 0);
                {
                    std::lock_guard<std::mutex> l(g_mx);
                    for (auto& s : g_sources) { s.second->drain(); s.second->mixInto(mix); }
                }
                short* o = (short*)tmp.data();
                for (size_t i = 0; i < mix.size(); i++) o[i] = (short)(mix[i] > 32767 ? 32767 : mix[i] < -32768 ? -32768 : mix[i]);
            } else if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) {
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
