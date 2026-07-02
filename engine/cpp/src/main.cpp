// main.cpp — CLI for the snow-traffic System Dynamics C++ engine.
//
// Usage:
//   sdengine                 read {"model":..,"scenario":..} from stdin, write results JSON to stdout
//   sdengine --model M.json [--scenario S.json]   read from files
//   sdengine --selftest      run the teacup parity check (exit 0 on success)
//
// The Node backend invokes this binary and pipes a run-spec on stdin; if the
// binary is absent it transparently falls back to the JS solver.
#include "json.hpp"
#include "simulate.hpp"
#include <iostream>
#include <fstream>
#include <sstream>
#include <string>
#include <cmath>

static std::string slurp(std::istream& in) {
  std::ostringstream ss; ss << in.rdbuf(); return ss.str();
}
static std::string slurpFile(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) throw std::runtime_error("cannot open file: " + path);
  return slurp(f);
}

static int selftest() {
  // Teacup: T = 70 + 110 e^{-t/10}; check t=30 endpoint under RK4.
  std::string m = R"JSON({
    "name":"Teacup",
    "time":{"start":0,"stop":30,"dt":0.125,"method":"rk4"},
    "params":[{"id":"room_temperature","value":70},{"id":"characteristic_time","value":10}],
    "stocks":[{"id":"teacup_temperature","init":"180","outflows":["heat_loss_to_room"]}],
    "flows":[{"id":"heat_loss_to_room","eq":"(teacup_temperature - room_temperature) / characteristic_time"}],
    "auxiliaries":[]
  })JSON";
  json::Value model = json::parse(m);
  json::Value scenario = json::Value::makeObject();
  sd::Model sim(model, scenario);
  json::Value out = sim.run();
  const json::Value& T = out.at("series").at("teacup_temperature");
  double last = T.arr->back().asNumber();
  double analytic = 70 + 110 * std::exp(-30.0 / 10.0);
  double err = std::fabs(last - analytic);
  std::cerr << "teacup end=" << last << " analytic=" << analytic << " err=" << err << "\n";
  if (err > 1e-3) { std::cerr << "SELFTEST FAILED\n"; return 1; }
  std::cerr << "SELFTEST OK\n";
  return 0;
}

int main(int argc, char** argv) {
  try {
    std::string modelPath, scenarioPath;
    for (int i = 1; i < argc; ++i) {
      std::string a = argv[i];
      if (a == "--selftest") return selftest();
      else if (a == "--model" && i + 1 < argc) modelPath = argv[++i];
      else if (a == "--scenario" && i + 1 < argc) scenarioPath = argv[++i];
      else { std::cerr << "unknown arg: " << a << "\n"; return 2; }
    }

    json::Value model, scenario = json::Value::makeObject();
    if (!modelPath.empty()) {
      model = json::parse(slurpFile(modelPath));
      if (!scenarioPath.empty()) scenario = json::parse(slurpFile(scenarioPath));
    } else {
      // read {"model":..,"scenario":..} from stdin
      std::string input = slurp(std::cin);
      if (input.empty()) { std::cerr << "no input on stdin\n"; return 2; }
      json::Value spec = json::parse(input);
      if (auto m = spec.find("model")) model = *m; else model = spec; // allow bare model
      if (auto s = spec.find("scenario")) scenario = *s;
    }

    sd::Model sim(model, scenario);
    json::Value out = sim.run();
    std::cout << json::dump(out) << std::endl;
    return 0;
  } catch (const std::exception& e) {
    json::Value err = json::Value::makeObject();
    err.set("error", json::Value(std::string(e.what())));
    std::cout << json::dump(err) << std::endl;
    std::cerr << "ERROR: " << e.what() << "\n";
    return 1;
  }
}
