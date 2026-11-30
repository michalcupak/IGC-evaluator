import { useId, useState } from "react";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import { continuityWarning, continuityWarningSeconds } from "../../src/flight-analysis.js";
import { isDeclaredLineVariant, type DistanceVariant, type PerformancePoint } from "../../src/performance-distance.js";
import { performancePresentation } from "../../src/performance-presentation.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import type { PerformanceSelections } from "../../src/performances.js";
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
  onPoint: (point: PerformancePoint, variant: DistanceVariant | null) => void,
) {
  return <div key={point.name}>
    <button type="button" className="table-button evidence-link" onClick={() => onPoint(point, variant)}>
      {point.name} · {pointLabel(point)}
    </button>
    {point.directionAfter && <small>Směr průletu · fix #{point.directionAfter.fixIndex} · řádek {point.directionAfter.lineNumber}</small>}
  </div>;
}

function variantLabel(variant: Pick<DistanceVariant, "type" | "startKind" | "finishKind" | "turnpointOrder">) {
  return [typeNames[variant.type], variant.turnpointOrder.length ? "OB " + variant.turnpointOrder.join(" → ") : null,
    variant.startKind === "release" ? "vypnutí" : "startovní páska",
    variant.finishKind === "fix" ? "cílový fix" : "cílová páska"].filter(Boolean).join(" · ");
}

export function PerformancePanel({ results, declaration, preview, previewPending, missingRelease, choices, busy, focusedFixIndex, onChange, onPoint, onVariant }: {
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
}) {
  const panelId = useId();
  const [expandedClaims, setExpandedClaims] = useState<Set<string>>(() => new Set());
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
  const claims = (preview?.results ?? results).claims;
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
            const variant = claim.variants.find(({ id }) => id === claim.selectedVariantId) ?? null;
            const score = variant?.score;
            const possibleLevel = claim.id === "diploma" && variant?.possibleM !== undefined
              ? Math.floor(variant.possibleM / 250_000) * 250_000 : null;
            const higherLevel = possibleLevel !== null && score?.officialM != null && score.officialM >= claim.threshold &&
              possibleLevel > Math.floor(score.officialM / 250_000) * 250_000;
            const actual = claim.actual;
            const earlierProof = claim.measurementAlternatives.find(({ issue }) => issue === null);
            const longerDistance = claim.unit === "distance" && actual !== null && claim.evidence.continuityGap?.kind === "long_gap"
              ? Math.max(actual, ...claim.variants.map(({ score }) => score?.officialM ?? -Infinity)) : null;
            const longerDuration = claim.unit === "duration" && actual !== null
              ? claim.measurementAlternatives.find(({ value }) => value > actual) : undefined;
            const shown = longerDuration?.value ?? actual;
            const declaredRoute = declaration?.route;
            const declared = claim.id === "diploma" && declaredRoute && (!variant || !isDeclaredLineVariant(variant, declaredRoute))
              ? claim.variants.find((item) => isDeclaredLineVariant(item, declaredRoute) &&
                (item.score?.officialM ?? -Infinity) >= claim.threshold) : undefined;
            const sharedDuration = sameDuration && claim.id === "silver_duration" ? goldDuration : undefined;
            const title = sharedDuration ? "Vytrvalost · 5 hodin" : claim.name;
            const { status, withoutCalibration, calibrationRecommended, missingInputs } = performancePresentation(claim);
            const canNominate = finishClaims.includes(claim.id);
            const open = expandedClaims.has(claim.id);
            const detailsId = panelId + "-" + claim.id;
            return <tbody className="performance-claim" key={claim.id}>
              <tr className="performance-heading">
                <th scope="row"><button className="table-button performance-toggle" type="button"
                  aria-expanded={open} aria-controls={detailsId} onClick={() => toggleClaim(claim.id)}>
                  <span aria-hidden="true">{open ? "▾" : "▸"}</span>{title}
                </button></th>
                <td><div className="claim-badges"><span className={"claim-badge " + status}>{states[status]}</span>
                  {withoutCalibration && <span className="claim-badge badge-outline">bez kalibrace</span>}</div>
                  {calibrationRecommended && <small className="calibration-warning">Velmi doporučujeme doplnit kalibraci.</small>}</td>
                <td className="numeric">{units(claim.threshold, claim.unit)}</td>
                <td><span className="numeric">{units(shown, claim.unit)}</span>
                  {missingInputs.length > 0 && <small className="calculation-input-missing">{missingInputs[0]}</small>}
                  {longerDuration && <small className="calculation-input-missing">
                    K posouzení · pro výpočet použito {units(actual, "duration")}
                  </small>}
                  {earlierProof && <small className="calculation-input-missing">
                    Podmínku dokládá úsek před mezerou · {units(earlierProof.value, claim.unit)}
                  </small>}
                  {longerDistance !== null && actual !== null && longerDistance > actual && <small className="calculation-input-missing">
                    Delší varianta {units(longerDistance, "distance")} · k posouzení
                  </small>}
                  {variant?.issue && claim.actual !== null && <small className="calculation-input-missing">{variant.issue}</small>}
                  {higherLevel && <small className="calculation-input-missing">
                    Vyšší stupeň {units(possibleLevel, "distance")} · k posouzení
                  </small>}
                  {declared && <small className="calculation-input-missing">
                    Deklarovaná trať {units(declared.score?.officialM, "distance")}{declared.issue && " · k posouzení"}
                  </small>}</td>
                <td className="numeric">{units(longerDuration ? longerDuration.value - claim.threshold : claim.difference, claim.unit)}</td>
                <td className="numeric">{units(score ? score.zoneDeductionM + score.heightDeductionM : null, "distance")}</td>
              </tr>
              <tr className="performance-expanded" id={detailsId} hidden={!open}>
                <td colSpan={6}>
                  {open && <div className="performance-details">
                    <div className="performance-summary-grid">
                      <section className="performance-section">
                        <h3>{preview ? "Předběžný výpočet" : "Výpočet"}</h3>
                        <p>SC3 {claim.article}{sharedDuration ? " a " + sharedDuration.article + " · Stříbro a zlato" : ""}
                          {" · str. " + claim.page + " PDF · "}{claim.heightSource ? sourceNames[claim.heightSource] : "Čas UTC"}</p>
                        {claim.numericalConditionMet === true && status !== "satisfied" && <p>Číselný limit dosažen ve výpočtu.</p>}
                        {claim.numericalConditionMet === false && <p>Limit v zobrazené variantě nedosažen.</p>}
                        {claim.diplomaLevelM !== null && <p>Stupeň v nejlepší nalezené variantě · {units(claim.diplomaLevelM, "distance")}</p>}
                        {claim.reasons.map((reason) => <p key={reason}
                          className={missingInputs.includes(reason) ? "calculation-input-missing" : undefined}>{reason}</p>)}
                        {variant && <p>{variantLabel(variant)} · před srážkami {units(variant.courseM, "distance")}</p>}
                        {score && <p>Ztráta výšky {fmt(score.lossM, "m")} · mez {fmt(score.limitM, "m")}</p>}
                        {variant?.issue && variant.possibleM !== undefined &&
                          <p>Horní hranice výpočtu {units(variant.possibleM, "distance")}.</p>}
                        {variant?.distanceFromRollM != null && <p>Vzdálenost od začátku rozjezdu {units(variant.distanceFromRollM, "distance")}</p>}
                      </section>
                      {(variant || claim.points.length > 0 || canNominate) && <section className="performance-section">
                        <h3>Důkazní body</h3>
                        {variant && <button className="button small" onClick={() => onVariant(variant)}>Zobrazit trať na mapě</button>}
                        {claim.points.map((point) => proofButton(point, variant, onPoint))}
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
                      <p>{claim.searchCoverage.complete ? "Úplně prověřený vybraný úsek." : "Neúplné hledání."}</p>
                      <ul>{claim.searchCoverage.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                      {claim.measurementAlternatives.map((item) =>
                        <details className="performance-variant" key={item.value}><summary>Další úsek · {units(item.value, claim.unit)}</summary>
                          {item.issue && <p>{item.issue}</p>}
                          {item.points.map((point) => proofButton(point, null, onPoint))}
                        </details>)}
                      {claim.variants.filter(({ id }) => id !== claim.selectedVariantId).map((item) =>
                        <details className="performance-variant" key={item.id}><summary>{item.requestedFor ? "Zvolený cíl · " : ""}{variantLabel(item)} · {
                          units(item.score?.officialM, "distance")}</summary>
                          {item.issue && <p>{item.issue}</p>}
                          {item.score && <p>Ztráta {fmt(item.score.lossM, "m")} · mez {fmt(item.score.limitM, "m")} · srážky {
                            units(item.score.zoneDeductionM + item.score.heightDeductionM, "distance")}</p>}
                          {item.points.map((point) => proofButton(point, item, onPoint))}
                        </details>)}
                      {claim.searchCoverage.attempts.filter(({ issue }) => issue).map((attempt) =>
                        <p key={variantLabel(attempt) + (attempt.requestedFor ?? "")}>{attempt.requestedFor ? "Zvolený cíl · " : ""}
                          {variantLabel(attempt)} · {attempt.issue}</p>)}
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
