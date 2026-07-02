// simulate.hpp — C++ port of engine/js/simulate.mjs. Generic System Dynamics
// solver (Euler / RK4) over a model definition expressed in json::Value.
#pragma once
#include "json.hpp"
#include "expr.hpp"
#include <unordered_map>
#include <unordered_set>
#include <vector>
#include <string>
#include <cmath>
#include <algorithm>

namespace sd {

struct Lookup { std::vector<double> xs, ys; };

inline double interp(const Lookup& t, double x) {
  const auto& xs = t.xs; const auto& ys = t.ys;
  if (xs.empty()) return 0;
  if (x <= xs.front()) return ys.front();
  if (x >= xs.back()) return ys.back();
  size_t lo = 0, hi = xs.size() - 1;
  while (hi - lo > 1) { size_t mid = (lo + hi) / 2; if (xs[mid] <= x) lo = mid; else hi = mid; }
  double f = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

struct Computed { std::string id; bool isFlow; expr::Compiled c; };
struct Stock {
  std::string id; expr::Compiled init;
  std::vector<std::string> inflows, outflows;
  bool hasMin=false, hasMax=false; double mn=0, mx=0;
};

inline double clampStock(const Stock& s, double v) {
  if (s.hasMin && v < s.mn) v = s.mn;
  if (s.hasMax && v > s.mx) v = s.mx;
  return v;
}

inline double round6(double x) { if (!std::isfinite(x)) return x; return std::round(x * 1e6) / 1e6; }

class Model {
public:
  // Build from a model definition + scenario overrides.
  Model(const json::Value& model, const json::Value& scenario) {
    // time
    const json::Value* tm = model.find("time");
    if (tm) {
      if (auto v = tm->find("start")) start = v->asNumber(0);
      if (auto v = tm->find("stop")) stop = v->asNumber(100);
      if (auto v = tm->find("dt")) dt = v->asNumber(1);
      if (auto v = tm->find("method")) method = v->asString("rk4");
      if (auto v = tm->find("units")) units = v->asString("");
    }
    // params (+ scenario overrides)
    if (auto ps = model.find("params"); ps && ps->isArray())
      for (auto& p : *ps->arr) params[p.at("id").asString()] = p.at("value").asNumber();
    if (scenario.isObject() && scenario.obj)
      for (auto& kv : *scenario.obj) params[kv.first] = kv.second.asNumber();
    // lookups
    if (auto lk = model.find("lookups"); lk && lk->isObject())
      for (auto& kv : *lk->obj) {
        Lookup t;
        for (auto& x : *kv.second.at("x").arr) t.xs.push_back(x.asNumber());
        for (auto& y : *kv.second.at("y").arr) t.ys.push_back(y.asNumber());
        lookups[kv.first] = t;
      }
    // flows + auxiliaries
    auto addComputed = [&](const char* key, bool isFlow) {
      if (auto arr = model.find(key); arr && arr->isArray())
        for (auto& v : *arr->arr) {
          Computed c{ v.at("id").asString(), isFlow, expr::compile(v.at("eq").asString()) };
          computedIndex[c.id] = computed.size();
          computed.push_back(std::move(c));
        }
    };
    addComputed("flows", true);
    addComputed("auxiliaries", false);
    // stocks
    if (auto st = model.find("stocks"); st && st->isArray())
      for (auto& v : *st->arr) {
        Stock s;
        s.id = v.at("id").asString();
        s.init = expr::compile(v.find("init") ? jsonToExpr(v.at("init")) : "0");
        if (auto fl = v.find("inflows"); fl && fl->isArray()) for (auto& f : *fl->arr) s.inflows.push_back(f.asString());
        if (auto fl = v.find("outflows"); fl && fl->isArray()) for (auto& f : *fl->arr) s.outflows.push_back(f.asString());
        if (auto m = v.find("min"); m && m->isNumber()) { s.hasMin = true; s.mn = m->num; }
        if (auto m = v.find("max"); m && m->isNumber()) { s.hasMax = true; s.mx = m->num; }
        stockIndex.insert(s.id);
        stocks.push_back(std::move(s));
      }
    topoSort();
  }

  json::Value run() {
    std::unordered_map<std::string, double> stockVals;
    // initialize stocks
    expr::Scope initScope;
    initScope.time = start; initScope.dt = dt;
    initScope.get = [&](const std::string& name) -> double {
      auto it = params.find(name); if (it != params.end()) return it->second; return std::nan("");
    };
    initScope.call = [&](const std::string& name, const std::vector<double>& a) -> double {
      auto it = lookups.find(name); if (it != lookups.end()) return interp(it->second, a[0]); return std::nan("");
    };
    for (auto& s : stocks) stockVals[s.id] = clampStock(s, s.init.eval(initScope));

    int nSteps = std::max(1, (int)std::lround((stop - start) / dt));

    // result containers
    std::vector<double> tSeries;
    std::unordered_map<std::string, std::vector<double>> series;
    for (auto& s : stocks) series[s.id] = {};
    for (auto& c : computed) series[c.id] = {};

    double t = start;
    for (int step = 0; step <= nSteps; ++step) {
      auto cache = evalComputed(stockVals, t);
      tSeries.push_back(round6(t));
      for (auto& s : stocks) series[s.id].push_back(round6(stockVals[s.id]));
      for (auto& c : computed) series[c.id].push_back(round6(cache[c.id]));
      if (step == nSteps) break;

      if (method == "euler") {
        auto d = deriv(stockVals, t);
        std::unordered_map<std::string, double> next;
        for (auto& s : stocks) next[s.id] = stockVals[s.id] + dt * d[s.id];
        for (auto& s : stocks) stockVals[s.id] = clampStock(s, next[s.id]);
      } else {
        auto k1 = deriv(stockVals, t);
        auto s2 = addScaled(stockVals, k1, dt / 2);
        auto k2 = deriv(s2, t + dt / 2);
        auto s3 = addScaled(stockVals, k2, dt / 2);
        auto k3 = deriv(s3, t + dt / 2);
        auto s4 = addScaled(stockVals, k3, dt);
        auto k4 = deriv(s4, t + dt);
        for (auto& s : stocks)
          stockVals[s.id] = clampStock(s, stockVals[s.id] + (dt / 6) * (k1[s.id] + 2 * k2[s.id] + 2 * k3[s.id] + k4[s.id]));
      }
      t = round6(start + (step + 1) * dt);
    }

    // assemble JSON output
    json::Value out = json::Value::makeObject();
    out.set("name", modelName());
    json::Value tv = json::Value::makeArray();
    for (double x : tSeries) tv.push(json::Value(x));
    out.set("t", tv);
    json::Value sv = json::Value::makeObject();
    for (auto& kv : series) {
      json::Value arr = json::Value::makeArray();
      for (double x : kv.second) arr.push(json::Value(x));
      sv.set(kv.first, arr);
    }
    out.set("series", sv);
    out.set("engine", json::Value(std::string("cpp")));
    json::Value sids = json::Value::makeArray();
    for (auto& s : stocks) sids.push(json::Value(s.id));
    out.set("stockIds", sids);
    json::Value fids = json::Value::makeArray(), aids = json::Value::makeArray();
    for (auto& c : computed) { if (c.isFlow) fids.push(json::Value(c.id)); else aids.push(json::Value(c.id)); }
    out.set("flowIds", fids);
    out.set("auxIds", aids);
    json::Value pv = json::Value::makeObject();
    for (auto& kv : params) pv.set(kv.first, json::Value(kv.second));
    out.set("params", pv);
    return out;
  }

private:
  double start = 0, stop = 100, dt = 1;
  std::string method = "rk4", units;
  std::unordered_map<std::string, double> params;
  std::unordered_map<std::string, Lookup> lookups;
  std::vector<Computed> computed;
  std::unordered_map<std::string, size_t> computedIndex;
  std::vector<Stock> stocks;
  std::unordered_set<std::string> stockIndex;
  std::vector<std::string> order; // topo order of computed ids

  std::string modelName() const { return "model"; }

  // init can be a number or a string expression
  static std::string jsonToExpr(const json::Value& v) {
    if (v.isNumber()) { std::string s; json::numToStr(v.num, s); return s; }
    return v.asString("0");
  }

  std::unordered_map<std::string, double> evalComputed(
      const std::unordered_map<std::string, double>& stockVals, double t) {
    std::unordered_map<std::string, double> cache;
    expr::Scope sc;
    sc.time = t; sc.dt = dt;
    sc.get = [&](const std::string& name) -> double {
      auto pit = params.find(name); if (pit != params.end()) return pit->second;
      auto sit = stockVals.find(name); if (sit != stockVals.end()) return sit->second;
      auto cit = cache.find(name); if (cit != cache.end()) return cit->second;
      auto idx = computedIndex.find(name);
      if (idx != computedIndex.end()) { double v = computed[idx->second].c.eval(sc); cache[name] = v; return v; }
      return std::nan("");
    };
    sc.call = [&](const std::string& name, const std::vector<double>& a) -> double {
      auto it = lookups.find(name); if (it != lookups.end()) return interp(it->second, a[0]); return std::nan("");
    };
    for (const auto& id : order)
      if (cache.find(id) == cache.end()) cache[id] = computed[computedIndex[id]].c.eval(sc);
    return cache;
  }

  std::unordered_map<std::string, double> deriv(
      const std::unordered_map<std::string, double>& stockVals, double t) {
    auto cache = evalComputed(stockVals, t);
    std::unordered_map<std::string, double> d;
    for (auto& s : stocks) {
      double net = 0;
      for (auto& f : s.inflows) net += cache.count(f) ? cache[f] : 0;
      for (auto& f : s.outflows) net -= cache.count(f) ? cache[f] : 0;
      d[s.id] = net;
    }
    return d;
  }

  std::unordered_map<std::string, double> addScaled(
      const std::unordered_map<std::string, double>& base,
      const std::unordered_map<std::string, double>& d, double h) {
    std::unordered_map<std::string, double> out;
    for (auto& kv : base) { double dv = d.count(kv.first) ? d.at(kv.first) : 0; out[kv.first] = kv.second + h * dv; }
    return out;
  }

  void topoSort() {
    std::unordered_map<std::string, int> state; // 0 unvisited 1 visiting 2 done
    for (auto& c : computed) state[c.id] = 0;
    std::function<void(const std::string&, std::vector<std::string>&)> visit =
      [&](const std::string& id, std::vector<std::string>& stack) {
        int st = state[id];
        if (st == 2) return;
        if (st == 1) {
          std::string path; for (auto& s : stack) path += s + " -> "; path += id;
          throw std::runtime_error("Algebraic loop among auxiliaries: " + path);
        }
        state[id] = 1;
        const auto& c = computed[computedIndex[id]];
        for (const auto& dep : c.c.deps) {
          if (stockIndex.count(dep) || params.count(dep)) continue;
          if (dep == "TIME" || dep == "time" || dep == "DT" || dep == "dt") continue;
          if (lookups.count(dep)) continue;
          if (computedIndex.count(dep)) { stack.push_back(id); visit(dep, stack); stack.pop_back(); }
        }
        state[id] = 2;
        order.push_back(id);
      };
    for (auto& c : computed) { std::vector<std::string> stack; visit(c.id, stack); }
  }
};

} // namespace sd
