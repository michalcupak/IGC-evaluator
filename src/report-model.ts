import type { EvaluationSnapshot } from "./evaluation.js";
import { isDeclaredLineVariant, type PointEvidence } from "./performance-distance.js";
import { defaultPerformanceVariant, performancePresentation } from "./performance-presentation.js";
import { performanceCatalog, performanceOutcomeNotes } from "./performances.js";
import type { ReportSources } from "./report-prefill.js";

export type ReportClaim = NonNullable<EvaluationSnapshot["performances"]>["claims"][number];
type ClaimId = ReportClaim["id"];

export const reportForm = {
  id: "hlaseni-vykonu", version: 1,
  sourcePdfSha256: "7d1053cf437946959240a82ac72088ad88624db499b1637946145dae5ccfec36",
} as const;

export const reportFields = [
  ["pilot", "Jméno a příjmení pilota"], ["birthDate", "Datum narození", "date"], ["address", "Bydliště"],
  ["pilotLicense", "Číslo pilotního průkazu"], ["badge", "Plachtařský odznak"],
  ["glider", "Typ a poznávací značka kluzáku"], ["logger", "Typ a výrobní číslo loggeru"],
  ["secondLogger", "Další logger"], ["launchMethod", "Způsob vzletu"], ["towAircraft", "Typ a značka vlečného letounu"],
  ["towPilot", "Pilot vlečného letounu"], ["towDuration", "Doba vleku"],
  ["takeoffPlace", "Letiště nebo místo vzletu"], ["takeoffElevation", "Nadmořská výška místa vzletu (m)", "number"],
  ["takeoffTime", "Datum a čas vzletu (UTC)", "datetime-local"],
  ["landingPlace", "Letiště nebo místo přistání"], ["landingElevation", "Nadmořská výška místa přistání (m)", "number"],
  ["landingTime", "Datum a čas přistání (UTC)", "datetime-local"],
  ["observer", "Rozhodčí"], ["observerLicense", "Číslo průkazu rozhodčího"], ["observerContact", "Kontakt rozhodčího"],
  ["evaluator", "Vyhodnotil"],
] as const;

export type ReportField = typeof reportFields[number][0];
export type ReportFields = Partial<Record<ReportField, string>>;

export const reportChecks = [
  ["signature", "Validace G-podpisu"], ["declaration", "Předletová deklarace"],
  ["recorderApproval", "Způsobilost loggeru"], ["calibration", "Kalibrační doklad"],
  ["continuity", "Kontinuita letu"], ["propulsion", "Použití pohonu"], ["soloFlight", "Sólo let"],
  ["supplementalRecorderFiles", "Další záznamy"], ["guidanceFromOtherPilot", "Vedení jiným pilotem"],
  ["officialObserver", "Kontrola rozhodčím"],
] as const;

export type ReportCheckKey = typeof reportChecks[number][0];
export interface ReportCheck {
  status: "confirmed" | "concern";
  by: string;
  date: string;
  note: string;
}
export interface ReportSelection {
  claimId: ClaimId;
  choice: string;
  fingerprint: string;
  checks: Partial<Record<ReportCheckKey, ReportCheck>>;
}
export interface ReportAttachment {
  name: string;
  sha256: string;
  role: "calibration" | "additional_igc" | "other";
}
export interface ReportDraft {
  fields: ReportFields;
  selections: readonly ReportSelection[];
  attachments: readonly ReportAttachment[];
}
export interface ReportExport {
  form: typeof reportForm;
  appVersion: string;
  coreVersion: string;
  evaluationId: string;
  evaluationRevision: number;
  igcSha256: string;
  exportedAt: string;
  pdfSha256: string;
  rules: EvaluationSnapshot["rules"];
  heightCorrectionMode: EvaluationSnapshot["heightCorrectionMode"];
  appliedCalibrationRef: EvaluationSnapshot["appliedCalibrationRef"];
  draft: ReportDraft;
  sources?: ReportSources;
}
export const emptyReport: ReportDraft = { fields: {}, selections: [], attachments: [] };

const distanceTypes = {
  straight: "Přímá vzdálenost", goal: "Deklarovaný cíl", three_turnpoint: "3TP",
  out_and_return: "Návrat", triangle: "Trojúhelník",
};
const decimal = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 3 });
export const reportNumber = (n: number) => decimal.format(n).replaceAll("\u00a0", " ");

export function reportUnits(n: number | null, unit: ReportClaim["unit"]) {
  if (n === null) return "—";
  if (unit === "distance") return reportNumber(n / 1000) + " km";
  if (unit === "height") return reportNumber(n) + " m";
  const seconds = Math.round(Math.abs(n));
  const pad = (part: number) => String(part).padStart(2, "0");
  return (n < 0 ? "−" : "") + Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

export function evidenceUtc(point: PointEvidence) {
  if (point.timestampUtc) return point.timestampUtc.replace("T", " ").replace(/(?:\.000)?Z$/, " UTC");
  if (point.kind === "recorded") return point.clockUtc + " UTC · datum v IGC chybí";
  const seconds = Date.parse("1970-01-01T" + point.before.clockUtc + "Z") +
    Math.round((point.elapsedSeconds - point.before.elapsedSeconds) * 1000);
  return new Date(seconds).toISOString().slice(11, 23).replace(/\.000$/, "") + " UTC · datum v IGC chybí";
}

export function reportOptions(claim: ReportClaim, declaration: EvaluationSnapshot["originalDeclaration"]) {
  if (claim.variants.length) return claim.variants.map((variant) => {
    const route = [variant.startKind === "line" ? "páska" : "vypnutí",
      ...variant.turnpointOrder.map((point) => "OB" + point),
      variant.finishKind === "line" ? "páska" : "cílový fix"];
    return { id: "v:" + variant.id, label: [
      declaration && isDeclaredLineVariant(variant, declaration.route) && "Deklarace",
      distanceTypes[variant.type],
      route.join(" → "),
      reportUnits(variant.score?.officialM ?? null, claim.unit),
    ].filter(Boolean).join(" · ") };
  });
  return [
    { id: "result", label: "Výsledek hodnocení · " + reportUnits(claim.actual, claim.unit) },
    ...claim.measurementAlternatives.map((item, index) => ({
      id: "m:" + index, label: "Samostatný důkaz · " + reportUnits(item.value, claim.unit),
    })),
  ];
}

export function suggestedReportChoice(claim: ReportClaim, declaration: EvaluationSnapshot["originalDeclaration"]) {
  const preferred = defaultPerformanceVariant(claim, declaration, performancePresentation(claim).status);
  if (preferred) return "v:" + preferred.id;
  const independent = claim.measurementAlternatives.findIndex(({ issue, value }) =>
    issue === null && value !== null && value >= claim.threshold);
  return independent >= 0 ? "m:" + independent : "result";
}

export function reportProof(result: EvaluationSnapshot, claim: ReportClaim, choice: string) {
  const variant = claim.variants.find(({ id }) => "v:" + id === choice);
  const measurement = claim.measurementAlternatives.find((_, index) => "m:" + index === choice);
  if (!variant && !measurement && (choice !== "result" || claim.variants.length > 0)) return null;
  const points = variant?.points ?? measurement?.points ?? claim.points;
  const actual = variant ? variant.score?.officialM ?? null : measurement ? measurement.value : claim.actual;
  const measured = actual !== null && actual >= claim.threshold &&
    (claim.id !== "silver_distance" || (variant?.distanceFromRollM ?? -Infinity) >= claim.threshold);
  const scored = claim.variants.find(({ id }) => id === claim.selectedVariantId);
  const blockers = (claim.calculationBlockers ?? claim.reasons).filter((reason) => {
    if (variant && variant !== scored) return reason !== scored?.issue && reason !== performanceOutcomeNotes.shortOfRollDistance &&
      reason !== performanceOutcomeNotes.beyondHeightLossLimit;
    return true;
  });
  const gap = claim.evidence.continuityGap;
  const mainMeasurementGap = choice === "result" &&
    (claim.measurementAlternatives.length > 0 || (gap?.kind === "long_gap" && gap.affectsProof))
    ? "Důkaz zasahuje za dlouhou mezeru v záznamu." : null;
  const issues = [...new Set([...blockers, claim.evidence.calibration.issue, variant?.issue, measurement?.issue, mainMeasurementGap].filter(
    (issue): issue is string => !!issue))];
  const status = claim.satisfaction === "unsupported" ? "Nepodporováno"
    : issues.length || actual === null ? "K posouzení"
      : measured ? "Výpočtem splněno" : "Limit ve zvoleném důkazu nedosažen";
  const route = variant ? distanceTypes[variant.type] : null;
  const scope = [claim.searchCoverage.fromElapsedSeconds, claim.searchCoverage.toElapsedSeconds];
  const fingerprint = JSON.stringify([points, variant?.waypoints, variant?.score, variant?.distanceFromRollM,
    actual, claim.threshold, status, issues, claim.heightSource, claim.appliedCalibrationRef, claim.evidence,
    scope, result.rules.documents.map(({ id, sha256 }) => [id, sha256])]);
  return { claim, points, actual, status, issues, variant, route, fingerprint };
}

export function currentReportProof(result: EvaluationSnapshot, selection: ReportSelection) {
  const claim = result.performances?.claims.find(({ id }) => id === selection.claimId);
  const proof = claim && reportProof(result, claim, selection.choice);
  return proof?.fingerprint === selection.fingerprint ? proof : null;
}

export function reportCheckApplicable(claim: ReportClaim, key: ReportCheckKey) {
  const { evidence } = claim;
  return !(key === "declaration" && evidence.declaration.status === "exempt" ||
    key === "calibration" && evidence.calibration.status === "not_applicable" ||
    key === "guidanceFromOtherPilot" && evidence.guidanceFromOtherPilot === "not_applicable");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Neplatný formát uloženého hlášení.");
  return value as Record<string, unknown>;
}

const isText = (value: unknown) => typeof value === "string";
const isHash = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

export function isReportDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function reportFieldProblem(fields: ReportFields, result?: EvaluationSnapshot,
  proofPoints: NonNullable<ReturnType<typeof reportProof>>["points"] = []) {
  const validTime = (value: string) =>
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value) && isReportDate(value.slice(0, 10));
  const takeoff = fields.takeoffTime?.trim();
  const landingTime = fields.landingTime?.trim();
  if (landingTime && !validTime(landingTime)) return "Zadejte platné datum a čas přistání v UTC.";
  const release = result?.release?.selected?.evidence?.timestampUtc;
  if (takeoff) {
    if (!validTime(takeoff)) return "Zadejte platné datum a čas vzletu v UTC.";
    const time = Date.parse(takeoff + "Z");
    const landing = result?.performances?.landing?.timestampUtc;
    const roll = result?.performances?.rollStart?.timestampUtc;
    const uncertainty = takeoff.length === 16 ? 60_000 : 1000;
    if ((release && time > Date.parse(release)) || (landing && time > Date.parse(landing)) ||
        (roll && time + uncertainty <= Date.parse(roll)))
      return "Čas vzletu v UTC zadejte mezi začátek rozjezdu a vypnutí, nejpozději při přistání.";
  }
  if (landingTime) {
    const timeLimit = Date.parse(landingTime + "Z") + (landingTime.length === 16 ? 60_000 : 1000);
    const earliest = Math.max(release ? Date.parse(release) : -Infinity, takeoff ? Date.parse(takeoff + "Z") : -Infinity);
    if (timeLimit <= earliest) return "Čas přistání v UTC musí následovat po vzletu a vypnutí.";
    if (proofPoints.some(({ evidence, directionAfter }) => [evidence.timestampUtc, directionAfter?.timestampUtc].some(
      (timestamp) => timestamp && Date.parse(timestamp) >= timeLimit)))
      return "Čas přistání v UTC musí být nejdříve v čase posledního fixu použitého ve vybraných důkazech.";
  }
  if (fields.birthDate?.trim() && !isReportDate(fields.birthDate.trim())) return "Zadejte platné datum narození.";
  for (const value of [fields.takeoffElevation, fields.landingElevation]) {
    if (value?.trim() && (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()) || !Number.isFinite(Number(value))))
      return "Nadmořská výška místa vzletu nebo přistání musí být číslo v metrech.";
  }
  return null;
}

export function readReportDraft(value: unknown): ReportDraft {
  if (value === undefined) return emptyReport;
  const { fields, selections, attachments } = object(value);
  if (Object.entries(object(fields)).some(([key, field]) => !reportFields.some(([known]) => known === key) || !isText(field)) ||
      !Array.isArray(selections) || !Array.isArray(attachments))
    throw new Error("Neplatná uložená pole hlášení.");
  const fieldProblem = reportFieldProblem(fields as ReportFields);
  if (fieldProblem) throw new Error(fieldProblem);
  const used = new Set<unknown>();
  for (const raw of selections) {
    const { claimId, choice, fingerprint, checks } = object(raw);
    if (!performanceCatalog.some(({ id }) => id === claimId) || used.has(claimId) ||
        typeof choice !== "string" || !choice || typeof fingerprint !== "string" || !fingerprint)
      throw new Error("Neplatná uložená volba podmínky hlášení.");
    used.add(claimId);
    for (const [key, rawCheck] of Object.entries(object(checks))) {
      const { status, by, date, note } = object(rawCheck);
      if (!reportChecks.some(([known]) => known === key) || (status !== "confirmed" && status !== "concern") ||
          typeof by !== "string" || !by.trim() || typeof date !== "string" || !isReportDate(date) || !isText(note))
        throw new Error("Neplatná uložená kontrola hlášení.");
    }
  }
  for (const raw of attachments) {
    const { name, sha256, role } = object(raw);
    if (!isText(name) || !isHash(sha256) || (role !== "calibration" && role !== "additional_igc" && role !== "other"))
      throw new Error("Neplatná uložená příloha hlášení.");
  }
  return value as ReportDraft;
}
