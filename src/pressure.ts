import { ConfirmedCalibration, type CalibrationRef } from "./calibration.js";
import type { RecorderIdentity } from "./igc.js";

export type HeightSelection =
  | { readonly heightCorrectionMode: "pressure_raw" }
  | { readonly heightCorrectionMode: "pressure_calibrated"; readonly calibration: ConfirmedCalibration };

export type HeightSettings =
  | { readonly heightCorrectionMode: "pressure_raw"; readonly appliedCalibrationRef: null }
  | { readonly heightCorrectionMode: "pressure_calibrated"; readonly appliedCalibrationRef: CalibrationRef };

type PressureHeight =
  | { readonly heightM: number }
  | { readonly heightM: null; readonly reason: "pressure_unavailable" | "outside_calibration_range" };

interface PressureHeights {
  readonly settings: HeightSettings;
  at(pressureM: number | null): PressureHeight;
  between(beforePressureM: number | null, afterPressureM: number | null, fraction: number): PressureHeight;
}

export function pressureHeights(
  recorder: RecorderIdentity,
  selection: HeightSelection = { heightCorrectionMode: "pressure_raw" },
): PressureHeights {
  const calibration = selection.heightCorrectionMode === "pressure_calibrated" ? selection.calibration : null;
  if (selection.heightCorrectionMode === "pressure_calibrated") {
    if (!(calibration instanceof ConfirmedCalibration)) throw new TypeError("Vyžaduje se potvrzená kalibrace.");
    if (!calibration.matches(recorder)) throw new Error("Kalibrace neodpovídá výrobci, modelu a IGC ID loggeru.");
  }
  const settings: HeightSettings = calibration === null
    ? { heightCorrectionMode: "pressure_raw", appliedCalibrationRef: null }
    : { heightCorrectionMode: "pressure_calibrated", appliedCalibrationRef: calibration.ref };

  function at(pressureM: number | null): PressureHeight {
    if (pressureM === null || !Number.isFinite(pressureM)) return { heightM: null, reason: "pressure_unavailable" };
    if (calibration === null) return { heightM: pressureM };
    const heightM = calibration.calibrate(pressureM);
    return heightM === null ? { heightM, reason: "outside_calibration_range" } : { heightM };
  }

  function between(beforePressureM: number | null, afterPressureM: number | null, fraction: number): PressureHeight {
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
      throw new RangeError("Parametr interpolace musí být mezi 0 a 1.");
    }
    const before = at(beforePressureM);
    if (before.heightM === null) return before;
    const after = at(afterPressureM);
    if (after.heightM === null) return after;
    return { heightM: before.heightM + fraction * (after.heightM - before.heightM) };
  }

  return { settings, at, between };
}
