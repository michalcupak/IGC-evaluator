import { useId, useState } from "react";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import { continuityWarning, continuityWarningSeconds } from "../../src/flight-analysis.js";
import { isDeclaredLineVariant, type DistanceVariant, type PerformancePoint } from "../../src/performance-distance.js";
import { declarationBadge, defaultPerformanceVariant, performancePresentation, performanceRouteLabels } from "../../src/performance-presentation.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import { performanceOutcomeNotes, type PerformanceSelections } from "../../src/performances.js";
import { suggestedReportChoice, type ReportSelection } from "../../src/report-model.js";
import { eventNames, evidenceTime } from "./flight-events.js";
import { PanelProgress } from "./progress.js";
import { fmt } from "./ui.js";

type Results = NonNullable<EvaluationSnapshot["performances"]>;
type Claim = Results["claims"][number];
type FinishClaim = keyof NonNullable<PerformanceSelections["finishFixIndices"]>;

const finishClaims: readonly string[] = ["gold_distance", "diamond_distance", "diploma"];
const states: Record<Claim["satisfaction"], string> = {
  satisfied: "Výpočtem splněno", not_satisfied: "V prohledaném úseku nesplněno",
  undetermined: "Nerozhodnuto", unsupported: "Nepodporováno",
};
const sourceNames = { pressure_raw: "Původní tlakové výšky", pressure_calibrated: "Kalibrované tlakové výšky",
  gnss_pr: "GNSS z polohového zapisovače (PR)" };
const typeNames = { straight: "Přímá vzdálenost", goal: "Deklarovaný cíl", three_turnpoint: "3TP",
  out_and_return: "Návrat", triangle: "Trojúhelník" };
const calibrationStates: Record<Claim["evidence"]["calibration"]["status"], string> = {
  not_applicable: "Nevyžaduje se pro zvolený zdroj", not_applied: "Nepoužitá",
  future_date: "Datum po okamžiku vyhodnocení", flight_date_missing: "Chybí datum letu",
  flight_date_conflict: "Rozporná data letu",
  outside_period: "Mimo povolené období", within_period_certificate_not_verified: "Datum v povoleném období, doklad neověřen",
  latest_certificate_not_verified: "Použita, poslední revize a doklad neověřeny",
};

function units(value: number | null | undefined, unit: Claim["unit"]) {
  if (unit === "distance") return fmt(value == null ? null : value / 1000, "km");
  if (unit === "height") return fmt(value, "m");
  if (value == null) return "—";
  const seconds = Math.round(Math.abs(value));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (value < 0 ? "−" : "") + Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60) +
    ":" + pad(seconds % 60);
}

function pointLabel({ evidence }: PerformancePoint) {
  const time = evidence.timestampUtc?.slice(11, evidence.kind === "recorded" ? 19 : 23);
  return evidence.kind === "recorded"
    ? (time ?? evidence.clockUtc) + " UTC · řádek " + evidence.lineNumber + " · fix #" + evidence.fixIndex
    : (time ?? fmt(evidence.elapsedSeconds, "s")) + " · řádky " + evidence.before.lineNumber + "–" +
      evidence.after.lineNumber + " · interpolace " + evidence.fraction.toFixed(6);
}

function proofButton(point: PerformancePoint, variant: DistanceVariant | null,
  onPoint: (point: PerformancePoint, variant: DistanceVariant | null) => void, declared = false,
) {
  return <div key={point.name}>
    <div className="proof-point-label">
      <button type="button" className="table-button evidence-link" onClick={() => onPoint(point, variant)}>
        {point.name} · {pointLabel(point)}
      </button>
      {declared && <small className="claim-badge badge-outline">Deklarovaný bod</small>}
    </div>
    {point.directionAfter && <small>Směr průletu · fix #{point.directionAfter.fixIndex} · řádek {point.directionAfter.lineNumber}</small>}
  </div>;
}

type Declaration = EvaluationSnapshot["originalDeclaration"];
type Route = Pick<DistanceVariant, "startKind" | "finishKind" | "turnpointOrder">;

function isDeclaredProofPoint(variant: DistanceVariant | null, declaration: Declaration, index: number) {
  if (!variant || !declaration) return false;
  const finish = variant.points.length - 1;
  const start = finish - variant.turnpointOrder.length - 1;
  if (index === start) return variant.startKind === "line";
  if (index === finish) return variant.finishKind === "line";
  return index > start && index < finish;
}

function routeLabel(route: Route, declaration: Declaration) {
  return performanceRouteLabels(route, declaration).join(" → ");
}

function endpointLabel({ evidence }: PerformancePoint) {
  const time = evidenceTime(evidence) + (evidence.timestampUtc || evidence.kind === "recorded" ? " UTC" : "");
  return evidence.kind === "recorded" ? time + " · fix #" + evidence.fixIndex : time;
}

function coverageHeading(claim: Claim) {
  const { complete, fromElapsedSeconds, end } = claim.searchCoverage;
  if (complete) return "Úplně prověřený vybraný úsek.";
  if (fromElapsedSeconds === null) return "K vymezení hledání chybí vypnutí.";
  if (end === "last_timed_fix") return "Hledání sahá k poslednímu časovanému fixu. Konec úseku zatím chybí.";
  if (claim.unit === "distance" && claim.id !== "silver_distance") {
    if (claim.id === "diamond_goal") return "Hledání se omezuje na deklarovaný uzavřený návrat nebo trojúhelník.";
    return "Automatické hledání prověřuje omezený výběr cílů u tratí s proměnlivou geometrií.";
  }
  if (claim.evidence.continuityGap) return continuityWarning(claim.evidence.continuityGap.seconds);
  if (claim.evidence.gainHeightData) return claim.evidence.gainHeightData.reason;
  return claim.id === "silver_distance" ? "Úplný závěr vyžaduje použitelnou polohu rozjezdu, vypnutí a cílových fixů."
    : "Časový průběh úseku nedokládají všechny potřebné záznamy.";
}

function VariantTable({ claim, declaration, activeId, onSelect }: {
  claim: Claim;
  declaration: Declaration;
  activeId: string | undefined;
  onSelect: (id: string) => void;
}) {
  const attempts = claim.searchCoverage.attempts.filter(({ issue }) => issue);
  if (claim.variants.length === 0 && attempts.length === 0) return null;
  return <div className="table-wrap performance-variant-table"><table className="compact-table" aria-label="Varianty tratě">
    <thead><tr><th scope="col">Typ trati</th><th scope="col">Body v pořadí</th><th scope="col">Délka</th>
      <th scope="col">Srážky</th><th scope="col">Po srážkách</th><th scope="col">Výběr</th></tr></thead>
    <tbody>
      {claim.variants.map((variant) => {
        const { id, score, possibleM } = variant;
        const badge = declarationBadge(variant, declaration, claim.evidence.declaration.status);
        const start = variant.points.at(-variant.turnpointOrder.length - 2);
        const finish = variant.points.at(-1);
        return <tr key={id} className={id === activeId ? "active-variant" : undefined}>
          <th scope="row">{typeNames[variant.type]}{badge && <small className="claim-badge badge-outline">{badge}</small>}</th>
          <td>{routeLabel(variant, declaration)}
            {start && finish && <small>Start {endpointLabel(start)} → Cíl {endpointLabel(finish)}</small>}
            {variant.requestedFor && <small>Ručně přidaný cíl</small>}
            {variant.issue && <small className="calculation-input-missing">{variant.issue}</small>}</td>
          <td className="numeric">{units(variant.courseM, "distance")}</td>
          <td className="numeric">{units(score ? score.zoneDeductionM + score.heightDeductionM : null, "distance")}</td>
          <td className="numeric">{units(score?.officialM, "distance")}
            {possibleM !== undefined && <small>Možná až {units(possibleM, "distance")}</small>}</td>
          <td><button className="button small" type="button" aria-pressed={id === activeId}
            onClick={() => onSelect(id)}>{id === activeId ? "Zobrazená varianta" : "Zobrazit variantu"}</button></td>
        </tr>;
      })}
      {attempts.map((attempt, index) => <tr key={index}>
        <th scope="row">{typeNames[attempt.type]}</th><td>{routeLabel(attempt, declaration)}
          {attempt.requestedFor && <small>Ručně přidaný cíl</small>}
          <small className="calculation-input-missing">{attempt.issue}</small></td>
        <td colSpan={4}>Důkaz trati chybí</td>
      </tr>)}
    </tbody>
  </table></div>;
}

export function PerformancePanel({ results, declaration, preview, previewPending, missingRelease, choices, busy, focusedFixIndex,
  onChange, onPoint, onVariant, reportSelections, onReportSelection, onOpenReport }: {
  results: Results | undefined;
  declaration: EvaluationSnapshot["originalDeclaration"];
  preview: PerformancePreview | null;
  previewPending: boolean;
  missingRelease: boolean;
  choices: PerformanceSelections | undefined;
  busy: boolean;
  focusedFixIndex: number | null;
  onChange: (choices: PerformanceSelections) => void;
  onPoint: (point: PerformancePoint, variant: DistanceVariant | null) => void;
  onVariant: (variant: DistanceVariant) => void;
  reportSelections: readonly ReportSelection[];
  onReportSelection: (id: Claim["id"], choice: string | null) => void;
  onOpenReport: () => void;
}) {
  const panelId = useId();
  const [expandedClaims, setExpandedClaims] = useState<Set<string>>(() => new Set());
  const [variantViews, setVariantViews] = useState<{ results: Results; ids: Record<string, string | null> } | null>(null);
  const selected: PerformanceSelections = choices ?? { rollStartFixIndex: null, gnssPositionRecorder: false };
  function toggleClaim(id: string) {
    setExpandedClaims((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function nominate(claim: FinishClaim, index: number | null) {
    const finishFixIndices = { ...selected.finishFixIndices };
    if (index === null) delete finishFixIndices[claim];
    else finishFixIndices[claim] = index;
    onChange({ ...selected, finishFixIndices });
  }
  if (!results) return <section className="panel detail-panel">
    <header className="panel-head"><h2>Přehled výkonů</h2></header>
    <p className="panel-body">Tato revize pochází z doby před přidáním přehledu. Vytvořte novou revizi přepočtem letu.</p>
  </section>;
  const shownResults = preview?.results ?? results;
  const visibleVariantIds = variantViews?.results === shownResults ? variantViews.ids : {};
  const claims = shownResults.claims;
  const largestGap = Math.max(0, ...claims.map(({ evidence }) => evidence.continuityGap?.seconds ?? 0));
  const goldDuration = claims.find(({ id }) => id === "gold_duration");
  const silverDuration = claims.find(({ id }) => id === "silver_duration");
  const sameDuration = !!silverDuration && !!goldDuration &&
    silverDuration.actual === goldDuration.actual && silverDuration.threshold === goldDuration.threshold &&
    silverDuration.satisfaction === goldDuration.satisfaction;

  return <section className="panel detail-panel performance-panel" aria-labelledby="performances-title">
    <header className="panel-head"><h2 id="performances-title">Přehled výkonů</h2><small>Tento let · SC3</small></header>
    {previewPending && <PanelProgress label="Dopočítávám předběžné výkony…" />}
    <div className="panel-body">
      <p><label><input type="checkbox" disabled={busy} checked={selected.gnssPositionRecorder}
        onChange={(event) => onChange({ ...selected, gnssPositionRecorder: event.currentTarget.checked })} />
        Použít pro stříbro a zlato výšky GNSS ze schváleného PR bez použitelné barometrické výšky</label></p>
      {preview && <p className="performance-preview" role="status"><strong>Předběžný výsledek</strong>
        <span>Podle návrhů · {preview.assumptions.map(({ kind, evidence }) => eventNames[kind] + " " + evidenceTime(evidence) + " UTC").join(" · ")}</span></p>}
      {missingRelease && <p className="calculation-input-missing" role="status">Předběžný výpočet čeká na použitelné vypnutí.</p>}
      {largestGap > continuityWarningSeconds && <p className="calibration-warning">{continuityWarning(largestGap)}</p>}
      <div className="table-wrap" aria-busy={previewPending}>
        <table className="compact-table">
          <thead><tr><th scope="col">Podmínka a důkazy</th><th scope="col">Stav</th><th scope="col">Požadavek</th>
            <th scope="col">Zjištěno</th><th scope="col">Rozdíl</th><th scope="col">Srážky</th></tr></thead>
          {claims.filter(({ id }) => id !== "gold_duration" || !sameDuration).map((claim) => {
            const { status, withoutCalibration, calibrationRecommended, missingInputs } = performancePresentation(claim);
            const scored = claim.variants.find(({ id }) => id === claim.selectedVariantId) ?? null;
            const automatic = defaultPerformanceVariant(claim, declaration, status);
            const manual = claim.variants.find(({ id }) => id === visibleVariantIds[claim.id]) ?? null;
            const variant = manual ?? automatic;
            const score = variant?.score;
            const differentVariant = variant !== null && variant !== scored;
            const badge = variant && declarationBadge(variant, declaration, claim.evidence.declaration.status);
            const possibleDistance = Math.max(variant?.possibleM ?? 0, manual ? 0 : scored?.possibleM ?? 0);
            const possibleLevel = claim.id === "diploma" ? Math.floor(possibleDistance / 250_000) * 250_000 : null;
            const higherLevel = possibleLevel !== null && score?.officialM != null && score.officialM >= claim.threshold &&
              possibleLevel > (claim.diplomaLevelM ?? Math.floor(score.officialM / 250_000) * 250_000);
            const actual = differentVariant ? score?.officialM ?? null : claim.actual;
            const difference = actual !== null ? actual - claim.threshold : null;
            const points = differentVariant ? variant.points : claim.points;
            const meetsLimit = differentVariant ? score == null ? null : actual !== null && actual >= claim.threshold &&
              (claim.id !== "silver_distance" || (variant.distanceFromRollM ?? -Infinity) >= claim.threshold) : claim.numericalConditionMet;
            const earlierProof = claim.measurementAlternatives.find(({ issue }) => issue === null);
            const longerDistance = !manual && claim.unit === "distance" && claim.actual !== null && claim.evidence.continuityGap?.kind === "long_gap"
              ? Math.max(claim.actual, ...claim.variants.map(({ score }) => score?.officialM ?? -Infinity)) : null;
            const longerDuration = claim.unit === "duration" && actual !== null
              ? claim.measurementAlternatives.find(({ value }) => value > actual) : undefined;
            const shown = longerDuration?.value ?? actual;
            const declaredRoute = declaration?.route;
            const declared = claim.id === "diploma" && declaredRoute && (!variant || !isDeclaredLineVariant(variant, declaredRoute))
              ? claim.variants.find((item) => isDeclaredLineVariant(item, declaredRoute) &&
                (item.score?.officialM ?? -Infinity) >= claim.threshold) : undefined;
            const sharedDuration = sameDuration && claim.id === "silver_duration" ? goldDuration : undefined;
            const title = sharedDuration ? "Vytrvalost · 5 hodin" : claim.name;
            const otherProof = manual && status === "satisfied" && (manual.issue !== null || meetsLimit !== true);
            const variantReasons = differentVariant && claim.reasons.filter((reason) => reason !== scored?.issue &&
              reason !== performanceOutcomeNotes.shortOfRollDistance && reason !== performanceOutcomeNotes.beyondHeightLossLimit);
            function showVariant(id: string | null) {
              setVariantViews({ results: shownResults, ids: { ...visibleVariantIds, [claim.id]: id } });
            }
            const canNominate = finishClaims.includes(claim.id);
            const open = expandedClaims.has(claim.id);
            const detailsId = panelId + "-" + claim.id;
            return <tbody className="performance-claim" key={claim.id}>
              <tr className="performance-heading">
                <th scope="row"><button className="table-button performance-toggle" type="button"
                  aria-expanded={open} aria-controls={detailsId} onClick={() => toggleClaim(claim.id)}>
                  <span aria-hidden="true">{open ? "▾" : "▸"}</span>{title}
                </button>{badge && <small className="claim-badge badge-outline variant-declaration">{badge}</small>}</th>
                <td><div className="claim-badges"><span className={"claim-badge " + status}>{states[status]}</span>
                  {withoutCalibration && <span className="claim-badge badge-outline">bez kalibrace</span>}</div>
                  {(differentVariant ? withoutCalibration && difference !== null && Math.min(Math.abs(difference),
                    variant.distanceFromRollM == null ? Infinity : Math.abs(variant.distanceFromRollM - claim.threshold)) < 100
                    : calibrationRecommended) && <small className="calibration-warning">Velmi doporučujeme doplnit kalibraci.</small>}
                  {otherProof && <small>Podmínku dokládá jiná varianta.</small>}</td>
                <td className="numeric">{units(claim.threshold, claim.unit)}</td>
                <td><span className="numeric">{units(shown, claim.unit)}</span>
                  {missingInputs.length > 0 && <small className="calculation-input-missing">{missingInputs[0]}</small>}
                  {longerDuration && <small className="calculation-input-missing">
                    K posouzení · pro výpočet použito {units(actual, "duration")}
                  </small>}
                  {earlierProof && <small className="calculation-input-missing">
                    Podmínku dokládá úsek před mezerou · {units(earlierProof.value, claim.unit)}
                  </small>}
                  {longerDistance !== null && claim.actual !== null && longerDistance > claim.actual && <small className="calculation-input-missing">
                    Delší varianta {units(longerDistance, "distance")} · k posouzení
                  </small>}
                  {variant?.issue && <small className="calculation-input-missing">{variant.issue}</small>}
                  {higherLevel && <small className="calculation-input-missing">
                    Vyšší stupeň {units(possibleLevel, "distance")} · k posouzení
                  </small>}
                  {declared && <small className="calculation-input-missing">
                    Deklarovaná trať {units(declared.score?.officialM, "distance")}{declared.issue && " · k posouzení"}
                  </small>}</td>
                <td className="numeric">{units(longerDuration ? longerDuration.value - claim.threshold : differentVariant ? difference : claim.difference, claim.unit)}</td>
                <td className="numeric">{units(score ? score.zoneDeductionM + score.heightDeductionM : null, "distance")}</td>
              </tr>
              <tr className="performance-expanded" id={detailsId} hidden={!open}>
                <td colSpan={6}>
                  {open && <div className="performance-details">
                    <div className="actions">
                      {[claim, ...(sharedDuration ? [sharedDuration] : [])].map((item) => {
                        const included = reportSelections.some(({ claimId }) => claimId === item.id);
                        const saved = results.claims.find(({ id }) => id === item.id);
                        const choice = saved && (item === claim && manual && !preview ? "v:" + manual.id : suggestedReportChoice(saved, declaration));
                        return <label key={item.id} className="report-include">
                          <input type="checkbox" checked={included} disabled={busy || choice === undefined}
                            onChange={(event) => { if (choice) onReportSelection(item.id, event.currentTarget.checked ? choice : null); }} />
                          {sharedDuration ? "Zahrnout do hlášení · " + item.name : "Zahrnout do hlášení"}
                        </label>;
                      })}
                      {preview && <small>Hlášení použije výsledek z potvrzených nebo ručně zvolených bodů.</small>}
                      {reportSelections.some(({ claimId }) => claimId === claim.id || claimId === sharedDuration?.id) &&
                        <button className="button small" type="button" onClick={onOpenReport}>Otevřít hlášení</button>}
                    </div>
                    <div className="performance-summary-grid">
                      <section className="performance-section">
                        <h3>{preview ? "Předběžný výpočet" : "Výpočet"}</h3>
                        <p>SC3 {claim.article}{sharedDuration ? " a " + sharedDuration.article + " · Stříbro a zlato" : ""}
                          {" · str. " + claim.page + " PDF · "}{claim.heightSource ? sourceNames[claim.heightSource] : "Čas UTC"}</p>
                        {meetsLimit === true && (status !== "satisfied" || manual?.issue) && <p>Číselný limit dosažen ve výpočtu.</p>}
                        {meetsLimit === false && <p>Limit v zobrazené variantě nedosažen.</p>}
                        {claim.diplomaLevelM !== null && <p>Stupeň v nejlepší nalezené variantě · {units(claim.diplomaLevelM, "distance")}</p>}
                        {(variantReasons || claim.reasons).map((reason) => <p key={reason}
                          className={missingInputs.includes(reason) ? "calculation-input-missing" : undefined}>{reason}</p>)}
                        {differentVariant && variant.issue && <p className="calculation-input-missing">{variant.issue}</p>}
                        {variant && <p>{typeNames[variant.type]} · {routeLabel(variant, declaration)} · před srážkami {units(variant.courseM, "distance")}</p>}
                        {manual && <button className="button small" type="button" onClick={() => showVariant(null)}>Zpět k automatickému výběru</button>}
                        {score && <p>Ztráta výšky {fmt(score.lossM, "m")} · mez {fmt(score.limitM, "m")}</p>}
                        {variant?.issue && variant.possibleM !== undefined &&
                          <p>Horní hranice výpočtu {units(variant.possibleM, "distance")}.</p>}
                        {variant?.distanceFromRollM != null && <p>Vzdálenost od začátku rozjezdu {units(variant.distanceFromRollM, "distance")}</p>}
                      </section>
                      {(variant || points.length > 0 || canNominate) && <section className="performance-section">
                        <h3>Důkazní body</h3>
                        {variant && <button className="button small" onClick={() => onVariant(variant)}>Zobrazit trať na mapě</button>}
                        {points.map((point, index) => proofButton(point, variant, onPoint,
                          isDeclaredProofPoint(variant, declaration, index)))}
                        {canNominate && <div className="actions compact">
                          <button className="button small" disabled={busy || focusedFixIndex === null}
                            onClick={() => nominate(claim.id as FinishClaim, focusedFixIndex)}>Prověřit vybraný cílový fix</button>
                          {claim.nominatedFinishFixIndex !== null && <>
                            <small>Zvolený cíl #{claim.nominatedFinishFixIndex}</small>
                            <button className="button small" disabled={busy}
                              onClick={() => nominate(claim.id as FinishClaim, null)}>Zrušit zvolený cíl</button>
                          </>}
                        </div>}
                      </section>}
                    </div>
                    <details className="performance-section"><summary>Rozsah hledání a varianty</summary>
                      <p>{coverageHeading(claim)}</p>
                      {!claim.searchCoverage.complete && <p>Výpočet zůstává otevřený pro další varianty nebo doplnění důkazu.</p>}
                      <ul>{claim.searchCoverage.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                      {claim.measurementAlternatives.map((item) =>
                        <details className="performance-variant" key={item.value}><summary>Další úsek · {units(item.value, claim.unit)}</summary>
                          {item.issue && <p>{item.issue}</p>}
                          {item.points.map((point) => proofButton(point, null, onPoint))}
                        </details>)}
                      <VariantTable claim={claim} declaration={declaration} activeId={variant?.id}
                        onSelect={(id) => showVariant(id === automatic?.id ? null : id)} />
                    </details>
                    <details className="performance-section"><summary>Formální doklady</summary>
                      <p>Uznání neposouzeno. Podpis, pohon a kontrola OO čekají na ověření.</p>
                      <p>{claim.evidence.soloFlight === "crew_recorded_requires_review"
                        ? "V hlavičce je uvedený druhý člen posádky. Podmínka sólo letu vyžaduje ověření · řádky " +
                          claim.evidence.secondCrewLines.join(", ") + "."
                        : "Sólo let neověřen."}</p>
                      <p>Požadovaný logger {claim.evidence.recorderApproval.requirement}. {
                        claim.evidence.supplementalRecorderFiles === "all_fr_required" ? "Vyžadují se soubory všech FR." : ""}</p>
                      <p>Deklarace · {claim.evidence.declaration.status === "exempt" ? "Výjimka pro pětihodinovou vytrvalost"
                        : claim.evidence.declaration.status === "late_recorded_declaration" ? "Zaznamenaná po začátku letu"
                        : claim.evidence.declaration.status === "flight_date_conflict" ? "Datum letu potřebné k posouzení deklarace je rozporné"
                        : "Předletový doklad neověřen"}. {claim.evidence.continuity === "review_required" ? "Kontinuita vyžaduje kontrolu." : "Kontinuita neověřena."}</p>
                      {claim.evidence.continuityGap && <p>Mezery v záznamu na řádcích {
                        [...claim.evidence.continuityGap.earlier, claim.evidence.continuityGap]
                          .map(({ before, after }) => before.lineNumber + "–" + after.lineNumber).join(", ")}. {
                        claim.evidence.continuityGap.affectsProof ? "Návaznost důkazu od vypnutí vyžaduje ověření." : "Návaznost zvoleného důkazu pokryta."}</p>}
                      {claim.evidence.continuityGap && [...claim.evidence.continuityGap.earlier, claim.evidence.continuityGap]
                        .flatMap(({ unavailableRecords }) => unavailableRecords ? [<p key={unavailableRecords.firstLineNumber}>
                          Nepoužitelné B-záznamy v mezeře · {unavailableRecords.count} · řádky {unavailableRecords.firstLineNumber}–{
                            unavailableRecords.lastLineNumber}.
                        </p>] : [])}
                      {!!claim.evidence.continuityGap?.conflictingFixes.length && <p>Rozporné polohy uvnitř mezery · řádky {
                        claim.evidence.continuityGap.conflictingFixes.map(({ lineNumber }) => lineNumber).join(", ")}.</p>}
                      {claim.evidence.gainHeightData && <p>{claim.evidence.gainHeightData.count} vynechaných výškových údajů · první řádek {
                        claim.evidence.gainHeightData.first.lineNumber}. {claim.evidence.gainHeightData.reason}</p>}
                      <p>Kalibrace · {calibrationStates[claim.evidence.calibration.status]}. {
                        claim.evidence.calibration.period.date ?? ""} {claim.evidence.calibration.period.from &&
                        "· období " + claim.evidence.calibration.period.from + " až " + claim.evidence.calibration.period.to}</p>
                      {claim.evidence.guidanceFromOtherPilot === "not_verified" && <p>Samostatné provedení bez navádění neověřeno.</p>}
                      <ul>{[...claim.citations, ...(sharedDuration?.citations.filter((citation) =>
                        !claim.citations.some(({ document, article }) => document === citation.document && article === citation.article)) ?? [])]
                        .map(({ document, article, pdfPage }) =>
                        <li key={document + article}>{document} {article} · str. {pdfPage} PDF</li>)}</ul>
                    </details>
                  </div>}
                </td>
              </tr>
            </tbody>;
          })}
        </table>
      </div>
      <p className="hint">Dříve uznané výkony pilota nejsou doloženy. Stav celého odznaku ani jeho udělení se zde neposuzuje.</p>
    </div>
  </section>;
}
