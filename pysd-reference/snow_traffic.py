"""
Python model 'snow_traffic.py'
Translated using PySD
"""

from pathlib import Path
import numpy as np

from pysd.py_backend.functions import if_then_else
from pysd.py_backend.statefuls import Integ
from pysd.py_backend.lookups import HardcodedLookups
from pysd import Component

__pysd_version__ = "3.14.3"

__data = {"scope": None, "time": lambda: 0}

_root = Path(__file__).parent


component = Component()

#######################################################################
#                          CONTROL VARIABLES                          #
#######################################################################

_control_vars = {
    "initial_time": lambda: 0,
    "final_time": lambda: 120,
    "time_step": lambda: 0.125,
    "saveper": lambda: time_step(),
}


def _init_outer_references(data):
    for key in data:
        __data[key] = data[key]


@component.add(name="Time")
def time():
    """
    Current time of the model.
    """
    return __data["time"]()


@component.add(
    name="INITIAL TIME", units="days", comp_type="Constant", comp_subtype="Normal"
)
def initial_time():
    """
    start
    """
    return __data["time"].initial_time()


@component.add(
    name="FINAL TIME", units="days", comp_type="Constant", comp_subtype="Normal"
)
def final_time():
    """
    end
    """
    return __data["time"].final_time()


@component.add(
    name="TIME STEP", units="days", comp_type="Constant", comp_subtype="Normal"
)
def time_step():
    """
    Euler step
    """
    return __data["time"].time_step()


@component.add(
    name="SAVEPER",
    units="days",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"time_step": 1},
)
def saveper():
    """
    output frequency
    """
    return __data["time"].saveper()


#######################################################################
#                           MODEL VARIABLES                           #
#######################################################################


@component.add(
    name="salting_plowing_capacity",
    units="lane-km/h",
    comp_type="Constant",
    comp_subtype="Normal",
)
def salting_plowing_capacity():
    """
    Plowing / salting capacity (policy lever)
    """
    return 30


@component.add(
    name="winter_maintenance_budget_share",
    units="fraction",
    comp_type="Constant",
    comp_subtype="Normal",
)
def winter_maintenance_budget_share():
    """
    Maintenance budget share (policy lever)
    """
    return 0.4


@component.add(
    name="snow_fence_clearance", units="m", comp_type="Constant", comp_subtype="Normal"
)
def snow_fence_clearance():
    """
    Side clearance / snow-fence width (policy lever)
    """
    return 1.75


@component.add(
    name="winter_equip_subsidy",
    units="coverage 0-1",
    comp_type="Constant",
    comp_subtype="Normal",
)
def winter_equip_subsidy():
    """
    Winter-equipment subsidy / mandate (policy lever)
    """
    return 0


@component.add(
    name="speed_limit_policy", units="km/h", comp_type="Constant", comp_subtype="Normal"
)
def speed_limit_policy():
    """
    Winter speed-limit cap (policy lever)
    """
    return 80


@component.add(
    name="warning_policy_gain",
    units="gain 0-1",
    comp_type="Constant",
    comp_subtype="Normal",
)
def warning_policy_gain():
    """
    Public-warning aggressiveness (policy lever)
    """
    return 0.5


@component.add(
    name="closure_policy_gain",
    units="gain 0-1",
    comp_type="Constant",
    comp_subtype="Normal",
)
def closure_policy_gain():
    """
    Road-closure readiness (policy lever)
    """
    return 0.5


@component.add(
    name="storm_intensity", units="x", comp_type="Constant", comp_subtype="Normal"
)
def storm_intensity():
    """
    Storm-season intensity (policy lever)
    """
    return 1


@component.add(
    name="base_temperature", units="C", comp_type="Constant", comp_subtype="Normal"
)
def base_temperature():
    """
    Baseline air temperature (policy lever)
    """
    return 1


@component.add(
    name="desired_speed", units="km/h", comp_type="Constant", comp_subtype="Normal"
)
def desired_speed():
    """
    Free-flow desired speed (policy lever)
    """
    return 85


@component.add(
    name="cold_amplitude", units="C", comp_type="Constant", comp_subtype="Normal"
)
def cold_amplitude():
    """
    Seasonal cold amplitude
    """
    return 5


@component.add(
    name="base_wind", units="m/s", comp_type="Constant", comp_subtype="Normal"
)
def base_wind():
    """
    Baseline wind speed
    """
    return 2.8


@component.add(
    name="curve_radius", units="m", comp_type="Constant", comp_subtype="Normal"
)
def curve_radius():
    """
    Representative curve radius
    """
    return 400


@component.add(
    name="normal_crash_rate",
    units="crashes/Mveh-km",
    comp_type="Constant",
    comp_subtype="Normal",
)
def normal_crash_rate():
    """
    Baseline crash rate
    """
    return 0.3


@component.add(name="Sr", units="-", comp_type="Constant", comp_subtype="Normal")
def sr():
    """
    Relative risk factor (icy/snow)
    """
    return 1.56


@component.add(name="t1", units="s", comp_type="Constant", comp_subtype="Normal")
def t1():
    """
    Perception delay t1
    """
    return 0.3


@component.add(name="t2", units="s", comp_type="Constant", comp_subtype="Normal")
def t2():
    """
    Actuation delay t2
    """
    return 0.15


@component.add(
    name="transport_safety_gdp_share",
    units="fraction",
    comp_type="Constant",
    comp_subtype="Normal",
)
def transport_safety_gdp_share():
    """
    Safety budget GDP share
    """
    return 0.02


@component.add(
    name="infra_budget_share",
    units="fraction",
    comp_type="Constant",
    comp_subtype="Normal",
)
def infra_budget_share():
    """
    Infrastructure budget share
    """
    return 0.4


@component.add(
    name="avg_cost_per_crash",
    units="M USD",
    comp_type="Constant",
    comp_subtype="Normal",
)
def avg_cost_per_crash():
    """
    Average cost per crash
    """
    return 0.08


@component.add(
    name="fatality_share", units="fraction", comp_type="Constant", comp_subtype="Normal"
)
def fatality_share():
    """
    Fatal share of crashes
    """
    return 0.04


@component.add(
    name="mu_snow",
    units="tyre-road friction vs snow depth on road (cm) (Wang 2024 regimes)",
    comp_type="Lookup",
    comp_subtype="Normal",
    depends_on={"__lookup__": "_hardcodedlookup_mu_snow"},
)
def mu_snow(x, final_subs=None):
    return _hardcodedlookup_mu_snow(x, final_subs)


_hardcodedlookup_mu_snow = HardcodedLookups(
    [0.0, 1.0, 2.0, 5.0, 10.0, 20.0, 40.0],
    [0.75, 0.6, 0.5, 0.4, 0.33, 0.28, 0.25],
    {},
    "interpolate",
    {},
    "_hardcodedlookup_mu_snow",
)


@component.add(
    name="mu_ice_factor",
    units="multiplicative friction reduction from black-ice mass (g/m2)",
    comp_type="Lookup",
    comp_subtype="Normal",
    depends_on={"__lookup__": "_hardcodedlookup_mu_ice_factor"},
)
def mu_ice_factor(x, final_subs=None):
    return _hardcodedlookup_mu_ice_factor(x, final_subs)


_hardcodedlookup_mu_ice_factor = HardcodedLookups(
    [0.0, 5.0, 10.0, 30.0, 60.0, 120.0, 200.0],
    [1.0, 0.85, 0.7, 0.45, 0.3, 0.22, 0.18],
    {},
    "interpolate",
    {},
    "_hardcodedlookup_mu_ice_factor",
)


@component.add(
    name="wang_safe_speed",
    units="friction-limited safe speed (km/h) at R=400 m (Wang 2024 lateral-instability table)",
    comp_type="Lookup",
    comp_subtype="Normal",
    depends_on={"__lookup__": "_hardcodedlookup_wang_safe_speed"},
)
def wang_safe_speed(x, final_subs=None):
    return _hardcodedlookup_wang_safe_speed(x, final_subs)


_hardcodedlookup_wang_safe_speed = HardcodedLookups(
    [0.1, 0.15, 0.2, 0.3, 0.35, 0.4, 0.5, 0.75],
    [54.6, 57.0, 59.8, 63.0, 65.0, 67.0, 72.0, 85.0],
    {},
    "interpolate",
    {},
    "_hardcodedlookup_wang_safe_speed",
)


@component.add(
    name="snow_deposition",
    units="cm/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snowfall": 2, "wind_speed": 1, "side_clearance_width": 1},
)
def snow_deposition():
    """
    Snow deposition
    """
    return 0.5 * snowfall() + (
        (0.1 * wind_speed())
        * (
            1
            - 0.7
            * float(
                np.minimum(
                    float(np.maximum((side_clearance_width() - 0.75) / 4.25, 0)), 1
                )
            )
        )
    ) * (snowfall() > 0.3)


@component.add(
    name="snow_removal",
    units="cm/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"salting_plowing_rate": 1, "air_temperature": 1, "snow_on_road": 1},
)
def snow_removal():
    """
    Snow removal
    """
    return (
        0.3 * salting_plowing_rate() + 0.4 * float(np.maximum(0, air_temperature()))
    ) * float(np.minimum(float(np.maximum(snow_on_road() / 0.5, 0)), 1))


@component.add(
    name="ice_freezing",
    units="g/m2/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "snowfall": 1,
        "snow_on_road": 1,
        "road_temperature": 1,
        "freeze_threshold": 1,
    },
)
def ice_freezing():
    """
    Ice freezing
    """
    return (
        16
        * float(
            np.minimum(
                float(np.maximum((0.3 * snowfall() + 0.1 * snow_on_road()) + 0.3, 0)), 3
            )
        )
    ) * (road_temperature() < freeze_threshold())


@component.add(
    name="ice_melt_treatment",
    units="g/m2/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"air_temperature": 1, "salting_plowing_rate": 1, "black_ice_mass": 1},
)
def ice_melt_treatment():
    """
    Ice melt & treatment
    """
    return (
        (6 * float(np.maximum(0, air_temperature())) + 1 * salting_plowing_rate()) + 2
    ) * float(np.minimum(float(np.maximum(black_ice_mass() / 2, 0)), 1))


@component.add(
    name="salt_delivery_rate",
    units="tonnes/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"salt_inventory": 1, "winter_maintenance_budget": 1},
)
def salt_delivery_rate():
    """
    De-icer delivery
    """
    return (
        40 * float(np.minimum(float(np.maximum((500 - salt_inventory()) / 500, 0)), 1))
    ) * float(np.minimum(float(np.maximum(winter_maintenance_budget() / 0.3, 0)), 1))


@component.add(
    name="salt_consumption",
    units="tonnes/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"salting_plowing_rate": 1},
)
def salt_consumption():
    """
    De-icer consumption
    """
    return 0.5 * salting_plowing_rate()


@component.add(
    name="gdp_growth",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"economy": 1},
)
def gdp_growth():
    """
    GDP growth
    """
    return (economy() * 0.02) / 365


@component.add(
    name="economic_loss",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "crash_cost": 1,
        "congestion_cost": 1,
        "climate_economic_damage": 1,
        "mobility_loss": 1,
    },
)
def economic_loss():
    """
    Economic loss
    """
    return (
        (crash_cost() + congestion_cost()) + climate_economic_damage()
    ) + mobility_loss()


@component.add(
    name="infra_degradation",
    units="1/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "climate_change": 1,
        "snow_on_road": 1,
        "infrastructure_condition": 1,
        "effective_exposure": 1,
    },
)
def infra_degradation():
    """
    Infrastructure degradation
    """
    return (
        0.0008 * climate_change()
        + 0.0005 * float(np.minimum(float(np.maximum(snow_on_road() / 15, 0)), 1))
    ) + (0.0006 * effective_exposure()) / float(
        np.minimum(float(np.maximum(infrastructure_condition(), 0.3)), 1)
    )


@component.add(
    name="infra_investment",
    units="1/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "road_safety_budget": 1,
        "infra_budget_share": 1,
        "snow_fence_clearance": 1,
        "infrastructure_condition": 1,
    },
)
def infra_investment():
    """
    Infrastructure investment
    """
    return (
        0.01
        * float(
            np.minimum(
                float(
                    np.maximum((road_safety_budget() * infra_budget_share()) / 0.4, 0)
                ),
                1,
            )
        )
        + 0.0008
        * float(
            np.minimum(float(np.maximum((snow_fence_clearance() - 0.75) / 4.25, 0)), 1)
        )
    ) * (1 - infrastructure_condition())


@component.add(
    name="vehicle_safety_investment",
    units="1/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "winter_equip_subsidy": 1,
        "budget_safety_norm": 1,
        "vehicle_conditions": 1,
    },
)
def vehicle_safety_investment():
    """
    Vehicle-safety investment
    """
    return 0.02 * (
        float(
            np.minimum(
                float(
                    np.maximum(
                        (0.5 + 0.4 * winter_equip_subsidy())
                        + 0.2 * budget_safety_norm(),
                        0,
                    )
                ),
                1,
            )
        )
        - vehicle_conditions()
    )


@component.add(
    name="fatality_accrual",
    units="persons/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"accidents": 1, "fatality_share": 1},
)
def fatality_accrual():
    """
    Fatality accrual
    """
    return (accidents() * fatality_share()) * 1.1


@component.add(
    name="delay_accrual",
    units="k veh-h/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"traffic_congestion": 1, "speed_loss_fraction": 1},
)
def delay_accrual():
    """
    Delay accrual
    """
    return (traffic_congestion() + 2 * speed_loss_fraction()) * 6


@component.add(
    name="delay_recovery",
    units="k veh-h/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"accumulated_delay": 1},
)
def delay_recovery():
    """
    Delay recovery
    """
    return accumulated_delay() * 0.35


@component.add(
    name="storm",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"time": 3},
)
def storm():
    """
    Storm forcing
    """
    return (
        float(np.exp(-(((time() - 25) / 4) ** 2)))
        + 1.3 * float(np.exp(-(((time() - 58) / 5) ** 2)))
    ) + 0.9 * float(np.exp(-(((time() - 95) / 4) ** 2)))


@component.add(
    name="air_temperature",
    units="C",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"base_temperature": 1, "time": 1, "cold_amplitude": 1},
)
def air_temperature():
    """
    Air temperature
    """
    return base_temperature() - cold_amplitude() * float(
        np.cos(((2 * 3.141592653589793) * (time() - 60)) / 120)
    )


@component.add(
    name="snowfall",
    units="mm/24h",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"storm_intensity": 1, "climate_change": 1, "storm": 1},
)
def snowfall():
    """
    Snowfall
    """
    return ((storm_intensity() * (1 + 0.8 * climate_change())) * 9) * storm()


@component.add(
    name="wind_speed",
    units="m/s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"base_wind": 1, "storm": 1},
)
def wind_speed():
    """
    Wind speed
    """
    return base_wind() + 2.5 * storm()


@component.add(
    name="road_temperature",
    units="C",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"air_temperature": 1},
)
def road_temperature():
    """
    Road-surface temperature
    """
    return air_temperature() - 1


@component.add(
    name="freeze_threshold",
    units="C",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snowfall": 1},
)
def freeze_threshold():
    """
    Freezing threshold
    """
    return if_then_else(snowfall() > 0.1, lambda: 0, lambda: 1)


@component.add(
    name="friction_mu",
    units="-",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "snow_on_road": 1,
        "mu_snow": 1,
        "mu_ice_factor": 1,
        "black_ice_mass": 1,
    },
)
def friction_mu():
    """
    Road friction (mu)
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    mu_snow(snow_on_road()) * mu_ice_factor(black_ice_mass()), 0.1
                )
            ),
            0.75,
        )
    )


@component.add(
    name="road_condition_index",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"friction_mu": 1, "snow_on_road": 1},
)
def road_condition_index():
    """
    Road condition index
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    ((friction_mu() - 0.1) / 0.65)
                    * float(
                        np.minimum(float(np.maximum(1 - snow_on_road() / 30, 0)), 1)
                    ),
                    0,
                )
            ),
            1,
        )
    )


@component.add(
    name="side_clearance_width",
    units="m",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snow_fence_clearance": 1},
)
def side_clearance_width():
    """
    Side clearance width
    """
    return snow_fence_clearance()


@component.add(
    name="hazard_index",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snow_on_road": 1, "black_ice_mass": 1, "road_condition_index": 1},
)
def hazard_index():
    """
    Road hazard index
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    (
                        0.4
                        * float(
                            np.minimum(float(np.maximum(snow_on_road() / 15, 0)), 1)
                        )
                        + 0.3
                        * float(
                            np.minimum(float(np.maximum(black_ice_mass() / 60, 0)), 1)
                        )
                    )
                    + 0.3 * (1 - road_condition_index()),
                    0,
                )
            ),
            1,
        )
    )


@component.add(
    name="dynamic_speed_limit",
    units="km/h",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"speed_limit_policy": 1, "friction_mu": 1, "wang_safe_speed": 1},
)
def dynamic_speed_limit():
    """
    Dynamic speed limit
    """
    return float(np.minimum(speed_limit_policy(), wang_safe_speed(friction_mu())))


@component.add(
    name="warning_intensity",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"warning_policy_gain": 1, "hazard_index": 1},
)
def warning_intensity():
    """
    Public warning intensity
    """
    return warning_policy_gain() * float(
        np.minimum(float(np.maximum((hazard_index() - 0.25) / 0.5, 0)), 1)
    )


@component.add(
    name="road_closure_fraction",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"closure_policy_gain": 1, "hazard_index": 1},
)
def road_closure_fraction():
    """
    Road closure fraction
    """
    return closure_policy_gain() * float(
        np.minimum(float(np.maximum((hazard_index() - 0.65) / 0.3, 0)), 1)
    )


@component.add(
    name="dispatch_trigger",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snow_on_road": 1, "black_ice_mass": 1},
)
def dispatch_trigger():
    """
    Treatment dispatch trigger
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    float(
                        np.maximum(
                            (snow_on_road() - 1) / 3, (black_ice_mass() - 10) / 30
                        )
                    ),
                    0,
                )
            ),
            1,
        )
    )


@component.add(
    name="material_availability",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"salt_inventory": 1},
)
def material_availability():
    """
    De-icer availability
    """
    return float(np.minimum(float(np.maximum(salt_inventory() / 50, 0)), 1))


@component.add(
    name="salting_plowing_rate",
    units="lane-km/h",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "salting_plowing_capacity": 1,
        "dispatch_trigger": 1,
        "material_availability": 1,
    },
)
def salting_plowing_rate():
    """
    Salting/plowing rate
    """
    return (salting_plowing_capacity() * dispatch_trigger()) * material_availability()


@component.add(
    name="trip_cancellation",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"snowfall": 1, "warning_intensity": 1, "road_closure_fraction": 1},
)
def trip_cancellation():
    """
    Trip cancellation
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    (
                        0.6
                        * float(np.minimum(float(np.maximum(snowfall() / 10, 0)), 1))
                        + 0.5 * warning_intensity()
                    )
                    + road_closure_fraction(),
                    0,
                )
            ),
            0.95,
        )
    )


@component.add(
    name="effective_exposure",
    units="index 0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"trip_cancellation": 1},
)
def effective_exposure():
    """
    Effective travel exposure
    """
    return 1 - trip_cancellation()


@component.add(
    name="traffic_congestion",
    units="index",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "effective_exposure": 1,
        "infrastructure_condition": 1,
        "hazard_index": 1,
    },
)
def traffic_congestion():
    """
    Traffic congestion
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    (0.15 * effective_exposure())
                    / float(
                        np.minimum(
                            float(np.maximum(infrastructure_condition(), 0.3)), 1
                        )
                    )
                    + 0.25 * hazard_index(),
                    0.03,
                )
            ),
            1.08,
        )
    )


@component.add(
    name="vehicle_speed",
    units="km/h",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "desired_speed": 1,
        "dynamic_speed_limit": 1,
        "warning_intensity": 1,
        "traffic_congestion": 1,
    },
)
def vehicle_speed():
    """
    Mean vehicle speed
    """
    return (
        float(np.minimum(desired_speed(), dynamic_speed_limit()))
        * (1 - 0.15 * warning_intensity())
    ) * (1 - 0.3 * traffic_congestion())


@component.add(
    name="time_headway",
    units="s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"traffic_congestion": 1},
)
def time_headway():
    """
    Time headway (TH)
    """
    return float(
        np.minimum(float(np.maximum(2 * (1 - 0.6 * traffic_congestion()), 0.6)), 3)
    )


@component.add(
    name="v_ms",
    units="m/s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"vehicle_speed": 1},
)
def v_ms():
    """
    Speed (m/s)
    """
    return vehicle_speed() / 3.6


@component.add(
    name="ttse",
    units="s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"v_ms": 1, "friction_mu": 1},
)
def ttse():
    """
    Emergency stop time (TTSe)
    """
    return v_ms() / (friction_mu() * 9.81)


@component.add(
    name="ttsf",
    units="s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"v_ms": 1, "friction_mu": 1, "t1": 1, "t2": 1},
)
def ttsf():
    """
    Following stop time (TTSf)
    """
    return v_ms() / (friction_mu() * 9.81) + 0.5 * (t1() + t2())


@component.add(
    name="ttc",
    units="s",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"time_headway": 1, "friction_mu": 1},
)
def ttc():
    """
    Time-to-collision (TTC)
    """
    return float(
        np.minimum(float(np.maximum(time_headway() * (0.4 + friction_mu()), 0.3)), 5)
    )


@component.add(
    name="des",
    units="m/s2",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"friction_mu": 1},
)
def des():
    """
    Available deceleration (Des)
    """
    return float(np.minimum(float(np.maximum(friction_mu() * 9.81, 1)), 8))


@component.add(
    name="risk_du",
    units="-",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "t1": 1,
        "t2": 1,
        "time_headway": 1,
        "ttse": 1,
        "ttsf": 1,
        "sr": 1,
        "ttc": 1,
        "des": 1,
    },
)
def risk_du():
    """
    Car-following risk (Du)
    """
    return (
        (t1() + t2()) / time_headway() + (ttse() + ttsf()) / (((2 * sr()) * ttc()) * 8)
    ) + 1 / des()


@component.add(
    name="safety_degree_rco",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"risk_du": 1},
)
def safety_degree_rco():
    """
    Car-following safety degree (Rco)
    """
    return 1 / (1 + float(np.exp(-(2.86 - 1.42 * risk_du()))))


@component.add(
    name="safety_level",
    units="0-100",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"safety_degree_rco": 1, "road_condition_index": 1},
)
def safety_level():
    """
    Safety level
    """
    return 100 * float(
        np.minimum(
            float(
                np.maximum(0.6 * safety_degree_rco() + 0.4 * road_condition_index(), 0)
            ),
            1,
        )
    )


@component.add(
    name="speed_loss_fraction",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "snowfall": 1,
        "road_condition_index": 1,
        "traffic_congestion": 1,
        "side_clearance_width": 1,
    },
)
def speed_loss_fraction():
    """
    Speed loss fraction
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    (
                        (
                            (
                                0.04
                                + 0.5
                                * float(
                                    np.minimum(
                                        float(np.maximum(snowfall() / 8, 0)), 1.2
                                    )
                                )
                            )
                            + 0.25 * (1 - road_condition_index())
                        )
                        + 0.15
                        * float(
                            np.minimum(
                                float(
                                    np.maximum((traffic_congestion() - 0.1) / 0.6, 0)
                                ),
                                1,
                            )
                        )
                    )
                    - 0.12
                    * float(
                        np.minimum(
                            float(
                                np.maximum((side_clearance_width() - 0.75) / 4.25, 0)
                            ),
                            1,
                        )
                    ),
                    0,
                )
            ),
            0.7,
        )
    )


@component.add(
    name="speed_retention",
    units="%",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"speed_loss_fraction": 1},
)
def speed_retention():
    """
    Traffic resilience (speed retained)
    """
    return 100 * (1 - speed_loss_fraction())


@component.add(
    name="speed_difference_risk",
    units="km/h",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"speed_loss_fraction": 1},
)
def speed_difference_risk():
    """
    Risk — speed difference after 3h
    """
    return -speed_loss_fraction() * 80


@component.add(
    name="risk_base",
    units="0-1.5",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "snowfall": 1,
        "vehicle_speed": 1,
        "traffic_congestion": 1,
        "side_clearance_width": 1,
        "road_condition_index": 1,
        "air_temperature": 1,
    },
)
def risk_base():
    """
    Baseline accident risk
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    (
                        (
                            (
                                (
                                    (
                                        0.1
                                        + 0.5
                                        * float(
                                            np.minimum(
                                                float(np.maximum(snowfall() / 10, 0)),
                                                1.2,
                                            )
                                        )
                                    )
                                    + 0.3
                                    * float(
                                        np.minimum(
                                            float(
                                                np.maximum(
                                                    (vehicle_speed() - 40) / 45, 0
                                                )
                                            ),
                                            1,
                                        )
                                    )
                                )
                                + 0.18
                                * float(
                                    np.minimum(
                                        float(
                                            np.maximum(
                                                (traffic_congestion() - 0.1) / 0.6, 0
                                            )
                                        ),
                                        1,
                                    )
                                )
                            )
                            - 0.22
                            * float(
                                np.minimum(
                                    float(
                                        np.maximum(
                                            (side_clearance_width() - 0.75) / 4.25, 0
                                        )
                                    ),
                                    1,
                                )
                            )
                        )
                        - 0.25 * road_condition_index()
                    )
                    - 0.12
                    * float(
                        np.minimum(
                            float(np.maximum((air_temperature() + 5) / 12, 0)), 1
                        )
                    ),
                    0,
                )
            ),
            1.5,
        )
    )


@component.add(
    name="accident_risk",
    units="-",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"risk_base": 1, "safety_degree_rco": 1},
)
def accident_risk():
    """
    Accident risk
    """
    return risk_base() * (1.5 - safety_degree_rco())


@component.add(
    name="road_safety_budget",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"economy": 1, "transport_safety_gdp_share": 1},
)
def road_safety_budget():
    """
    Road-safety budget
    """
    return (economy() * transport_safety_gdp_share()) / 365


@component.add(
    name="budget_safety_norm",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"road_safety_budget": 1},
)
def budget_safety_norm():
    """
    Safety-budget adequacy
    """
    return float(np.minimum(float(np.maximum(road_safety_budget() / 0.9, 0)), 1))


@component.add(
    name="winter_maintenance_budget",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"road_safety_budget": 1, "winter_maintenance_budget_share": 1},
)
def winter_maintenance_budget():
    """
    Winter maintenance budget
    """
    return road_safety_budget() * winter_maintenance_budget_share()


@component.add(
    name="driver_contribution",
    units="0-1",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"climate_change": 1, "warning_intensity": 1, "budget_safety_norm": 1},
)
def driver_contribution():
    """
    Driver contribution
    """
    return float(
        np.minimum(
            float(
                np.maximum(
                    ((0.5 + 0.4 * climate_change()) - 0.3 * warning_intensity())
                    - 0.2 * budget_safety_norm(),
                    0,
                )
            ),
            1,
        )
    )


@component.add(
    name="accident_rate",
    units="crashes/Mveh-km",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "normal_crash_rate": 1,
        "accident_risk": 1,
        "vehicle_conditions": 1,
        "driver_contribution": 1,
    },
)
def accident_rate():
    """
    Accident rate
    """
    return (
        (normal_crash_rate() * (1 + 4 * accident_risk()))
        * (1 - 0.4 * vehicle_conditions())
    ) * (0.6 + 0.8 * driver_contribution())


@component.add(
    name="accidents",
    units="crashes/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "accident_rate": 1,
        "effective_exposure": 1,
        "road_closure_fraction": 1,
    },
)
def accidents():
    """
    Accidents
    """
    return ((accident_rate() * 5) * effective_exposure()) * (
        1 - road_closure_fraction()
    )


@component.add(
    name="crash_cost",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"accidents": 1, "avg_cost_per_crash": 1},
)
def crash_cost():
    """
    Crash economic loss
    """
    return accidents() * avg_cost_per_crash()


@component.add(
    name="congestion_cost",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"traffic_congestion": 1, "effective_exposure": 1},
)
def congestion_cost():
    """
    Congestion cost
    """
    return ((traffic_congestion() * 5) * effective_exposure()) * 0.02


@component.add(
    name="mobility_loss",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"trip_cancellation": 1},
)
def mobility_loss():
    """
    Lost-mobility cost
    """
    return (trip_cancellation() * 5) * 0.05


@component.add(
    name="climate_economic_damage",
    units="M USD/day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"climate_change": 2},
)
def climate_economic_damage():
    """
    Climate economic damage
    """
    return (climate_change() * climate_change()) * 0.5


@component.add(
    name="snow_on_road",
    units="cm",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_snow_on_road": 1},
    other_deps={
        "_integ_snow_on_road": {
            "initial": {},
            "step": {"snow_deposition": 1, "snow_removal": 1},
        }
    },
)
def snow_on_road():
    """
    Snow on road
    """
    return _integ_snow_on_road()


_integ_snow_on_road = Integ(
    lambda: snow_deposition() - snow_removal(), lambda: 0, "_integ_snow_on_road"
)


@component.add(
    name="black_ice_mass",
    units="g/m2",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_black_ice_mass": 1},
    other_deps={
        "_integ_black_ice_mass": {
            "initial": {},
            "step": {"ice_freezing": 1, "ice_melt_treatment": 1},
        }
    },
)
def black_ice_mass():
    """
    Black-ice mass
    """
    return _integ_black_ice_mass()


_integ_black_ice_mass = Integ(
    lambda: ice_freezing() - ice_melt_treatment(), lambda: 0, "_integ_black_ice_mass"
)


@component.add(
    name="salt_inventory",
    units="tonnes",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_salt_inventory": 1},
    other_deps={
        "_integ_salt_inventory": {
            "initial": {},
            "step": {"salt_delivery_rate": 1, "salt_consumption": 1},
        }
    },
)
def salt_inventory():
    """
    De-icer inventory
    """
    return _integ_salt_inventory()


_integ_salt_inventory = Integ(
    lambda: salt_delivery_rate() - salt_consumption(),
    lambda: 500,
    "_integ_salt_inventory",
)


@component.add(
    name="economy",
    units="M USD",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_economy": 1},
    other_deps={
        "_integ_economy": {"initial": {}, "step": {"gdp_growth": 1, "economic_loss": 1}}
    },
)
def economy():
    """
    Economic output / fund
    """
    return _integ_economy()


_integ_economy = Integ(
    lambda: gdp_growth() - economic_loss(), lambda: 15000, "_integ_economy"
)


@component.add(
    name="infrastructure_condition",
    units="index 0-1",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_infrastructure_condition": 1},
    other_deps={
        "_integ_infrastructure_condition": {
            "initial": {},
            "step": {"infra_investment": 1, "infra_degradation": 1},
        }
    },
)
def infrastructure_condition():
    """
    Infrastructure condition
    """
    return _integ_infrastructure_condition()


_integ_infrastructure_condition = Integ(
    lambda: infra_investment() - infra_degradation(),
    lambda: 0.8,
    "_integ_infrastructure_condition",
)


@component.add(
    name="vehicle_conditions",
    units="index 0-1",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_vehicle_conditions": 1},
    other_deps={
        "_integ_vehicle_conditions": {
            "initial": {},
            "step": {"vehicle_safety_investment": 1},
        }
    },
)
def vehicle_conditions():
    """
    Vehicle conditions
    """
    return _integ_vehicle_conditions()


_integ_vehicle_conditions = Integ(
    lambda: vehicle_safety_investment(), lambda: 0.6, "_integ_vehicle_conditions"
)


@component.add(
    name="climate_change",
    units="index 0-1",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_climate_change": 1},
    other_deps={"_integ_climate_change": {"initial": {}, "step": {}}},
)
def climate_change():
    """
    Climate baseline state
    """
    return _integ_climate_change()


_integ_climate_change = Integ(lambda: 0, lambda: 0.3, "_integ_climate_change")


@component.add(
    name="cumulative_fatalities",
    units="persons",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_cumulative_fatalities": 1},
    other_deps={
        "_integ_cumulative_fatalities": {"initial": {}, "step": {"fatality_accrual": 1}}
    },
)
def cumulative_fatalities():
    """
    Cumulative fatalities
    """
    return _integ_cumulative_fatalities()


_integ_cumulative_fatalities = Integ(
    lambda: fatality_accrual(), lambda: 0, "_integ_cumulative_fatalities"
)


@component.add(
    name="accumulated_delay",
    units="k veh-h",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_accumulated_delay": 1},
    other_deps={
        "_integ_accumulated_delay": {
            "initial": {},
            "step": {"delay_accrual": 1, "delay_recovery": 1},
        }
    },
)
def accumulated_delay():
    """
    Accumulated travel delay
    """
    return _integ_accumulated_delay()


_integ_accumulated_delay = Integ(
    lambda: delay_accrual() - delay_recovery(), lambda: 0, "_integ_accumulated_delay"
)
