import { useMemo, useState } from "react";
import type { ConfirmedCalibration } from "../../src/calibration.js";
import { eventIndex, eventKinds, type EventKind } from "../../src/evaluation-events.js";
import type { EvaluationSelections, EvaluationSnapshot } from "../../src/evaluation.js";
import { emptyFixMetrics, fixMetrics } from "../../src/fix-metrics.js";
import { isPositionFix, isTimedFix, recordedEvidence } from "../../src/flight-evidence.js";
import type { IgcFix } from "../../src/igc.js";
import type { DistanceVariant } from "../../src/performance-distance.js";
import { pressureHeights } from "../../src/pressure.js";
import { eventNames, evidenceTime, FlightEvents, type EventCandidate, type FixEvidence, type FlightEvent } from "./flight-events.js";
import { FlightMap } from "./flight-map.js";
import { FlightProfile, fixFocus, type Focus, type ProfileEvent, type WindowRange } from "./flight-plots.js";
import { PerformancePanel } from "./performance-panel.js";
import type { FlightData } from "./flight-worker.js";
import { useOnline, useTerrain } from "./terrain.js";
import { fmt, FullscreenButton, km, useFullscreenPanel } from "./ui.js";

const calculationStatuses: Record<EvaluationSnapshot["claims"][number]["calculationStatus"], string> = {
  altitude_scope_unsupported: "Výška mimo rozsah profilu",
  height_time_ambiguity: "Rozporné výšky ve stejném čase",
  unavailable: "Výpočet čeká na údaje",
  time_ambiguity: "Čas záznamu vyžaduje kontrolu",
  raw_analysis_only: "Analýza z původních výšek",
  local_rules_only: "Podmíněný výsledek podle lokální sady",
  conditional: "Podmíněný výsledek",
};
const eligibilityLabels: Record<string, string> = {
  before_release: "Před vypnutím", after_end: "Po konci úseku", eligible: "Použitelné", in_window: "V úseku",
  needs_position_review: "Rozporné polohy", needs_gap_review: "Mezera k posouzení", release_required: "Čeká na vypnutí",
  no_complete_route: "Bez navazující trati", before_required_turnpoints: "Před dosažením obou OB",
};

function displayedRules({ id, edition, effectiveFrom, documentDate }: EvaluationSnapshot["rules"]["documents"][number]) {
  const name = id.startsWith("SC3B-") ? "Annex B" : id.startsWith("SC3C-") ? "Annex C" : id.startsWith("SC3-") ? "Section 3" : id;
  const date = effectiveFrom ?? documentDate;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { name, date: edition };
  const [year, month, day] = date.split("-").map(Number);
  return { name, date: (effectiveFrom ? "účinné od " : "vydání ") + `${day}. ${month}. ${year}` };
}

function recordedStatus(value: string) {
  return value === "manual_override" ? "Ruční volba" : value === "confirmed" ? "Potvrzeno" : "Kandidát";
}

export interface MapLayers {
  readonly basemap: boolean;
  readonly terrainEnabled: boolean;
}

export function FlightView({ flight, result, calibration, archived, busy, mapLayers, onMapLayers, onChange, onEvent }:
  { flight: FlightData; result: EvaluationSnapshot; calibration: ConfirmedCalibration | null;
    archived: boolean; busy: boolean; mapLayers: MapLayers; onMapLayers: (layers: MapLayers) => void;
    onChange: (selections: EvaluationSelections) => void;
    onEvent: (kind: EventKind, index: number | null, status: "confirmed" | "manual_override") => void }) {
  const [current, setCurrent] = useState<Focus | null>(null);
  const [range, setRange] = useState<WindowRange | null>(null);
  const [mapRange, setMapRange] = useState<WindowRange | null>(null);
  const [evidence, setEvidence] = useState<FixEvidence | null>(null);
  const [performanceMap, setPerformanceMap] = useState<{ revision: number; variant: DistanceVariant | null } | null>(null);
  const { basemap, terrainEnabled } = mapLayers;
  const [mapReset, setMapReset] = useState(0);
  const panel = useFullscreenPanel();
  const online = useOnline();
  const terrain = useTerrain(flight.fixes, terrainEnabled, online);
  const first = flight.fixes.find((fix) => fix.time?.elapsedSeconds != null);
  const last = flight.fixes.findLast((fix) => fix.time?.elapsedSeconds != null);
  const focus = useMemo(() => current ?? (first ? fixFocus(first) : null), [current, first]);
  const fix = focus ? flight.fixes[focus.fixIndex] : null;
  const claim = result.claims[0];
  const course = claim?.course;
  const chosen = course?.selected;
  const { selections } = result;
  const activeVariant = performanceMap?.revision === result.revision ? performanceMap.variant : undefined;

  function zoomAt(time: number, size = 180) {
    const from = first?.time?.elapsedSeconds ?? time;
    const to = last?.time?.elapsedSeconds ?? time;
    if (to - from <= size) { setRange(null); setMapRange(null); return; }
    const start = Math.max(from, Math.min(time - size / 2, to - size));
    const nearby: WindowRange = [start, start + size];
    setRange(nearby);
    setMapRange(nearby);
  }

  function selectFix(next: IgcFix) {
    const point = fixFocus(next);
    setCurrent(point);
    setEvidence(null);
    if (point.elapsed !== null && range && (point.elapsed < range[0] || point.elapsed > range[1])) {
      zoomAt(point.elapsed, range[1] - range[0]);
    }
  }

  function selectEvidence(next: FixEvidence) {
    const selectedFix = next.kind === "recorded" ? flight.fixes[next.fixIndex] : null;
    const hasUsableCoordinates = selectedFix && isPositionFix(selectedFix) &&
      !result.statistics.continuity.position.conflictingFixes.some(({ elapsedSeconds }) => elapsedSeconds === next.elapsedSeconds);
    setEvidence(next);
    setCurrent({
      elapsed: next.elapsedSeconds,
      coordinates: next.kind === "interpolated" || hasUsableCoordinates ? next.coordinates : null,
      kind: next.kind,
      fixIndex: next.kind === "recorded" ? next.fixIndex : next.representativeFix.fixIndex,
    });
    zoomAt(next.elapsedSeconds);
  }

  const crossings: FlightEvent[] = [];
  if (chosen) {
    crossings.push({ name: "VBT · " + (course && "route" in course ? course.route?.[0]?.name ?? "Start" : "Start"),
      shortName: "VBT", evidence: chosen.start.evidence, state: recordedStatus(chosen.start.status) });
    for (const turn of chosen.turnpoints) if (turn.selected) crossings.push({
      name: "OB " + turn.order + " · " + turn.waypoint.name, shortName: "OB " + turn.order, evidence: turn.selected,
      state: turn.selectedZone === "sector" ? "Sektor" : "Cylindr",
    });
    crossings.push({ name: "KBT · " + (course && "route" in course ? course.route?.at(-1)?.name ?? "Cíl" : "Cíl"),
      shortName: "KBT", evidence: chosen.finish.evidence, state: recordedStatus(chosen.finish.status) });
  }

  const releaseCandidates: EventCandidate[] = [
    ...result.release.proposals.logger.flatMap(({ evidence }) => evidence ? [{ evidence, note: "Začátek bezmotorového letu z loggeru",
      samples: result.release.proposals.manoeuvres.find((proposal) => proposal.evidence.fixIndex === evidence.fixIndex)?.samples }] : []),
    ...result.release.proposals.manoeuvres.map((proposal) => ({ evidence: proposal.evidence,
      note: "Začátek manévru · změna směru " + fmt(proposal.metrics.turnDeg, "°") +
        (proposal.metrics.dropM !== null ? " · pokles " + fmt(proposal.metrics.dropM, "m") : ""), samples: proposal.samples })),
  ];
  const canUseFix = !!fix && focus?.kind === "recorded" && isPositionFix(fix);
  const canUseEnd = !!fix && focus?.kind === "recorded" && isTimedFix(fix);
  const paintedRaw = evidence ? evidence.pressureRawM : fix?.pressureM;
  const paintedGnss = evidence ? evidence.gnssM : fix?.gnssM;
  const heights = calibration && pressureHeights(flight.recorder, { heightCorrectionMode: "pressure_calibrated", calibration });
  let paintedCorrected: number | null = null;
  if (archived && evidence) {
    paintedCorrected = evidence.pressureCalibratedM;
  } else if (heights) {
    const at = (pressure: number | null) => heights.at(pressure).heightM;
    if (evidence?.kind === "interpolated") {
      const { before, after, fraction } = evidence;
      paintedCorrected = fraction === 0 ? at(before.pressureRawM)
        : fraction === 1 ? at(after.pressureRawM)
        : heights.between(before.pressureRawM, after.pressureRawM, fraction).heightM;
    } else {
      paintedCorrected = at(paintedRaw ?? null);
    }
  } else if (result.heightCorrectionMode === "pressure_calibrated") {
    paintedCorrected = evidence?.pressureCalibratedM ?? null;
  }

  const calibrated = result.heightCorrectionMode === "pressure_calibrated";
  const displayHeights = heights || pressureHeights(flight.recorder);
  const rollIndex = eventIndex(selections, "rollStart");
  const rollFix = rollIndex === null ? null : flight.fixes[rollIndex];
  const selectedEvents = {
    rollStart: result.performances?.rollStart ?? (rollFix && isPositionFix(rollFix) ? recordedEvidence(rollFix, displayHeights) : null),
    release: result.release.selected?.evidence ?? null,
    end: result.end?.evidence ?? null,
    landing: result.performances?.landing ?? null,
  };
  const manualEvents = eventKinds.map((kind): FlightEvent => {
    const proposals = kind === "release" ? releaseCandidates : result.eventProposals?.[kind] ?? [];
    const candidateIndices = new Set<number>();
    const candidates = proposals.filter((proposal) => {
      if (candidateIndices.has(proposal.evidence.fixIndex)) return false;
      candidateIndices.add(proposal.evidence.fixIndex);
      return true;
    });
    const selected = selectedEvents[kind];
    const primary = selected ?? candidates[0]?.evidence ?? null;
    const status = kind === "release" ? selections.release?.status :
      selected && selections.confirmedEvents?.[kind] === selected.fixIndex ? "confirmed" : "manual_override";
    const releaseTime = selectedEvents.release?.elapsedSeconds;
    const timeProblem = releaseTime != null && selected && (kind === "rollStart" && selected.elapsedSeconds >= releaseTime
      ? "Rozjezd musí předcházet vypnutí" : kind === "landing" && selected.elapsedSeconds <= releaseTime
        ? "Přistání musí následovat po vypnutí" : null);
    return { name: eventNames[kind], shortName: kind === "rollStart" ? "Rozjezd" : eventNames[kind], evidence: primary,
      state: timeProblem || (selected ? recordedStatus(status ?? "manual_override") : primary ? "Návrh" : "Neurčeno"),
      editable: { kind, selected: selected !== null, candidates } };
  });
  const events = [...manualEvents.slice(0, 2), ...crossings, ...manualEvents.slice(2)];
  if (result.statistics.gain?.selected) events.push(
    { name: "Převýšení · dolní bod", shortName: "Převýšení min", evidence: result.statistics.gain.selected.low, state: "Statistika" },
    { name: "Převýšení · horní bod", shortName: "Převýšení max", evidence: result.statistics.gain.selected.high, state: "Statistika" },
  );
  if (result.statistics.farthest?.candidates[0]) events.push({ name: "Nejvzdálenější bod", shortName: "Max. vzdálenost",
    evidence: result.statistics.farthest.candidates[0], state: "Statistika" });
  const markers: ProfileEvent[] = events.flatMap((event) => event.evidence ? [{
    elapsed: event.evidence.elapsedSeconds, name: event.name, shortName: event.shortName ?? event.name,
    time: evidenceTime(event.evidence), proposed: event.state === "Návrh",
  }] : []);
  const metrics = fix && focus?.kind === "recorded" ? fixMetrics(flight.fixes, fix,
    (sample) => calibrated ? heights ? heights.at(sample.pressureM).heightM : null : sample.pressureM) : emptyFixMetrics;
  const chartReadout = [
    ["Čas", evidence ? evidenceTime(evidence) + " UTC" : fix?.time ? fix.time.clockUtc + " UTC" : "—"],
    [calibrated ? "Kalibrovaná výška" : "Tlaková výška", fmt(calibrated ? paintedCorrected : paintedRaw, "m")],
    ["Rychlost", fmt(metrics.groundSpeedKmh, "km/h")],
    ["Vário", fmt(metrics.varioMps, "m/s")],
    ["Vário 60 s", fmt(metrics.vario60Mps, "m/s")],
  ];
  const chosenRelease = result.release.selected?.evidence.elapsedSeconds;
  const beforeRelease = canUseFix && (chosenRelease == null || (focus?.elapsed ?? Infinity) < chosenRelease);
  const afterRelease = chosenRelease == null || (focus?.elapsed ?? -Infinity) > chosenRelease;

  return <>
    <div className="metric-strip">
      <div><span>Započtená vzdálenost</span><strong>{claim?.calculation?.correctedDistanceM != null
        ? km.format(claim.calculation.correctedDistanceM / 1000) + " km" : "—"}</strong>
        <small>{claim ? calculationStatuses[claim.calculationStatus] : "Profil nedostupný"}</small></div>
      <div><span>Trať 3TP</span><strong>{course?.courseM != null ? km.format(course.courseM / 1000) + " km" : "—"}</strong>
        <small>{claim?.calculation ? "Srážka za zóny " + fmt(claim.calculation.zoneDeductionM / 1000, "km") +
          " · výšková " + fmt(claim.calculation.heightLossDeductionM / 1000, "km") : "Diamond Distance · 500 km"}</small></div>
      <div><span>Převýšení v úseku</span><strong>{fmt(result.statistics.gain?.gainM, "m")}</strong>
        <small>Od vypnutí · do zvoleného konce</small></div>
      <div><span>Použitá pravidla</span><ul className="used-rules">{result.rules.documents.map((document) => {
        const { name, date } = displayedRules(document);
        return <li key={document.id}><strong className="text-metric">{name}</strong><small>{date}</small></li>;
      })}</ul></div>
    </div>

    <section ref={panel.ref} className={"panel map-panel fullscreen-panel" + (panel.fallback ? " is-expanded" : "")} id="flight-map">
      <header className="panel-head map-heading">
        <h2>Mapa letu a barogram</h2>
        <div className="actions compact">
          <label><input type="checkbox" checked={basemap} onChange={(event) =>
            onMapLayers({ ...mapLayers, basemap: event.target.checked })} /> Mapový podklad</label>
          <label><input type="checkbox" checked={terrainEnabled} onChange={(event) =>
            onMapLayers({ ...mapLayers, terrainEnabled: event.target.checked })} /> Terén</label>
          <button className="button small" onClick={() => { setRange(null); setMapRange(null); setPerformanceMap(null); setMapReset((key) => key + 1); }}>
            Celý let</button>
          <button className="button small" onClick={() => focus?.elapsed != null && zoomAt(focus.elapsed)}
            disabled={focus?.elapsed == null}>Okolí bodu</button>
          <FullscreenButton panel={panel} />
        </div>
      </header>
      <div className="flight-charts">
        <div className="map-chart">
          <FlightMap key={mapReset} {...{ flight, result, focus, basemap, online }} range={mapRange} variant={activeVariant} onFix={selectFix} />
        </div>
        <div className="profile-panel">
          <header className="panel-head profile-heading"><div><h2>Barogram</h2><small>{range ? "Přiblížený úsek" : "Celý záznam"}</small></div>
            <dl className="profile-readout">{chartReadout.map(([label, value]) => <div key={label}>
              <dt>{label}</dt><dd className="numeric">{value}</dd></div>)}</dl>
          </header>
          <FlightProfile fixes={flight.fixes} {...{ range, focus, calibration, terrain, terrainEnabled }}
            events={markers} onFix={selectFix} onRange={setRange} />
          <div className="scrubber">
            <button className="button small" aria-label="Předchozí fix" disabled={!fix || fix.index <= 0}
              onClick={() => fix && selectFix(flight.fixes[fix.index - 1]!)}>‹</button>
            <input type="range" aria-label="Posun po fixech" min={0} max={Math.max(0, flight.fixes.length - 1)}
              value={focus?.fixIndex ?? 0} onChange={(event) => selectFix(flight.fixes[Number(event.target.value)]!)} />
            <button className="button small" aria-label="Následující fix" disabled={!fix || fix.index >= flight.fixes.length - 1}
              onClick={() => fix && selectFix(flight.fixes[fix.index + 1]!)}>›</button>
            <span className="numeric">#{fix?.index ?? "—"}</span>
          </div>
        </div>
      </div>
    </section>

    <div className="flight-grid">
      <FlightEvents events={events} evidence={evidence} calibrated={calibrated} busy={busy} onEvent={onEvent}
        onSelect={(item) => { selectEvidence(item); document.getElementById("flight-map")?.scrollIntoView({ block: "nearest" }); }} />

      <section className="panel fix-panel">
        <header className="panel-head"><h2>Vybraný bod</h2><small>{evidence?.kind === "interpolated" ? "Interpolovaný průlet" : "Zaznamenaný fix"}</small></header>
        <div className="panel-body">
          <div className="fix-heading">
            <strong className="numeric">{evidence ? evidenceTime(evidence) : fix?.time?.clockUtc ?? "—"} UTC</strong>
            <span>{evidence?.kind === "interpolated" ? "Řádky " + evidence.before.lineNumber + "–" + evidence.after.lineNumber
              : "Řádek " + (fix?.lineNumber ?? "—")}</span>
          </div>
          <dl className="fix-values">
            <div><dt>Tlaková výška</dt><dd>{fmt(paintedRaw, "m")}</dd></div>
            <div><dt>Kalibrovaná</dt><dd>{fmt(paintedCorrected, "m")}</dd></div>
            <div><dt>GNSS výška</dt><dd>{fmt(paintedGnss, "m")}</dd></div>
            {chartReadout.slice(2).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            <div><dt>ENL</dt><dd>{focus?.kind === "recorded" ? fix?.extensions.ENL ?? "—" : "—"}</dd></div>
            <div><dt>MOP</dt><dd>{focus?.kind === "recorded" ? fix?.extensions.MOP ?? "—" : "—"}</dd></div>
          </dl>
          {fix && <details className="fix-source"><summary>Původní B-záznamy</summary>
            <code className="break-all">{evidence?.kind === "interpolated" ? evidence.before.raw : fix.raw}</code>
            {evidence?.kind === "interpolated" && <code className="break-all">{evidence.after.raw}</code>}
          </details>}
          <div className="actions">
            <button className="button small" disabled={busy || !canUseFix} onClick={() => fix && onEvent("release", fix.index, "manual_override")}>
              Nastavit vypnutí</button>
            <button className="button small" disabled={busy || !canUseEnd || !afterRelease}
              onClick={() => fix && onEvent("end", fix.index, "manual_override")}>Konec úseku zde</button>
            <button className="button small" disabled={busy || !canUseFix}
              onClick={() => fix && onChange({ ...selections, distanceOrigin: { kind: "fix", fixIndex: fix.index } })}>Počátek měření zde</button>
            <button className="button small" disabled={busy || !beforeRelease}
              onClick={() => fix && onEvent("rollStart", fix.index, "manual_override")}>Začátek rozjezdu zde</button>
            <button className="button small" disabled={busy || !canUseFix || !afterRelease}
              onClick={() => fix && onEvent("landing", fix.index, "manual_override")}>Přistání zde</button>
          </div>
        </div>
      </section>
    </div>

    <PerformancePanel results={result.performances} choices={selections.performances} busy={busy}
      focusedFixIndex={canUseFix ? fix!.index : null}
      onChange={(performances) => onChange({ ...selections, performances })}
      onPoint={(point, variant) => {
        setPerformanceMap({ revision: result.revision, variant });
        selectEvidence(point.evidence);
        document.getElementById("flight-map")?.scrollIntoView();
      }}
      onVariant={(variant) => {
        setPerformanceMap({ revision: result.revision, variant });
        setRange(null);
        setMapRange(null);
        document.getElementById("flight-map")?.scrollIntoView();
      }} />

    <div className="inspection-grid">
      <section className="panel">
        <header className="panel-head"><h2>Hodnocená trať</h2><small>Diamond Distance</small></header>
        <div className="panel-body form-grid">
          <label>Pořadí otočných bodů
            <select disabled={busy} value={selections.course.turnpointOrder.join(",")}
              onChange={(event) => onChange({ ...selections, course: { startId: null, finishId: null,
                turnpointOrder: event.target.value === "2,1" ? [2, 1] : [1, 2] } })}>
              <option value="1,2">OB 1 → OB 2</option><option value="2,1">OB 2 → OB 1</option>
            </select>
          </label>
          <label>Počátek měření vzdálenosti
            <select disabled={busy} value={selections.distanceOrigin?.kind ?? ""}
              onChange={(event) => {
                const kind = event.target.value;
                if (kind !== "fix") onChange({ ...selections,
                  distanceOrigin: kind === "release" || kind === "declared_start" ? { kind } : null });
              }}>
              <option value="">Bez měření</option><option value="release">Vypnutí</option>
              <option value="declared_start">Deklarovaný start</option>
              {selections.distanceOrigin?.kind === "fix" && <option value="fix">Fix #{selections.distanceOrigin.fixIndex}</option>}
            </select>
          </label>
          <div className="form-note">Největší vzdálenost <strong>{fmt(result.statistics.farthest?.distanceM == null
            ? null : result.statistics.farthest.distanceM / 1000, "km")}</strong></div>
          {course && "startCandidates" in course && (["start", "finish"] as const).map((kind) => {
            const candidates = (kind === "start" ? course.startCandidates : course.finishCandidates) ?? [];
            const field = kind === "start" ? "startId" : "finishId";
            const label = kind === "start" ? "Startovní páska" : "Cílová páska";
            const choose = (id: string | null) => onChange({ ...selections, course: { ...selections.course, [field]: id } });
            return <div className="crossings" key={kind}>
              <details><summary>{label} · {candidates.length} průletů</summary>
                <button className="button small" disabled={busy || selections.course[field] === null} onClick={() => choose(null)}>Automatická volba</button>
                {candidates.map((candidate) => <div className="candidate" key={candidate.id}>
                  <button className="table-button" onClick={() => selectEvidence(candidate.evidence)}>
                    <strong className="numeric">{evidenceTime(candidate.evidence)}</strong> {eligibilityLabels[candidate.eligibility]}</button>
                  <button className="button small" disabled={busy || candidate.eligibility !== "eligible" ||
                    selections.course[field] === candidate.id} onClick={() => choose(candidate.id)}>Použít</button>
                </div>)}
              </details>
            </div>;
          })}
        </div>
      </section>
    </div>

    <section className="panel detail-panel">
      <header className="panel-head"><h2>Zdroj a důkazy</h2><small>Revize {result.revision}</small></header>
      <div className="panel-body">
        <details><summary>Původní deklarace IGC</summary>
          <p>{flight.originalDeclaration ? flight.originalDeclaration.route.map(({ name }) => name).join(" → ") : "Deklarace chybí."}</p></details>
        <details><summary>Hlavička a diagnostika IGC · {flight.diagnostics.length} záznamů</summary>
          <ul>{flight.headers.map(({ lineNumber, raw }) => <li className="numeric" key={lineNumber}>{raw}</li>)}</ul>
          <ul>{flight.diagnostics.map((diagnostic, index) =>
            <li key={index}>Řádek {diagnostic.lineNumber ?? "—"} · {diagnostic.code} {diagnostic.detail ?? ""}</li>)}</ul>
          <p className="break-all numeric">SHA-256 {flight.sha256}</p>
        </details>
        <details><summary>Dokumenty a věcné kontroly</summary>
          <ul>{result.rules.documents.map((document) =>
            <li key={document.id}>{document.id} · {document.edition}</li>)}</ul>
          <dl className="checks">
            <div><dt>G-podpis</dt><dd>Neověřen</dd></div>
            <div><dt>Předletová deklarace</dt><dd>{flight.originalDeclaration ? "Zaznamenána, k ověření" : "Chybí"}</dd></div>
            <div><dt>Schválení loggeru</dt><dd>Neověřeno</dd></div>
            <div><dt>Doklad kalibrace</dt><dd>{result.appliedCalibrationRef ? "K posouzení" : "Korekce vypnuta"}</dd></div>
            <div><dt>Kontinuita letu</dt><dd>{claim?.evidence.continuity.status === "review_required" ? "Vyžaduje posouzení" : "Neověřena"}</dd></div>
            <div><dt>Pohon</dt><dd>Kontrola neprovedena</dd></div>
          </dl>
          <p>Chybějící tlakové výšky v úseku {result.statistics.coverage.missingPressure} · mimo rozsah kalibrace {result.statistics.coverage.outsideCalibration}</p>
        </details>
      </div>
    </section>
  </>;
}
