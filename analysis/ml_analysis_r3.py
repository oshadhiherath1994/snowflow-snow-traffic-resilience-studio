"""Revision-3 ML audit of the 3-h speed-difference forecaster.

Extends the r2 audit (revision_analysis/ml_analysis.py) to address IEEE Access
round-3 reviewer comments:
  R1: deployed-model contradiction + incomplete Table 5  -> audit the ACTUAL
      shipped configuration (200 depth-3 trees, lr 0.05, as in model/risk-model.json),
      complete MAE/CI columns for every model.
  R2-b: clustered inference -> per-storm sizes and errors, storm-level (cluster)
      bootstrap for LOSO, observation-weighted AND equal-weight summaries,
      event-specific R2 only where target variance permits; leakage-safe tuning
      (nested selection inside training folds) demonstrated.
  R2-c: interaction rationale -> depth-3 trees (not stumps); calibrated empirical
      prediction bounds by surface mode.
Seeded; reruns are deterministic.
"""
import json, sys
import numpy as np, pandas as pd
from sklearn.model_selection import KFold, GroupKFold, LeaveOneGroupOut
from sklearn.linear_model import LinearRegression, RidgeCV, LassoCV
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

import os
DATA = os.path.join(os.path.dirname(__file__), "..", "model", "dataset_740.csv")
rng = np.random.default_rng(42)

df = pd.read_csv(DATA)  # 740-row processed table shipped with the tool (model/dataset_740.csv)
for c in df.columns:
    df[c] = pd.to_numeric(df[c], errors="coerce")

feat_cols = df.columns[4:28].tolist()
extra = ["road condition", "Snow/road shoulder", "Side clearance width"]
X_full = df[feat_cols + extra].astype(float).copy()
X_full["hour"] = df["hour"].astype(float)
X_full["hour_sin"] = np.sin(2 * np.pi * df["hour"].astype(float) / 24)
X_full["hour_cos"] = np.cos(2 * np.pi * df["hour"].astype(float) / 24)
X_full["section"] = df["interval"].astype(float)
y = df["target"].astype(float).values
X = X_full.values
hours = df["hour"].values

segment = (df["interval"] // 10).values
date = df["time"].values

def to_doy(mmdd):
    m, d = divmod(int(mmdd), 100)
    base = {12: 0, 1: 31}[m]
    return base + d
doy = np.array([to_doy(t) for t in date])
udays = np.sort(np.unique(doy))
ep_of_day, ep = {}, 0
for i, dd in enumerate(udays):
    if i > 0 and dd - udays[i - 1] > 1:
        ep += 1
    ep_of_day[dd] = ep
episode = np.array([ep_of_day[d] for d in doy])
n_ep = len(set(episode))

cur_cols = [c for c in X_full.columns if "after" not in c.lower()]
idx_cur = [X_full.columns.get_loc(c) for c in cur_cols]

def metrics(yt, yp):
    ss = 1 - np.sum((yt - yp) ** 2) / np.sum((yt - yt.mean()) ** 2)
    return dict(R2=float(ss), MAE=float(np.mean(np.abs(yt - yp))),
                RMSE=float(np.sqrt(np.mean((yt - yp) ** 2))),
                bias=float(np.mean(yp - yt)))

DEPLOYED = "GBM deployed (200 depth-3, lr 0.05)"

def make_models():
    return {
        DEPLOYED: GradientBoostingRegressor(n_estimators=200, max_depth=3, learning_rate=0.05, random_state=0),
        "GBM stumps (200 depth-1, lr 0.05)": GradientBoostingRegressor(n_estimators=200, max_depth=1, learning_rate=0.05, random_state=0),
        "OLS": make_pipeline(StandardScaler(), LinearRegression()),
        "Ridge": make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(-3, 3, 25))),
        "LASSO": make_pipeline(StandardScaler(), LassoCV(alphas=np.logspace(-4, 1, 25), max_iter=50000, random_state=0)),
        "Random forest (200 trees)": RandomForestRegressor(n_estimators=200, min_samples_leaf=5, random_state=0),
    }

class HourMean:
    def fit(self, ytr, hours_tr):
        self.global_ = ytr.mean()
        self.map_ = pd.Series(ytr).groupby(hours_tr).mean().to_dict(); return self
    def predict(self, hours_te):
        return np.array([self.map_.get(h, self.global_) for h in hours_te])

BASELINES = ["Climatology (train mean)", "Hour-of-day mean", "GBM depth-3, no forecast horizons"]

def run_protocol(splits):
    out = {}
    folds_store = {k: [] for k in list(make_models()) + BASELINES}
    oof = {k: np.full(len(y), np.nan) for k in folds_store}
    for tr, te in splits:
        for k, mdl in make_models().items():
            mdl.fit(X[tr], y[tr]); yp = mdl.predict(X[te])
            folds_store[k].append(metrics(y[te], yp)); oof[k][te] = yp
        yp = np.full(len(te), y[tr].mean())
        folds_store[BASELINES[0]].append(metrics(y[te], yp)); oof[BASELINES[0]][te] = yp
        hm = HourMean().fit(y[tr], hours[tr]); yp = hm.predict(hours[te])
        folds_store[BASELINES[1]].append(metrics(y[te], yp)); oof[BASELINES[1]][te] = yp
        g = GradientBoostingRegressor(n_estimators=200, max_depth=3, learning_rate=0.05, random_state=0)
        g.fit(X[tr][:, idx_cur], y[tr]); yp = g.predict(X[te][:, idx_cur])
        folds_store[BASELINES[2]].append(metrics(y[te], yp)); oof[BASELINES[2]][te] = yp
    for k, fl in folds_store.items():
        arr = {m: np.array([f[m] for f in fl]) for m in fl[0]}
        mask = ~np.isnan(oof[k]); yt, yp = y[mask], oof[k][mask]
        pooled = metrics(yt, yp)
        bs_r2, bs_mae = [], []
        for _ in range(2000):
            i = rng.integers(0, len(yt), len(yt))
            if np.var(yt[i]) < 1e-12: continue
            bs_r2.append(1 - np.sum((yt[i]-yp[i])**2)/np.sum((yt[i]-yt[i].mean())**2))
            bs_mae.append(np.mean(np.abs(yt[i]-yp[i])))
        out[k] = dict(
            fold_R2=[round(float(v), 3) for v in arr["R2"]],
            R2_mean=round(float(arr["R2"].mean()), 3), R2_sd=round(float(arr["R2"].std(ddof=1)), 3),
            MAE_mean=round(float(arr["MAE"].mean()), 2),
            RMSE_mean=round(float(arr["RMSE"].mean()), 2), bias_mean=round(float(arr["bias"].mean()), 2),
            pooled_R2=round(pooled["R2"], 3), pooled_MAE=round(pooled["MAE"], 2),
            pooled_RMSE=round(pooled["RMSE"], 2), pooled_bias=round(pooled["bias"], 2),
            R2_CI_rows=[round(float(np.percentile(bs_r2, q)), 3) for q in (2.5, 97.5)],
            MAE_CI_rows=[round(float(np.percentile(bs_mae, q)), 2) for q in (2.5, 97.5)],
        )
    return out, oof

results = {}
kf = KFold(5, shuffle=True, random_state=42)
results["shuffled 5-fold"], oof_sh = run_protocol(list(kf.split(X)))
gkf = GroupKFold(5)
results["grouped by segment (5-fold)"], _ = run_protocol(list(gkf.split(X, y, segment)))
results["grouped by date (5-fold)"], _ = run_protocol(list(gkf.split(X, y, date)))
logo = LeaveOneGroupOut()
results[f"leave-one-storm-out ({n_ep} episodes)"], oof_ep = run_protocol(list(logo.split(X, y, episode)))
LOSO = f"leave-one-storm-out ({n_ep} episodes)"

# ---- storm-level (cluster) bootstrap for LOSO pooled metrics -----------------
cluster_boot = {}
ep_ids = sorted(set(episode))
for k in [DEPLOYED, "Ridge", "LASSO", "GBM stumps (200 depth-1, lr 0.05)", "Random forest (200 trees)", "OLS"]:
    yp_all = oof_ep[k]
    bs_r2, bs_mae = [], []
    for _ in range(4000):
        chosen = rng.choice(ep_ids, size=len(ep_ids), replace=True)
        idx = np.concatenate([np.where(episode == e)[0] for e in chosen])
        yt, yp = y[idx], yp_all[idx]
        if np.var(yt) < 1e-12: continue
        bs_r2.append(1 - np.sum((yt-yp)**2)/np.sum((yt-yt.mean())**2))
        bs_mae.append(np.mean(np.abs(yt-yp)))
    cluster_boot[k] = dict(
        R2_CI_storm=[round(float(np.percentile(bs_r2, q)), 3) for q in (2.5, 97.5)],
        MAE_CI_storm=[round(float(np.percentile(bs_mae, q)), 2) for q in (2.5, 97.5)],
        n_boot=len(bs_r2))

# ---- per-episode table (deployed + ridge) ------------------------------------
per_episode = {}
for k in [DEPLOYED, "Ridge"]:
    rows = []
    for e in ep_ids:
        m = episode == e
        yt, yp = y[m], oof_ep[k][m]
        sd = float(np.std(yt, ddof=1)) if m.sum() > 1 else 0.0
        row = dict(episode=int(e)+1, n=int(m.sum()), target_sd=round(sd, 2),
                   MAE=round(float(np.mean(np.abs(yt-yp))), 2),
                   RMSE=round(float(np.sqrt(np.mean((yt-yp)**2))), 2),
                   bias=round(float(np.mean(yp-yt)), 2))
        # event R2 only when the episode's own variance is meaningful
        row["R2"] = round(float(1 - np.sum((yt-yp)**2)/np.sum((yt-yt.mean())**2)), 3) if (m.sum() >= 30 and sd > 2) else None
        rows.append(row)
    ew = dict(MAE_equal=round(float(np.mean([r["MAE"] for r in rows])), 2),
              RMSE_equal=round(float(np.mean([r["RMSE"] for r in rows])), 2),
              bias_equal=round(float(np.mean([r["bias"] for r in rows])), 2))
    per_episode[k] = dict(rows=rows, equal_weight=ew)

# episode day spans for reporting
ep_days = {int(e)+1: dict(n=int((episode==e).sum()),
                          days=int(len(np.unique(doy[episode==e]))))
           for e in ep_ids}

# ---- nested (leakage-safe) hyperparameter selection under LOSO ---------------
GRID = [dict(max_depth=d, learning_rate=lr, n_estimators=m)
        for d in (1, 2, 3) for lr in (0.05, 0.1) for m in (100, 200, 400)]
nested_oof = np.full(len(y), np.nan)
chosen_cfgs = []
for e in ep_ids:
    tr = np.where(episode != e)[0]; te = np.where(episode == e)[0]
    inner_dates = date[tr]
    inner = GroupKFold(3)
    best, best_score = None, -np.inf
    for cfg in GRID:
        preds = np.full(len(tr), np.nan)
        for itr, ite in inner.split(X[tr], y[tr], inner_dates):
            g = GradientBoostingRegressor(random_state=0, **cfg)
            g.fit(X[tr][itr], y[tr][itr])
            preds[ite] = g.predict(X[tr][ite])
        sc = 1 - np.sum((y[tr]-preds)**2)/np.sum((y[tr]-y[tr].mean())**2)
        if sc > best_score: best, best_score = cfg, sc
    g = GradientBoostingRegressor(random_state=0, **best)
    g.fit(X[tr], y[tr]); nested_oof[te] = g.predict(X[te])
    chosen_cfgs.append(dict(held_out_episode=int(e)+1, **best, inner_R2=round(float(best_score), 3)))
nested = dict(configs=chosen_cfgs, pooled=metrics(y, nested_oof))
nested["pooled"] = {k: round(v, 3) for k, v in nested["pooled"].items()}

# ---- diagnostics by surface mode + calibrated empirical bounds ---------------
mode_cols = {"wet snow": "Wet snow_FLG", "dry snow": "Dry snow_FLG",
             "freeze": "Freeze_FLG", "packed snow": "Pressure Snow_FLG"}
diag = {}
none_mask = np.ones(len(y), bool)
resid = y - oof_ep[DEPLOYED]          # obs - pred; negative = model too optimistic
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

# ---- horizon-feature collinearity (VIF) ---------------------------------------
from numpy.linalg import lstsq
def vif(cols):
    Z = (X_full[cols].values - X_full[cols].values.mean(0)) / X_full[cols].values.std(0)
    out = {}
    for j, c in enumerate(cols):
        others = np.delete(Z, j, axis=1)
        beta, *_ = lstsq(others, Z[:, j], rcond=None)
        r2 = 1 - np.sum((Z[:, j] - others @ beta) ** 2) / np.sum(Z[:, j] ** 2)
        out[c] = round(float(1 / (1 - r2)), 1)
    return out
vifs = {}
for fam in ["Temperature", "Snowfall", "Wind speed", "Time Congestion"]:
    cols = [c for c in X_full.columns if c.startswith(fam)]
    vifs[fam] = vif(cols)

# ---- descriptives --------------------------------------------------------------
desc = dict(
    n=int(len(y)), n_segments=int(len(set(segment))), n_directional_sections=int(df["interval"].nunique()),
    n_dates=int(df["time"].nunique()), n_episodes=n_ep,
    episode_sizes={int(e)+1: int((episode == e).sum()) for e in ep_ids},
    episode_days=ep_days,
    target_mean=round(float(y.mean()), 2), target_sd=round(float(y.std()), 2),
    surface_shares={lab: round(float((df[c] == 1).mean()) * 100, 1) for lab, c in mode_cols.items()},
)

out = dict(results=results, cluster_boot=cluster_boot, per_episode=per_episode,
           nested_gbm_loso=nested, mode_diagnostics=diag, vifs=vifs, descriptives=desc)
json.dump(out, open(sys.argv[1] if len(sys.argv) > 1 else "ml_results_r3.json", "w"), indent=1)

print(json.dumps(desc, indent=1))
print("\n=== pooled R2 by protocol (deployed depth-3 GBM) ===")
for proto, r in results.items():
    v = r[DEPLOYED]
    print(f"{proto:40s} pooled {v['pooled_R2']:+.3f} rowCI {v['R2_CI_rows']} MAE {v['pooled_MAE']:.2f}")
print("\n=== all models, LOSO ===")
for name, v in results[LOSO].items():
    print(f"{name:36s} R2p {v['pooled_R2']:+.3f} MAE {v['pooled_MAE']:.2f} bias {v['pooled_bias']:+.2f}")
print("\n=== storm-cluster bootstrap CIs (LOSO) ===")
print(json.dumps(cluster_boot, indent=1))
print("\n=== per-episode (deployed) ===")
print(json.dumps(per_episode[DEPLOYED], indent=1))
print("\n=== nested GBM selection (LOSO) ===")
print(json.dumps(nested, indent=1))
print("\n=== mode diagnostics ===")
print(json.dumps(diag, indent=1))
