#include "bridge.h"
#include <cstdio>
#include <algorithm>
static HANDLE woke; static const wchar_t *N = L"\\\\.\\pipe\\curvepanel-selftest";
static HANDLE open() { for (int i = 0; i < 100; i++) { HANDLE h = CreateFileW(N, GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr); if (h != INVALID_HANDLE_VALUE) return h; Sleep(20); } return INVALID_HANDLE_VALUE; }
static std::string line(HANDLE h) { std::string s; char c; DWORD n; while (ReadFile(h, &c, 1, &n, nullptr) && n) { if (c == '\n') return s; s += c; } return "<closed>"; }
#define CHECK(x) if (!(x)) { printf("FAILED %s line %d\n", #x, __LINE__); return 1; }
int main() {
  woke = CreateEventW(nullptr, FALSE, FALSE, nullptr); Bridge b; CHECK(b.start(N, [] { SetEvent(woke); }));
  std::atomic<bool> go{true}; std::thread host([&] { while (go) { WaitForSingleObject(woke, 33); for (auto &s : b.take()) b.send("echo " + s); } }); // stands in for the idle hook
  LARGE_INTEGER f, a, z; QueryPerformanceFrequency(&f); DWORD n;
  for (int round = 0; round < 3; round++) { // the panel is closed and opened again
    HANDLE h = open(); CHECK(h != INVALID_HANDLE_VALUE); std::vector<double> ms;
    for (int i = 0; i < 300; i++) { std::string m = "m" + std::to_string(i) + "\n"; QueryPerformanceCounter(&a); CHECK(WriteFile(h, m.data(), (DWORD)m.size(), &n, nullptr)); CHECK(line(h) == "echo m" + std::to_string(i)); QueryPerformanceCounter(&z); ms.push_back((z.QuadPart - a.QuadPart) * 1000. / f.QuadPart); }
    std::sort(ms.begin(), ms.end()); printf("round %d: there and back median %.3f ms, worst %.3f ms\n", round, ms[150], ms.back());
    std::string many; for (int i = 0; i < 2000; i++) many += std::string(90, 'x') + std::to_string(i) + "\n"; std::thread w([&] { DWORD k; WriteFile(h, many.data(), (DWORD)many.size(), &k, nullptr); });
    for (int i = 0; i < 2000; i++) CHECK(line(h) == "echo " + std::string(90, 'x') + std::to_string(i));
    w.join(); CloseHandle(h); Sleep(50);
  }
  HANDLE h = open(); CHECK(h != INVALID_HANDLE_VALUE); Sleep(50); CHECK(b.connected()); b.stop(); CHECK(!b.connected()); CloseHandle(h); go = false; SetEvent(woke); host.join(); puts("ALL OK"); return 0;
}
