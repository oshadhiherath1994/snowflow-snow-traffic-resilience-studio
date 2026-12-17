# -*- coding: utf-8 -*-
"""Per-surface-mode LOSO diagnostics and calibrated residual bands for the RIDGE
forecaster (the deployed default), mirroring the GBM diagnostics but for ridge."""
import json
import numpy as np, pandas as pd
from sklearn.model_selection import LeaveOneGroupOut
from sklearn.linear_model import RidgeCV
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

import os
DATA = os.path.join(os.path.dirname(__file__), "..", "model", "dataset_740.csv")
df = pd.read_csv(DATA)  # 740-row processed table shipped with the tool (model/dataset_740.csv)
for c in df.columns:
    df[c] = pd.to_numeric(df[c], errors="coerce")

feat_cols = df.columns[4:28].tolist()
extra = ["road condition", "Snow/road shoulder", "Side clearance width"]
X = df[feat_cols + extra].astype(float).copy()
X["hour"] = df["hour"].astype(float)
X["hour_sin"] = np.sin(2 * np.pi * df["hour"].astype(float) / 24)
X["hour_cos"] = np.cos(2 * np.pi * df["hour"].astype(float) / 24)
X["section"] = df["interval"].astype(float)
y = df["target"].astype(float).values
Xv = X.values

def to_doy(mmdd):
    m, d = divmod(int(mmdd), 100)
    return {12: 0, 1: 31}[m] + d
doy = np.array([to_doy(t) for t in df["time"].values])
udays = np.sort(np.unique(doy))
ep_of_day, ep = {}, 0
for i, dd in enumerate(udays):
    if i > 0 and dd - udays[i - 1] > 1:
        ep += 1
    ep_of_day[dd] = ep
episode = np.array([ep_of_day[d] for d in doy])

oof = np.full(len(y), np.nan)
logo = LeaveOneGroupOut()
for tr, te in logo.split(Xv, y, episode):
    mdl = make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(-3, 3, 25)))
    mdl.fit(Xv[tr], y[tr]); oof[te] = mdl.predict(Xv[te])

resid = y - oof  # obs - pred; negative = model too optimistic (underestimates slowdown)
mode_cols = {"wet snow": "Wet snow_FLG", "dry snow": "Dry snow_FLG",
             "freeze": "Freeze_FLG", "packed snow": "Pressure Snow_FLG"}
diag = {}
none_mask = np.ones(len(y), bool)
for lab, c in mode_cols.items():
    m = df[c].values == 1
    none_mask &= ~m
    if m.sum() > 0:
        diag[lab] = dict(n=int(m.sum()),
                         MAE=round(float(np.mean(np.abs(resid[m]))), 2),
                         bias=round(float(np.mean(-resid[m])), 2),
                         resid_p5=round(float(np.percentile(resid[m], 5)), 1),
                         resid_p95=round(float(np.percentile(resid[m], 95)), 1))
m = none_mask
diag["no snow flag"] = dict(n=int(m.sum()), MAE=round(float(np.mean(np.abs(resid[m]))), 2),
                            bias=round(float(np.mean(-resid[m])), 2),
                            resid_p5=round(float(np.percentile(resid[m], 5)), 1),
                            resid_p95=round(float(np.percentile(resid[m], 95)), 1))
diag["_pooled"] = dict(n=int(len(y)), MAE=round(float(np.mean(np.abs(resid))), 2),
                       bias=round(float(np.mean(-resid)), 2),
                       R2=round(float(1 - np.sum(resid**2)/np.sum((y-y.mean())**2)), 3))
json.dump(diag, open("ridge_diag.json", "w"), indent=1)
print(json.dumps(diag, indent=1))
