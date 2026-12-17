// model24.mjs — builds the revision-3 (v3) model: economic ledger re-denominated
// in 2024 USD (BLS CPI-U 2010->2024 factor 1.4386 ~= 1.44), crash unit costs
// rebuilt from the REVISED NHTSA report (Blincoe et al. 2015, DOT HS 812 013,
// Tables 1-3/1-4), NET of the NHTSA congestion component (to avoid overlap with
// the model's own weather-congestion cost), and with the exposure scale (lambda)
// and fatalities-per-fatal-crash (rho) promoted from embedded constants to
// declared parameters.
//
// Crash-cost composition (2024 USD, per police-reported crash):
//   avg_cost = phi*rho*c_F + s_I*c_IC + (1 - phi - s_I)*c_PC
//   phi  = 0.04   fatal share of crashes               (assumed; varied in MC)
//   rho  = 1.1    fatalities per fatal crash           (US 2010: 32,999/30,296 = 1.09)
//   c_F  = 2.00   M USD per fatality, economic cost net of congestion
//                 (1,398,916 - 5,720 = 1,393,196 in 2010 USD; x1.4386)
//   c_IC = 0.077  M USD per injury crash (1.66 injured persons/injury crash x
//                 32,197 USD mean per-person MAIS-weighted net-of-congestion cost, x1.4386)
//   c_PC = 0.010  M USD per PDO crash (1.75 damaged vehicles x 3,972 USD net, x1.4386)
//   s_I  = 0.29   injury-crash share of police-reported crashes (US 2010: 1.79M/6.08M)
//   => avg_cost = 0.088 + 0.022 + 0.007 = 0.117 M USD (2024)
import { readFileSync } from "node:fs";

export const CPI = 1.4386; // BLS CPI-U annual averages: 313.689 (2024) / 218.056 (2010)

export function buildModel24(repoRoot) {
  const M = JSON.parse(readFileSync(repoRoot + "/model/snow-traffic-model.json", "utf8"));

  // ---- parameters -----------------------------------------------------------
  const p = Object.fromEntries(M.params.map((q) => [q.id, q]));
  p.avg_cost_per_crash.value = 0.117;
  p.avg_cost_per_crash.unit = "M USD (2024)";
  p.avg_cost_per_crash.description =
    "Severity-weighted economic cost per police-reported crash, 2024 USD, net of the NHTSA congestion component (Blincoe et al. 2015 revised, CPI-adjusted).";

  M.params.push(
    { id: "vkt_scale", value: 5, label: "Corridor exposure scale", unit: "Mveh-km/day", min: 1, max: 12, step: 0.5, lever: false, group: "Constants", description: "Daily vehicle-kilometres of the modelled corridor network at full exposure; converts crash rates per Mveh-km into crashes/day." },
    { id: "rho_fatal", value: 1.1, label: "Fatalities per fatal crash", unit: "persons", min: 1, max: 1.5, step: 0.05, lever: false, group: "Constants", description: "Average fatalities per fatal crash (US 2010: 1.09)." },
  );

  // ---- 2024-USD ledger ------------------------------------------------------
  const eq = Object.fromEntries([...M.auxiliaries, ...M.flows].map((v) => [v.id, v]));
  eq.congestion_cost.eq = "traffic_congestion*vkt_scale*effective_exposure*0.0288";
  eq.mobility_loss.eq = "trip_cancellation*vkt_scale*0.072";
  eq.climate_economic_damage.eq = "climate_change*climate_change*0.72";
  eq.accidents.eq = "accident_rate*vkt_scale*effective_exposure*(1 - road_closure_fraction)";
  eq.fatality_accrual.eq = "accidents*fatality_share*rho_fatal";
  // budget normalisations re-denominated with the same factor so the physical
  // dynamics are exactly preserved under the pure currency re-denomination
  eq.budget_safety_norm.eq = "clamp(road_safety_budget/1.3, 0, 1)";
  eq.salt_delivery_rate.eq = "40*clamp((500 - salt_inventory)/500, 0, 1)*clamp(winter_maintenance_budget/0.43, 0, 1)";
  // economy stock init in 2024 USD
  const econ = M.stocks.find((s) => s.id === "economy");
  econ.init = "21600";
  econ.unit = "M USD (2024)";

  M.name = "Snow-Traffic SD Tool — v3 (2024-USD ledger)";
  M.version = "3.0.0";
  return M;
}

// crash-cost composition used by the Monte-Carlo sampler
export function composeCrashCost(phi, rho, cF, cIC, cPC, sI) {
  return phi * rho * cF + sI * cIC + Math.max(0, 1 - phi - sI) * cPC;
}
