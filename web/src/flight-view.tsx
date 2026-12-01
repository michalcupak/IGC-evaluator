import { useMemo, useState, type KeyboardEvent } from "react";
import type { ConfirmedCalibration } from "../../src/calibration.js";
import { eventIndex, eventKinds, recommendedRelease, type EventKind } from "../../src/evaluation-events.js";
import type { EvaluationSelections, EvaluationSnapshot } from "../../src/evaluation.js";
import { emptyFixMetrics, fixMetrics } from "../../src/fix-metrics.js";
import { isPositionFix, isTimedFix, recordedEvidence, type TimedFix } from "../../src/flight-evidence.js";
import type { Coordinates } from "../../src/geodesy.js";
import { headerValue, type IgcFix } from "../../src/igc.js";
import type { DistanceVariant } from "../../src/performance-distance.js";
import { freeDistance } from "../../src/performance-presentation.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import { pressureHeights } from "../../src/pressure.js";
import { eventNames, evidenceTime, FlightEvents, type EventCandidate, type FixEvidence, type FlightEvent } from "./flight-events.js";
import { eligibilityLabels, flightEventPoints } from "./flight-event-points.js";
import { FlightMap } from "./flight-map.js";
import { FlightProfile, FlightTimeline, fixFocus, type Focus, type ProfileEvent, type WindowRange } from "./flight-plots.js";
import { clamp } from "./map-tiles.js";
import { MarkEvent, type EventAction } from "./mark-event.js";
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
const nearbySeconds = 15 * 60;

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

function displayFixTime(evidence: FixEvidence | null, fix: IgcFix | null | undefined, first: TimedFix | undefined) {
  if (!evidence) return fix?.time ? fix.time.clockUtc + " UTC" : null;
  if (evidence.kind === "recorded" || evidence.timestampUtc) return evidenceTime(evidence) + " UTC";
  if (!first) return evidenceTime(evidence);
  const utc = first.time.secondsOfDay + evidence.elapsedSeconds - first.time.elapsedSeconds;
  return new Date(Math.round(utc * 1000)).toISOString().slice(11, 23) + " UTC";
}

export interface MapLayers {
  readonly basemap: boolean;
  readonly terrainEnabled: boolean;
  readonly waypointLabels: boolean;
}

export function FlightView({ flight, result, preview, previewPending, calibration, archived, busy, mapLayers, onMapLayers, onChange, onEvent }:
  { flight: FlightData; result: EvaluationSnapshot; preview: PerformancePreview | null; previewPending: boolean; calibration: ConfirmedCalibration | null;
    archived: boolean; busy: boolean; mapLayers: MapLayers; onMapLayers: (layers: MapLayers) => void;
    onChange: (selections: EvaluationSelections) => void;
    onEvent: (kind: EventKind, index: number | null, status: "confirmed" | "manual_override") => Promise<boolean> }) {
  const [current, setCurrent] = useState<Focus | null>(null);
  const [range, setRange] = useState<WindowRange | null>(null);
  const [mapTarget, setMapTarget] = useState<Coordinates | null>(null);
  const [evidence, setEvidence] = useState<FixEvidence | null>(null);
  const [eventsCollapsed, setEventsCollapsed] = useState(false);
  const [performanceMap, setPerformanceMap] = useState<{ revision: number; variant: DistanceVariant | null } | null>(null);
  const { basemap, terrainEnabled, waypointLabels } = mapLayers;
  const [mapReset, setMapReset] = useState(0);
  const panel = useFullscreenPanel();
  const online = useOnline();
  const terrain = useTerrain(flight.fixes, terrainEnabled, online);
  const timed = useMemo(() => flight.fixes.filter(isTimedFix), [flight.fixes]);
  const first = timed[0];
  const last = timed.at(-1);
  const initialFix = first ?? flight.fixes[0];
  const focus = useMemo(() => current ?? (initialFix ? fixFocus(initialFix) : null), [current, initialFix]);
  const fix = focus ? flight.fixes[focus.fixIndex] : null;
  const claim = result.claims[0];
  const course = claim?.course;
  const { selections } = result;
  const activeVariant = performanceMap?.revision === result.revision ? performanceMap.variant : undefined;

  function showTimeWindow(time: number, size: number) {
    const from = first?.time?.elapsedSeconds ?? time;
    const to = last?.time?.elapsedSeconds ?? time;
    if (to - from <= size) { setRange(null); return; }
    const start = Math.max(from, Math.min(time - size / 2, to - size));
    setRange([start, start + size]);
  }

  function showNearby(time: number | null, coordinates: Coordinates | null) {
    if (time !== null) showTimeWindow(time, nearbySeconds);
    if (coordinates) setMapTarget({ ...coordinates });
  }

  function selectFix(next: IgcFix) {
    const point = fixFocus(next);
    setCurrent(point);
    setEvidence(null);
    if (point.elapsed !== null && range && (point.elapsed < range[0] || point.elapsed > range[1])) {
      showTimeWindow(point.elapsed, range[1] - range[0]);
    }
  }

  function selectFixAt(index: number) {
    const next = flight.fixes[index];
    if (next) selectFix(next);
  }

  function navigateFixes(event: KeyboardEvent<HTMLElement>) {
    if (busy || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      !(event.target instanceof Element) || event.target.closest("input:not([type=checkbox]), select, textarea, [contenteditable]")) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    if (!focus) return;
    const step = event.shiftKey ? 10 : 1;
    const offset = event.key === "ArrowLeft" ? -step : step;
    const nextIndex = clamp(focus.fixIndex + offset, 0, flight.fixes.length - 1);
    if (nextIndex !== focus.fixIndex) selectFixAt(nextIndex);
  }

  function selectEvidence(next: FixEvidence, mapLocation?: Coordinates, fromVariant = false) {
    const selectedFix = next.kind === "recorded" ? flight.fixes[next.fixIndex] : null;
    const hasUsableCoordinates = selectedFix && isPositionFix(selectedFix) &&
      !result.statistics.continuity.position.conflictingFixes.some(({ elapsedSeconds }) => elapsedSeconds === next.elapsedSeconds);
    const coordinates = next.kind === "interpolated" || hasUsableCoordinates ? next.coordinates
      : fromVariant && selectedFix?.quality === "A" ? selectedFix.coordinates : null;
    setEvidence(next);
    setCurrent({
      elapsed: next.elapsedSeconds,
      coordinates,
      kind: next.kind,
      fixIndex: next.kind === "recorded" ? next.fixIndex : next.representativeFix.fixIndex,
    });
    showNearby(next.elapsedSeconds, coordinates ?? mapLocation ?? null);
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
  const releaseSuggestion = recommendedRelease(result.release.proposals, {
    rollStart: selectedEvents.rollStart?.elapsedSeconds, end: selectedEvents.end?.elapsedSeconds, landing: selectedEvents.landing?.elapsedSeconds,
  });
  const manualEvents = eventKinds.map((kind): FlightEvent => {
    const proposals = kind === "release" ? releaseCandidates : result.eventProposals?.[kind] ?? [];
    const candidateIndices = new Set<number>();
    const candidates = proposals.filter((proposal) => {
      if (candidateIndices.has(proposal.evidence.fixIndex)) return false;
      candidateIndices.add(proposal.evidence.fixIndex);
      return true;
    });
    const selected = selectedEvents[kind];
    const suggestedIndex = preview?.assumptions.find((assumption) => assumption.kind === kind)?.evidence.fixIndex ??
      (kind === "release" ? releaseSuggestion?.fixIndex : candidates[0]?.evidence.fixIndex);
    const primary = selected ?? candidates.find((candidate) => candidate.evidence.fixIndex === suggestedIndex)?.evidence ?? null;
    const status = kind === "release" ? selections.release?.status :
      selected && selections.confirmedEvents?.[kind] === selected.fixIndex ? "confirmed" : "manual_override";
    const releaseTime = selectedEvents.release?.elapsedSeconds;
    const timeProblem = releaseTime != null && selected && (kind === "rollStart" && selected.elapsedSeconds >= releaseTime
      ? "Rozjezd musí předcházet vypnutí" : kind === "landing" && selected.elapsedSeconds <= releaseTime
        ? "Přistání musí následovat po vypnutí" : null);
    return { name: eventNames[kind], shortName: kind === "rollStart" ? "Rozjezd" : eventNames[kind], evidence: primary,
      state: timeProblem || (selected ? recordedStatus(status ?? "manual_override") : primary ? "Návrh" : "Neurčeno"),
      editable: { kind, selected: selected !== null, candidates, suggestedIndex,
        tone: timeProblem ? "missing" : selected ? "chosen" : primary ? "proposed" : "missing" } };
  });
  const { points: events, stats, provisional } = flightEventPoints(result, preview, manualEvents, flight.originalDeclaration);
  const markers: ProfileEvent[] = events.flatMap((event) => event.evidence ? [{
    elapsed: event.evidence.elapsedSeconds, name: event.name, shortName: event.shortName ?? event.name,
    time: evidenceTime(event.evidence), proposed: event.provisional || event.state === "Návrh",
  }] : []);
  const metrics = fix && focus?.kind === "recorded" ? fixMetrics(flight.fixes, fix,
    (sample) => calibrated ? heights ? heights.at(sample.pressureM).heightM : null : sample.pressureM) : emptyFixMetrics;
  const selectedTime = displayFixTime(evidence, fix, first);
  const chartReadout = [
    ["Čas", selectedTime ?? "—"],
    ["Tlaková výška", fmt(paintedRaw, "m")],
    ["Kalibrovaná výška", fmt(paintedCorrected, "m")],
    ["GNSS výška", fmt(paintedGnss, "m")],
    ["Rychlost", fmt(metrics.groundSpeedKmh, "km/h")],
    ["Vário", fmt(metrics.varioMps, "m/s")],
    ["Vário 60 s", fmt(metrics.vario60Mps, "m/s")],
    ["ENL", focus?.kind === "recorded" ? fix?.extensions.ENL ?? "—" : "—"],
    ["MOP", focus?.kind === "recorded" ? fix?.extensions.MOP ?? "—" : "—"],
  ];
  const chosenRelease = result.release.selected?.evidence.elapsedSeconds;
  const beforeRelease = canUseFix && (chosenRelease == null || (focus?.elapsed ?? Infinity) < chosenRelease);
  const afterRelease = chosenRelease == null || (focus?.elapsed ?? -Infinity) > chosenRelease;
  const markFix = (kind: EventKind) => () => { if (fix) void onEvent(kind, fix.index, "manual_override"); };
  const eventActions: readonly EventAction[] = [
    { label: "Začátek rozjezdu zde", enabled: beforeRelease, choose: markFix("rollStart") },
    { label: "Nastavit vypnutí", enabled: canUseFix, choose: markFix("release") },
    { label: "Konec úseku zde", enabled: canUseEnd && afterRelease, choose: markFix("end") },
    { label: "Přistání zde", enabled: canUseFix && afterRelease, choose: markFix("landing") },
  ];
  const pilot = headerValue(flight.headers, "PLT");
  const crew = headerValue(flight.headers, "CM2");
  const gliderType = headerValue(flight.headers, "GTY");
  const competitionId = headerValue(flight.headers, "CID");
  const gliderDetails = [competitionId && competitionId, flight.gliderId && gliderType].filter(Boolean).join(" · ");
  const distanceVariants = (preview?.results ?? result.performances)?.claims.find(({ id }) => id === "diploma")?.variants ?? [];
  const { provenM, reviewM } = freeDistance(distanceVariants);
  const distanceM = provenM ?? reviewM;

  return <>
    <div className="metric-strip">
      <div>
        <span>Pilot a kluzák</span>
        <div>
          <strong className="text-metric">{pilot ?? "—"}</strong>
          {crew && <small> + {crew}</small>}
        </div>
        <div>
          <strong className="text-metric">{flight.gliderId ?? gliderType ?? "—"}</strong>
          {gliderDetails && <small> · {gliderDetails}</small>}
        </div>
      </div>
      <div><span>Volná vzdálenost</span><strong>{fmt(distanceM === null ? null : distanceM / 1000, "km")}</strong>
        <small>{preview ? "Podle návrhů událostí · po srážkách" : "Nejlepší nalezená trať po srážkách"}</small>
        {reviewM !== null && <small className="calculation-input-missing">{provenM !== null ?
          "Delší varianta k posouzení · " + fmt(reviewM / 1000, "km") : "K posouzení"}</small>}</div>
      <div><span>Převýšení v úseku</span><strong>{fmt(stats.gain?.gainM, "m")}</strong>
        <small>{provisional ? "Podle návrhů událostí" : "Od vypnutí · do zvoleného konce"}</small></div>
      <div><span>Použitá pravidla</span><ul className="used-rules">{result.rules.documents.map((document) => {
        const { name, date } = displayedRules(document);
        return <li key={document.id}><strong className="text-metric">{name}</strong><small>{date}</small></li>;
      })}</ul></div>
    </div>

    <section ref={panel.ref} className={"panel map-panel fullscreen-panel" + (panel.fallback ? " is-expanded" : "")}
      id="flight-map" tabIndex={-1} aria-labelledby="flight-map-title" onKeyDown={navigateFixes} onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return;
        const control = event.target.closest("button, input, label, select, textarea, a[href], summary, [contenteditable], [tabindex]");
        if (control instanceof HTMLButtonElement) control.focus({ preventScroll: true });
        else if (control instanceof HTMLElement && control.matches(".events-scroll")) control.focus({ preventScroll: true });
        else if (control === event.currentTarget && window.getSelection()?.isCollapsed !== false) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}>
      <header className="panel-head map-heading">
        <h2 id="flight-map-title">Mapa letu a barogram</h2>
        <div className="actions compact">
          <label><input type="checkbox" checked={basemap} onChange={(event) =>
            onMapLayers({ ...mapLayers, basemap: event.target.checked })} /> Mapový podklad</label>
          <label><input type="checkbox" checked={terrainEnabled} onChange={(event) =>
            onMapLayers({ ...mapLayers, terrainEnabled: event.target.checked })} /> Terén</label>
          <label><input type="checkbox" checked={waypointLabels} onChange={(event) =>
            onMapLayers({ ...mapLayers, waypointLabels: event.target.checked })} /> Traťové body</label>
          <button className="button small" onClick={() => { setRange(null); setMapTarget(null); setPerformanceMap(null); setMapReset((key) => key + 1); }}>
            Celý let</button>
          <button className="button small" onClick={() => focus?.elapsed != null && showNearby(focus.elapsed, focus.coordinates)}
            aria-disabled={focus?.elapsed == null}>Okolí bodu</button>
          <MarkEvent actions={eventActions} disabled={busy} />
          <FullscreenButton panel={panel} />
        </div>
      </header>
      <div className="flight-overview" data-events-collapsed={eventsCollapsed}>
        <div className="flight-charts">
          <div className="map-chart">
            <FlightMap key={mapReset} {...{ flight, result, focus, basemap, waypointLabels, online }}
              target={mapTarget} variant={activeVariant} onFix={selectFix} />
          </div>
          <div className="profile-panel">
            <header className="profile-point profile-heading">
              <div className="profile-title"><h2>Barogram</h2><small>{range ? "Přiblížený úsek" : "Celý záznam"}</small></div>
              <dl className="profile-readout">{chartReadout.map(([label, value]) => <div key={label}
                className={label === (calibrated ? "Kalibrovaná výška" : "Tlaková výška") ? "current-height" : undefined}>
                <dt>{label}</dt><dd className="numeric">{value}</dd></div>)}</dl>
              <div className="profile-source">
                <small>{evidence?.kind === "interpolated" ? "Interpolovaný průlet · řádky " + evidence.before.lineNumber + "–" + evidence.after.lineNumber
                  : fix ? "Zaznamenaný fix · řádek " + fix.lineNumber : "Žádný vybraný fix"}</small>
                {fix && <details className="fix-source"><summary>Původní B-záznamy</summary>
                  <code className="break-all">{evidence?.kind === "interpolated" ? evidence.before.raw : fix.raw}</code>
                  {evidence?.kind === "interpolated" && <code className="break-all">{evidence.after.raw}</code>}
                </details>}
              </div>
            </header>
            <FlightProfile {...{ timed, range, focus, calibration, terrain, terrainEnabled }}
              events={markers} onFix={selectFix} onRange={setRange} />
            {flight.fixes.length > 0 && <FlightTimeline {...{ timed, range, focus }} fixCount={flight.fixes.length}
              focusTime={selectedTime} onFix={selectFixAt} onRange={setRange} />}
          </div>
        </div>
        <FlightEvents events={events} evidence={evidence} calibrated={calibrated} busy={busy} previewPending={previewPending}
          collapsed={eventsCollapsed} onToggle={() => setEventsCollapsed((previous) => !previous)} onEvent={onEvent}
          onSelect={(item, mapLocation) => {
            if (mapLocation) setPerformanceMap(null);
            if (item) selectEvidence(item, mapLocation);
            else if (mapLocation) showNearby(null, mapLocation);
            panel.ref.current?.querySelector(item ? ".profile-heading" : ".map-stage")?.scrollIntoView({ block: "nearest" });
          }} />
      </div>
    </section>

    <PerformancePanel results={result.performances} declaration={result.originalDeclaration} preview={preview} previewPending={previewPending}
      missingRelease={!selectedEvents.release && !releaseSuggestion}
      choices={selections.performances} busy={busy}
      focusedFixIndex={canUseFix ? fix!.index : null}
      onChange={(performances) => onChange({ ...selections, performances })}
      onPoint={(point, variant) => {
        setPerformanceMap({ revision: result.revision, variant });
        selectEvidence(point.evidence, undefined, variant !== null);
        document.getElementById("flight-map")?.scrollIntoView();
      }}
      onVariant={(variant) => {
        setPerformanceMap({ revision: result.revision, variant });
        setRange(null);
        setMapTarget(null);
        setMapReset((key) => key + 1);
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
          <div className="form-note">Trať 3TP <strong>{course?.courseM != null ? km.format(course.courseM / 1000) + " km" : "—"}</strong>
            {claim?.calculation && <small> · Srážka za zóny {fmt(claim.calculation.zoneDeductionM / 1000, "km")}
              {" · výšková " + fmt(claim.calculation.heightLossDeductionM / 1000, "km")}</small>}</div>
          <div className="form-note">Započtená vzdálenost <strong>{claim?.calculation?.correctedDistanceM != null
            ? km.format(claim.calculation.correctedDistanceM / 1000) + " km" : "—"}</strong>
            <small>{" · " + (claim ? calculationStatuses[claim.calculationStatus] : "Profil nedostupný")}</small></div>
          <div className="form-note">Největší vzdálenost <strong>{fmt(result.statistics.farthest?.distanceM == null
            ? null : result.statistics.farthest.distanceM / 1000, "km")}</strong></div>
          {course && "startCandidates" in course && (["start", "finish"] as const).map((kind) => {
            const candidates = ((kind === "start" ? course.startCandidates : course.finishCandidates) ?? [])
              .filter(({ eligibility }) => eligibility !== "equivalent_crossing");
            const field = kind === "start" ? "startId" : "finishId";
            const label = kind === "start" ? "Startovní páska" : "Cílová páska";
            const choose = (id: string | null) => onChange({ ...selections, course: { ...selections.course, [field]: id } });
            return <div className="crossings" key={kind}>
              <details><summary>{label} · {candidates.length} průletů</summary>
                <button className="button small" disabled={busy || selections.course[field] === null} onClick={() => choose(null)}>Automatická volba</button>
                {candidates.map((candidate) => <div className="candidate" key={candidate.id}>
                  <button className="table-button" onClick={() => {
                    setPerformanceMap(null);
                    selectEvidence(candidate.evidence);
                    panel.ref.current?.scrollIntoView({ block: "start" });
                  }}>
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
