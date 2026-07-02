// expr.hpp — C++ port of engine/js/expr.mjs. Same grammar, same builtins, same
// numeric semantics, so the C++ engine and the JS fallback agree bit-for-bit
// (up to floating point). Booleans are 1.0 / 0.0.
#pragma once
#include <string>
#include <vector>
#include <memory>
#include <functional>
#include <cmath>
#include <stdexcept>
#include <set>
#include <algorithm>

namespace expr {

struct Scope {
  double time = 0.0;
  double dt = 1.0;
  // return NaN if name is unknown
  std::function<double(const std::string&)> get;
  // return NaN if function is unknown (used for model lookup tables)
  std::function<double(const std::string&, const std::vector<double>&)> call;
};

// ---- Tokenizer ----
struct Token { enum K { Num, Id, Op, Eof } k; double num; std::string s; };

inline bool isAlpha(char c) { return (c>='a'&&c<='z')||(c>='A'&&c<='Z')||c=='_'; }
inline bool isDigit(char c) { return c>='0'&&c<='9'; }
inline bool isAlnum(char c) { return isAlpha(c)||isDigit(c); }

inline std::vector<Token> tokenize(const std::string& src) {
  std::vector<Token> t;
  size_t i = 0, n = src.size();
  while (i < n) {
    char c = src[i];
    if (c==' '||c=='\t'||c=='\n'||c=='\r') { i++; continue; }
    if (isDigit(c) || (c=='.' && i+1<n && isDigit(src[i+1]))) {
      size_t j = i+1;
      while (j<n && (isDigit(src[j])||src[j]=='.')) j++;
      if (j<n && (src[j]=='e'||src[j]=='E')) { j++; if (j<n&&(src[j]=='+'||src[j]=='-')) j++; while (j<n&&isDigit(src[j])) j++; }
      Token tok; tok.k=Token::Num; tok.num=std::stod(src.substr(i,j-i)); t.push_back(tok); i=j; continue;
    }
    if (isAlpha(c)) {
      size_t j=i+1; while (j<n && isAlnum(src[j])) j++;
      Token tok; tok.k=Token::Id; tok.s=src.substr(i,j-i); t.push_back(tok); i=j; continue;
    }
    std::string two = src.substr(i, 2);
    if (two=="<="||two==">="||two=="=="||two=="!="||two=="&&"||two=="||") {
      Token tok; tok.k=Token::Op; tok.s=two; t.push_back(tok); i+=2; continue;
    }
    if (std::string("+-*/%^()<>!,").find(c)!=std::string::npos) {
      Token tok; tok.k=Token::Op; tok.s=std::string(1,c); t.push_back(tok); i++; continue;
    }
    throw std::runtime_error(std::string("Unexpected character '")+c+"' in: "+src);
  }
  Token e; e.k=Token::Eof; t.push_back(e);
  return t;
}

// ---- AST ----
struct Node {
  enum K { Num, Var, Call, Unary, Bin } k;
  double num = 0;
  std::string name;          // var name, func name, or operator
  std::vector<std::shared_ptr<Node>> args; // call args
  std::shared_ptr<Node> a, b;
};
using NodePtr = std::shared_ptr<Node>;

class Parser {
public:
  explicit Parser(const std::string& src) : src_(src), toks_(tokenize(src)), p_(0) {}
  NodePtr parse() {
    NodePtr e = parseExpr();
    if (toks_[p_].k != Token::Eof) throw std::runtime_error("Trailing tokens in: " + src_);
    return e;
  }
private:
  std::string src_; std::vector<Token> toks_; size_t p_;
  const Token& peek() { return toks_[p_]; }
  const Token& next() { return toks_[p_++]; }
  bool isOp(const std::string& v) { return peek().k==Token::Op && peek().s==v; }
  void expect(const std::string& v) { if (!isOp(v)) throw std::runtime_error("Expected '"+v+"' in: "+src_); p_++; }

  NodePtr num(double v){auto n=std::make_shared<Node>();n->k=Node::Num;n->num=v;return n;}
  NodePtr bin(const std::string&op,NodePtr a,NodePtr b){auto n=std::make_shared<Node>();n->k=Node::Bin;n->name=op;n->a=a;n->b=b;return n;}
  NodePtr unary(const std::string&op,NodePtr a){auto n=std::make_shared<Node>();n->k=Node::Unary;n->name=op;n->a=a;return n;}

  NodePtr parseExpr(){return parseOr();}
  NodePtr parseOr(){auto a=parseAnd();while(isOp("||")){next();a=bin("||",a,parseAnd());}return a;}
  NodePtr parseAnd(){auto a=parseCmp();while(isOp("&&")){next();a=bin("&&",a,parseCmp());}return a;}
  NodePtr parseCmp(){auto a=parseAdd();while(isOp("<")||isOp(">")||isOp("<=")||isOp(">=")||isOp("==")||isOp("!=")){std::string op=next().s;a=bin(op,a,parseAdd());}return a;}
  NodePtr parseAdd(){auto a=parseMul();while(isOp("+")||isOp("-")){std::string op=next().s;a=bin(op,a,parseMul());}return a;}
  NodePtr parseMul(){auto a=parseUnary();while(isOp("*")||isOp("/")||isOp("%")){std::string op=next().s;a=bin(op,a,parseUnary());}return a;}
  NodePtr parseUnary(){if(isOp("-")||isOp("+")||isOp("!")){std::string op=next().s;return unary(op,parseUnary());}return parsePower();}
  NodePtr parsePower(){auto a=parsePrimary();if(isOp("^")){next();return bin("^",a,parseUnary());}return a;}
  NodePtr parsePrimary(){
    const Token& tk=peek();
    if(tk.k==Token::Num){next();return num(tk.num);}
    if(tk.k==Token::Op && tk.s=="("){next();auto e=parseExpr();expect(")");return e;}
    if(tk.k==Token::Id){
      std::string name=next().s;
      if(isOp("(")){
        next();
        auto node=std::make_shared<Node>(); node->k=Node::Call; node->name=name;
        if(!isOp(")")){
          node->args.push_back(parseExpr());
          while(isOp(",")){next();node->args.push_back(parseExpr());}
        }
        expect(")");
        return node;
      }
      auto node=std::make_shared<Node>(); node->k=Node::Var; node->name=name; return node;
    }
    throw std::runtime_error("Unexpected token in: "+src_);
  }
};

inline std::string lower(std::string s){std::transform(s.begin(),s.end(),s.begin(),[](unsigned char c){return std::tolower(c);});return s;}

inline double evaluate(const NodePtr& n, const Scope& sc) {
  switch (n->k) {
    case Node::Num: return n->num;
    case Node::Var: {
      if (n->name=="TIME"||n->name=="time") return sc.time;
      if (n->name=="DT"||n->name=="dt") return sc.dt;
      double v = sc.get ? sc.get(n->name) : std::nan("");
      if (std::isnan(v)) throw std::runtime_error("Unknown or undefined variable '"+n->name+"'");
      return v;
    }
    case Node::Unary: {
      double x=evaluate(n->a,sc);
      if(n->name=="-")return -x; if(n->name=="+")return x; if(n->name=="!")return x==0?1:0;
      throw std::runtime_error("bad unary");
    }
    case Node::Bin: {
      const std::string& op=n->name;
      if(op=="&&")return (evaluate(n->a,sc)!=0 && evaluate(n->b,sc)!=0)?1:0;
      if(op=="||")return (evaluate(n->a,sc)!=0 || evaluate(n->b,sc)!=0)?1:0;
      double a=evaluate(n->a,sc), b=evaluate(n->b,sc);
      if(op=="+")return a+b; if(op=="-")return a-b; if(op=="*")return a*b; if(op=="/")return a/b;
      if(op=="%")return std::fmod(a,b); if(op=="^")return std::pow(a,b);
      if(op=="<")return a<b?1:0; if(op==">")return a>b?1:0; if(op=="<=")return a<=b?1:0;
      if(op==">=")return a>=b?1:0; if(op=="==")return a==b?1:0; if(op=="!=")return a!=b?1:0;
      throw std::runtime_error("bad binary op "+op);
    }
    case Node::Call: {
      std::string name=lower(n->name);
      std::vector<double> a; a.reserve(n->args.size());
      for(auto& x:n->args) a.push_back(evaluate(x,sc));
      if(name=="max"){double m=a[0];for(size_t k=1;k<a.size();++k)m=std::max(m,a[k]);return m;}
      if(name=="min"){double m=a[0];for(size_t k=1;k<a.size();++k)m=std::min(m,a[k]);return m;}
      if(name=="abs")return std::fabs(a[0]);
      if(name=="exp")return std::exp(a[0]);
      if(name=="ln")return std::log(a[0]);
      if(name=="log10")return std::log10(a[0]);
      if(name=="sqrt")return std::sqrt(std::max(0.0,a[0]));
      if(name=="sin")return std::sin(a[0]);
      if(name=="cos")return std::cos(a[0]);
      if(name=="tan")return std::tan(a[0]);
      if(name=="pow")return std::pow(a[0],a[1]);
      if(name=="floor")return std::floor(a[0]);
      if(name=="ceil")return std::ceil(a[0]);
      if(name=="round")return std::round(a[0]);
      if(name=="sign")return (a[0]>0)-(a[0]<0);
      if(name=="logistic")return 1.0/(1.0+std::exp(-a[0]));
      if(name=="clamp")return std::min(std::max(a[0],a[1]),a[2]);
      if(name=="if_then_else")return a[0]!=0?a[1]:a[2];
      if(name=="step")return sc.time>=a[1]?a[0]:0;
      if(name=="ramp"){double t=sc.time,start=a[1],end=a.size()>2?a[2]:INFINITY;if(t<=start)return 0;double tt=std::min(t,end);return a[0]*(tt-start);}
      if(name=="pulse")return (sc.time>=a[0] && sc.time<a[0]+a[1])?1:0;
      if(name=="time")return sc.time;
      double r = sc.call ? sc.call(n->name, a) : std::nan("");
      if(std::isnan(r)) throw std::runtime_error("Unknown function '"+n->name+"'");
      return r;
    }
  }
  throw std::runtime_error("bad node");
}

inline void collectVars(const NodePtr& n, std::set<std::string>& out) {
  switch(n->k){
    case Node::Var: out.insert(n->name); break;
    case Node::Unary: collectVars(n->a,out); break;
    case Node::Bin: collectVars(n->a,out); collectVars(n->b,out); break;
    case Node::Call: for(auto&a:n->args) collectVars(a,out); break;
    default: break;
  }
}

struct Compiled {
  std::string src;
  NodePtr ast;
  std::set<std::string> deps;
  double eval(const Scope& sc) const { return evaluate(ast, sc); }
};

inline Compiled compile(const std::string& src) {
  Compiled c; c.src=src; c.ast=Parser(src).parse(); collectVars(c.ast,c.deps); return c;
}

} // namespace expr
