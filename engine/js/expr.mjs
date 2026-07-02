// expr.mjs — a tiny, deterministic expression language for System Dynamics equations.
//
// Grammar (low -> high precedence):
//   expr   := or
//   or     := and ( "||" and )*
//   and    := cmp ( "&&" cmp )*
//   cmp    := add ( ("<"|">"|"<="|">="|"=="|"!=") add )*
//   add    := mul ( ("+"|"-") mul )*
//   mul    := unary ( ("*"|"/"|"%") unary )*
//   unary  := ("-"|"+"|"!") unary | power
//   power  := primary ( "^" unary )?            // right associative
//   primary:= number | ident | ident "(" args ")" | "(" expr ")"
//
// Booleans are represented as 1.0 (true) / 0.0 (false).
// Identifiers resolve through scope.get(name); function calls through scope.call(name, args).
// This file is intentionally dependency-free and mirrors engine/cpp/src/expr.hpp 1:1.

const isDigit = (c) => c >= "0" && c <= "9";
const isAlpha = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isAlnum = (c) => isAlpha(c) || isDigit(c);

function tokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
    if (isDigit(c) || (c === "." && isDigit(src[i + 1]))) {
      let j = i + 1;
      while (j < n && (isDigit(src[j]) || src[j] === ".")) j++;
      if (j < n && (src[j] === "e" || src[j] === "E")) {
        j++;
        if (j < n && (src[j] === "+" || src[j] === "-")) j++;
        while (j < n && isDigit(src[j])) j++;
      }
      toks.push({ t: "num", v: parseFloat(src.slice(i, j)) });
      i = j;
      continue;
    }
    if (isAlpha(c)) {
      let j = i + 1;
      while (j < n && isAlnum(src[j])) j++;
      toks.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    // multi-char operators
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "==", "!=", "&&", "||"].includes(two)) { toks.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/%^()<>!,".includes(c)) { toks.push({ t: "op", v: c }); i++; continue; }
    throw new Error(`Unexpected character '${c}' at ${i} in: ${src}`);
  }
  toks.push({ t: "eof", v: "" });
  return toks;
}

// ---- Parser -> AST ----
// AST node shapes:
//   { k:"num", v }
//   { k:"var", name }
//   { k:"call", name, args:[...] }
//   { k:"unary", op, a }
//   { k:"bin", op, a, b }
function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (v) => {
    const tk = next();
    if (tk.v !== v) throw new Error(`Expected '${v}' but got '${tk.v}' in: ${src}`);
  };

  function parseExpr() { return parseOr(); }
  function parseOr() {
    let a = parseAnd();
    while (peek().t === "op" && peek().v === "||") { next(); a = { k: "bin", op: "||", a, b: parseAnd() }; }
    return a;
  }
  function parseAnd() {
    let a = parseCmp();
    while (peek().t === "op" && peek().v === "&&") { next(); a = { k: "bin", op: "&&", a, b: parseCmp() }; }
    return a;
  }
  function parseCmp() {
    let a = parseAdd();
    while (peek().t === "op" && ["<", ">", "<=", ">=", "==", "!="].includes(peek().v)) {
      const op = next().v; a = { k: "bin", op, a, b: parseAdd() };
    }
    return a;
  }
  function parseAdd() {
    let a = parseMul();
    while (peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = next().v; a = { k: "bin", op, a, b: parseMul() };
    }
    return a;
  }
  function parseMul() {
    let a = parseUnary();
    while (peek().t === "op" && (peek().v === "*" || peek().v === "/" || peek().v === "%")) {
      const op = next().v; a = { k: "bin", op, a, b: parseUnary() };
    }
    return a;
  }
  function parseUnary() {
    if (peek().t === "op" && (peek().v === "-" || peek().v === "+" || peek().v === "!")) {
      const op = next().v; return { k: "unary", op, a: parseUnary() };
    }
    return parsePower();
  }
  function parsePower() {
    const a = parsePrimary();
    if (peek().t === "op" && peek().v === "^") { next(); return { k: "bin", op: "^", a, b: parseUnary() }; }
    return a;
  }
  function parsePrimary() {
    const tk = peek();
    if (tk.t === "num") { next(); return { k: "num", v: tk.v }; }
    if (tk.t === "op" && tk.v === "(") { next(); const e = parseExpr(); expect(")"); return e; }
    if (tk.t === "id") {
      next();
      if (peek().t === "op" && peek().v === "(") {
        next();
        const args = [];
        if (!(peek().t === "op" && peek().v === ")")) {
          args.push(parseExpr());
          while (peek().t === "op" && peek().v === ",") { next(); args.push(parseExpr()); }
        }
        expect(")");
        return { k: "call", name: tk.v, args };
      }
      return { k: "var", name: tk.v };
    }
    throw new Error(`Unexpected token '${tk.v}' in: ${src}`);
  }

  const ast = parseExpr();
  if (peek().t !== "eof") throw new Error(`Trailing tokens after expression: ${src}`);
  return ast;
}

// ---- Built-in functions (must match the C++ engine exactly) ----
const BUILTINS = {
  max: (a) => Math.max(...a),
  min: (a) => Math.min(...a),
  abs: (a) => Math.abs(a[0]),
  exp: (a) => Math.exp(a[0]),
  ln: (a) => Math.log(a[0]),
  log10: (a) => Math.log10(a[0]),
  sqrt: (a) => Math.sqrt(Math.max(0, a[0])),
  sin: (a) => Math.sin(a[0]),
  cos: (a) => Math.cos(a[0]),
  tan: (a) => Math.tan(a[0]),
  pow: (a) => Math.pow(a[0], a[1]),
  floor: (a) => Math.floor(a[0]),
  ceil: (a) => Math.ceil(a[0]),
  round: (a) => Math.round(a[0]),
  sign: (a) => Math.sign(a[0]),
  // logistic / saturating helpers commonly used in SD models
  logistic: (a) => 1 / (1 + Math.exp(-a[0])),
  // clamp(x, lo, hi)
  clamp: (a) => Math.min(Math.max(a[0], a[1]), a[2]),
  // if_then_else(cond, a, b)
  if_then_else: (a) => (a[0] !== 0 ? a[1] : a[2]),
  // step(height, start_time) — needs TIME from scope, handled specially below
  // pulse / ramp similar — handled in evaluate() where TIME is available
};

// Evaluate an AST against a scope.
// scope = { get(name)->number, call(name, argsArray)->number|undefined, time?:number, dt?:number }
function evaluate(ast, scope) {
  switch (ast.k) {
    case "num": return ast.v;
    case "var": {
      const v = scope.get(ast.name);
      if (v === undefined || v === null || Number.isNaN(v)) {
        throw new Error(`Unknown or undefined variable '${ast.name}'`);
      }
      return v;
    }
    case "unary": {
      const x = evaluate(ast.a, scope);
      if (ast.op === "-") return -x;
      if (ast.op === "+") return x;
      if (ast.op === "!") return x === 0 ? 1 : 0;
      throw new Error(`Bad unary op ${ast.op}`);
    }
    case "bin": {
      // short-circuit logicals
      if (ast.op === "&&") return evaluate(ast.a, scope) !== 0 && evaluate(ast.b, scope) !== 0 ? 1 : 0;
      if (ast.op === "||") return evaluate(ast.a, scope) !== 0 || evaluate(ast.b, scope) !== 0 ? 1 : 0;
      const a = evaluate(ast.a, scope);
      const b = evaluate(ast.b, scope);
      switch (ast.op) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/": return a / b;
        case "%": return a % b;
        case "^": return Math.pow(a, b);
        case "<": return a < b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        case "==": return a === b ? 1 : 0;
        case "!=": return a !== b ? 1 : 0;
        default: throw new Error(`Bad binary op ${ast.op}`);
      }
    }
    case "call": {
      const name = ast.name.toLowerCase();
      const args = ast.args.map((x) => evaluate(x, scope));
      // time-aware builtins
      if (name === "step") { return (scope.time ?? 0) >= args[1] ? args[0] : 0; }
      if (name === "ramp") {
        // ramp(slope, start, end)
        const t = scope.time ?? 0;
        const start = args[1], end = args.length > 2 ? args[2] : Infinity;
        if (t <= start) return 0;
        const tt = Math.min(t, end);
        return args[0] * (tt - start);
      }
      if (name === "pulse") {
        // pulse(start, duration)
        const t = scope.time ?? 0;
        return t >= args[0] && t < args[0] + args[1] ? 1 : 0;
      }
      if (name === "time") return scope.time ?? 0;
      if (BUILTINS[name]) return BUILTINS[name](args);
      // model-provided functions (e.g. lookup tables)
      const r = scope.call ? scope.call(ast.name, args) : undefined;
      if (r === undefined) throw new Error(`Unknown function '${ast.name}'`);
      return r;
    }
    default: throw new Error(`Bad AST node ${ast.k}`);
  }
}

// Collect variable names referenced by an AST (for dependency ordering).
function collectVars(ast, out = new Set()) {
  switch (ast.k) {
    case "var": out.add(ast.name); break;
    case "unary": collectVars(ast.a, out); break;
    case "bin": collectVars(ast.a, out); collectVars(ast.b, out); break;
    case "call": ast.args.forEach((a) => collectVars(a, out)); break;
    default: break;
  }
  return out;
}

// Compile a string to a reusable evaluator with cached AST and dependency set.
function compile(src) {
  const ast = parse(src);
  const deps = collectVars(ast);
  return {
    src,
    ast,
    deps,
    eval: (scope) => evaluate(ast, scope),
  };
}

// Linear-interpolation lookup table, used for graphical functions.
function makeLookup(xs, ys) {
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
    return ys[lo] + t * (ys[hi] - ys[lo]);
  };
}

export { tokenize, parse, evaluate, compile, collectVars, makeLookup, BUILTINS };
