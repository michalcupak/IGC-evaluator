import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { EvaluationSnapshot } from "./evaluation.js";
import { isPositionFix, isTimedFix, type Heights } from "./flight-evidence.js";
import type { Coordinates } from "./geodesy.js";
import type { IgcFix } from "./igc.js";
import type { PointEvidence } from "./performance-distance.js";
import { performanceRouteLabels } from "./performance-presentation.js";
import {
  currentReportProof, evidenceUtc, readReportDraft, reportCheckApplicable, reportChecks, reportFieldProblem, reportFields, reportForm,
  reportNumber, reportUnits,
  type ReportCheckKey, type ReportDraft, type ReportExport, type ReportField, type ReportSelection,
} from "./report-model.js";
import { reportSourceLabels, type ReportSources } from "./report-prefill.js";
import { sha256Hex } from "./sha256.js";

interface ReportInput {
  result: EvaluationSnapshot;
  draft: ReportDraft;
  sources?: ReportSources;
  flightName: string;
  fixes: readonly IgcFix[];
  fontBytes: Uint8Array;
  calibratedHeights?: Heights;
  appVersion: string;
  exportedAt: string;
}

type Proof = NonNullable<ReturnType<typeof currentReportProof>>;
type Item = { proof: Proof; selection: ReportSelection };
const ink = rgb(.13, .18, .19);
const secondary = rgb(.25, .31, .32);
const border = rgb(.67, .72, .72);
const tint = rgb(.93, .95, .95);
const accent = rgb(.04, .35, .29);
const [width, height] = PageSizes.A4;
const margin = 36;
const contentWidth = width - 2 * margin;
const bottom = 53;
const missing = "—";
const sources = { pressure_raw: "Původní tlaková výška", pressure_calibrated: "Kalibrovaná tlaková výška", gnss_pr: "Výška GNSS z PR" };

function heightOf(point: PointEvidence, source: Proof["claim"]["heightSource"]) {
  return source === "pressure_raw" ? point.pressureRawM : source === "pressure_calibrated" ? point.pressureCalibratedM
    : source === "gnss_pr" ? point.gnssM : null;
}

function location(coordinates: Coordinates | null) {
  return coordinates ? coordinates.lat.toFixed(7) + "°, " + coordinates.lon.toFixed(7) + "°" : missing;
}

function dateAndTime(value: string) {
  return value === missing ? missing : value.replace("T", " · ") + " UTC";
}

function pointText(point: PointEvidence) {
  const fix = point.kind === "recorded" ? "fix #" + point.fixIndex + " · řádek " + point.lineNumber
    : "interpolace " + point.fraction.toFixed(6) + " · fixy #" + point.before.fixIndex + "/#" + point.after.fixIndex +
      " · řádky " + point.before.lineNumber + "/" + point.after.lineNumber;
  return evidenceUtc(point) + " · " + location(point.coordinates) + " · " + fix;
}

function pointFixes(point: PointEvidence) {
  return point.kind === "recorded" ? [point] : [point.before, point.after];
}

class Layout {
  page: PDFPage;
  y = height - margin;
  constructor(readonly document: PDFDocument, readonly font: PDFFont) {
    this.page = document.addPage(PageSizes.A4);
  }

  next() {
    this.page = this.document.addPage(PageSizes.A4);
    this.y = height - margin;
  }

  fit(space: number) {
    if (this.y - space < bottom) this.next();
  }

  draw(text: string, x: number, y: number, size: number, color = ink) {
    this.page.drawText(text.normalize("NFC"), { x, y, size, font: this.font, color });
  }

  lines(text: string, size: number, limit = contentWidth) {
    const lines: string[] = [];
    let line = "";
    for (const word of text.normalize("NFC").trim().split(/\s+/)) {
      if (line && this.font.widthOfTextAtSize(line + " " + word, size) > limit) {
        lines.push(line);
        line = "";
      }
      if (this.font.widthOfTextAtSize(word, size) <= limit) line += (line ? " " : "") + word;
      else {
        for (const letter of word) {
          if (line && this.font.widthOfTextAtSize(line + letter, size) > limit) {
            lines.push(line);
            line = "";
          }
          line += letter;
        }
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  paragraph(text: string, size = 10, color = ink) {
    for (const line of this.lines(text, size)) {
      this.fit(size + 5);
      this.y -= size + 4;
      this.draw(line, margin, this.y, size, color);
    }
    this.y -= 4;
  }

  band(title: string) {
    this.fit(50);
    this.y -= 22;
    this.page.drawRectangle({ x: margin, y: this.y, width: contentWidth, height: 18, color: tint });
    this.draw(title, margin + 7, this.y + 5, 10, accent);
    this.y -= 3;
  }

  row(title: string, value: string) {
    const size = 9;
    const labelWidth = 147;
    const rowHeight = 19;
    this.y -= rowHeight;
    this.page.drawRectangle({ x: margin, y: this.y, width: contentWidth, height: rowHeight,
      borderColor: border, borderWidth: .45 });
    this.page.drawLine({ start: { x: margin + labelWidth, y: this.y }, end: { x: margin + labelWidth, y: this.y + rowHeight },
      color: border, thickness: .45 });
    this.draw(title, margin + 7, this.y + 5, size, secondary);
    this.draw(value, margin + labelWidth + 7, this.y + 5, size);
  }

  graph(title: string, series: readonly (readonly [number, number][])[],
    markers: readonly { point: [number, number]; number: number }[],
    equalScale = false) {
    const all = [...series.flat(), ...markers.map(({ point }) => point)];
    if (all.length < 2) return;
    this.fit(153);
    this.paragraph(title, 9, secondary);
    const x = margin;
    const y = this.y - 115;
    const w = contentWidth;
    const h = 112;
    const [left, right, low, high] = all.reduce(([a, b, c, d], [lon, lat]) =>
      [Math.min(a, lon), Math.max(b, lon), Math.min(c, lat), Math.max(d, lat)], [Infinity, -Infinity, Infinity, -Infinity]);
    const sx = (w - 24) / Math.max(1e-8, right - left);
    const sy = (h - 24) / Math.max(1e-8, high - low);
    const px = equalScale ? Math.min(sx, sy) : sx;
    const py = equalScale ? Math.min(sx, sy) : sy;
    const at = ([a, b]: readonly [number, number]) => ({
      x: x + w / 2 + (a - (left + right) / 2) * px, y: y + h / 2 + (b - (low + high) / 2) * py,
    });
    this.page.drawRectangle({ x, y, width: w, height: h, borderColor: border, borderWidth: .6 });
    series.forEach((line, index) => {
      for (let i = 1; i < line.length; i++) this.page.drawLine({ start: at(line[i - 1]!), end: at(line[i]!),
        color: index === 0 && equalScale ? secondary : accent, thickness: .7, dashArray: index === 0 && equalScale ? [4, 3] : undefined });
    });
    const labels: { x: number; y: number; numbers: number[] }[] = [];
    for (const marker of markers) {
      const point = at(marker.point);
      this.page.drawCircle({ ...point, size: 2.8, color: ink });
      const nearby = labels.find((label) => Math.hypot(label.x - point.x, label.y - point.y) < 11);
      if (nearby) nearby.numbers.push(marker.number);
      else labels.push({ ...point, numbers: [marker.number] });
    }
    for (const label of labels) {
      const numbers = label.numbers.join("/");
      const labelWidth = this.font.widthOfTextAtSize(numbers, 8);
      this.draw(numbers, Math.min(label.x + 4, margin + contentWidth - labelWidth - 3), label.y + 4, 8);
    }
    this.y = y - 5;
  }
}

function appendSeries(lines: [number, number][][], sample: [number, number], continuous: boolean) {
  if (!continuous || !lines.length) lines.push([]);
  lines.at(-1)!.push(sample);
}

function graphProof(layout: Layout, proof: Proof, fixes: readonly IgcFix[], calibration: Heights | undefined) {
  const { points, variant, claim } = proof;
  if (points.length < 2) return;
  const from = points[0]!.evidence.elapsedSeconds;
  const to = points.at(-1)!.evidence.elapsedSeconds;
  if (to < from) return;
  const origin = points.find(({ evidence }) => evidence.coordinates)?.evidence.coordinates;
  const project = ({ lon, lat }: Coordinates): [number, number] => {
    const delta = lon - (origin?.lon ?? 0);
    return [(delta - Math.round(delta / 360) * 360) * Math.cos((origin?.lat ?? 0) * Math.PI / 180), lat];
  };
  const map: [number, number][][] = [variant?.waypoints.map(project) ?? []];
  const profile: [number, number][][] = [];
  const step = Math.max(1, (to - from) / 750);
  let prevPosition: number | null = null;
  let prevHeight: number | null = null;
  let priorPosition: number | null = null;
  let priorHeight: number | null = null;
  const markerSource = claim.heightSource === "gnss_pr" ? "gnss_pr"
    : claim.heightSource === "pressure_calibrated" && calibration ? "pressure_calibrated" : "pressure_raw";
  for (const fix of fixes) {
    if (!isTimedFix(fix)) continue;
    const time = fix.time.elapsedSeconds;
    if (time < from) continue;
    if (time > to) break;
    if (isPositionFix(fix)) {
      if (priorPosition !== null && time - priorPosition > 60) prevPosition = null;
      if (prevPosition === null || time - prevPosition >= step) {
        appendSeries(map, project(fix.coordinates), prevPosition !== null);
        prevPosition = time;
      }
      priorPosition = time;
    } else { priorPosition = null; prevPosition = null; }
    const altitude = markerSource === "gnss_pr" ? isPositionFix(fix) ? fix.gnssM : null
      : markerSource === "pressure_calibrated" ? calibration!.at(fix.pressureM).heightM : fix.pressureM;
    if (altitude !== null) {
      if (priorHeight !== null && time - priorHeight > 60) prevHeight = null;
      if (prevHeight === null || time - prevHeight >= step) {
        appendSeries(profile, [time, altitude], prevHeight !== null);
        prevHeight = time;
      }
      priorHeight = time;
    } else { priorHeight = null; prevHeight = null; }
  }
  const mapMarkers = points.flatMap(({ evidence }, i) => evidence.coordinates ? [{ point: project(evidence.coordinates), number: i + 1 }] : []);
  if (origin && (variant || map.some((line) => line.length > 1)))
    layout.graph("Schéma polohové stopy a důkazních bodů · sever nahoře", map, mapMarkers, true);
  const heightMarkers = points.flatMap(({ evidence }, i) => {
    const altitude = heightOf(evidence, markerSource);
    return altitude === null ? [] : [{ point: [evidence.elapsedSeconds, altitude] as [number, number], number: i + 1 }];
  });
  const samples = profile.flat();
  if (samples.length > 1) {
    const altitude = samples.reduce(([lo, hi], [, sample]) => [Math.min(lo, sample), Math.max(hi, sample)], [Infinity, -Infinity]);
    layout.graph("Barogram · " + sources[markerSource] + " · " + reportNumber(altitude[0]!) + " až " +
      reportNumber(altitude[1]!) + " m · zleva doprava čas v UTC", profile, heightMarkers);
  }
}

function checkText({ proof, selection }: Item, key: ReportCheckKey) {
  if (!reportCheckApplicable(proof.claim, key)) return "Nevztahuje se k podmínce";
  const check = selection.checks[key];
  const state = check?.status === "confirmed" ? "Ověření zapsáno hodnotitelem" : check?.status === "concern" ? "Výhrada" : "Otevřeno";
  const automatic = proof.claim.evidence;
  const issue = key === "calibration" ? automatic.calibration.issue : key === "recorderApproval" ? automatic.recorderApproval.requirement
    : key === "continuity" && automatic.continuityGap ? "Nejdelší zjištěná mezera " + automatic.continuityGap.seconds + " s" +
      ((proof.points.at(-1)?.evidence.elapsedSeconds ?? Infinity) <= automatic.continuityGap.before.elapsedSeconds ? " · za koncem tohoto důkazu" : "")
      : key === "declaration" && automatic.declaration.status === "late_recorded_declaration" ? "Pozdní deklarace"
        : key === "declaration" && automatic.declaration.status === "flight_date_conflict" ? "Rozporná data deklarace"
          : key === "soloFlight" && automatic.secondCrewLines.length ? "V IGC je uveden další člen posádky" : null;
  return [state, check?.by, check?.date, check?.note, issue].filter(Boolean).join(" · ");
}

export async function createFlightReport(input: ReportInput) {
  const { result, fixes, flightName, appVersion, exportedAt } = input;
  const draft = readReportDraft(input.draft);
  if (!draft.selections.length) throw new Error("Vyberte alespoň jednu podmínku pro hlášení.");
  const items = draft.selections.map((selection): Item => {
    const proof = currentReportProof(result, selection);
    if (!proof) throw new Error("Znovu potvrďte výběr podmínek po přepočtu hodnocení.");
    return { proof, selection };
  });
  const fieldProblem = reportFieldProblem(draft.fields, result, items.flatMap(({ proof }) => proof.points));
  if (fieldProblem) throw new Error(fieldProblem);
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  document.setTitle("Hlášení o splnění podmínky výkonného plachtaře");
  document.setCreator("IGC Evaluator");
  document.setCreationDate(new Date(exportedAt));
  document.setModificationDate(new Date(exportedAt));
  const font = await document.embedFont(input.fontBytes, { subset: true });
  const layout = new Layout(document, font);
  const fields = draft.fields;
  const fieldSources = input.sources;
  const fieldValue = (key: ReportField) => fields[key]?.trim() || missing;
  const fieldLabel = (key: ReportField): string => reportFields.find(([field]) => field === key)![1];
  const overflow: [string, string][] = [];
  function formRow(label: string, value: string) {
    const lines = layout.lines(value, 9, contentWidth - 163);
    if (lines.length > 1) {
      overflow.push([label, value]);
      layout.row(label, "Viz doplnění formuláře");
    } else layout.row(label, lines[0] ?? missing);
  }
  function field(key: ReportField, label = fieldLabel(key)) {
    formRow(label, fieldValue(key));
  }
  function elevation(key: "takeoffElevation" | "landingElevation") {
    const value = fields[key]?.trim();
    if (!value) return "";
    const source = fieldSources?.[key];
    if (source === "pressure_raw" || source === "pressure_calibrated")
      return reportNumber(Number(value)) + " m (" + sources[source].toLowerCase() + ")";
    return value + " m n. m.";
  }
  function signature(label: string, name: string) {
    const full = name.trim() || missing;
    const lines = layout.lines(full, 9, 195);
    if (lines.length > 1) overflow.push([label, full]);
    layout.row(label, lines.length > 1 ? "Viz doplnění formuláře" : lines[0] ?? missing);
    layout.page.drawLine({ start: { x: 398, y: layout.y + 5 }, end: { x: width - margin - 10, y: layout.y + 5 },
      color: border, thickness: .6, dashArray: [1, 2] });
  }
  const release = result.release.selected?.evidence ?? null;
  const roll = result.performances?.rollStart ?? null;
  const landing = result.performances?.landing ?? null;
  const source = result.heightCorrectionMode === "pressure_raw" ? sources.pressure_raw : sources.pressure_calibrated;
  const summary = (unit: Proof["claim"]["unit"]) => {
    const matches = items.filter(({ proof }) => proof.claim.unit === unit);
    if (!matches.length) return missing;
    const values = matches.map(({ proof }) => reportUnits(proof.actual, unit));
    return values.every((value) => value === values[0]) ? values[0]! +
      (matches.some(({ proof }) => proof.status !== "Výpočtem splněno") ? " · k posouzení" : "") : "Viz jednotlivé podmínky";
  };

  layout.paragraph("Hlášení o splnění podmínky výkonného plachtaře", 18, accent);
  layout.paragraph("Podklad ke kontrole rozhodčím · " + (result.igc.flightDate ?? "Datum letu chybí") + " · revize " + result.revision, 9, secondary);
  formRow("Podmínky k posouzení", items.map(({ proof }) => proof.claim.name).join(" · "));
  layout.band("Pilot, kluzák a zapisovače");
  field("pilot", "Jméno a příjmení");
  field("birthDate");
  field("address");
  field("pilotLicense", "Číslo pilotního průkazu");
  field("badge");
  field("glider", "Kluzák · typ a značka");
  formRow("GNSS Flight Recorder", [fields.logger, fields.secondLogger].filter(Boolean).join(" · ") || missing);
  layout.band("Vzlet, odlet a přistání");
  field("launchMethod");
  const towDuration = fields.towDuration && fields.towDuration + (fieldSources?.towDuration && !fields.launchMethod?.trim() ? " (při aerovleku)" : "");
  formRow("Vlek · letoun, pilot, doba", [fields.towAircraft, fields.towPilot, towDuration].filter(Boolean).join(" · ") || missing);
  formRow("Vzlet · místo a výška", [fields.takeoffPlace, elevation("takeoffElevation")].filter(Boolean).join(" · ") || missing);
  formRow("Vzlet · datum a čas", fields.takeoffTime === undefined && roll && !roll.timestampUtc ? evidenceUtc(roll)
    : dateAndTime(fieldValue("takeoffTime")));
  formRow("Vypnutí · čas a souřadnice", release ? evidenceUtc(release) + " · " + location(release.coordinates) : missing);
  formRow("Přistání · místo a výška", [fields.landingPlace ?? (landing && location(landing.coordinates)),
    elevation("landingElevation")].filter(Boolean).join(" · ") || missing);
  formRow("Přistání · datum a čas", fields.landingTime === undefined ? landing ? evidenceUtc(landing) : missing
    : dateAndTime(fieldValue("landingTime")));
  const distanceItems = items.filter(({ proof }) => proof.claim.unit === "distance");
  const singleRoute = distanceItems.length === 1 ? distanceItems[0]!.proof.variant : null;
  if (singleRoute) {
    const names = performanceRouteLabels(singleRoute, result.originalDeclaration);
    const routePoints = singleRoute.points.slice(-singleRoute.waypoints.length);
    for (const [index, point] of routePoints.entries()) {
      const label = index === 0 ? "Sportovní odlet" : index === routePoints.length - 1 ? "Sportovní cíl" : "Otočný bod " + index;
      formRow(label, names[index] + " · " + evidenceUtc(point.evidence));
    }
  } else if (distanceItems.length) formRow("Odlet, OB a sportovní cíl", "Viz důkazy vzdálenostních podmínek");
  layout.band("Trvání letu, výška a vzdálenost");
  formRow("Vytrvalost", summary("duration"));
  formRow("Převýšení", summary("height"));
  formRow("Započtená vzdálenost", summary("distance"));
  formRow("Vyhodnotil", fieldValue("evaluator"));
  layout.band("Potvrzení údajů a podpisy");
  signature("Pilot kluzáku", fieldValue("pilot"));
  signature("Pilot vlečného letounu", fieldValue("towPilot"));
  signature("Rozhodčí", [fields.observer, fields.observerLicense && "č. průk. " + fields.observerLicense].filter(Boolean).join(" · "));
  formRow("Přílohy", "Důkazní strany a seznam dokladů jsou součástí tohoto PDF.");

  layout.next();
  layout.paragraph("Doplňující údaje a přílohy", 17, accent);
  layout.paragraph("Let " + flightName + " · SHA-256 IGC " + result.igc.sha256);
  layout.paragraph("Hodnocení " + result.id + " · revize " + result.revision + " · jádro " + result.coreVersion +
    " · aplikace " + appVersion + " · formulář " + reportForm.version);
  layout.paragraph("Vytvořeno " + exportedAt.replace("T", " ").replace("Z", " UTC") + " · " + source);
  for (const rule of result.rules.documents) layout.paragraph(rule.id + " · " + rule.edition + " · SHA-256 " + rule.sha256, 9);
  if (result.appliedCalibrationRef) {
    const ref = result.appliedCalibrationRef;
    layout.paragraph("Použitá kalibrace " + ref.id + " · revize " + ref.revision + " · SHA-256 dokladu " + ref.sourceSha256);
    if (!draft.attachments.some(({ sha256 }) => sha256 === ref.sourceSha256))
      layout.paragraph("Doklad použité kalibrace chybí v seznamu souborů k předání.", 9);
  }
  if (fields.observerContact) layout.paragraph("Kontakt rozhodčího · " + fields.observerContact);
  if (fieldSources?.takeoffTime === "rollStart")
    layout.paragraph("Čas vzletu je předvyplněn časem zvoleného začátku rozjezdu.", 9);
  if (landing && fields.landingTime?.trim() && fieldSources?.landingTime !== "landing" &&
      fields.landingTime.trim() !== landing.timestampUtc?.slice(0, 19))
    layout.paragraph("Zvolený fix přistání · " + evidenceUtc(landing), 9);
  for (const key of ["takeoffElevation", "landingElevation"] as const) {
    const source = fieldSources?.[key];
    if (source) layout.paragraph(fieldLabel(key) + " · " + reportSourceLabels[source], 9);
  }
  for (const [label, value] of overflow) layout.paragraph(label + " · " + value);
  const missingFields = (["pilot", "birthDate", "address", "pilotLicense", "glider", "logger", "launchMethod", "takeoffPlace",
    "takeoffElevation", "takeoffTime", "landingElevation", "observer", "observerLicense"] as const)
    .filter((key) => fieldValue(key) === missing).map(fieldLabel);
  if (!landing) missingFields.push("Zvolený fix přistání");
  if (!release) missingFields.push("Zvolený fix vypnutí");
  if (missingFields.length) layout.paragraph("K doplnění při kontrole · " + missingFields.join(" · "));
  layout.band("Soubory k předání s PDF");
  layout.paragraph("Původní IGC · " + flightName + " · SHA-256 " + result.igc.sha256, 9);
  for (const file of draft.attachments) {
    const roles = { calibration: "Kalibrační doklad", additional_igc: "Doplňkový IGC", other: "Další doklad" };
    layout.paragraph(roles[file.role] + " · " + file.name + " · SHA-256 " + file.sha256, 9);
  }

  for (const item of items) {
    const { proof } = item;
    const { claim, points, variant } = proof;
    layout.next();
    layout.paragraph(claim.name, 17, accent);
    layout.paragraph(proof.status + " · výsledek " + reportUnits(proof.actual, claim.unit) + " · požadavek " +
      reportUnits(claim.threshold, claim.unit));
    if (claim.id === "diploma" && proof.actual !== null && proof.actual >= claim.threshold) {
      layout.paragraph("Stupeň podle zvolené varianty · " + reportUnits(Math.floor(proof.actual / 250_000) * 250_000, "distance"));
    }
    if (proof.route) layout.paragraph(proof.route + (variant?.turnpointOrder.length ? " · deklarované OB " + variant.turnpointOrder.join(" → ") : ""));
    if (claim.heightSource) layout.paragraph("Výškový zdroj · " + sources[claim.heightSource]);
    if (variant?.score) {
      const score = variant.score;
      layout.paragraph("Délka trati " + reportUnits(variant.courseM, "distance") + " · srážka za zóny " +
        reportUnits(score.zoneDeductionM, "distance") + " · výšková srážka " + reportUnits(score.heightDeductionM, "distance") +
        " · ztráta výšky " + reportUnits(score.lossM, "height") + " · mez " + reportUnits(score.limitM, "height"));
    }
    if (variant?.distanceFromRollM != null) layout.paragraph("Vzdálenost od rozjezdu · " + reportUnits(variant.distanceFromRollM, "distance"));
    for (const issue of proof.issues) layout.paragraph(issue, 9);
    layout.paragraph("Pravidla · " + claim.citations.map(({ document, article }) => document + " " + article).join(" · "), 9);
    if (!claim.searchCoverage.complete) layout.paragraph("Rozsah hledání je omezený. " + claim.searchCoverage.notes.join(" "), 9);
    if (variant) {
      const names = performanceRouteLabels(variant, result.originalDeclaration);
      layout.band("Traťové body použité pro výpočet vzdálenosti");
      for (const [index, coordinates] of variant.waypoints.entries())
        layout.paragraph(names[index] + " · " + location(coordinates), 9);
    }
    if (points.length) layout.band("Důkazní body");
    for (const [index, point] of points.entries()) {
      const line = pointText(point.evidence);
      const altitude = heightOf(point.evidence, claim.heightSource);
      layout.paragraph((index + 1) + ". " + point.name + " · " + line +
        (altitude === null ? "" : " · " + reportUnits(altitude, "height")), 9);
      if (point.directionAfter) layout.paragraph("Směr průletu · fix #" + point.directionAfter.fixIndex +
        " · řádek " + point.directionAfter.lineNumber, 8, secondary);
      for (const alternative of point.alternativeCrossings ?? [])
        layout.paragraph("Další doložený průlet · " + pointText(alternative.evidence), 8, secondary);
    }
    graphProof(layout, proof, fixes, input.calibratedHeights);
    layout.band("Kontroly pro rozhodčího");
    for (const [key, title] of reportChecks) layout.paragraph(title + " · " + checkText(item, key), 9);
  }
  const pages = document.getPages();
  for (const [index, page] of pages.entries()) {
    page.drawLine({ start: { x: margin, y: 30 }, end: { x: width - margin, y: 30 }, color: border, thickness: .5 });
    page.drawText("IGC Evaluator · revize " + result.revision + " · strana " + (index + 1) + "/" + pages.length,
      { x: margin, y: 18, size: 8, font, color: secondary });
  }
  const pdf = new Uint8Array(await document.save());
  const record: ReportExport = {
    form: reportForm, appVersion, coreVersion: result.coreVersion, evaluationId: result.id, evaluationRevision: result.revision,
    igcSha256: result.igc.sha256, exportedAt, pdfSha256: await sha256Hex(pdf), rules: result.rules,
    heightCorrectionMode: result.heightCorrectionMode, appliedCalibrationRef: result.appliedCalibrationRef, draft,
    ...(fieldSources && { sources: fieldSources }),
  };
  // Archive evidence comes from the same immutable flight record as the printout.
  for (const { proof } of items) for (const { evidence } of proof.points) {
    for (const fix of pointFixes(evidence)) {
      const original = fixes[fix.fixIndex];
      if (!original || original.raw !== fix.raw || original.lineNumber !== fix.lineNumber)
        throw new Error("Důkazní fix hlášení nesouhlasí s původním IGC.");
    }
  }
  return { pdf, record };
}
export type FlightReport = Awaited<ReturnType<typeof createFlightReport>>;
