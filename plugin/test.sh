#!/bin/bash
# SDK and W as for build.sh
set -e; cd "$(dirname "$0")"; S=${SDK:?}/Examples
x86_64-w64-mingw32-g++-posix -std=c++17 -O1 -DWIN32 -D_WINDOWS -DNOMINMAX -isystem $S/Headers -isystem $S/Headers/SP -static -o host_test.exe host_test.cpp
R="env -i HOME=${W:?} PATH=$PATH WINEPREFIX=$W WINEDEBUG=-all timeout 55 /usr/lib/wine/wine64"; $R host_test.exe; $R host_test.exe missing
for f in ${REC:+"$REC"/*.txt}; do cp "$f" replay.txt; $R host_test.exe replay replay.txt | sed "s#replay.txt#$(basename "$f" .txt)#"; done; rm -f replay.txt
