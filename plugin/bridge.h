// The line between the plug-in and the panel: a named pipe that only this Windows user can open, one line of text per message.
// The pipe has its own thread; nothing here ever calls After Effects. The idle hook takes() what came in and send()s what there is to say.
#pragma once
#include <windows.h>
#include <atomic>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

class Bridge {
public:
  using Wake = void (*)();
  bool start(const wchar_t *name, Wake wake) {
    name_ = name; wake_ = wake; stop_ = CreateEventW(nullptr, TRUE, FALSE, nullptr); out_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!stop_ || !out_) return false;
    thread_ = std::thread([this] { run(); }); return true;
  }
  void stop() { if (stop_) SetEvent(stop_); if (thread_.joinable()) thread_.join(); for (HANDLE *h : {&stop_, &out_}) if (*h) { CloseHandle(*h); *h = nullptr; } }
  ~Bridge() { stop(); }
  bool connected() const { return connected_; }
  std::vector<std::string> take() { std::lock_guard<std::mutex> l(m_); std::vector<std::string> v(in_.begin(), in_.end()); in_.clear(); return v; }
  void send(const std::string &line) { if (!connected_) return; { std::lock_guard<std::mutex> l(m_); if (pending_.size() > (1u << 20)) return; pending_ += line; pending_ += '\n'; } SetEvent(out_); }

private:
  void run() {
    HANDLE ready = CreateEventW(nullptr, TRUE, FALSE, nullptr), wrote = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    while (ready && wrote && WaitForSingleObject(stop_, 0) != WAIT_OBJECT_0) {
      HANDLE p = CreateNamedPipeW(name_.c_str(), PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 65536, 65536, 0, nullptr);
      if (p == INVALID_HANDLE_VALUE) { if (WaitForSingleObject(stop_, 1000) == WAIT_OBJECT_0) break; continue; }
      if (join(p, ready)) { { std::lock_guard<std::mutex> l(m_); in_.clear(); pending_.clear(); } connected_ = true; talk(p, ready, wrote); connected_ = false; }
      DisconnectNamedPipe(p); CloseHandle(p);
    }
    if (ready) CloseHandle(ready);
    if (wrote) CloseHandle(wrote);
  }
  bool join(HANDLE p, HANDLE ev) {
    OVERLAPPED o{}; o.hEvent = ev; ResetEvent(ev);
    if (ConnectNamedPipe(p, &o)) return true;
    DWORD e = GetLastError(); if (e == ERROR_PIPE_CONNECTED) return true; if (e != ERROR_IO_PENDING) return false;
    HANDLE w[] = {stop_, ev}; DWORD n; if (WaitForMultipleObjects(2, w, FALSE, INFINITE) == WAIT_OBJECT_0) { CancelIo(p); GetOverlappedResult(p, &o, &n, TRUE); return false; }
    return GetOverlappedResult(p, &o, &n, FALSE);
  }
  void talk(HANDLE p, HANDLE ready, HANDLE wrote) {
    std::vector<char> buf(65536); std::string part, now; OVERLAPPED r{}, w{}; r.hEvent = ready; w.hEvent = wrote; bool writing = false; DWORD n = 0;
    auto read = [&] { ResetEvent(ready); return ReadFile(p, buf.data(), (DWORD)buf.size(), nullptr, &r) || GetLastError() == ERROR_IO_PENDING; };
    auto write = [&] { { std::lock_guard<std::mutex> l(m_); now.swap(pending_); pending_.clear(); } if (now.empty()) return true; ResetEvent(wrote); writing = WriteFile(p, now.data(), (DWORD)now.size(), nullptr, &w) || GetLastError() == ERROR_IO_PENDING; return writing; };
    bool ok = read();
    while (ok) {
      HANDLE h[] = {stop_, ready, writing ? wrote : out_}; DWORD k = WaitForMultipleObjects(3, h, FALSE, INFINITE);
      if (k == WAIT_OBJECT_0 + 1) {
        if (!GetOverlappedResult(p, &r, &n, FALSE) || !n) break;
        part.append(buf.data(), n); bool got = false; size_t a;
        while ((a = part.find('\n')) != std::string::npos) { std::lock_guard<std::mutex> l(m_); in_.push_back(part.substr(0, a)); part.erase(0, a + 1); got = true; }
        if (part.size() > (1u << 20)) break; // not a line of ours
        if (got && wake_) wake_();
        ok = read();
      } else if (k == WAIT_OBJECT_0 + 2) { if (writing) { writing = false; if (!GetOverlappedResult(p, &w, &n, FALSE)) break; now.clear(); } ok = write(); }
      else break;
    }
    CancelIo(p); DWORD x; GetOverlappedResult(p, &r, &x, TRUE); if (writing) GetOverlappedResult(p, &w, &x, TRUE);
  }
  std::wstring name_; Wake wake_ = nullptr; HANDLE stop_ = nullptr, out_ = nullptr; std::thread thread_; std::atomic<bool> connected_{false}; std::mutex m_; std::deque<std::string> in_; std::string pending_;
};
