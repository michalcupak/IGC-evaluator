import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { ConfirmedCalibration } from "../../src/calibration.js";
import { isPositionFix, type TimedFix } from "../../src/flight-evidence.js";
import type { Coordinates } from "../../src/geodesy.js";
import type { IgcFix } from "../../src/igc.js";
import { diamondProfile } from "../../src/m3-rules.js";
import { clamp } from "./map-tiles.js";
import { drawSeries, segment, useCanvasDrawing, useCanvasSize } from "./plot-canvas.js";
import type { TerrainProfile } from "./terrain.js";
import { fmt } from "./ui.js";

export interface Focus {
  readonly fixIndex: number;
  readonly elapsed: number | null;
  readonly coordinates: Coordinates | null;
  readonly kind: "recorded" | "interpolated";
}
export type WindowRange = readonly [from: number, to: number];
export interface ProfileEvent { elapsed: number; name: string; shortName: string; time: string; proposed: boolean }
type TimelineDrag = { kind: "fix"; elapsed: number | null } | { kind: "window" | "start" | "end"; range: WindowRange };
const minimumWindowSeconds = 5;

export function fixFocus(fix: IgcFix): Focus {
  return { fixIndex: fix.index, elapsed: fix.time?.elapsedSeconds ?? null,
    coordinates: isPositionFix(fix) ? fix.coordinates : null, kind: "recorded" };
}

export function timeLabel(seconds: number, secondsOfDayOffset: number, showSeconds: boolean) {
  const utc = Math.round(seconds + secondsOfDayOffset);
  const day = Math.floor(utc / 86400);
  const hours = Math.floor((utc - day * 86400) / 3600);
  const minutes = Math.floor(utc / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(hours) + ":" + pad((minutes + 60) % 60) + (showSeconds ? ":" + pad((utc % 60 + 60) % 60) : "") + (day > 0 ? " +" + day : "");
}

export function FlightTimeline({ timed, fixCount, range, focus, focusTime, onFix, onRange }: {
  timed: readonly TimedFix[];
  fixCount: number;
  range: WindowRange | null;
  focus: Focus | null;
  focusTime: string | null;
  onFix: (index: number) => void;
  onRange: (range: WindowRange | null) => void;
}) {
  const first = timed[0]?.time;
  const start = first?.elapsedSeconds ?? 0;
  const end = timed.at(-1)?.time.elapsedSeconds ?? start;
  const duration = end - start;
  const minimumSpan = Math.min(minimumWindowSeconds, duration);
  const offset = (first?.secondsOfDay ?? 0) - start;
  const relative = (time: number) => duration ? clamp((time - start) / duration, 0, 1) : 0;
  const from = range?.[0] ?? start;
  const to = range?.[1] ?? end;
  const extent = first ? timeLabel(from, offset, true) + "–" + timeLabel(to, offset, true) + " UTC" : null;
  const index = focus?.fixIndex ?? 0;
  const marker = focus?.elapsed ?? null;
  const gesture = useRef<{ pointer: number; x: number; width: number; action: TimelineDrag; moved: boolean } | null>(null);

  function showWindow(nextFrom: number, nextTo: number) {
    onRange(nextFrom === start && nextTo === end ? null : [nextFrom, nextTo]);
  }

  function moveWindow(window: WindowRange, delta: number) {
    const span = window[1] - window[0];
    const next = clamp(window[0] + delta, start, end - span);
    showWindow(next, next + span);
  }

  function resizeWindow(window: WindowRange, edge: "start" | "end", delta: number) {
    const [left, right] = window;
    if (edge === "start") showWindow(clamp(left + delta, start, right - minimumSpan), right);
    else showWindow(left, clamp(right + delta, left + minimumSpan, end));
  }

  function selectAt(time: number) {
    const fix = nearestFix(timed, clamp(time, start, end));
    if (fix) onFix(fix.index);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return false;
    const dx = event.clientX - active.x;
    if (!active.moved && Math.abs(dx) < 4) return false;
    active.moved = true;
    const delta = dx / active.width * duration;
    const { action } = active;
    if (action.kind === "window") moveWindow(action.range, delta);
    else if (action.kind === "start" || action.kind === "end") resizeWindow(action.range, action.kind, delta);
    else if (action.kind === "fix") selectAt(action.elapsed !== null ? action.elapsed + delta
      : start + (event.clientX - event.currentTarget.getBoundingClientRect().left) / active.width * duration);
    return true;
  }

  return <div className="timeline-controls">
    <button type="button" className="button small" aria-label="Předchozí fix" aria-disabled={index === 0}
      onClick={() => { if (index > 0) onFix(index - 1); }}>‹</button>
    <div className="flight-timeline">
      <div className="timeline-track" role="slider" tabIndex={0} aria-label="Časová osa celého letu"
        aria-valuemin={0} aria-valuemax={fixCount - 1} aria-valuenow={index} aria-valuetext={focusTime ?? "Fix bez času UTC"}
        aria-description={extent ? "Výřez " + extent + (focusTime ? " · Vybraný čas " + focusTime : "") : undefined}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.shiftKey) {
            if (range && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
              moveWindow(range, (to - from) * (event.key === "ArrowLeft" ? -.1 : .1));
            } else if (duration > minimumSpan && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
              const span = clamp((to - from) * (event.key === "ArrowUp" ? .8 : 1 / .8), minimumSpan, duration);
              const left = clamp((from + to - span) / 2, start, end - span);
              showWindow(left, left + span);
            } else return;
          } else if (event.key === "Home") onFix(0);
          else if (event.key === "End") onFix(fixCount - 1);
          else if (event.key === "ArrowUp") onFix(Math.min(index + 1, fixCount - 1));
          else if (event.key === "ArrowDown") onFix(Math.max(index - 1, 0));
          else return;
          event.preventDefault();
        }} onPointerDown={(event) => {
          if (event.button !== 0 || gesture.current) return;
          const track = event.currentTarget;
          track.focus({ preventScroll: true });
          if (!first) return;
          const { left, width } = track.getBoundingClientRect();
          if (!width) return;
          event.preventDefault();
          const x = event.clientX - left;
          const hit = event.pointerType === "touch" ? 15 : 10;
          const grabbedFix = marker !== null && Math.abs(x - relative(marker) * width) <= hit;
          const fromX = relative(from) * width;
          const toX = relative(to) * width;
          const startDistance = Math.abs(x - fromX);
          const endDistance = Math.abs(x - toX);
          let action: TimelineDrag;
          if (grabbedFix) action = { kind: "fix", elapsed: marker };
          else if (range && x > fromX && x < toX) action = { kind: "window", range };
          else if (duration > minimumSpan && Math.min(startDistance, endDistance) <= hit) {
            action = { kind: startDistance <= endDistance ? "start" : "end", range: [from, to] };
          } else action = { kind: "fix", elapsed: null };
          gesture.current = { pointer: event.pointerId, x: event.clientX, width, action, moved: false };
          track.setPointerCapture(event.pointerId);
        }} onPointerMove={moveDrag} onPointerUp={(event) => {
          const active = gesture.current;
          if (!active || active.pointer !== event.pointerId) return;
          if (!moveDrag(event) && (active.action.kind === "window" || (active.action.kind === "fix" && active.action.elapsed === null))) {
            const { left } = event.currentTarget.getBoundingClientRect();
            selectAt(start + (event.clientX - left) / active.width * duration);
          }
          gesture.current = null;
        }} onLostPointerCapture={() => { gesture.current = null; }}>
        <span className="timeline-rail" />
        {extent && <span className={"timeline-window" + (range ? " pannable" : "")} title={extent}
          style={{ left: range ? relative(from) * 100 + "%" : 0, right: range ? (1 - relative(to)) * 100 + "%" : 0 }} />}
        {duration > minimumSpan && <>
          <span className="timeline-edge start" title="Začátek výřezu" style={{ left: relative(from) * 100 + "%" }} />
          <span className="timeline-edge end" title="Konec výřezu" style={{ left: relative(to) * 100 + "%" }} />
        </>}
        {marker !== null && <span className="timeline-fix" title={focusTime ?? undefined} style={{ left: relative(marker) * 100 + "%" }} />}
      </div>
      {first ? <div className="timeline-labels numeric" aria-hidden="true">
        <span>{timeLabel(start, offset, true)} UTC</span>
        {range && <span className="timeline-extent">{extent}</span>}
        <span>{timeLabel(end, offset, true)} UTC</span>
      </div> : <small>Čas záznamu nedostupný</small>}
    </div>
    <button type="button" className="button small" aria-label="Následující fix" aria-disabled={index === fixCount - 1}
      onClick={() => { if (index < fixCount - 1) onFix(index + 1); }}>›</button>
  </div>;
}

const plotLeft = 48;
const plotRight = 20;
const plotTop = 18;
const plotBottom = 28;

const numericSignal = (fix: IgcFix, code: string) => {
  const raw = fix.extensions[code]?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
};

function firstAtOrAfter(fixes: readonly TimedFix[], time: number) {
  let start = 0;
  let end = fixes.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (fixes[middle]!.time.elapsedSeconds < time) start = middle + 1;
    else end = middle;
  }
  return start;
}

function nearestFix(fixes: readonly TimedFix[], time: number) {
  const i = firstAtOrAfter(fixes, time);
  const before = fixes[i - 1];
  const after = fixes[i];
  return before && after && time - before.time.elapsedSeconds <= after.time.elapsedSeconds - time ? before : after ?? before;
}

function fillTerrain(ctx: CanvasRenderingContext2D, fixes: readonly TimedFix[], elevations: ReadonlyMap<number, number>,
  x: (time: number) => number, y: (height: number) => number, baseline: number) {
  let previous: TimedFix | null = null;
  function closeArea() {
    if (previous) {
      ctx.lineTo(x(previous.time.elapsedSeconds), baseline);
      ctx.closePath();
      previous = null;
    }
  }
  ctx.beginPath();
  for (const fix of fixes) {
    const height = elevations.get(fix.index);
    if (height === undefined || (previous && (fix.index !== previous.index + 1 ||
      fix.time.elapsedSeconds - previous.time.elapsedSeconds > diamondProfile.gapReviewSeconds))) closeArea();
    if (height === undefined) continue;
    const here = x(fix.time.elapsedSeconds);
    if (!previous) ctx.moveTo(here, baseline);
    ctx.lineTo(here, y(height));
    previous = fix;
  }
  closeArea();
  ctx.fillStyle = "#8fad6352";
  ctx.fill();
}

export function FlightProfile({ timed, range, focus, calibration, terrain, terrainEnabled, events, onFix, onRange }:
  { timed: readonly TimedFix[]; range: WindowRange | null; focus: Focus | null;
    calibration: ConfirmedCalibration | null; terrain: TerrainProfile; terrainEnabled: boolean;
    events: readonly ProfileEvent[]; onFix: (fix: IgcFix) => void; onRange: (range: WindowRange | null) => void }) {
  const first = timed[0]?.time;
  const last = timed.at(-1)?.time;
  const fullStart = first?.elapsedSeconds ?? 0;
  const fullEnd = last?.elapsedSeconds ?? fullStart;
  const fullDuration = Math.max(1, fullEnd - fullStart);
  const start = range?.[0] ?? fullStart;
  const duration = Math.max(1, (range?.[1] ?? fullEnd) - start);
  const offset = (first?.secondsOfDay ?? 0) - (first?.elapsedSeconds ?? 0);
  const windowed = timed.slice(Math.max(0, firstAtOrAfter(timed, start) - 1), firstAtOrAfter(timed, start + duration) + 1);
  const markers = events.filter((event) => event.elapsed >= start && event.elapsed <= start + duration).sort((a, b) => a.elapsed - b.elapsed);
  const codes = useMemo(() => ["ENL", "MOP"].filter((code) => timed.some((fix) => numericSignal(fix, code) !== null)), [timed]);
  const channels = useMemo(() => [
      { color: "#b33218", dash: [], width: 2, value: (fix: IgcFix) => fix.pressureM },
      { color: "#174da5", dash: [5, 3], width: 1.9, value: (fix: IgcFix) => isPositionFix(fix) ? fix.gnssM : null },
      ...(calibration ? [{ color: "#783599", dash: [2, 3], width: 1.9, value: (fix: IgcFix) =>
        fix.pressureM === null ? null : calibration.calibrate(fix.pressureM) }] : []),
  ], [calibration]);
  const { step, lower, upper } = useMemo(() => {
    let min = Infinity; let max = -Infinity;
    for (const fix of timed) {
      const terrainM = terrain.elevations.get(fix.index);
      if (terrainM !== undefined) { min = Math.min(min, terrainM); max = Math.max(max, terrainM); }
      for (const channel of channels) {
        const value = channel.value(fix);
        if (value === null) continue;
        min = Math.min(min, value); max = Math.max(max, value);
      }
    }
    if (!Number.isFinite(min)) { min = 0; max = 1000; }
    const step = Math.max(100, 100 * Math.ceil((max - min) / 400));
    const lower = Math.floor(min / step) * step;
    return { step, lower, upper: Math.max(lower + step, Math.ceil(max / step) * step) };
  }, [timed, channels, terrain.elevations]);

  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const plotWidth = (width: number) => Math.max(1, width - plotLeft - plotRight);
  const x = (t: number, width: number) => plotLeft + (t - start) / duration * plotWidth(width);
  const [hover, setHover] = useState<number | null>(null);
  const [gesturing, setGesturing] = useState(false);
  const gesture = useRef<{ pointer: number; x: number; start: number; duration: number; marker: boolean; moved: boolean } | null>(null);

  function positionWindow(from: number, span: number) {
    if (span >= fullDuration) { onRange(null); return; }
    const limited = clamp(from, fullStart, Math.max(fullStart, fullEnd - span));
    onRange([limited, limited + span]);
  }

  function zoom(scale: number, fraction: number) {
    const span = clamp(duration * scale, Math.min(minimumWindowSeconds, fullDuration), fullDuration);
    positionWindow(start + (duration - span) * fraction, span);
    setHover(null);
  }

  const wheelAction = useRef(zoom);
  useEffect(() => { wheelAction.current = zoom; });
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    function wheel(event: WheelEvent) {
      if (!event.deltaY || event.ctrlKey) return;
      event.preventDefault();
      const bounds = canvas!.getBoundingClientRect();
      const fraction = clamp((event.clientX - bounds.left - plotLeft) / plotWidth(bounds.width), 0, 1);
      wheelAction.current(event.deltaY < 0 ? .74 : 1 / .74, fraction);
    }
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  useCanvasDrawing(ref, size, (ctx, w, h) => {
    const hasSignals = codes.length > 0;
    const height = Math.max(18, h - plotTop - plotBottom - (hasSignals ? 42 : 0));
    const atX = (t: number) => x(t, w);
    const y = (m: number) => plotTop + height * (1 - (m - lower) / (upper - lower));
    ctx.fillStyle = "#fbfcf9";
    ctx.fillRect(0, 0, w, h);
    ctx.font = "11px ui-monospace, monospace";
    for (let m = lower; m <= upper; m += step) {
      const row = y(m);
      segment(ctx, [plotLeft, row], [w - plotRight, row], "#dce4dd");
      ctx.fillStyle = "#52665f";
      ctx.fillText(String(m), 7, row + 4);
    }
    if (hasSignals) {
      segment(ctx, [plotLeft, h - plotBottom - 34], [w - plotRight, h - plotBottom - 34], "#dce4dd");
      ctx.fillStyle = "#52665f";
      ctx.fillText("999", 7, h - plotBottom - 27);
      ctx.fillText("0", 7, h - plotBottom);
    }
    const divisions = w < 450 ? 3 : 6;
    for (let i = 0; i <= divisions; i++) {
      const time = start + duration * i / divisions;
      segment(ctx, [atX(time), plotTop], [atX(time), h - plotBottom], "#dce4dd");
      ctx.fillStyle = "#52665f";
      ctx.fillText(timeLabel(time, offset, duration < 360), Math.min(w - 54, atX(time) - 15), h - 8);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotWidth(w), h - plotTop - plotBottom);
    ctx.clip();
    if (terrain.elevations.size) {
      fillTerrain(ctx, windowed, terrain.elevations, atX, y, plotTop + height);
      drawSeries(ctx, windowed, (fix) => {
        const value = terrain.elevations.get(fix.index);
        return value === undefined ? null : [atX(fix.time!.elapsedSeconds!), y(value)];
      }, "#517126", 1.4);
    }
    let nextLabel = plotLeft;
    for (const marker of markers) {
      const left = atX(marker.elapsed);
      const span = ctx.measureText(marker.shortName).width + 13;
      const placeLabel = range && left >= nextLabel && left + span < w - plotRight;
      ctx.setLineDash(marker.proposed ? [4, 4] : []);
      segment(ctx, [left, plotTop], [left, h - plotBottom], "#b36b21", 1.2);
      if (placeLabel) {
        ctx.fillStyle = "#52665f";
        ctx.fillText(marker.shortName, left + 4, plotTop + 11);
        nextLabel = left + span;
      }
    }
    for (const channel of channels) {
      ctx.setLineDash(channel.dash);
      drawSeries(ctx, windowed, (fix) => {
        const value = channel.value(fix);
        return value === null ? null : [atX(fix.time!.elapsedSeconds!), y(value)];
      }, channel.color, channel.width);
    }
    ctx.setLineDash([]);
    codes.forEach((code, index) => drawSeries(ctx, windowed, (fix) => {
      const value = numericSignal(fix, code);
      return value === null ? null : [atX(fix.time!.elapsedSeconds!), h - plotBottom - 32 * Math.min(value, 999) / 999];
    }, index ? "#744e9c" : "#a67932", 1.2));
    if (focus?.elapsed != null && focus.elapsed >= start && focus.elapsed <= start + duration) {
      const selected = atX(focus.elapsed);
      segment(ctx, [selected, plotTop], [selected, h - plotBottom], "#923a20", 1.6);
      ctx.fillStyle = "#923a20";
      ctx.fillRect(selected - 4, plotTop, 8, 7);
    }
    ctx.restore();
  });

  function select(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const t = start + duration * clamp((event.clientX - bounds.left - plotLeft) / plotWidth(bounds.width), 0, 1);
    const closest = nearestFix(timed, t);
    if (closest) onFix(closest);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const active = gesture.current;
    if (active?.pointer === event.pointerId) {
      const dx = event.clientX - active.x;
      if (!active.moved && Math.abs(dx) < 4) return;
      active.moved = true;
      setGesturing(true);
      if (active.marker) select(event);
      else positionWindow(active.start - dx / plotWidth(bounds.width) * active.duration, active.duration);
      return;
    }
    const local = event.clientX - bounds.left;
    setHover(markers.some((marker) => Math.abs(x(marker.elapsed, bounds.width) - local) < 7) ? local : null);
  }

  const elevation = focus?.kind === "recorded" ? terrain.elevations.get(focus.fixIndex) : undefined;
  const anchor = focus?.elapsed == null ? .5 : clamp((focus.elapsed - start) / duration, 0, 1);
  const canZoomIn = duration > Math.min(minimumWindowSeconds, fullDuration);
  const hovered = hover === null ? [] : markers.filter((marker) => Math.abs(x(marker.elapsed, size[0]) - hover) < 7);
  return <>
    <div className="profile-stage">
      <canvas ref={ref} className={"height-plot" + (gesturing ? " gesturing" : "")} role="img" tabIndex={0}
        aria-label="Barogram tlakových a GNSS výšek a dostupných kanálů pohonu"
        onPointerDown={(event) => {
          if (event.button !== 0 || gesture.current) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const marker = focus?.elapsed != null && focus.elapsed >= start && focus.elapsed <= start + duration &&
            Math.abs(event.clientX - bounds.left - x(focus.elapsed, bounds.width)) <= 8;
          gesture.current = { pointer: event.pointerId, x: event.clientX, start, duration, marker, moved: false };
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          setHover(null);
        }} onPointerMove={move} onPointerLeave={() => setHover(null)} onPointerUp={(event) => {
          if (!gesture.current || gesture.current.pointer !== event.pointerId) return;
          if (!gesture.current.moved || gesture.current.marker) select(event);
          gesture.current = null;
          setGesturing(false);
        }} onLostPointerCapture={() => { gesture.current = null; setGesturing(false); }} />
      <div className="profile-zoom" aria-label="Zvětšení času v barogramu">
        <button type="button" className="button small" aria-label="Přiblížit barogram" aria-disabled={!canZoomIn}
          onClick={() => { if (canZoomIn) zoom(.65, anchor); }}>+</button>
        <button type="button" className="button small" aria-label="Oddálit barogram" aria-disabled={range === null}
          onClick={() => { if (range) zoom(1 / .65, anchor); }}>−</button>
      </div>
      {hovered.length > 0 && <div className="profile-tooltip" role="tooltip" style={{ left: clamp(hover ?? 0, 8, Math.max(8, size[0] - 225)) }}>
        {hovered.map((event) => <div key={event.name}>{event.name} · {event.time} UTC{event.proposed ? " · Návrh" : ""}</div>)}
      </div>}
    </div>
    <div className="plot-key"><span className="pressure">Tlaková</span><span className="gnss">GNSS</span>
      {calibration && <span className="adjusted">Korigovaná</span>}{codes.map((code) => <span key={code} className="signal">{code}</span>)}
      {terrainEnabled && <span className="terrain"><a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
        target="_blank" rel="noreferrer">Terén Mapzen</a></span>}
      {terrainEnabled && <span className="terrain-status" role="status">{elevation !== undefined
        ? "Terén ve fixu · ≈ " + fmt(Math.round(elevation), "m n. m.")
        : terrain.loading ? "Načítám terén…" : terrain.incomplete || focus?.kind === "recorded" ? "Terén pro bod nedostupný" : ""}</span>}
      <span className="plot-unit">m · UTC</span></div>
  </>;
}
