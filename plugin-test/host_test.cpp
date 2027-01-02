// A stand-in for After Effects: loads the real plug-in file, gives it pretend suites with an undo history, and talks to it over the real pipe.
#include <cstdint>
#include "AEConfig.h"
#include <windows.h>
#include "AE_GeneralPlug.h"
#include "SPBasic.h"
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <atomic>
#define CHECK(x) do { if (!(x)) { printf("FAILED %s line %d\n", #x, __LINE__); ExitProcess(1); } } while (0)
static DWORD mainT; static double val = 50; static std::vector<double> undo; static int depth = 0, opens = 0, disposedV = 0, madeV = 0, colOpen = 0, selected = 1; static bool previewing = false; static double when = 1; static bool noview = false, fail = false; static std::atomic<int> woke{0};
static double before = 0; static std::string gname; static int handles = 0; static AEGP_IdleHook hook; static AEGP_DeathHook dead;
#define MAIN CHECK(GetCurrentThreadId() == mainT)
static A_Err start(const A_char *n) { MAIN; if (!depth++) { before = val; gname = n; opens++; } return 0; }
static A_Err stop() { MAIN; CHECK(depth > 0); if (!--depth && val != before && !gname.empty()) undo.push_back(before); return 0; } // a group without a name leaves no step
static A_Err mk(AEGP_MemHandle *h, const wchar_t *s) { handles++; *h = (AEGP_MemHandle)_wcsdup(s); return 0; }
template <class T> static T *blank() { return (T *)calloc(1, sizeof(T)); }
static std::map<std::string, void *> S; static std::string missing;
static SPErr acquire(const char *n, int32 v, const void **p) { if (missing == n || !S.count(n + std::string("/") + std::to_string(v))) { *p = nullptr; return 1; } *p = S[n + std::string("/") + std::to_string(v)]; return 0; }
static void suites() {
  auto *u = blank<AEGP_UtilitySuite6>(); u->AEGP_StartUndoGroup = start; u->AEGP_EndUndoGroup = stop; u->AEGP_CauseIdleRoutinesToBeCalled = []() -> A_Err { woke++; return 0; }; u->AEGP_StartQuietErrors = [](AEGP_ErrReportState *) -> A_Err { MAIN; return 0; }; u->AEGP_EndQuietErrors = [](A_Boolean, AEGP_ErrReportState *) -> A_Err { MAIN; return 0; };
  u->AEGP_GetSuppressInteractiveUI = [](A_Boolean *b) -> A_Err { *b = FALSE; return 0; }; u->AEGP_GetDriverImplementationVersion = [](A_short *a, A_short *b) -> A_Err { *a = 127; *b = 0; return 0; }; S[std::string(kAEGPUtilitySuite) + "/" + std::to_string(kAEGPUtilitySuiteVersion6)] = u;
  auto *r = blank<AEGP_RegisterSuite5>(); r->AEGP_RegisterIdleHook = [](AEGP_PluginID, AEGP_IdleHook h, AEGP_IdleRefcon) -> A_Err { hook = h; return 0; }; r->AEGP_RegisterDeathHook = [](AEGP_PluginID, AEGP_DeathHook h, AEGP_DeathRefcon) -> A_Err { dead = h; return 0; }; S[std::string(kAEGPRegisterSuite) + "/" + std::to_string(kAEGPRegisterSuiteVersion5)] = r;
  auto *i = blank<AEGP_ItemSuite9>(); i->AEGP_GetActiveItem = [](AEGP_ItemH *h) -> A_Err { MAIN; *h = (AEGP_ItemH)0x10; return 0; }; i->AEGP_GetItemType = [](AEGP_ItemH, AEGP_ItemType *t) -> A_Err { *t = AEGP_ItemType_COMP; return 0; }; i->AEGP_GetItemName = [](AEGP_PluginID, AEGP_ItemH, AEGP_MemHandle *h) -> A_Err { return mk(h, L"T\u00edtulo"); };
  i->AEGP_GetItemDuration = [](AEGP_ItemH, A_Time *t) -> A_Err { *t = {10, 1}; return 0; }; i->AEGP_GetItemCurrentTime = [](AEGP_ItemH, A_Time *t) -> A_Err { *t = {1, 1}; return 0; }; i->AEGP_GetItemMRUView = [](AEGP_ItemH, AEGP_ItemViewP *v) -> A_Err { *v = noview ? nullptr : (AEGP_ItemViewP)0x20; return 0; }; S[std::string(kAEGPItemSuite) + "/" + std::to_string(kAEGPItemSuiteVersion9)] = i;
  auto *v = blank<AEGP_ItemViewSuite2>(); v->AEGP_GetItemViewPlaybackTime = [](AEGP_ItemViewP, A_Boolean *b, A_Time *t) -> A_Err { MAIN; *b = previewing; *t = {(A_long)(when * 24000), 24000}; return 0; }; S[std::string(kAEGPItemViewSuite) + "/" + std::to_string(kAEGPItemViewSuiteVersion2)] = v;
  auto *c = blank<AEGP_CompSuite13>(); c->AEGP_GetCompFromItem = [](AEGP_ItemH, AEGP_CompH *h) -> A_Err { *h = (AEGP_CompH)0x30; return 0; }; c->AEGP_GetCompFramerate = [](AEGP_CompH, A_FpLong *f) -> A_Err { *f = 24; return 0; }; c->AEGP_GetNewCollectionFromCompSelection = [](AEGP_PluginID, AEGP_CompH, AEGP_Collection2H *h) -> A_Err { *h = (AEGP_Collection2H)0x40; colOpen++; return 0; }; S[std::string(kAEGPCompSuite) + "/" + std::to_string(kAEGPCompSuiteVersion13)] = c;
  auto *l = blank<AEGP_CollectionSuite2>(); l->AEGP_DisposeCollection = [](AEGP_Collection2H) -> A_Err { colOpen--; return 0; }; l->AEGP_GetCollectionNumItems = [](AEGP_Collection2H, A_u_long *n) -> A_Err { *n = 1 + selected; return 0; }; l->AEGP_GetCollectionItemByIndex = [](AEGP_Collection2H, A_u_long n, AEGP_CollectionItemV2 *q) -> A_Err { q->type = n ? AEGP_CollectionItemType_KEYFRAME : AEGP_CollectionItemType_LAYER; q->stream_refH = (AEGP_StreamRefH)0x50; q->u.keyframe.index = 3; return 0; }; S[std::string(kAEGPCollectionSuite) + "/" + std::to_string(kAEGPCollectionSuiteVersion2)] = l;
  auto *k = blank<AEGP_KeyframeSuite5>(); k->AEGP_GetNewKeyframeValue = [](AEGP_PluginID, AEGP_StreamRefH, AEGP_KeyframeIndex n, AEGP_StreamValue2 *s) -> A_Err { MAIN; CHECK(n == 3); madeV++; s->val.one_d = val; return 0; }; k->AEGP_SetKeyframeValue = [](AEGP_StreamRefH, AEGP_KeyframeIndex, const AEGP_StreamValue2 *s) -> A_Err { MAIN; CHECK(depth > 0); if (fail) return 7; val = s->val.one_d; return 0; }; S[std::string(kAEGPKeyframeSuite) + "/" + std::to_string(kAEGPKeyframeSuiteVersion5)] = k;
  auto *t = blank<AEGP_StreamSuite7>(); t->AEGP_GetStreamType = [](AEGP_StreamRefH, AEGP_StreamType *x) -> A_Err { *x = AEGP_StreamType_OneD; return 0; }; t->AEGP_GetStreamName = [](AEGP_PluginID, AEGP_StreamRefH, A_Boolean, AEGP_MemHandle *h) -> A_Err { return mk(h, L"Opacity"); }; t->AEGP_DisposeStreamValue = [](AEGP_StreamValue2 *) -> A_Err { disposedV++; return 0; }; S[std::string(kAEGPStreamSuite) + "/" + std::to_string(kAEGPStreamSuiteVersion7)] = t;
  auto *m = blank<AEGP_MemorySuite1>(); m->AEGP_LockMemHandle = [](AEGP_MemHandle h, void **p) -> A_Err { *p = h; return 0; }; m->AEGP_UnlockMemHandle = [](AEGP_MemHandle) -> A_Err { return 0; }; m->AEGP_FreeMemHandle = [](AEGP_MemHandle h) -> A_Err { handles--; free(h); return 0; }; S[std::string(kAEGPMemorySuite) + "/" + std::to_string(kAEGPMemorySuiteVersion1)] = m;
}
static HANDLE pipe_ = INVALID_HANDLE_VALUE; static std::string got; static std::vector<std::string> all;
static void tick(int n) { for (int i = 0; i < n; i++) { A_long z = 60; CHECK(!hook(nullptr, nullptr, &z)); Sleep(8); DWORD a = 0, r; char b[65536]; if (pipe_ != INVALID_HANDLE_VALUE && PeekNamedPipe(pipe_, nullptr, 0, nullptr, &a, nullptr) && a) { ReadFile(pipe_, b, std::min<DWORD>(a, sizeof b), &r, nullptr); got.append(b, r); size_t e; while ((e = got.find('\n')) != std::string::npos) { all.push_back(got.substr(0, e)); got.erase(0, e + 1); } } } }
static void join() { for (int i = 0; i < 100 && pipe_ == INVALID_HANDLE_VALUE; i++) { pipe_ = CreateFileW(L"\\\\.\\pipe\\curvepanel-live-test", GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr); if (pipe_ == INVALID_HANDLE_VALUE) Sleep(20); } CHECK(pipe_ != INVALID_HANDLE_VALUE); Sleep(30); all.clear(); got.clear(); }
static void tell(const std::string &s) { std::string l = s + "\n"; DWORD n; CHECK(WriteFile(pipe_, l.data(), (DWORD)l.size(), &n, nullptr)); Sleep(15); tick(3); }
static std::string last(const char *p) { for (size_t i = all.size(); i--;) if (!all[i].rfind(p, 0)) return all[i]; return ""; }
static int many(const char *p) { int n = 0; for (auto &s : all) n += !s.rfind(p, 0); return n; }
typedef A_Err (*Entry)(SPBasicSuite *, A_long, A_long, AEGP_PluginID, AEGP_GlobalRefcon *);
int main(int argc, char **argv) {
  mainT = GetCurrentThreadId(); suites(); HMODULE m = LoadLibraryA("CurvePanelTest.aex"); CHECK(m); Entry e = (Entry)(void *)GetProcAddress(m, "EntryPointFunc"); CHECK(e);
  { HRSRC r = FindResourceA(m, MAKEINTRESOURCEA(16000), "PiPL"); CHECK(r); DWORD n = SizeofResource(m, r); const char *p = (const char *)LockResource(LoadResource(m, r)); std::string b(p, n); CHECK(b.find("\x10" "Curve Panel Test") != std::string::npos); CHECK(b.find("\x0e" "General Plugin") != std::string::npos); CHECK(b.find("EntryPointFunc") != std::string::npos); puts("ok resource"); }
  SPBasicSuite b{}; b.AcquireSuite = acquire; b.ReleaseSuite = [](const char *, int32) -> SPErr { return 0; };
  if (argc > 1) { missing = kAEGPItemViewSuite; CHECK(!e(&b, 1, 1, 5, nullptr)); CHECK(!hook); puts("ALL OK stays away when something is missing"); return 0; }
  CHECK(!e(&b, 1, 1, 5, nullptr)); CHECK(hook && dead); Sleep(100); CHECK(!woke); join();
  tell("hello"); CHECK(last("hi ") == "hi 1 127.0"); CHECK(last("comp ") == "comp 10.000000 24.000000 T\u00edtulo"); CHECK(last("t ").rfind("t 1.000000 0 ", 0) == 0); Sleep(200); CHECK(woke > 5); puts("ok hello");
  previewing = true; int a = many("t "); for (int i = 1; i <= 48; i++) { when = 1 + i / 24.; tick(1); } tick(2); CHECK(many("t ") - a >= 47); CHECK(last("t ").rfind("t 3.000000 1 ", 0) == 0); previewing = false; noview = true; tick(3); CHECK(last("t ").rfind("t 1.000000 0 ", 0) == 0 && last("t ").find("item") != std::string::npos); noview = false; puts("ok time during playback");
  for (char q : std::string("ABC")) { val = 50; undo.clear(); tell(std::string("begin ") + q); CHECK(last("key ") == "key 50.000000 Opacity"); for (int i = 1; i <= 10; i++) { tell("set " + std::to_string(50 + i)); CHECK(val == 50 + i); } tell("end"); CHECK(!depth && val == 60); CHECK(last("done ") == std::string("done ") + q + " 10 60.000000"); CHECK(undo.size() == (q == 'C' ? 10u : 1u) && undo[0] == 50); CHECK(!colOpen); }
  puts("ok three ways to undo");
  for (char q : std::string("ABC")) { val = 50; tell(std::string("begin ") + q); tell("set 70"); tell("cancel"); CHECK(val == 50 && !depth); } tell("begin A"); tell("set 1\nset 2\nset 3"); CHECK(val == 3); CHECK(last("done ").size()); tell("end"); CHECK(all.back().rfind("done A 1 ", 0) == 0 || last("done ") == "done A 1 3.000000"); puts("ok cancel, and only the newest position counts");
  selected = 0; tell("begin A"); CHECK(last("nokey ").size() && !depth && !colOpen); tell("set 9"); CHECK(val == 3); selected = 1; fail = true; tell("begin B"); tell("set 9"); CHECK(last("err ") == "err 7 write keyframe"); tell("end"); CHECK(!depth); fail = false; tell("set nan"); tell("rubbish"); puts("ok mistakes");
  val = 50; tell("begin A"); tell("set 55"); CHECK(depth == 1); CloseHandle(pipe_); pipe_ = INVALID_HANDLE_VALUE; Sleep(60); tick(3); CHECK(!depth && val == 55 && !colOpen); join(); tell("hello"); CHECK(last("hi ").size()); puts("ok the panel closes in the middle of a drag");
  CHECK(madeV == disposedV && !handles); CHECK(!dead(nullptr, nullptr)); puts("ALL OK"); return 0;
}
