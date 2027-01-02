#!/bin/bash
# bash build.sh: makes CurvePanel.aex. SDK is the folder of Adobe's kit, which may not be shared. W is a folder for Wine.
set -e; cd "$(dirname "$0")"; S=${SDK:?the folder of the kit}/Examples; X=x86_64-w64-mingw32
R="env -i HOME=$W PATH=$PATH WINEPREFIX=${W:?} WINEDEBUG=-all /usr/lib/wine/wine"
$X-cpp -P -D_WIN64 -DWIN32 -I$S/Headers pipl.r 2>/dev/null > pipl.rr
$R $S/Resources/PiPLtool.exe pipl.rr pipl.rrc; $X-cpp -P -DMSWindows pipl.rrc > pipl.rc; $X-windres pipl.rc pipl.o
$X-g++-posix -std=c++17 -O2 -Wall -DWIN32 -D_WINDOWS -DNOMINMAX -isystem $S/Headers -isystem $S/Headers/SP -isystem $S/Util -shared -static -s -o CurvePanel.aex plugin.cpp pipl.o
ls -la CurvePanel.aex
