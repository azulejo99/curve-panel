// Curve Panel: a small After Effects plug-in for the panel of the same name. It says where After Effects is in time, also during playback, and shows a drag in the viewport while it is going on.
// Everything that touches After Effects happens in idle(), on its main thread. The pipe only hands over lines of text.
#include <cstdint>
#include "AEConfig.h"
#include <windows.h>
#include "AE_GeneralPlug.h"
#include "SPBasic.h"
#include "bridge.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <stdexcept>

static const wchar_t *PIPE = L"\\\\.\\pipe\\curvepanel-live-test";
static AEGP_PluginID me = 0;
static const AEGP_ItemSuite9 *items; static const AEGP_ItemViewSuite2 *views; static const AEGP_CompSuite13 *comps; 
static const AEGP_KeyframeSuite5 *keys; static const AEGP_StreamSuite7 *streams; static const AEGP_UtilitySuite6 *util; static const AEGP_RegisterSuite5 *reg; static const AEGP_MemorySuite1 *mem; static const AEGP_LayerSuite9 *layers; static const AEGP_DynamicStreamSuite4 *dyn;
static Bridge *line = nullptr; // never destroyed by the program's end, only stopped by the death hook: joining a thread while Windows unloads the plug-in would hang
static HANDLE quit = nullptr; static std::thread *pump = nullptr;
static bool busy = false;

static void wake() { if (util) util->AEGP_CauseIdleRoutinesToBeCalled(); } // the one call that is allowed from any thread
static double now() { static LARGE_INTEGER f = [] { LARGE_INTEGER x; QueryPerformanceFrequency(&x); return x; }(); LARGE_INTEGER t; QueryPerformanceCounter(&t); return t.QuadPart * 1000. / f.QuadPart; }
static double sec(const A_Time &t) { return t.scale ? (double)t.value / t.scale : 0; }
template <class... A> static void say(const char *f, A... a) { char b[700]; std::snprintf(b, sizeof b, f, a...); line->send(b); }

static std::string text(AEGP_MemHandle h) { // UTF-16 from After Effects to UTF-8
  std::string s; void *p = nullptr; if (!h) return s;
  if (!mem->AEGP_LockMemHandle(h, &p) && p) { const wchar_t *w = (const wchar_t *)p; int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr); if (n > 1) { s.resize(n); WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr); s.resize(n - 1); } mem->AEGP_UnlockMemHandle(h); }
  mem->AEGP_FreeMemHandle(h); for (char &c : s) if ((unsigned char)c < 32) c = ' '; if (s.size() > 200) s.resize(200); return s;
}

// ---------- live: what the panel is dragging, shown at once ----------
/* From `live` to `stop` one undo group without a name is open. Each keyframe of a property is remembered completely before the first change, and `stop` puts all of it back.
   The panel then writes the finished edit itself, so that is the only step to undo. */
struct Snap { A_Time t{}; AEGP_StreamValue2 v{}, si{}, so{}; bool held = false, bent = false; std::vector<AEGP_KeyframeEase> in, out; AEGP_KeyframeInterpolationType it = 0, ot = 0; AEGP_KeyframeFlags flags = 0; A_long label = 0; };
struct Want { int src = 0; bool own = true; double t = 0; std::string sig; bool rec = false; char it = 'L', ot = 'L'; std::vector<double> v, in, out, si, so; }; // own: at the time it always had
struct Stream { AEGP_StreamRefH h = nullptr; AEGP_StreamType type = 0; int dims = 0; double inf = 1, speed = 1; bool good = false, touched = false; std::vector<Snap> was; std::vector<Want> now; };
static std::map<int, Stream> live; static bool on = false; static double heard = 0; static std::vector<std::string> plan; static std::string trouble;
typedef std::vector<std::string> Words;
static Words split(const std::string &s) { Words w; size_t i = 0; while (i < s.size()) { size_t e = s.find(' ', i); if (e == std::string::npos) e = s.size(); if (e > i) w.push_back(s.substr(i, e - i)); i = e + 1; } return w; }
struct Reader { const Words &w; size_t i; const std::string &word() { if (i >= w.size()) throw 1; return w[i++]; } double num() { const double x = std::strtod(word().c_str(), nullptr); if (!std::isfinite(x)) throw 1; return x; } int whole(int most) { const double x = num(); if (x < 0 || x > most) throw 1; return (int)x; } std::vector<double> list(int most) { std::vector<double> l(whole(most)); for (double &x : l) x = num(); return l; } };
static std::string plain(const std::string &s) { std::string o; for (size_t i = 0; i < s.size(); i++) { if (s[i] == '%' && i + 2 < s.size()) { o += (char)std::strtol(s.substr(i + 1, 2).c_str(), nullptr, 16); i += 2; } else o += s[i]; } return o; }
static bool fine(A_Err e, const char *where) { if (e && trouble.empty()) trouble = std::string(where) + " " + std::to_string((int)e); return !e; }

static int numbers(AEGP_StreamType t) { return t == AEGP_StreamType_OneD ? 1 : t == AEGP_StreamType_TwoD || t == AEGP_StreamType_TwoD_SPATIAL ? 2 : t == AEGP_StreamType_ThreeD || t == AEGP_StreamType_ThreeD_SPATIAL ? 3 : 0; }
static bool spatial(AEGP_StreamType t) { return t == AEGP_StreamType_TwoD_SPATIAL || t == AEGP_StreamType_ThreeD_SPATIAL; }
static double *part(AEGP_StreamValue2 &s, AEGP_StreamType t, int i) { const int n = numbers(t); return n == 1 ? &s.val.one_d : n == 2 ? (i ? &s.val.two_d.y : &s.val.two_d.x) : i == 0 ? &s.val.three_d.x : i == 1 ? &s.val.three_d.y : &s.val.three_d.z; }

static void forget(Stream &s) {
  for (Snap &k : s.was) { if (k.held) streams->AEGP_DisposeStreamValue(&k.v); if (k.bent) { streams->AEGP_DisposeStreamValue(&k.si); streams->AEGP_DisposeStreamValue(&k.so); } }
  s.was.clear(); if (s.h) streams->AEGP_DisposeStream(s.h); s.h = nullptr;
}
static std::string matchName(AEGP_StreamRefH h) { A_char n[AEGP_MAX_STREAM_MATCH_NAME_SIZE + 1] = {}; return dyn->AEGP_GetMatchName(h, n) ? "" : n; }
// Walks down to the property by its place and its internal name
static AEGP_StreamRefH find(AEGP_LayerH layer, const std::vector<std::pair<int, std::string>> &path) {
  AEGP_StreamRefH at = nullptr; if (dyn->AEGP_GetNewStreamRefForLayer(me, layer, &at)) return nullptr;
  for (const auto &p : path) {
    AEGP_StreamGroupingType g = AEGP_StreamGroupingType_NONE; AEGP_StreamRefH next = nullptr; dyn->AEGP_GetStreamGroupingType(at, &g);
    if (g == AEGP_StreamGroupingType_NAMED_GROUP) { if (dyn->AEGP_GetNewStreamRefByMatchname(me, at, p.second.c_str(), &next)) next = nullptr; }
    else if (g == AEGP_StreamGroupingType_INDEXED_GROUP) { if (dyn->AEGP_GetNewStreamRefByIndex(me, at, p.first - 1, &next)) next = nullptr; }
    streams->AEGP_DisposeStream(at); if (!next) return nullptr;
    if (matchName(next) != p.second) { streams->AEGP_DisposeStream(next); return nullptr; }
    at = next;
  }
  return at;
}
static bool remember(Stream &s, int i, Snap &k) {
  const AEGP_StreamRefH h = s.h;
  if (keys->AEGP_GetKeyframeTime(h, i, AEGP_LTimeMode_CompTime, &k.t) || !k.t.scale) return false;
  if (keys->AEGP_GetNewKeyframeValue(me, h, i, &k.v)) return false; k.held = true;
  if (keys->AEGP_GetKeyframeInterpolation(h, i, &k.it, &k.ot) || keys->AEGP_GetKeyframeFlags(h, i, &k.flags)) return false; keys->AEGP_GetKeyframeLabelColorIndex(h, i, &k.label);
  k.in.resize(s.dims); k.out.resize(s.dims); for (int d = 0; d < s.dims; d++) if (keys->AEGP_GetKeyframeTemporalEase(h, i, d, &k.in[d], &k.out[d])) return false;
  if (spatial(s.type)) { if (keys->AEGP_GetNewKeyframeSpatialTangents(me, h, i, &k.si, &k.so)) return false; k.bent = true; }
  return true;
}
/* stream <number> <layer> <steps> {<place> <name>} <keyframes> {<time> <types> <n> {value} <n> {speed influence, in, then out}}
   The panel says what it sees. Only if After Effects has exactly the same there is it the right property. The easing also shows which units are used here. */
static std::string open(AEGP_CompH comp, Reader r, Stream &s) {
  const int id = r.whole(2000000000), steps = r.whole(40); std::vector<std::pair<int, std::string>> path; for (int i = 0; i < steps; i++) { const int n = r.whole(100000); path.push_back({n, plain(r.word())}); }
  AEGP_LayerH layer = nullptr; if (layers->AEGP_GetLayerFromLayerID(comp, id, &layer) || !layer) return "layer"; s.h = find(layer, path); if (!s.h) return "property";
  if (streams->AEGP_GetStreamType(s.h, &s.type) || (!numbers(s.type) && s.type != AEGP_StreamType_COLOR && s.type != AEGP_StreamType_MASK)) return "type";
  A_long n = 0; A_short dims = 0; if (keys->AEGP_GetStreamNumKFs(s.h, &n) || n != r.whole(5000)) return "count"; if (keys->AEGP_GetStreamTemporalDimensionality(s.h, &dims) || dims < 1 || dims > 4) return "dimensions"; s.dims = dims;
  double inf = 0, top = 0;
  for (int i = 0; i < n; i++) {
    s.was.emplace_back(); Snap &k = s.was.back(); if (!remember(s, i, k)) return "reading"; if (k.flags & AEGP_KeyframeFlag_ROVING) return "roving";
    if (std::fabs(sec(k.t) - r.num()) > .0005) return "time"; const std::string types = r.word(); const std::vector<double> v = r.list(8), e = r.list(64); if (types.size() != 2) throw 1;
    for (int d = 0; d < numbers(s.type) && d < (int)v.size(); d++) { const double x = *part(k.v, s.type, d); if (std::fabs(x - v[d]) > 1e-3 + 1e-5 * std::fabs(x)) { char b[90]; std::snprintf(b, sizeof b, "value %.4f here %.4f", x, v[d]); return b; } }
    if (!e.empty() && (int)e.size() != 4 * s.dims) return "easing"; if (!numbers(s.type)) continue;
    for (size_t q = 0; q + 1 < e.size(); q += 2) { const bool out = q >= e.size() / 2; if (types[out] != 'B') continue; const int d = (int)(q / 2) % s.dims; const AEGP_KeyframeEase &a = out ? k.out[d] : k.in[d];
      if (e[q + 1] > .05 && a.influenceF > 0) { const double f = a.influenceF / e[q + 1]; if (inf == 0) inf = f; else if (std::fabs(f / inf - 1) > .05) return "influence"; }
      if (std::fabs(e[q]) > top && std::fabs(a.speedF) > 1e-9) { top = std::fabs(e[q]); s.speed = a.speedF / e[q]; } }
  }
  if (!inf) for (const Snap &k : s.was) for (const AEGP_KeyframeEase &a : k.in) inf = std::max(inf, a.influenceF > 1 ? 1. : .01); // nothing eased yet: a sixth is .1667 or 16.67
  s.inf = std::fabs(inf - 1) < .1 ? 1 : .01; if (std::fabs(s.speed - 1) < .02) s.speed = 1; if (!(s.speed > 0)) return "speed";
  for (int i = 0; i < n; i++) { Want w; w.src = i; w.t = sec(s.was[i].t); s.now.push_back(w); }
  s.good = true; return "";
}

static void flag(Stream &s, int i, AEGP_KeyframeFlags f, bool set) { fine(keys->AEGP_SetKeyframeFlag(s.h, i, f, set), "flag"); }
static void bend(Stream &s, int i, const Want &w) { // the path and the easing of one keyframe
  const Snap &k = s.was[w.src]; const AEGP_KeyframeInterpolationType B = AEGP_KeyInterp_BEZIER;
  if (k.bent) {
    AEGP_StreamValue2 a = k.si, b = k.so; if (w.si.size() && w.so.size()) for (int d = 0; d < numbers(s.type); d++) { if (d < (int)w.si.size()) *part(a, s.type, d) = w.si[d]; if (d < (int)w.so.size()) *part(b, s.type, d) = w.so[d]; }
    flag(s, i, AEGP_KeyframeFlag_SPATIAL_AUTOBEZIER, false); flag(s, i, AEGP_KeyframeFlag_SPATIAL_CONTINUOUS, false); fine(keys->AEGP_SetKeyframeSpatialTangents(s.h, i, &a, &b), "tangents");
    if (k.flags & AEGP_KeyframeFlag_SPATIAL_CONTINUOUS) flag(s, i, AEGP_KeyframeFlag_SPATIAL_CONTINUOUS, true); if ((k.flags & AEGP_KeyframeFlag_SPATIAL_AUTOBEZIER) && !w.si.size()) flag(s, i, AEGP_KeyframeFlag_SPATIAL_AUTOBEZIER, true);
  }
  const bool eased = w.rec && numbers(s.type) && (int)w.in.size() == 2 * s.dims && (int)w.out.size() == 2 * s.dims; // masks and colours keep the easing they had until the end
  const auto code = [](char c) -> AEGP_KeyframeInterpolationType { return c == 'B' ? AEGP_KeyInterp_BEZIER : c == 'H' ? AEGP_KeyInterp_HOLD : AEGP_KeyInterp_LINEAR; };
  const AEGP_KeyframeInterpolationType it = eased ? code(w.it) : k.it, ot = eased ? code(w.ot) : k.ot;
  if (!eased || it == B || ot == B) { // straight ones keep numbers too, which have to come back
    fine(keys->AEGP_SetKeyframeInterpolation(s.h, i, B, B), "type"); flag(s, i, AEGP_KeyframeFlag_TEMPORAL_AUTOBEZIER, false); flag(s, i, AEGP_KeyframeFlag_TEMPORAL_CONTINUOUS, false);
    for (int d = 0; d < s.dims; d++) { AEGP_KeyframeEase a = k.in[d], b = k.out[d]; if (eased) { a.speedF = w.in[2 * d] * s.speed; a.influenceF = std::min(100., std::max(.1, w.in[2 * d + 1])) * s.inf; b.speedF = w.out[2 * d] * s.speed; b.influenceF = std::min(100., std::max(.1, w.out[2 * d + 1])) * s.inf; } fine(keys->AEGP_SetKeyframeTemporalEase(s.h, i, d, &a, &b), "easing"); }
  }
  if (it != B || ot != B) fine(keys->AEGP_SetKeyframeInterpolation(s.h, i, it, ot), "type");
  else if (!eased) { if (k.flags & AEGP_KeyframeFlag_TEMPORAL_CONTINUOUS) flag(s, i, AEGP_KeyframeFlag_TEMPORAL_CONTINUOUS, true); if (k.flags & AEGP_KeyframeFlag_TEMPORAL_AUTOBEZIER) flag(s, i, AEGP_KeyframeFlag_TEMPORAL_AUTOBEZIER, true); }
}
static A_Time moment(const Stream &s, const Want &w) { if (w.own) return s.was[w.src].t; A_Time t; double scale = 120000; while (std::fabs(w.t) * scale > 2e9) scale /= 2; t.scale = (A_u_long)scale; t.value = (A_long)std::llround(w.t * t.scale); return t; }
// Turns what is there into what is wanted. New keyframes come first and the old ones go last, so a property is never without any.
static bool shape(Stream &s, std::vector<Want> to, bool all) {
  const auto same = [](double a, double b) { return std::fabs(a - b) < 2e-5; };
  std::stable_sort(to.begin(), to.end(), [](const Want &a, const Want &b) { return a.t < b.t; }); for (size_t i = 1; i < to.size(); i++) if (same(to[i - 1].t, to[i].t)) { trouble = "two at one time"; return false; }
  if (to.empty()) { trouble = "none left"; return false; } s.touched = true; std::vector<char> fresh(to.size(), 0); std::vector<double> gone;
  for (size_t i = 0; i < to.size(); i++) {
    size_t at = 0; while (at < s.now.size() && s.now[at].t < to[i].t - 2e-5) at++; if (at < s.now.size() && same(s.now[at].t, to[i].t)) continue;
    const A_Time t = moment(s, to[i]); A_long had = 0, has = 0; AEGP_KeyframeIndex got = -1; keys->AEGP_GetStreamNumKFs(s.h, &had); if (!fine(keys->AEGP_InsertKeyframe(s.h, AEGP_LTimeMode_CompTime, &t, &got), "insert")) return false; keys->AEGP_GetStreamNumKFs(s.h, &has);
    if (has != had + 1 || got != (AEGP_KeyframeIndex)at) { trouble = "insert landed elsewhere"; return false; } Want w = to[i]; w.src = -1; s.now.insert(s.now.begin() + at, w);
  }
  for (size_t at = s.now.size(); at--;) { bool keep = false; for (const Want &w : to) if (same(w.t, s.now[at].t)) { keep = true; break; } if (keep) continue; if (!fine(keys->AEGP_DeleteKeyframe(s.h, (AEGP_KeyframeIndex)at), "delete")) return false; gone.push_back(s.now[at].t); s.now.erase(s.now.begin() + at); }
  if (s.now.size() != to.size()) { trouble = "count"; return false; }
  for (double t : gone) { size_t i = 0; while (i < to.size() && to[i].t < t) i++; if (i < to.size()) fresh[i] |= 2; if (i) fresh[i - 1] |= 2; }
  for (size_t i = 0; i < to.size(); i++) if (all || s.now[i].src != to[i].src || s.now[i].sig != to[i].sig) fresh[i] |= 1;
  for (size_t i = 0; i < to.size(); i++) if (fresh[i] & 1) {
    const Snap &k = s.was[to[i].src]; AEGP_StreamValue2 v = k.v; for (int d = 0; d < numbers(s.type) && d < (int)to[i].v.size(); d++) *part(v, s.type, d) = to[i].v[d];
    if (!fine(keys->AEGP_SetKeyframeValue(s.h, (AEGP_KeyframeIndex)i, &v), "value")) return false; if (s.now[i].src != to[i].src) keys->AEGP_SetKeyframeLabelColorIndex(s.h, (AEGP_KeyframeIndex)i, k.label);
  }
  for (size_t i = 0; i < to.size(); i++) if (fresh[i] || (i && fresh[i - 1] & 1) || (i + 1 < to.size() && fresh[i + 1] & 1)) bend(s, (int)i, to[i]); // the ones beside a change as well: After Effects may have touched their easing
  s.now = to; return true;
}
static std::vector<Want> first(const Stream &s) { std::vector<Want> l; for (size_t i = 0; i < s.was.size(); i++) { Want w; w.src = (int)i; w.t = sec(s.was[i].t); l.push_back(w); } return l; }
// state <number> <keyframes> {<source> <time or => <types or -> [<n> {value} <n> {in} <n> {out} <n> {path in} <n> {path out}]}, or state <number> = for how it was
static void state(const Words &w) {
  Reader r{w, 1}; auto f = live.find(r.whole(100000)); if (f == live.end() || !f->second.good) return; Stream &s = f->second; std::vector<Want> to;
  if (r.i < w.size() && w[r.i] == "=") to = first(s);
  else { const int n = r.whole(5000); for (int i = 0; i < n; i++) { Want k; k.src = r.whole((int)s.was.size() - 1); k.own = w.at(r.i) == "="; if (k.own) { r.i++; k.t = sec(s.was[k.src].t); } else k.t = r.num(); const size_t look = r.i; const std::string &q = r.word(); if (q != "-") { if (q.size() != 2) throw 1; k.rec = true; k.it = q[0]; k.ot = q[1]; k.v = r.list(8); k.in = r.list(16); k.out = r.list(16); k.si = r.list(8); k.so = r.list(8); for (size_t j = look; j < r.i; j++) k.sig += w[j] + " "; } to.push_back(k); } }
  if (!shape(s, to, false)) { s.good = false; say("bad %d %s", f->first, trouble.c_str()); }
}
static bool restored(Stream &s) { // everything where it was?
  A_long n = 0; if (keys->AEGP_GetStreamNumKFs(s.h, &n) || n != (A_long)s.was.size()) return false;
  for (int i = 0; i < n; i++) { Snap k; const bool got = remember(s, i, k); const Snap &o = s.was[i]; bool ok = got && std::fabs(sec(k.t) - sec(o.t)) < 1e-6; if (ok) for (int d = 0; d < numbers(s.type); d++) ok = ok && std::fabs(*part(k.v, s.type, d) - *part(const_cast<Snap &>(o).v, s.type, d)) < 1e-6 * (1 + std::fabs(*part(k.v, s.type, d))); if (k.held) streams->AEGP_DisposeStreamValue(&k.v); if (k.bent) { streams->AEGP_DisposeStreamValue(&k.si); streams->AEGP_DisposeStreamValue(&k.so); } if (!ok) return false; }
  return true;
}
static void stop() {
  if (!on) { say("stopped ok"); return; } bool ok = true;
  for (auto &f : live) { Stream &s = f.second; if (s.h && s.touched) { trouble.clear();
      if (!shape(s, first(s), true) || !restored(s)) { // once more, from what is really there now
        s.now.clear(); A_long n = 0; keys->AEGP_GetStreamNumKFs(s.h, &n); for (int i = 0; i < n; i++) { Want w; A_Time t{}; keys->AEGP_GetKeyframeTime(s.h, i, AEGP_LTimeMode_CompTime, &t); w.src = -1; w.t = sec(t); s.now.push_back(w); }
        if (!shape(s, first(s), true) || !restored(s)) ok = false; } } forget(s); }
  live.clear(); on = false; util->AEGP_EndUndoGroup(); say("stopped %s", ok ? "ok" : "bad");
}
static void start(int id) {
  if (on) stop(); AEGP_ItemH it = nullptr; A_long now_ = 0; if (items->AEGP_GetActiveItem(&it) || !it || items->AEGP_GetItemID(it, &now_) || now_ != id) { say("no comp"); return; }
  if (util->AEGP_StartUndoGroup("")) { say("no undo"); return; } on = true; heard = now(); say("live");
}
static void add(const Words &w) {
  if (!on) return; Reader r{w, 1}; const int n = r.whole(100000); AEGP_ItemH it = nullptr; AEGP_CompH c = nullptr; if (live.count(n) || items->AEGP_GetActiveItem(&it) || !it || comps->AEGP_GetCompFromItem(it, &c)) return;
  Stream &s = live[n]; std::string why; try { why = open(c, r, s); } catch (int) { why = "text"; } if (!why.empty()) { s.good = false; say("skip %d %s", n, why.c_str()); }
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
    if (!line->connected()) { if (on) stop(); } // the panel is gone: nothing stays changed or open
    else {
      static double began = 0; const Words in = line->take();
      for (const std::string &s : in) {
        const Words w = split(s); if (w.empty()) continue; heard = now();
        try {
          if (w[0] == "hello") { A_short a = 0, b = 0; util->AEGP_GetDriverImplementationVersion(&a, &b); say("hi 2 %d.%d", a, b); }
          else if (w[0] == "live" && w.size() == 2) { began = 0; start(Reader{w, 1}.whole(2000000000)); }
          else if (w[0] == "stream") { if (!began) began = now(); add(w); }
          else if (w[0] == "state") { if (!began) began = now(); trouble.clear(); if (on) state(w); }
          else if (w[0] == "go") { say("did %.3f", began ? now() - began : 0.); began = 0; }
          else if (w[0] == "stop") stop();
        } catch (int) { say("err 0 text"); } catch (const std::exception &) { say("err 0 text"); }
      }
      if (on && now() - heard > 15000) stop(); // never leave an undo group open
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
    || !suite(b, kAEGPCompSuite, kAEGPCompSuiteVersion13, &comps) || !suite(b, kAEGPKeyframeSuite, kAEGPKeyframeSuiteVersion5, &keys) || !suite(b, kAEGPStreamSuite, kAEGPStreamSuiteVersion7, &streams) || !suite(b, kAEGPLayerSuite, kAEGPLayerSuiteVersion9, &layers) || !suite(b, kAEGPDynamicStreamSuite, kAEGPDynamicStreamSuiteVersion4, &dyn) || !suite(b, kAEGPMemorySuite, kAEGPMemorySuiteVersion1, &mem)) return A_Err_NONE;
  A_Boolean silent = FALSE; if (!util->AEGP_GetSuppressInteractiveUI(&silent) && silent) return A_Err_NONE; // rendering without a window: nothing to do here
  try {
    if (reg->AEGP_RegisterDeathHook(me, death, nullptr) || reg->AEGP_RegisterIdleHook(me, idle, nullptr)) return A_Err_NONE;
    quit = CreateEventW(nullptr, TRUE, FALSE, nullptr); Bridge *l = new Bridge; if (!l->start(PIPE, wake)) return A_Err_NONE; line = l;
    pump = new std::thread([] { while (WaitForSingleObject(quit, 16) == WAIT_TIMEOUT) if (line->connected()) wake(); }); // asks for a turn about 60 times a second, only while the panel is open
  } catch (...) { }
  return A_Err_NONE;
}
