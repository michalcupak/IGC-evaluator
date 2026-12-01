import { eventIndex } from "./evaluation-events.js";
import type { EvaluationSnapshot } from "./evaluation.js";
import type { ExcelInputs } from "./excel-fields.js";
import { isPositionFix, type Heights } from "./flight-evidence.js";
import { headerValue, type ImportedIgc } from "./igc.js";
import { isReportDate, reportUnits, type ReportField, type ReportFields } from "./report-model.js";

type ReportIgc = Pick<ImportedIgc, "fixes" | "headers" | "recorder" | "gliderId">;

export const reportSourceLabels = {
  igc: "Hlavička IGC",
  excel: "Údaje pro Excel",
  rollStart: "Zvolený začátek rozjezdu",
  landing: "Zvolený fix přistání",
  pressure_raw: "Původní tlaková výška z fixu",
  pressure_calibrated: "Kalibrovaná tlaková výška z fixu",
  tow: "Od vzletu do vypnutí · při aerovleku",
} as const;
export type ReportSources = Partial<Record<ReportField, keyof typeof reportSourceLabels>>;

const excelFields = ["pilot", "birthDate", "address", "pilotLicense", "badge", "glider", "logger", "secondLogger",
  "launchMethod", "towAircraft", "towPilot", "observer", "observerLicense", "evaluator"] as const;
const formElevation = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 3 });

export function prefillReport(flight: ReportIgc, result: EvaluationSnapshot, administration: ExcelInputs["administration"],
  overrides: ReportFields, calibratedHeights?: Heights) {
  const suggestions: ReportFields = {};
  const sources: ReportSources = {};
  const add = (key: ReportField, value: string | null | undefined, source: NonNullable<ReportSources[ReportField]>) => {
    if (!value?.trim()) return;
    suggestions[key] = value;
    if (overrides[key] === undefined) sources[key] = source;
  };
  const header = (code: string) => headerValue(flight.headers, code);
  const { recorder } = flight;
  add("pilot", header("PLT"), "igc");
  add("glider", [header("GTY"), flight.gliderId].filter(Boolean).join(" · "), "igc");
  add("logger", [recorder.manufacturer ?? recorder.manufacturerCode, recorder.model, recorder.deviceId].filter(Boolean).join(" "), "igc");
  for (const key of excelFields) {
    const value = administration[key]?.trim();
    if (key !== "birthDate" || (value && isReportDate(value))) add(key, value, "excel");
  }

  const { selections } = result;
  const event = (kind: "rollStart" | "landing" | "release") => {
    const fix = flight.fixes[eventIndex(selections, kind) ?? -1];
    return fix && isPositionFix(fix) ? fix : null;
  };
  const roll = event("rollStart");
  const landing = event("landing");
  const release = event("release");
  const { heightCorrectionMode, performances } = result;
  for (const [prefix, fix, source] of [["takeoff", roll, "rollStart"], ["landing", landing, "landing"]] as const) {
    if (!fix) continue;
    const { lat, lon } = fix.coordinates;
    add(`${prefix}Place`, lat.toFixed(6) + "°, " + lon.toFixed(6) + "°", source);
    add(`${prefix}Time`, fix.time.timestampUtc?.slice(0, 19), source);
    const evidence = performances?.[source];
    let height = fix.pressureM;
    if (heightCorrectionMode === "pressure_calibrated") {
      height = calibratedHeights?.settings.heightCorrectionMode === "pressure_calibrated" ? calibratedHeights.at(fix.pressureM).heightM
        : evidence?.fixIndex === fix.index && evidence.raw === fix.raw && evidence.heightCorrectionMode === heightCorrectionMode
          ? evidence.pressureCalibratedM : null;
    }
    if (height != null && Number.isFinite(height)) add(`${prefix}Elevation`, formElevation.format(height), heightCorrectionMode);
  }

  const launchMethod = (overrides.launchMethod ?? suggestions.launchMethod)?.trim();
  if (release && (!launchMethod || /\b(?:vlek|tow|aero[ -]?(?:vlek|tow))\b/i.test(launchMethod))) {
    const manualTakeoff = overrides.takeoffTime?.trim();
    const releaseDateTime = release.time.timestampUtc;
    const afterTakeoff = manualTakeoff
      ? releaseDateTime ? (Date.parse(releaseDateTime) - Date.parse(manualTakeoff + "Z")) / 1000 : null
      : roll && release.time.elapsedSeconds - roll.time.elapsedSeconds;
    if (afterTakeoff !== null && afterTakeoff > 0) add("towDuration", reportUnits(afterTakeoff, "duration"), "tow");
  }
  return { fields: { ...suggestions, ...overrides }, sources, suggestions };
}
