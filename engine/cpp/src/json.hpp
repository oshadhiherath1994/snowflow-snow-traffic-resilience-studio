// json.hpp — a small, self-contained JSON parser/serializer (no third-party deps).
// Supports objects, arrays, strings (with common escapes), numbers, bool, null.
// Sufficient for exchanging SD model definitions and simulation results with Node.
#pragma once
#include <string>
#include <vector>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <cmath>
#include <cstdint>

namespace json {

enum class Type { Null, Bool, Number, String, Array, Object };

struct Value;
using Array = std::vector<Value>;
// Preserve insertion order for stable, readable output.
using Object = std::vector<std::pair<std::string, Value>>;

struct Value {
  Type type = Type::Null;
  bool b = false;
  double num = 0.0;
  std::string str;
  std::shared_ptr<Array> arr;
  std::shared_ptr<Object> obj;

  Value() = default;
  Value(bool v) : type(Type::Bool), b(v) {}
  Value(double v) : type(Type::Number), num(v) {}
  Value(int v) : type(Type::Number), num(v) {}
  Value(const char* v) : type(Type::String), str(v) {}
  Value(const std::string& v) : type(Type::String), str(v) {}

  static Value makeArray() { Value v; v.type = Type::Array; v.arr = std::make_shared<Array>(); return v; }
  static Value makeObject() { Value v; v.type = Type::Object; v.obj = std::make_shared<Object>(); return v; }

  bool isObject() const { return type == Type::Object; }
  bool isArray() const { return type == Type::Array; }
  bool isNumber() const { return type == Type::Number; }
  bool isString() const { return type == Type::String; }
  bool isNull() const { return type == Type::Null; }

  // Object access (returns nullptr if missing).
  const Value* find(const std::string& key) const {
    if (type != Type::Object || !obj) return nullptr;
    for (auto& kv : *obj) if (kv.first == key) return &kv.second;
    return nullptr;
  }
  const Value& at(const std::string& key) const {
    const Value* v = find(key);
    if (!v) throw std::runtime_error("JSON key not found: " + key);
    return *v;
  }
  void set(const std::string& key, Value v) {
    if (type != Type::Object) { type = Type::Object; obj = std::make_shared<Object>(); }
    for (auto& kv : *obj) if (kv.first == key) { kv.second = std::move(v); return; }
    obj->emplace_back(key, std::move(v));
  }
  void push(Value v) {
    if (type != Type::Array) { type = Type::Array; arr = std::make_shared<Array>(); }
    arr->push_back(std::move(v));
  }

  double asNumber(double dflt = 0.0) const { return type == Type::Number ? num : dflt; }
  std::string asString(const std::string& dflt = "") const { return type == Type::String ? str : dflt; }
  bool asBool(bool dflt = false) const { return type == Type::Bool ? b : dflt; }
};

// ---- Parser ----
class Parser {
public:
  explicit Parser(const std::string& s) : src(s), i(0), n(s.size()) {}
  Value parse() {
    skipWs();
    Value v = parseValue();
    skipWs();
    return v;
  }
private:
  const std::string& src; size_t i, n;

  [[noreturn]] void err(const std::string& m) {
    throw std::runtime_error("JSON parse error at " + std::to_string(i) + ": " + m);
  }
  void skipWs() { while (i < n) { char c = src[i]; if (c==' '||c=='\t'||c=='\n'||c=='\r') i++; else break; } }
  char peek() { return i < n ? src[i] : '\0'; }

  Value parseValue() {
    skipWs();
    char c = peek();
    if (c == '{') return parseObject();
    if (c == '[') return parseArray();
    if (c == '"') { Value v; v.type = Type::String; v.str = parseString(); return v; }
    if (c == 't' || c == 'f') return parseBool();
    if (c == 'n') { expectLit("null"); return Value(); }
    if (c == '-' || (c >= '0' && c <= '9')) return parseNumber();
    err("unexpected character");
  }
  void expectLit(const char* lit) {
    for (const char* p = lit; *p; ++p) { if (i >= n || src[i] != *p) err("invalid literal"); i++; }
  }
  Value parseBool() {
    if (peek() == 't') { expectLit("true"); return Value(true); }
    expectLit("false"); return Value(false);
  }
  Value parseNumber() {
    size_t start = i;
    if (peek() == '-') i++;
    while (i < n && src[i] >= '0' && src[i] <= '9') i++;
    if (peek() == '.') { i++; while (i < n && src[i] >= '0' && src[i] <= '9') i++; }
    if (peek() == 'e' || peek() == 'E') { i++; if (peek()=='+'||peek()=='-') i++; while (i<n && src[i]>='0'&&src[i]<='9') i++; }
    Value v; v.type = Type::Number; v.num = std::stod(src.substr(start, i - start));
    return v;
  }
  std::string parseString() {
    if (peek() != '"') err("expected string");
    i++;
    std::string out;
    while (i < n) {
      char c = src[i++];
      if (c == '"') return out;
      if (c == '\\') {
        if (i >= n) err("bad escape");
        char e = src[i++];
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'n': out += '\n'; break;
          case 't': out += '\t'; break;
          case 'r': out += '\r'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'u': {
            if (i + 4 > n) err("bad unicode");
            unsigned code = std::stoul(src.substr(i, 4), nullptr, 16); i += 4;
            // minimal UTF-8 encoding (BMP only)
            if (code < 0x80) out += (char)code;
            else if (code < 0x800) { out += (char)(0xC0 | (code >> 6)); out += (char)(0x80 | (code & 0x3F)); }
            else { out += (char)(0xE0 | (code >> 12)); out += (char)(0x80 | ((code >> 6) & 0x3F)); out += (char)(0x80 | (code & 0x3F)); }
            break;
          }
          default: err("unknown escape");
        }
      } else out += c;
    }
    err("unterminated string");
  }
  Value parseArray() {
    Value v = Value::makeArray();
    i++; skipWs();
    if (peek() == ']') { i++; return v; }
    while (true) {
      v.arr->push_back(parseValue());
      skipWs();
      char c = peek();
      if (c == ',') { i++; skipWs(); continue; }
      if (c == ']') { i++; break; }
      err("expected , or ]");
    }
    return v;
  }
  Value parseObject() {
    Value v = Value::makeObject();
    i++; skipWs();
    if (peek() == '}') { i++; return v; }
    while (true) {
      skipWs();
      std::string key = parseString();
      skipWs();
      if (peek() != ':') err("expected :");
      i++;
      v.obj->emplace_back(key, parseValue());
      skipWs();
      char c = peek();
      if (c == ',') { i++; continue; }
      if (c == '}') { i++; break; }
      err("expected , or }");
    }
    return v;
  }
};

inline Value parse(const std::string& s) { return Parser(s).parse(); }

// ---- Serializer ----
inline void escape(const std::string& s, std::string& out) {
  out += '"';
  for (char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\t': out += "\\t"; break;
      case '\r': out += "\\r"; break;
      default: out += c;
    }
  }
  out += '"';
}

inline void numToStr(double d, std::string& out) {
  if (std::isnan(d)) { out += "null"; return; }
  if (std::isinf(d)) { out += (d > 0 ? "1e999" : "-1e999"); return; }
  if (d == (long long)d && std::fabs(d) < 1e15) {
    out += std::to_string((long long)d);
  } else {
    std::ostringstream ss;
    ss.precision(10);
    ss << d;
    out += ss.str();
  }
}

inline void serialize(const Value& v, std::string& out) {
  switch (v.type) {
    case Type::Null: out += "null"; break;
    case Type::Bool: out += v.b ? "true" : "false"; break;
    case Type::Number: numToStr(v.num, out); break;
    case Type::String: escape(v.str, out); break;
    case Type::Array: {
      out += '[';
      if (v.arr) for (size_t k = 0; k < v.arr->size(); ++k) { if (k) out += ','; serialize((*v.arr)[k], out); }
      out += ']';
      break;
    }
    case Type::Object: {
      out += '{';
      if (v.obj) for (size_t k = 0; k < v.obj->size(); ++k) { if (k) out += ','; escape((*v.obj)[k].first, out); out += ':'; serialize((*v.obj)[k].second, out); }
      out += '}';
      break;
    }
  }
}

inline std::string dump(const Value& v) { std::string s; serialize(v, s); return s; }

} // namespace json
