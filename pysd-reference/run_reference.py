#!/usr/bin/env python
"""Run the snow-traffic model through PySD (the reference "master" engine) and
export the reference trajectory to reference_output.csv.

This uses snow_traffic.mdl, which is transpiled from model/snow-traffic-model.json
by `node scripts/to-vensim.mjs`, so the equations are identical to those run by the
C++/JS engines that power the interactive tool.

Run:  python pysd-reference/run_reference.py [--scenario key=value ...]
"""
import sys
import warnings
from pathlib import Path

import pysd

REF = Path(__file__).resolve().parent
OUT = REF / "reference_output.csv"

KEY_VARS = [
    "snow_on_road", "black_ice_mass", "friction_mu", "road_condition_index",
    "hazard_index", "vehicle_speed", "safety_level", "safety_degree_rco",
    "accident_risk", "accidents", "salt_inventory", "vmt", "economy",
    "infrastructure_condition", "cumulative_fatalities", "crash_cost",
]


def parse_overrides(argv):
    params = {}
    for a in argv:
        if a.startswith("--scenario"):
            continue
        if "=" in a:
            k, v = a.split("=", 1)
            params[k] = float(v)
    return params


def main():
    warnings.filterwarnings("ignore")
    overrides = parse_overrides(sys.argv[1:])
    print(f"Loading PySD model: {REF / 'snow_traffic.mdl'}")
    model = pysd.read_vensim(str(REF / "snow_traffic.mdl"))
    if overrides:
        print(f"Applying scenario overrides: {overrides}")
    df = model.run(params=overrides or None)

    cols = [c for c in KEY_VARS if c in df.columns]
    df_out = df[cols]
    df_out.to_csv(OUT)
    print(f"\nWrote {OUT}  ({df_out.shape[0]} rows x {df_out.shape[1]} variables)")

    print("\nSeason summary (PySD reference):")
    print(f"  mean safety level     : {df['safety_level'].mean():8.2f} / 100")
    print(f"  min  safety level     : {df['safety_level'].min():8.2f} / 100")
    print(f"  peak snow on road     : {df['snow_on_road'].max():8.2f} cm")
    print(f"  peak black-ice mass   : {df['black_ice_mass'].max():8.2f} g/m2")
    print(f"  total accidents       : {df['accidents'].sum() * (df.index[1] - df.index[0]):8.2f}")
    print(f"  cumulative fatalities : {df['cumulative_fatalities'].iloc[-1]:8.2f} persons")


if __name__ == "__main__":
    main()
