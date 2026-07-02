# Snow-Traffic SD — C++ simulation engine

A fast, dependency-free C++17 System Dynamics solver. It reads a model definition
(the same `model/snow-traffic-model.json` the JS engine uses) plus a scenario of
parameter overrides, integrates the stock–flow system with **RK4** (or Euler), and
writes dense time series as JSON.

The Node backend (`server/`) calls this binary when it is present, and transparently
falls back to the pure-JS solver (`engine/js/`) when it is not — so the app runs with
or without a C++ toolchain.

## Files
- `src/json.hpp` — minimal JSON parser/serializer (no third-party deps)
- `src/expr.hpp` — expression compiler + evaluator (1:1 port of `engine/js/expr.mjs`)
- `src/simulate.hpp` — the SD solver (1:1 port of `engine/js/simulate.mjs`)
- `src/main.cpp` — CLI entry point

## Build

Requires CMake ≥ 3.15 and a C++17 compiler (MSVC, g++, or clang).

```bash
cd engine/cpp
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
```

The binary is written to `engine/cpp/build/sdengine` (`sdengine.exe` on Windows /
`build/Release/sdengine.exe` for some MSVC generators). The Node backend searches both.

### Windows (no toolchain installed)
Install one of:
- **MSVC**: "Build Tools for Visual Studio" → Desktop development with C++, then run the
  commands above in a *Developer Command Prompt*.
- **MinGW-w64** (`g++`) + CMake, then `cmake -G "MinGW Makefiles" ...`.

If you skip this entirely, nothing breaks — the backend uses the JS engine.

## Verify (cross-engine parity)

```bash
./build/sdengine --selftest      # teacup model vs analytic solution; exit 0 on pass
ctest --test-dir build           # same, via CTest
```

## Use directly

```bash
# pipe a run-spec on stdin
echo '{"model": <model json>, "scenario": {"storm_intensity": 1.5}}' | ./build/sdengine

# or read from files
./build/sdengine --model ../../model/snow-traffic-model.json --scenario scenario.json
```

Output is a JSON object: `{ name, t:[...], series:{ id:[...] }, stockIds, flowIds, auxIds, params, engine:"cpp" }`.
