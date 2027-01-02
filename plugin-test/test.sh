#!/bin/bash
set -e; cd "$(dirname "$0")"; S=../sdk/AfterEffectsSDK/Examples
x86_64-w64-mingw32-g++-posix -std=c++17 -O1 -DWIN32 -D_WINDOWS -DNOMINMAX -isystem $S/Headers -isystem $S/Headers/SP -static -o host_test.exe host_test.cpp
W="env -i HOME=$PWD PATH=$PATH WINEPREFIX=$PWD/wine WINEDEBUG=-all timeout 50 /usr/lib/wine/wine64"; $W host_test.exe; $W host_test.exe missing
