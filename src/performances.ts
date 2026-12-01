import type { ConfirmedCalibration } from "./calibration.js";
import { continuityWarning, continuityWarnings, firstSectionEnd, gapSummary, positionGapTimes, requirePosition } from "./flight-analysis.js";
import { conflictingPositionTimes, coveredDuplicatePositionEnds, delayedFixEvidence, fixReference, isCoveredFixTime, isPositionFix, isTimedFix,
  positionProofLine, recordedEvidence, shortClockAnomalies, type Heights, type PositionFix, type TimedFix } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { diamondProfile, pressureCeilingTimes, reachesPressureCeiling } from "./m3-rules.js";
import { compareDistance, compareMeasuredDistance, declaredDistances, releaseDistances, type DistanceTrack, type DistanceVariant,
  type HeightSource, type PerformancePoint, type PointEvidence } from "./performance-distance.js";

export interface PerformanceSelections {
  readonly rollStartFixIndex: number | null;
  readonly landingFixIndex?: number | null;
  readonly gnssPositionRecorder: boolean;
  readonly finishFixIndices?: Partial<Readonly<Record<"gold_distance" | "diamond_distance" | "diploma", number>>>;
}

export const performanceCatalog = [
  { id: "silver_distance", name: "Stříbrná vzdálenost", minimum: 50_000, unit: "distance", article: "2.2.1a", page: 9 },
  { id: "silver_duration", name: "Stříbrná vytrvalost", minimum: 18_000, unit: "duration", article: "2.2.1b", page: 9 },
  { id: "silver_height", name: "Stříbrné převýšení", minimum: 1_000, unit: "height", article: "2.2.1c", page: 9 },
  { id: "gold_distance", name: "Zlatá vzdálenost", minimum: 300_000, unit: "distance", article: "2.2.2a", page: 9 },
  { id: "gold_duration", name: "Zlatá vytrvalost", minimum: 18_000, unit: "duration", article: "2.2.2b", page: 9 },
  { id: "gold_height", name: "Zlaté převýšení", minimum: 3_000, unit: "height", article: "2.2.2c", page: 9 },
  { id: "diamond_goal", name: "Diamant na cíl", minimum: 300_000, unit: "distance", article: "2.2.3a", page: 10 },
  { id: "diamond_distance", name: "Diamant na vzdálenost", minimum: 500_000, unit: "distance", article: "2.2.3b", page: 10 },
  { id: "diamond_height", name: "Diamant za převýšení", minimum: 5_000, unit: "height", article: "2.2.3c", page: 10 },
  { id: "diploma", name: "Vzdálenostní diplom", minimum: 750_000, unit: "distance", article: "2.2.4", page: 10 },
] as const;

type Profile = typeof performanceCatalog[number];
type IssueCheck = DistanceTrack["issue"];

export const performanceCalibrationStatuses = [
  "not_applicable", "not_applied", "future_date", "flight_date_conflict", "flight_date_missing",
  "outside_period", "within_period_certificate_not_verified", "latest_certificate_not_verified",
] as const;

export const performanceOutcomeNotes = {
  nominatedFinishUnavailable: "Zvolený cílový fix není v použitelném úseku nebo k němu chybí průkazná trať.",
  shortOfRollDistance: "Cílový fix je blíže než 50 km od začátku rozjezdu.",
  beyondHeightLossLimit: "Výšková ztráta překračuje mez pro trať do 100 km.",
} as const;

export const distanceThresholdIssue = "Rozporné výšky nebo časy průletu mohou změnit výsledek výkonu.";

function sourceFixes(point: PointEvidence) {
  if (point.kind === "recorded") return [point];
  return point.fraction === 0 ? [point.before] : point.fraction === 1 ? [point.after] : [point.before, point.after];
}

function conflictingHeightTimes(fixes: readonly TimedFix[], field: "pressureM" | "gnssM") {
  const values = new Map<number, number>();
  const conflicts = new Set<number>();
  for (const fix of fixes) {
    const height = fix[field];
    if (height === null) continue;
    const time = fix.time.elapsedSeconds;
    const other = values.get(time);
    if (other === undefined) values.set(time, height);
    else if (other !== height) conflicts.add(time);
  }
  return conflicts;
}

function allSourceTimesCovered(flight: ImportedIgc, release: TimedFix, bound: TimedFix, samples: readonly TimedFix[],
  delayedTimes: ReadonlyMap<number, number>,
) {
  let nextSample = 0;
  for (let index = release.index + 1; index < bound.index; index++) {
    const fix = flight.fixes[index]!;
    if (isTimedFix(fix)) continue;
    while (nextSample < samples.length && samples[nextSample]!.index < index) nextSample++;
    const before = samples[nextSample - 1];
    const after = samples[nextSample];
    if (!before || !after || !isCoveredFixTime(fix, before, after, delayedTimes)) return false;
  }
  return true;
}

function shiftedDate(date: string, months: number) {
  const shifted = new Date(date + "T00:00:00Z");
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  const lastDay = new Date(shifted);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  shifted.setUTCDate(Math.min(Number(date.slice(8, 10)), lastDay.getUTCDate()));
  return shifted.toISOString().slice(0, 10);
}

function calibrationEvidence(
  profile: Profile, source: HeightSource | null, calibration: ConfirmedCalibration | null,
  flightDate: string | null, asOf: string, dateConflict: boolean,
): {
  status: typeof performanceCalibrationStatuses[number];
  issue: string | null;
  period: { from: string | null; to: string | null; flightDate: string | null; date: string | null };
} {
  const date = source === "pressure_calibrated" ? calibration?.date ?? null : null;
  const limited = profile.id === "diamond_height" || profile.id === "diploma";
  const applicable = source !== null && source !== "gnss_pr";
  const from = limited && flightDate && applicable ? shiftedDate(flightDate, -60) : null;
  const to = limited && flightDate && applicable ? shiftedDate(flightDate, 2) : null;
  const period = { from, to, flightDate, date };
  if (!applicable) return { status: "not_applicable", issue: null, period } as const;
  if (!date) return { status: "not_applied", issue: "Chybí použitá potvrzená tlaková kalibrace.", period } as const;
  if (date > asOf.slice(0, 10)) return { status: "future_date", issue: "Datum kalibrace následuje po vyhodnocení.", period } as const;
  if (limited && dateConflict) return { status: "flight_date_conflict",
    issue: "Rozporná data letu v hlavičce IGC. Použitelnost kalibrace je nejasná.", period } as const;
  if (limited && (!from || !to)) return { status: "flight_date_missing", issue: "Chybí datum letu pro použití kalibrace.", period } as const;
  if (from && to && (date < from || date > to)) {
    return { status: "outside_period", issue: "Kalibrace je mimo přípustné období pro tento nárok.", period } as const;
  }
  return { status: limited ? "within_period_certificate_not_verified" : "latest_certificate_not_verified",
    issue: null, period } as const;
}

export function evaluatePerformances(
  flight: ImportedIgc, positions: readonly PositionFix[], release: PositionFix | null, end: TimedFix | null, heights: Heights,
  choices: PerformanceSelections | undefined, calibration: ConfirmedCalibration | null, asOf: string, delayed = delayedFixEvidence(flight.fixes),
) {
  const roll = choices?.rollStartFixIndex == null ? null : requirePosition(flight, choices.rollStartFixIndex, "Začátek rozjezdu");
  const landing = choices?.landingFixIndex == null ? null : requirePosition(flight, choices.landingFixIndex, "Přistání");
  const from = release?.time.elapsedSeconds ?? Infinity;
  const usableLanding = landing && (!release || landing.time.elapsedSeconds > from) ? landing : null;
  const bound = firstSectionEnd(end, landing, release);
  const timedFlightFixes = flight.fixes.filter(isTimedFix);
  const to = bound?.time.elapsedSeconds ?? timedFlightFixes.at(-1)?.time.elapsedSeconds ?? -Infinity;
  const scopedPositions = positions.filter(({ time }) => time.elapsedSeconds >= from && time.elapsedSeconds <= to);
  const scopedTimed = timedFlightFixes.filter(({ time }) => time.elapsedSeconds >= from && time.elapsedSeconds <= to);
  const conflicts = conflictingPositionTimes(positions);
  const pressureConflicts = conflictingHeightTimes(scopedTimed, "pressureM");
  const gnssConflicts = conflictingHeightTimes(scopedPositions, "gnssM");
  const representedPressures = new Map<number, Set<number>>();
  for (const fix of scopedPositions) {
    const time = fix.time.elapsedSeconds;
    if (!pressureConflicts.has(time) || fix.pressureM === null) continue;
    const values = representedPressures.get(time) ?? new Set<number>();
    values.add(fix.pressureM);
    representedPressures.set(time, values);
  }
  const pressureOutsidePositions = new Set(scopedTimed.flatMap(({ time, pressureM }) =>
    pressureM !== null && pressureConflicts.has(time.elapsedSeconds) &&
    !representedPressures.get(time.elapsedSeconds)?.has(pressureM) ? [time.elapsedSeconds] : []));
  const datedLines = new Set([...delayed.elapsedByIndex.keys()].map((index) => flight.fixes[index]!.lineNumber));
  const ambiguous = flight.diagnostics.flatMap(({ code, lineNumber }) => code === "ambiguous_fix_day" && lineNumber !== null && !datedLines.has(lineNumber)
    ? [lineNumber] : []);
  const interpolationPositions = release ? positions.filter(({ time }) => time.elapsedSeconds <= to) : [];
  const usable = scopedPositions.filter(({ time }) => !conflicts.has(time.elapsedSeconds));
  const timedFixes = usable.map((fix) => ({ fix, evidence: recordedEvidence(fix, heights) }));
  const fixOptions = timedFixes.filter(({ fix }) => fix.time.elapsedSeconds > from &&
    (!usableLanding || fix.time.elapsedSeconds < usableLanding.time.elapsedSeconds));
  const clockAnomalies = shortClockAnomalies(flight.fixes.slice(release?.index ?? 0, bound ? bound.index + 1 : undefined));
  const continuitySamples = scopedTimed.filter((fix) => isPositionFix(fix) || fix.pressureM !== null);
  const lastSample = continuitySamples.at(-1);
  const reviewSamples = bound && lastSample && bound.time.elapsedSeconds > lastSample.time.elapsedSeconds
    ? [...continuitySamples, bound] : continuitySamples;
  const gaps = continuityWarnings(gapSummary(reviewSamples, flight.fixes, clockAnomalies, delayed.elapsedByIndex));
  const reportedGap = gaps.reduce<(typeof gaps)[number] | null>((best, gap) =>
    !best || gap.seconds > best.seconds ? gap : best, null);
  const firstLongGap = gaps.find(({ seconds }) => seconds > diamondProfile.gapReviewSeconds);
  const beforeLongGap = ({ time }: TimedFix) =>
    firstLongGap === undefined || time.elapsedSeconds <= firstLongGap.before.elapsedSeconds;
  const longGapIssue = (time: number) => firstLongGap && time > firstLongGap.before.elapsedSeconds
    ? continuityWarning(firstLongGap.seconds) : null;
  const positionGaps = gapSummary(scopedPositions, flight.fixes, clockAnomalies, delayed.elapsedByIndex);
  const conflictingFlightDate = flight.diagnostics.some(({ code }) => code === "conflicting_flight_date");
  const uncertainCeiling = pressureCeilingTimes(delayed.uncertainPressures, heights);
  const highTimes = scopedTimed.filter(({ pressureM }) => reachesPressureCeiling(pressureM, heights))
    .map(({ time }) => time.elapsedSeconds)
    .concat(pressureCeilingTimes(delayed.pressuresByTime, heights));
  const firstProofLine = (point: PointEvidence) => positionProofLine(point.kind === "recorded" ? point : point.before, delayed, "first");
  const lastProofLine = (point: PointEvidence, direction?: ReturnType<typeof fixReference> | null) =>
    positionProofLine(direction ?? (point.kind === "recorded" ? point : point.after), delayed, "last");
  const temporalIssue = (a: PointEvidence, b: PointEvidence) => {
    const first = firstProofLine(a);
    const last = lastProofLine(b);
    return ambiguous.some((line) => line >= first && line <= last) ? "Nejednoznačné datum fixu v úseku důkazu." : null;
  };
  function timeIssueAt(lineNumber: number) {
    if (release && ambiguous.some((line) => line >= release.lineNumber && line <= lineNumber)) {
      return "Návaznost od vypnutí přerušuje nejednoznačné datum fixu.";
    }
    return null;
  }
  function proofIssue(a: PointEvidence, b: PointEvidence, source: HeightSource, needsPosition: boolean,
    startTimes?: readonly number[], finishTimes?: readonly number[],
  ) {
    if (source !== "gnss_pr" && uncertainCeiling.some((time) => time >= a.elapsedSeconds && time <= b.elapsedSeconds)) {
      return "Nejednoznačné datum fixu. Tlaková výška v úseku může dosahovat hranice podporovaného rozsahu 15 000 m.";
    }
    const uncertainHeights = source === "gnss_pr" ? delayed.uncertainGnssTimes : delayed.uncertainPressures;
    if ((uncertainHeights.size > 0 || (needsPosition && delayed.uncertainPositionTimes.size > 0)) &&
        [...sourceFixes(a), ...sourceFixes(b)].some(({ elapsedSeconds }) => uncertainHeights.has(elapsedSeconds) ||
          (needsPosition && delayed.uncertainPositionTimes.has(elapsedSeconds)))) {
      return "Nejednoznačné datum fixu v úseku důkazu.";
    }
    const altConflicts = source === "gnss_pr" ? gnssConflicts : pressureConflicts;
    function disputed(point: PointEvidence, compared?: readonly number[]) {
      if (point.kind === "recorded") {
        const { elapsedSeconds, fixIndex } = point;
        if (needsPosition && delayed.positionConflicts.has(elapsedSeconds)) return true;
        const field = source === "gnss_pr" ? "gnssM" : "pressureM";
        const recordedHeight = source === "gnss_pr" ? point.gnssM : point.pressureRawM;
        const differs = (fix: TimedFix) => fix[field] !== null && fix[field] !== recordedHeight;
        if (delayed.alternativesByIndex.get(fixIndex)?.some(differs) ||
            (source !== "gnss_pr" && (delayed.unlocatedPressures.has(elapsedSeconds) ||
              delayed.positionGroups.get(elapsedSeconds)?.positions.some(differs)))) return true;
      }
      return sourceFixes(point).some(({ elapsedSeconds }) =>
        (altConflicts.has(elapsedSeconds) && (!compared?.includes(elapsedSeconds) ||
          (source !== "gnss_pr" && pressureOutsidePositions.has(elapsedSeconds)))) ||
        (needsPosition && conflicts.has(elapsedSeconds) && !compared?.includes(elapsedSeconds)));
    }
    if (disputed(a, startTimes) || disputed(b, finishTimes)) {
      return "Rozporné hodnoty ve fixech důkazu.";
    }
    if (source !== "gnss_pr" && highTimes.some((time) => time >= a.elapsedSeconds && time <= b.elapsedSeconds)) {
      return "Tlaková výška v úseku dosahuje hranice podporovaného rozsahu 15 000 m.";
    }
    return temporalIssue(a, b);
  }
  const scope = { fromElapsedSeconds: release ? from : null, toElapsedSeconds: Number.isFinite(to) ? to : null,
    end: bound && bound === usableLanding ? "selected_landing" : bound ? "selected_end" : "last_timed_fix" } as const;
  const timeDataComplete = release !== null && bound !== null && gaps.length === 0 &&
    continuitySamples[0]?.time.elapsedSeconds === from && continuitySamples.at(-1)?.time.elapsedSeconds === to &&
    allSourceTimesCovered(flight, release, bound, continuitySamples, delayed.elapsedByIndex) &&
    !ambiguous.some((line) => line >= release.lineNumber && line <= bound.lineNumber);
  const positionTimes = new Set(usable.map(({ time }) => time.elapsedSeconds));
  const positionDataComplete = timeDataComplete && continuityWarnings(positionGaps).length === 0 &&
    scopedTimed.every(({ time }) => positionTimes.has(time.elapsedSeconds));
  const signedDeclaration = flight.originalDeclaration;
  const pressureSource = heights.settings.heightCorrectionMode;
  const silverGoldSource: HeightSource = choices?.gnssPositionRecorder ? "gnss_pr" : pressureSource;
  const sources = silverGoldSource === pressureSource ? [pressureSource] : [pressureSource, silverGoldSource];
  const secondCrew = flight.headers.filter(({ raw }) => /^H[FO]CM2[^:]*:\s*\S/i.test(raw));
  const rollTimeIssue = roll === null ? "Chybí vybraný fix začátku rozjezdu."
    : !release ? null
    : roll.time.elapsedSeconds >= from || roll.lineNumber >= release.lineNumber ? "Začátek rozjezdu musí předcházet vypnutí."
    : temporalIssue(recordedEvidence(roll, heights), recordedEvidence(release, heights));
  const rollIssue = rollTimeIssue ?? (roll && release &&
    (conflicts.has(roll.time.elapsedSeconds) || delayed.positionConflicts.has(roll.time.elapsedSeconds))
    ? "Poloha začátku rozjezdu je v záznamu rozporná." : null);
  const knownLatestDeclaration = (rollTimeIssue === null ? roll?.time.timestampUtc : null) ?? release?.time.timestampUtc;
  const declarationLate = !conflictingFlightDate && !!knownLatestDeclaration && !!signedDeclaration &&
    Date.parse(signedDeclaration.createdAtUtc) >= Date.parse(knownLatestDeclaration);
  const declarationIssue = conflictingFlightDate && signedDeclaration ? "Rozporná data letu znejasňují čas předletové C-deklarace."
    : declarationLate ? "Použitá C-deklarace je pozdější než začátek letu." : null;
  const releaseUsable = release !== null && !conflicts.has(from);
  const distanceTrack: DistanceTrack | null = releaseUsable ? {
    positions: interpolationPositions, source: flight.fixes, fixes: fixOptions, endElapsedSeconds: to,
    release: { fix: release, evidence: recordedEvidence(release, heights) }, heights,
    gapTimes: positionGapTimes(positionGaps, interpolationPositions, delayed.interveningTimes),
    coveredDuplicateEnds: coveredDuplicatePositionEnds(interpolationPositions, flight.fixes, undefined, delayed.elapsedByIndex), delayed,
    issue: (a, b, source, direction, startTimes, finishTimes) => proofIssue(a, b, source, true, startTimes, finishTimes) ??
      timeIssueAt(lastProofLine(b, direction)) ?? longGapIssue(direction?.elapsedSeconds ?? b.elapsedSeconds),
    declarationIssue,
  } : null;
  const straight = distanceTrack ? new Map(sources.map((source) =>
    [source, releaseDistances(distanceTrack, source, rollIssue === null ? roll : null, choices?.finishFixIndices)] as const)) : null;
  const declared = distanceTrack ? declaredDistances(distanceTrack, signedDeclaration?.route, sources, choices?.finishFixIndices)
    : { variants: [], attempts: [] };
  const duration = elapsedDuration(reviewSamples.map((fix) => recordedEvidence(fix, heights)), temporalIssue);
  const earlierDuration = firstLongGap
    ? elapsedDuration(reviewSamples.filter(beforeLongGap).map((fix) => recordedEvidence(fix, heights)), temporalIssue) : null;
  const gainIssue: IssueCheck = (a, b, source) => proofIssue(a, b, source, source === "gnss_pr");
  const gains = new Map(sources.map((source) => [source, heightGain(scopedTimed, heights, source, gainIssue)] as const));
  const earlierGains = firstLongGap ? new Map(sources.map((source) =>
    [source, heightGain(scopedTimed.filter(beforeLongGap), heights, source, gainIssue)] as const)) : null;

  const claims = performanceCatalog.map((profile) => {
    const isSilverGold = profile.id.startsWith("silver_") || profile.id.startsWith("gold_");
    const source = profile.unit === "duration" ? null : isSilverGold ? silverGoldSource : pressureSource;
    const silver = profile.id === "silver_distance";
    const goal = profile.id === "diamond_goal";
    const relevantType = ({ type }: Pick<DistanceVariant, "type">) =>
      !goal || type === "triangle" || type === "out_and_return";
    const bestStraight = source ? straight?.get(source) : undefined;
    const reserve = source === "gnss_pr" && profile.unit === "height" ? 100 : 0;
    const threshold = profile.minimum + reserve;
    const options = profile.unit !== "distance" ? [] : silver ? [...(bestStraight?.silverVariants ?? [])]
      : [
        ...(goal ? [] : bestStraight?.variants ?? []),
        ...(bestStraight?.requestedVariants.filter(({ requestedFor }) => requestedFor === profile.id) ?? []),
        ...declared.variants.filter((variant) => variant.heightSource === source && relevantType(variant) &&
          (variant.requestedFor === null || variant.requestedFor === profile.id)),
      ];
    const variants = options.map((variant) => {
      const low = variant.score?.officialM;
      const high = variant.possibleM;
      if (variant.issue || low == null || high === undefined) return variant;
      const crossesThreshold = low < threshold && high >= threshold;
      return crossesThreshold
        ? { ...variant, issue: distanceThresholdIssue } : variant;
    }).sort(compareDistance);
    const meetsDistance = (option: DistanceVariant) => (option.score?.officialM ?? -Infinity) >= threshold &&
      (!silver || (option.distanceFromRollM ?? -Infinity) >= threshold);
    const numericalMatches = variants.filter(meetsDistance);
    const chosen = numericalMatches.find(({ issue }) => issue === null) ??
      numericalMatches.sort(compareMeasuredDistance)[0] ??
      variants.find(({ possibleM }) => (possibleM ?? -Infinity) >= threshold) ?? variants[0] ?? null;
    if (chosen && variants[0] !== chosen) variants.splice(0, variants.length, chosen, ...variants.filter((option) => option !== chosen));
    const gain = profile.unit === "height" && source ? gains.get(source) : null;
    const timed = profile.unit === "duration" ? duration : null;
    const earlier = profile.unit === "height" && source ? earlierGains?.get(source) : profile.unit === "duration" ? earlierDuration : null;
    const independent = earlier?.value != null && earlier.value >= threshold &&
      (!("issue" in earlier) || earlier.issue === null) ? earlier : null;
    const actual = profile.unit === "distance" ? chosen?.score?.officialM ?? null : gain?.value ?? timed?.value ?? null;
    const thresholdMet = actual === null ? null : actual >= threshold;
    const numericalConditionMet = chosen?.score && chosen.score.officialM === null ? false
      : silver && chosen?.distanceFromRollM != null && chosen.distanceFromRollM < profile.minimum ? false : thresholdMet;
    const calibrationUse = calibrationEvidence(profile, source, calibration, flight.flightDate, asOf, conflictingFlightDate);
    const points = chosen?.points ?? gain?.points ?? timed?.points ?? [];
    const lastPoint = points.at(-1);
    const lastProof = lastPoint?.evidence;
    const evidenceTo = lastPoint?.directionAfter?.elapsedSeconds ?? lastProof?.elapsedSeconds ?? null;
    const continuityProblem = lastProof ? timeIssueAt(lastProofLine(lastProof, lastPoint?.directionAfter)) : null;
    const longGapInProof = evidenceTo === null ? null : longGapIssue(evidenceTo);
    const measurementAlternatives: MeasurementAlternative[] = independent && longGapInProof && independent.value !== null
      ? [{ value: independent.value, points: independent.points, issue: null }] : [];
    const nominated = choices?.finishFixIndices?.[profile.id as keyof NonNullable<PerformanceSelections["finishFixIndices"]>] ?? null;
    const calculationBlockers = [
      ...(release === null ? ["Chybí zvolené vypnutí."] : []),
      ...(bound === null ? ["Chybí vybraný konec bezmotorového úseku."] : []),
      ...(landing && !usableLanding ? ["Přistání musí následovat po vypnutí."] : []),
      ...(release && !releaseUsable && profile.unit === "distance" ? ["Vypnutí má rozpornou polohu v záznamu."] : []),
      ...(release && profile.unit !== "distance" && continuitySamples[0]?.time.elapsedSeconds !== from
        ? ["Chybí použitelný údaj pro návaznost od vypnutí."] : []),
      ...(silver && rollIssue ? [rollIssue] : []),
      ...(chosen?.issue ? [chosen.issue] : []),
      ...(continuityProblem && !independent && continuityProblem !== chosen?.issue ? [continuityProblem] : []),
      ...(longGapInProof && !independent && longGapInProof !== chosen?.issue ? [longGapInProof] : []),
      ...(gain && !independent && "issue" in gain && typeof gain.issue === "string" ? [gain.issue] : []),
      ...(source === "gnss_pr" && calibration ? ["Pro tento IGC je použita tlaková kalibrace. Podmínku použití GNSS z PR ověřte zvlášť."] : []),
    ];
    const blockers = [...calculationBlockers, ...(calibrationUse.issue ? [calibrationUse.issue] : [])];
    const complete = profile.unit === "duration" ? timeDataComplete && duration.complete
      : profile.unit === "height" ? timeDataComplete && gain?.complete === true
      : silver && positionDataComplete && roll !== null && rollIssue === null && bestStraight?.allScored === true;
    const unimplemented = goal && signedDeclaration !== null && signedDeclaration.route.length > 5;
    const satisfaction = unimplemented ? "unsupported"
      : blockers.length > 0 ? "undetermined"
      : numericalConditionMet ? "satisfied"
      : complete && numericalConditionMet === false ? "not_satisfied" : "undetermined";
    const reasons = [
      ...blockers,
      ...(unimplemented ? ["Deklarace má více než tři OB."] : []),
      ...(profile.unit === "distance" && !silver && !chosen ? ["V prohledaných variantách chybí úplný důkaz trati."] : []),
      ...(profile.unit === "height" && !gain?.points.length ? ["Chybí použitelná dvojice nízký a pozdější vysoký bod."] : []),
      ...(profile.unit === "duration" && timed?.value === null ? ["Chybí navazující časový úsek po vypnutí."] : []),
      ...(nominated !== null && !variants.some(({ requestedFor }) => requestedFor === profile.id)
        ? [performanceOutcomeNotes.nominatedFinishUnavailable] : []),
      ...(silver && chosen?.distanceFromRollM != null && chosen.distanceFromRollM < threshold
        ? [performanceOutcomeNotes.shortOfRollDistance] : []),
      ...(chosen?.score?.officialM === null && chosen.score ? [performanceOutcomeNotes.beyondHeightLossLimit] : []),
    ];
    const coverageNotes = profile.unit === "distance" ? silver
      ? ["Polohové fixy po vypnutí do konce úseku. Cíl se měří samostatně od vypnutí a od začátku rozjezdu."]
      : goal
        ? ["Uzavřená deklarovaná trať ve stanoveném pořadí se startovní a cílovou páskou. Změny deklarace se nevyhledávají."]
        : ["Všechny cílové fixy z vypnutí pro přímou vzdálenost. Průlety páskami, varianty 3TP a uzavřené tratě.",
          "U cílových fixů měnících orientaci pásky či sektoru je automatický výběr omezen. Přistání s nadmořskou výškou terénu a zahájení pohonu se samostatně nevyhodnocují."]
      : profile.unit === "duration" ? ["Časový úsek po vypnutí do vybraného konce. Zahrnuje časované tlakové fixy při výpadku polohy."]
      : ["Nízký a následný vyšší fix v úseku po vypnutí do vybraného konce."];
    const declaredEvidence = signedDeclaration
      ? { status: conflictingFlightDate ? "flight_date_conflict" : declarationLate ? "late_recorded_declaration" : "recorded_not_verified",
        line: signedDeclaration.header.lineNumber }
      : { status: "not_verified_without_c_task", line: null };
    const evidence = {
      signature: flight.signature.validation,
      declaration: profile.unit === "duration" ? { status: "exempt", line: null } : declaredEvidence,
      recorderApproval: { status: "not_verified", requirement: isSilverGold ? "FR 1–3 / PR schválený NAC" :
        profile.id === "diploma" ? "FR 1–2" : "FR 1–3" },
      calibration: calibrationUse,
      continuity: gaps.length > 0 || continuityProblem ? "review_required" : "not_verified",
      continuityGap: reportedGap ? { ...reportedGap,
        kind: reportedGap.seconds > diamondProfile.gapReviewSeconds ? "long_gap" as const : "short_gap" as const,
        earlier: [] as typeof gaps,
        conflictingFixes: [] as ReturnType<typeof fixReference>[],
        affectsProof: evidenceTo !== null && evidenceTo > reportedGap.before.elapsedSeconds } : null,
      gainHeightData: gain?.omitted ?? null,
      propulsion: "not_performed",
      soloFlight: secondCrew.length ? "crew_recorded_requires_review" : "not_verified",
      secondCrewLines: secondCrew.map(({ lineNumber }) => lineNumber),
      officialObserver: "not_verified",
      supplementalRecorderFiles: isSilverGold || profile.unit === "height" ? "not_verified_if_needed" : "all_fr_required",
      guidanceFromOtherPilot: silver ? "not_verified" : "not_applicable",
      formalAcceptance: "not_determined",
    } as const;
    return {
      ...profile, profileId: "sc3-2025-" + profile.id.replaceAll("_", "-"),
      citations: [
        { document: "SC3-2025", article: profile.article, pdfPage: profile.page },
        { document: "SC3C-2024a", article: "6.7", pdfPage: 17 },
        ...(source === "gnss_pr" ? [{ document: "SC3C-2024a", article: "6.4d", pdfPage: 16 }] : []),
        ...(profile.unit === "distance" ? [
          { document: "SC3-2025", article: "1.3.6–7", pdfPage: 7 },
          ...(!silver ? [
            { document: "SC3-2025", article: "1.4.2d–h", pdfPage: 7 },
            { document: "SC3-2025", article: "1.4.3–4", pdfPage: 8 },
          ] : []),
          { document: "SC3-2025", article: "2.4.3–6", pdfPage: 11 },
          { document: "SC3C-2024a", article: silver ? "2.3" : "2.11–2.12", pdfPage: silver ? 7 : 10 },
        ] : profile.unit === "height" ? [
          { document: "SC3-2025", article: "1.3.5", pdfPage: 7 },
          { document: "SC3-2025", article: "2.4.3–6", pdfPage: 11 },
        ] : [
          { document: "SC3-2025", article: "1.3.1–3", pdfPage: 7 },
          { document: "SC3-2025", article: "2.3 / 2.4.1", pdfPage: 10 },
          { document: "SC3C-2024a", article: "5.1c", pdfPage: 14 },
        ]),
      ],
      threshold, actual, difference: actual === null ? null : actual - threshold, numericalConditionMet, calculationBlockers,
      diplomaLevelM: profile.id === "diploma" && numericalConditionMet && chosen?.issue === null && actual !== null
        ? Math.floor(actual / 250_000) * 250_000 : null,
      heightCorrectionMode: heights.settings.heightCorrectionMode,
      appliedCalibrationRef: source === "pressure_calibrated" ? heights.settings.appliedCalibrationRef : null,
      heightSource: source,
      satisfaction, reasons, evidence, points, selectedVariantId: chosen?.id ?? null,
      nominatedFinishFixIndex: nominated, variants, measurementAlternatives,
      searchCoverage: {
        ...scope, complete, completeFlight: false, notes: coverageNotes,
        testedFixCount: profile.unit === "distance" ? goal ? 0 : bestStraight?.processed ?? 0 : scopedTimed.length,
        attempts: profile.unit === "distance" && !silver ? declared.attempts.filter((attempt) =>
          attempt.heightSource === source && relevantType(attempt) &&
          (attempt.requestedFor === null || attempt.requestedFor === profile.id)) : [],
      },
    } as const;
  });

  return { claims, rollStart: roll ? recordedEvidence(roll, heights) : null, landing: landing ? recordedEvidence(landing, heights) : null,
    pilotHistory: "unknown", badgeAward: "not_determined" } as const;
}

interface MeasurementAlternative {
  value: number;
  points: readonly PerformancePoint[];
  issue: string | null;
}

function elapsedDuration(fixes: readonly ReturnType<typeof recordedEvidence>[],
  issue: (a: PointEvidence, b: PointEvidence) => string | null) {
  let start = fixes[0];
  let previous = start;
  let best: number | null = null;
  let points: PerformancePoint[] = [];
  let complete = true;
  for (const evidence of fixes.slice(1)) {
    if (issue(previous!, evidence)) {
      start = evidence;
      complete = false;
    }
    previous = evidence;
    const seconds = evidence.elapsedSeconds - start!.elapsedSeconds;
    if (seconds > 0 && (best === null || seconds > best)) {
      best = seconds;
      points = [{ name: "Začátek vytrvalosti", evidence: start! }, { name: "Konec vytrvalosti", evidence }];
    }
  }
  return { value: best, points, complete };
}

function heightGain(fixes: readonly TimedFix[], heights: Heights, source: HeightSource, issue: IssueCheck) {
  type Sample = { value: number; evidence: ReturnType<typeof recordedEvidence> };
  let minimum: Sample | null = null;
  let pending: Sample | null = null;
  let value: number | null = null;
  let points: PerformancePoint[] = [];
  const measuredTimes = new Set<number>();
  const excludedTimes = new Map<number, { fix: TimedFix; reason: string }>();
  for (const fix of fixes) {
    const evidence = recordedEvidence(fix, heights);
    const h = source === "gnss_pr" ? (fix.quality === "A" && fix.coordinates ? fix.gnssM : null) : evidence.heightM;
    const exclusionReason = issue(evidence, evidence, source);
    if (h === null || exclusionReason !== null) {
      if (!excludedTimes.has(evidence.elapsedSeconds)) {
        excludedTimes.set(evidence.elapsedSeconds, { fix, reason: exclusionReason ?? "V úseku chybí použitelná data výšek." });
      }
      continue;
    }
    measuredTimes.add(evidence.elapsedSeconds);
    if (pending && pending.evidence.elapsedSeconds < evidence.elapsedSeconds) {
      if (!minimum || issue(minimum.evidence, pending.evidence, source) || pending.value < minimum.value) minimum = pending;
      pending = null;
    }
    if (minimum && issue(minimum.evidence, evidence, source) === null) {
      const delta = Math.max(0, h - minimum.value);
      if (value === null || delta > value) {
        value = delta;
        points = [
          { name: delta > 0 ? "Dolní bod převýšení" : "Dřívější výškový fix", evidence: minimum.evidence },
          { name: delta > 0 ? "Horní bod převýšení" : "Pozdější výškový fix", evidence },
        ];
      }
    }
    if (!pending || h < pending.value) pending = { value: h, evidence };
  }
  const missing = [...excludedTimes].filter(([time]) => !measuredTimes.has(time));
  const first = missing[0]?.[1];
  return { value, points, complete: missing.length === 0, issue: value === null ? first?.reason ?? null : null,
    omitted: first ? { count: missing.length, first: fixReference(first.fix), reason: first.reason } : null };
}
