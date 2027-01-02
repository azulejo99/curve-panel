#!/bin/bash
# bash build.sh: makes CurvePanelTest.aex. Needs Adobe's kit in ../sdk, which may not be shared.
set -e; cd "$(dirname "$0")"; S=../sdk/AfterEffectsSDK/Examples; X=x86_64-w64-mingw32
W="env -i HOME=$PWD PATH=$PATH WINEPREFIX=$PWD/wine WINEDEBUG=-all /usr/lib/wine/wine"
$X-cpp -P -D_WIN64 -DWIN32 -I$S/Headers pipl.r 2>/dev/null > pipl.rr
$W $S/Resources/PiPLtool.exe pipl.rr pipl.rrc; $X-cpp -P -DMSWindows pipl.rrc > pipl.rc; $X-windres pipl.rc pipl.o
$X-g++-posix -std=c++17 -O2 -Wall -DWIN32 -D_WINDOWS -DNOMINMAX -isystem $S/Headers -isystem $S/Headers/SP -isystem $S/Util -shared -static -s -o CurvePanelTest.aex plugin.cpp pipl.o
ls -la CurvePanelTest.aex
