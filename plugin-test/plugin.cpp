// Curve Panel Test: a small After Effects plug-in that answers two questions.
// Does the time keep coming during playback, and can a keyframe be dragged live and undone in one step?
// Everything that touches After Effects happens in idle(), on its main thread. The pipe only hands over lines of text.
#include <cstdint>
#include "AEConfig.h"
#include <windows.h>
#include "AE_GeneralPlug.h"
#include "SPBasic.h"
#include "bridge.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>

static const wchar_t *PIPE = L"\\\\.\\pipe\\curvepanel-live-test";
static AEGP_PluginID me = 0;
static const AEGP_ItemSuite9 *items; static const AEGP_ItemViewSuite2 *views; static const AEGP_CompSuite13 *comps; static const AEGP_CollectionSuite2 *colls;
static const AEGP_KeyframeSuite5 *keys; static const AEGP_StreamSuite7 *streams; static const AEGP_UtilitySuite6 *util; static const AEGP_RegisterSuite5 *reg; static const AEGP_MemorySuite1 *mem;
static Bridge *line = nullptr; // never destroyed by the program's end, only stopped by the death hook: joining a thread while Windows unloads the plug-in would hang
static HANDLE quit = nullptr; static std::thread *pump = nullptr;
static bool busy = false;

static void wake() { if (util) util->AEGP_CauseIdleRoutinesToBeCalled(); } // the one call that is allowed from any thread
static double now() { static LARGE_INTEGER f = [] { LARGE_INTEGER x; QueryPerformanceFrequency(&x); return x; }(); LARGE_INTEGER t; QueryPerformanceCounter(&t); return t.QuadPart * 1000. / f.QuadPart; }
static double sec(const A_Time &t) { return t.scale ? (double)t.value / t.scale : 0; }
template <class... A> static void say(const char *f, A... a) { char b[700]; std::snprintf(b, sizeof b, f, a...); line->send(b); }
static bool ok(A_Err e, const char *where) { if (e) say("err %d %s", (int)e, where); return !e; }

static std::string text(AEGP_MemHandle h) { // UTF-16 from After Effects to UTF-8
  std::string s; void *p = nullptr; if (!h) return s;
  if (!mem->AEGP_LockMemHandle(h, &p) && p) { const wchar_t *w = (const wchar_t *)p; int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr); if (n > 1) { s.resize(n); WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr); s.resize(n - 1); } mem->AEGP_UnlockMemHandle(h); }
  mem->AEGP_FreeMemHandle(h); for (char &c : s) if ((unsigned char)c < 32) c = ' '; if (s.size() > 200) s.resize(200); return s;
}

// ---------- the keyframe being dragged ----------
static struct Drag { AEGP_Collection2H coll = nullptr; AEGP_StreamRefH stream = nullptr; AEGP_KeyframeIndex key = 0; AEGP_StreamType type = 0; double base = 0, last = 0, heard = 0; char mode = 0; bool group = false; int steps = 0; } d;

static bool value(const Drag &q, double *v, const double *to) { // reads it, or writes it when there is a `to`
  AEGP_StreamValue2 s{}; if (!ok(keys->AEGP_GetNewKeyframeValue(me, q.stream, q.key, &s), "read keyframe")) return false;
  bool fine = true;
  switch (q.type) {
    case AEGP_StreamType_OneD: *v = s.val.one_d; if (to) s.val.one_d = *to; break;
    case AEGP_StreamType_TwoD: *v = s.val.two_d.x; if (to) s.val.two_d.x = s.val.two_d.y = *to; break;
    case AEGP_StreamType_ThreeD: *v = s.val.three_d.x; if (to) s.val.three_d.x = s.val.three_d.y = *to; break;
    case AEGP_StreamType_TwoD_SPATIAL: *v = s.val.two_d.y; if (to) s.val.two_d.y = *to; break;
    case AEGP_StreamType_ThreeD_SPATIAL: *v = s.val.three_d.y; if (to) s.val.three_d.y = *to; break;
    default: fine = false;
  }
  if (fine && to) fine = ok(keys->AEGP_SetKeyframeValue(q.stream, q.key, &s), "write keyframe");
  streams->AEGP_DisposeStreamValue(&s); return fine;
}
static void drop() { if (d.coll) colls->AEGP_DisposeCollection(d.coll); d = Drag(); }

static bool pick() {
  drop(); AEGP_ItemH it = nullptr; AEGP_ItemType ty = 0; AEGP_CompH c = nullptr; A_u_long n = 0;
  if (!ok(items->AEGP_GetActiveItem(&it), "active item") || !it || items->AEGP_GetItemType(it, &ty) || ty != AEGP_ItemType_COMP) { say("nokey Open a composition first."); return false; }
  if (!ok(comps->AEGP_GetCompFromItem(it, &c), "composition") || !ok(comps->AEGP_GetNewCollectionFromCompSelection(me, c, &d.coll), "selection") || !d.coll) { say("nokey The selection could not be read."); return false; }
  if (!ok(colls->AEGP_GetCollectionNumItems(d.coll, &n), "count")) { drop(); return false; }
  for (A_u_long i = 0; i < n; i++) {
    AEGP_CollectionItemV2 q{}; if (colls->AEGP_GetCollectionItemByIndex(d.coll, i, &q) || q.type != AEGP_CollectionItemType_KEYFRAME || !q.stream_refH) continue;
    AEGP_StreamType t = 0; if (streams->AEGP_GetStreamType(q.stream_refH, &t)) continue;
    if (t != AEGP_StreamType_OneD && t != AEGP_StreamType_TwoD && t != AEGP_StreamType_ThreeD && t != AEGP_StreamType_TwoD_SPATIAL && t != AEGP_StreamType_ThreeD_SPATIAL) continue;
    d.stream = q.stream_refH; d.key = q.u.keyframe.index; d.type = t; AEGP_MemHandle h = nullptr; streams->AEGP_GetStreamName(me, d.stream, FALSE, &h);
    if (!value(d, &d.base, nullptr)) { drop(); return false; }
    d.last = d.base; std::string s = text(h); say("key %.6f %s", d.base, s.c_str()); return true;
  }
  drop(); say("nokey Select one keyframe of Opacity, Rotation, Scale or Position in the timeline."); return false;
}
static bool step(double v, const char *undo) {
  double was; if (undo) { if (!ok(util->AEGP_StartUndoGroup(undo), "start undo")) return false; }
  const bool r = value(d, &was, &v); if (undo) ok(util->AEGP_EndUndoGroup(), "end undo"); if (r) d.last = v; return r;
}
/* Three ways to get one step to undo, because nobody has written down which one After Effects likes:
   A: one undo group stays open for the whole drag. B: every position goes in a group without a name, at the end the start comes back and the last position goes in with a name. C: every position is a step of its own, to compare. */
static void begin(char mode) { if (!pick()) return; d.mode = mode; d.heard = now(); if (mode == 'A') d.group = ok(util->AEGP_StartUndoGroup("Curve Panel Test"), "start undo"); say("began %c", mode); }
static void set(double v) { if (!d.mode || !std::isfinite(v)) return; d.heard = now(); const double t = now(); if (step(v, d.mode == 'A' ? nullptr : d.mode == 'B' ? "" : "Curve Panel Test")) { d.steps++; say("did %.3f %.6f", now() - t, v); } }
static void end(bool keep) {
  if (!d.mode) return; const double to = keep ? d.last : d.base;
  if (d.mode == 'B') { if (d.steps) { step(d.base, ""); if (keep) step(to, "Curve Panel Test"); } } else if (!keep && d.steps) step(to, d.mode == 'A' ? nullptr : "Curve Panel Test");
  if (d.group) ok(util->AEGP_EndUndoGroup(), "end undo");
  say("done %c %d %.6f", d.mode, d.steps, to); drop();
}

// ---------- the time ----------
static void time_() {
  static AEGP_ItemH seen = nullptr; static double last = -1e9, told = 0, prev = 0, gap = 0; static int count = 0, playing = -1; static std::string title; static bool first = true;
  const double t = now(); if (prev) gap = std::max(gap, t - prev); prev = t; count++; if (t - told > 1000) { if (told) say("idle %d %.1f", count, gap); told = t; count = 0; gap = 0; first = true; }
  AEGP_ItemH it = nullptr; AEGP_ItemType ty = 0; if (items->AEGP_GetActiveItem(&it) || !it || items->AEGP_GetItemType(it, &ty) || ty != AEGP_ItemType_COMP) { if (seen) { seen = nullptr; say("nocomp"); } return; }
  if (it != seen || first) { // once a second, as its length can change
    first = false; A_Time len{}; A_FpLong fps = 0; AEGP_CompH c = nullptr; AEGP_MemHandle h = nullptr; items->AEGP_GetItemDuration(it, &len); if (!comps->AEGP_GetCompFromItem(it, &c)) comps->AEGP_GetCompFramerate(c, &fps); items->AEGP_GetItemName(me, it, &h);
    if (it != seen) last = -1e9; seen = it; title = text(h); say("comp %.6f %.6f %s", sec(len), fps, title.c_str());
  }
  AEGP_ItemViewP v = nullptr; A_Time at{}; A_Boolean live = FALSE; const char *from = "view";
  if (items->AEGP_GetItemMRUView(it, &v) || !v || views->AEGP_GetItemViewPlaybackTime(v, &live, &at) || !at.scale) { live = FALSE; from = "item"; if (items->AEGP_GetItemCurrentTime(it, &at)) return; }
  const double s = sec(at); if (s != last || (int)!!live != playing) { last = s; playing = !!live; say("t %.6f %d %.3f %s", s, playing, t, from); }
}

static A_Err idle(AEGP_GlobalRefcon, AEGP_IdleRefcon, A_long *sleep) {
  if (busy || !line) return A_Err_NONE; busy = true;
  AEGP_ErrReportState st; const bool quiet = !util->AEGP_StartQuietErrors(&st);
  try {
    if (!line->connected()) end(true); // the panel is gone: nothing stays open
    else {
      std::vector<std::string> in = line->take();
      for (size_t i = 0; i < in.size(); i++) {
        const std::string &s = in[i];
        if (s == "hello") { A_short a = 0, b = 0; util->AEGP_GetDriverImplementationVersion(&a, &b); say("hi 1 %d.%d", a, b); }
        else if (s == "pick") { if (!d.mode) { pick(); drop(); } }
        else if (s.rfind("begin ", 0) == 0 && s.size() == 7 && s[6] >= 'A' && s[6] <= 'C') { end(true); begin(s[6]); }
        else if (s.rfind("set ", 0) == 0) { if (i + 1 < in.size() && in[i + 1].rfind("set ", 0) == 0) continue; set(std::strtod(s.c_str() + 4, nullptr)); } // only the newest position counts
        else if (s == "end") end(true); else if (s == "cancel") end(false);
      }
      if (d.mode && now() - d.heard > 15000) end(true); // never leave an undo group open
      time_(); if (sleep) *sleep = 1;
    }
  } catch (...) { }
  if (quiet) util->AEGP_EndQuietErrors(FALSE, &st);
  busy = false; return A_Err_NONE;
}
static A_Err death(AEGP_GlobalRefcon, AEGP_DeathRefcon) { SetEvent(quit); if (pump && pump->joinable()) pump->join(); if (line) line->stop(); return A_Err_NONE; }

template <class T> static bool suite(SPBasicSuite *b, const char *n, int v, const T **to) { const void *p = nullptr; if (b->AcquireSuite(n, v, &p) || !p) return false; *to = (const T *)p; return true; }
extern "C" __declspec(dllexport) A_Err EntryPointFunc(struct SPBasicSuite *b, A_long, A_long, AEGP_PluginID id, AEGP_GlobalRefcon *) {
  me = id;
  // Without every one of these it stays away quietly instead of stopping After Effects from starting
  if (!suite(b, kAEGPUtilitySuite, kAEGPUtilitySuiteVersion6, &util) || !suite(b, kAEGPRegisterSuite, kAEGPRegisterSuiteVersion5, &reg) || !suite(b, kAEGPItemSuite, kAEGPItemSuiteVersion9, &items) || !suite(b, kAEGPItemViewSuite, kAEGPItemViewSuiteVersion2, &views)
    || !suite(b, kAEGPCompSuite, kAEGPCompSuiteVersion13, &comps) || !suite(b, kAEGPCollectionSuite, kAEGPCollectionSuiteVersion2, &colls) || !suite(b, kAEGPKeyframeSuite, kAEGPKeyframeSuiteVersion5, &keys) || !suite(b, kAEGPStreamSuite, kAEGPStreamSuiteVersion7, &streams) || !suite(b, kAEGPMemorySuite, kAEGPMemorySuiteVersion1, &mem)) return A_Err_NONE;
  A_Boolean silent = FALSE; if (!util->AEGP_GetSuppressInteractiveUI(&silent) && silent) return A_Err_NONE; // rendering without a window: nothing to do here
  try {
    if (reg->AEGP_RegisterDeathHook(me, death, nullptr) || reg->AEGP_RegisterIdleHook(me, idle, nullptr)) return A_Err_NONE;
    quit = CreateEventW(nullptr, TRUE, FALSE, nullptr); Bridge *l = new Bridge; if (!l->start(PIPE, wake)) return A_Err_NONE; line = l;
    pump = new std::thread([] { while (WaitForSingleObject(quit, 16) == WAIT_TIMEOUT) if (line->connected()) wake(); }); // asks for a turn about 60 times a second, only while the test panel is open
  } catch (...) { }
  return A_Err_NONE;
}
