# -*- coding: utf-8 -*-
"""Generate the complete model-specification supplement (LaTeX -> PDF) listing every
stock, flow, auxiliary, lookup, and parameter with its equation, units, and source,
directly from the released machine-readable specification (v3 model JSON)."""
import json, re, os

import os
REPO_MODEL = os.path.join(os.path.dirname(__file__), "..", "model", "snow-traffic-model.json")
OUT_DIR = os.path.dirname(__file__)
m = json.load(open(REPO_MODEL, encoding="utf8"))

def esc(s):
    if s is None: return ""
    s = str(s)
    s = s.replace("\\", r"\textbackslash{}")
    for a, b in [("&", r"\&"), ("%", r"\%"), ("_", r"\_"), ("#", r"\#"), ("$", r"\$"),
                 ("{", r"\{"), ("}", r"\}"), ("~", r"\textasciitilde{}"), ("^", r"\textasciicircum{}")]:
        s = s.replace(a, b)
    return s

def eqfmt(s):
    """Render a model expression as a monospace, line-breakable string."""
    s = esc(s)
    # allow line breaks after operators and commas for long expressions
    for op in ["+", "*", ",", "(", ")"]:
        s = s.replace(op, op + r"\allowbreak{}")
    return r"\texttt{\small " + s + "}"

def idfmt(s):
    """Render an identifier in monospace, breakable at underscores."""
    return r"\texttt{\small " + esc(s).replace(r"\_", r"\_\allowbreak{}") + "}"

L = []
L.append(r"\documentclass[10pt]{article}")
L.append(r"\usepackage[margin=1.9cm]{geometry}")
L.append(r"\usepackage{longtable}")
L.append(r"\usepackage{array}")
L.append(r"\usepackage{booktabs}")
L.append(r"\usepackage[T1]{fontenc}")
L.append(r"\usepackage{lmodern}")
L.append(r"\usepackage{xcolor}")
L.append(r"\usepackage{hyperref}")
L.append(r"\hypersetup{colorlinks=true,urlcolor=blue}")
L.append(r"\renewcommand{\arraystretch}{1.25}")
L.append(r"\setlength{\LTpre}{4pt}\setlength{\LTpost}{10pt}")
L.append(r"\begin{document}")
L.append(r"\begin{center}{\LARGE\textbf{SnowFlow --- Complete Model Specification}}\\[4pt]")
L.append(r"{\large Supplementary Material to ``SnowFlow: A Cross-Verified System Dynamics Studio for Winter-Road Resilience Policy''}\\[6pt]")
L.append(r"\end{center}")
L.append(r"\noindent This supplement lists \emph{every} element of the SnowFlow model---all " +
         str(len(m.get("stocks", []))) + r" stocks, " + str(len(m.get("flows", []))) + r" flows, " +
         str(len(m.get("auxiliaries", []))) + r" auxiliaries, " + str(len(m.get("lookups", {}))) +
         r" lookup tables, and " + str(len(m.get("params", []))) +
         r" parameters---exactly as encoded in the released machine-readable specification " +
         r"(\texttt{model/snow-traffic-model.json}, release v3.0). It is generated directly from that file, so the equations below are byte-for-byte what the three engines execute. " +
         r"The economic ledger is denominated in 2024~USD. Notation: \texttt{clamp(z)} $=\min(\max(z,0),1)$; " +
         r"\texttt{clamp(z,a,b)} clips to $[a,b]$; \texttt{if\_then\_else(c,a,b)} returns \texttt{a} if \texttt{c} else \texttt{b}; " +
         r"\texttt{logistic(z)}$=1/(1+e^{-z})$; a lookup name applied to an argument interpolates its table.\\[6pt]")

tm = m.get("time", {})
L.append(r"\noindent\textbf{Integration.} start $=" + str(tm.get("start")) + r"$, stop $=" + str(tm.get("stop")) +
         r"$ days, $\Delta t=" + str(tm.get("dt")) + r"$ day, default method \texttt{" + esc(tm.get("method")) +
         r"}; stocks clamped to declared bounds each step; optional first-order positivity limiter available.\\[8pt]")

# ---- Parameters ----
L.append(r"\section*{1.\quad Parameters}")
L.append(r"\begin{longtable}{p{4.2cm}p{1.5cm}p{1.9cm}p{1.3cm}p{4.5cm}}")
L.append(r"\toprule \textbf{ID} & \textbf{Value} & \textbf{Unit} & \textbf{Range} & \textbf{Description} \\ \midrule \endhead")
for p in m["params"]:
    rng = f"{p.get('min','')}--{p.get('max','')}" if p.get('min') is not None else ""
    L.append(" & ".join([idfmt(p["id"]), esc(p.get("value")), esc(p.get("unit")).replace("/", "/"+r"\allowbreak{}"),
                         esc(rng), esc(p.get("description", ""))]) + r" \\")
L.append(r"\bottomrule \end{longtable}")

# ---- Lookups ----
L.append(r"\section*{2.\quad Lookup tables}")
L.append(r"\begin{longtable}{p{3.0cm}p{13.5cm}}")
L.append(r"\toprule \textbf{Name} & \textbf{$(x \to y)$ points and source} \\ \midrule \endhead")
for name, tbl in m.get("lookups", {}).items():
    pts = ", ".join(f"({x}, {y})" for x, y in zip(tbl["x"], tbl["y"]))
    L.append(r"\texttt{\small " + esc(name) + "} & " + esc(pts) + r"\newline \textit{" + esc(tbl.get("comment", "")) + r"} \\")
L.append(r"\bottomrule \end{longtable}")

# ---- Stocks ----
L.append(r"\section*{3.\quad Stocks (state variables)}")
L.append(r"\begin{longtable}{p{3.2cm}p{1.3cm}p{1.2cm}p{3.4cm}p{6.0cm}}")
L.append(r"\toprule \textbf{ID} & \textbf{Unit} & \textbf{Init} & \textbf{Inflows / Outflows} & \textbf{Description} \\ \midrule \endhead")
for s in m["stocks"]:
    io = r"\textbf{+} " + esc(", ".join(s.get("inflows", []) or ["--"])) + r"\newline \textbf{--} " + esc(", ".join(s.get("outflows", []) or ["--"]))
    L.append(" & ".join([idfmt(s["id"]), esc(s.get("unit")), esc(s.get("init")), io, esc(s.get("description", ""))]) + r" \\")
L.append(r"\bottomrule \end{longtable}")

# ---- Auxiliaries ----
L.append(r"\section*{4.\quad Auxiliary equations}")
L.append(r"\begin{longtable}{p{3.4cm}p{13.2cm}}")
L.append(r"\toprule \textbf{ID (unit)} & \textbf{Equation} \\ \midrule \endhead")
for a in m["auxiliaries"]:
    head = idfmt(a["id"]) + (r"\newline {\footnotesize (" + esc(a.get("unit", "")) + ")}" if a.get("unit") else "")
    L.append(head + " & " + eqfmt(a["eq"]) + r" \\")
L.append(r"\bottomrule \end{longtable}")

# ---- Flows ----
L.append(r"\section*{5.\quad Flow equations}")
L.append(r"\begin{longtable}{p{3.4cm}p{13.2cm}}")
L.append(r"\toprule \textbf{ID (unit)} & \textbf{Equation} \\ \midrule \endhead")
for f in m["flows"]:
    head = idfmt(f["id"]) + (r"\newline {\footnotesize (" + esc(f.get("unit", "")) + ")}" if f.get("unit") else "")
    L.append(head + " & " + eqfmt(f["eq"]) + r" \\")
L.append(r"\bottomrule \end{longtable}")

L.append(r"\section*{6.\quad Recorded outcome variables}")
L.append(r"\noindent " + esc(", ".join(m.get("outcomes", []))) + r".")
L.append(r"\end{document}")

out_tex = os.path.join(OUT_DIR, "SnowFlow_Model_Specification_Supplement_r3.tex")
open(out_tex, "w", encoding="utf8").write("\n".join(L))
print("wrote", out_tex)
print("counts: stocks", len(m["stocks"]), "flows", len(m["flows"]), "aux", len(m["auxiliaries"]),
      "lookups", len(m.get("lookups", {})), "params", len(m["params"]))
