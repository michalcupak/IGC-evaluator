import { useEffect, useRef, useState, type MouseEvent } from "react";
import { courseFrames, distanceCourseFrames } from "../../src/course-zones.js";
import { isPositionFix } from "../../src/flight-evidence.js";
import { destinationWgs84, type Coordinates } from "../../src/geodesy.js";
import type { IgcFix } from "../../src/igc.js";
import { diamondProfile } from "../../src/m3-rules.js";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import type { ConfirmedCalibration } from "../../src/calibration.js";
import type { DistanceVariant } from "../../src/performance-distance.js";
import type { FlightData } from "./flight-worker.js";

export interface Focus {
  readonly fixIndex: number;
  readonly elapsed: number | null;
  readonly coordinates: Coordinates | null;
  readonly kind: "recorded" | "interpolated";
}
export type WindowRange = readonly [from: number, to: number];

type Point = readonly [x: number, y: number];

const mapColors = {
  base: "#172b33", grid: "#31505a", track: "#71d4ba", route: "#f4cb8a", text: "#f1e7c9",
};

export function fixFocus(fix: IgcFix): Focus {
  return { fixIndex: fix.index, elapsed: fix.time?.elapsedSeconds ?? null,
    coordinates: isPositionFix(fix) ? fix.coordinates : null, kind: "recorded" };
}

export function timeLabel(seconds: number, secondsOfDayOffset: number) {
  const utc = Math.round(seconds + secondsOfDayOffset);
  const day = Math.floor(utc / 86400);
  const hours = Math.floor((utc - day * 86400) / 3600);
  const minutes = Math.floor(utc / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(hours) + ":" + pad((minutes + 60) % 60) + (day > 0 ? " +" + day : "");
}

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<readonly [number, number]>([0, 0]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize([entry.contentRect.width, entry.contentRect.height]);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const canvas = ref.current;
    const [w, h] = size;
    if (!canvas || !w || !h) return;
    const dpr = window.devicePixelRatio;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    draw(ctx, w, h);
  }, [draw, size]);
  return ref;
}

function segment(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, [x, y]: Point, color: string, radius = 4) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawSeries(
  ctx: CanvasRenderingContext2D, rows: readonly IgcFix[], point: (fix: IgcFix) => Point | null, color: string, width: number,
) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  let last: IgcFix | null = null;
  for (const fix of rows) {
    const here = point(fix);
    if (!here) { last = null; continue; }
    const dt = (fix.time?.elapsedSeconds ?? Infinity) - (last?.time?.elapsedSeconds ?? -Infinity);
    if (last && fix.index === last.index + 1 && dt >= 0 && dt <= diamondProfile.gapReviewSeconds) ctx.lineTo(...here);
    else ctx.moveTo(...here);
    last = fix;
  }
  ctx.stroke();
}

function projectMap(flight: FlightData, route: readonly Coordinates[], range: WindowRange | null, w: number, h: number) {
  const points = flight.fixes.filter(isPositionFix);
  const inView = range ? points.filter(({ time }) => time.elapsedSeconds >= range[0] && time.elapsedSeconds <= range[1]) : points;
  const center = inView[0]?.coordinates ?? points[0]?.coordinates ?? route[0] ?? { lat: 0, lon: 0 };
  const longitude = (lon: number) => ((lon - center.lon + 540) % 360 - 180);
  const lonScale = Math.max(.02, Math.cos(center.lat * Math.PI / 180)) * 111_320;
  const metres = ({ lat, lon }: Coordinates): Point => [longitude(lon) * lonScale, (lat - center.lat) * -111_320];
  let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
  for (const coordinate of [...inView.map(({ coordinates }) => coordinates), ...(range ? [] : route)]) {
    const [x, y] = metres(coordinate);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (!Number.isFinite(left)) { left = -1000; right = 1000; top = -1000; bottom = 1000; }
  const scale = Math.min(Math.max(1, w - 84) / Math.max(right - left, 1200),
    Math.max(1, h - 68) / Math.max(bottom - top, 1200));
  function at(coordinates: Coordinates): Point {
    const [x, y] = metres(coordinates);
    return [(x - (left + right) / 2) * scale + w / 2, (y - (top + bottom) / 2) * scale + h / 2];
  }
  return { at, scale, inView };
}

export function FlightMap({ flight, result, range, focus, variant, onFix }:
  { flight: FlightData; result: EvaluationSnapshot; range: WindowRange | null; focus: Focus | null;
    variant?: DistanceVariant | null; onFix: (fix: IgcFix) => void }) {
  const claim = result.claims[0];
  const priorRoute = claim && "route" in claim.course ? claim.course.route ?? [] : flight.originalDeclaration?.route ?? [];
  const route = variant === undefined ? priorRoute : variant?.waypoints.map((coordinates, index, waypoints) => ({
    coordinates, name: index === 0 ? variant.startKind === "release" ? "Vypnutí" : "Startovní páska"
      : index === waypoints.length - 1 ? variant.finishKind === "fix" ? "Cílový fix" : "Cílová páska"
        : "Deklarovaný OB " + variant.turnpointOrder[index - 1],
  })) ?? [];
  const coords = route.map(({ coordinates }) => coordinates);
  const ref = useCanvas((ctx, w, h) => {
    const { at, scale, inView } = projectMap(flight, coords, range, w, h);
    ctx.fillStyle = mapColors.base;
    ctx.fillRect(0, 0, w, h);
    for (let x = 22; x < w; x += 42) segment(ctx, [x, 0], [x, h], mapColors.grid);
    for (let y = 22; y < h; y += 42) segment(ctx, [0, y], [w, y], mapColors.grid);
    ctx.font = "12px ui-monospace, monospace";
    ctx.fillStyle = mapColors.text;
    ctx.fillText("↑ N", 16, 24);
    const scaleM = [100_000, 50_000, 20_000, 10_000, 5000, 2000, 1000, 500, 200, 100].find((m) => m * scale <= 120) ?? 50;
    ctx.fillText(scaleM >= 1000 ? scaleM / 1000 + " km" : scaleM + " m", 16, h - 15);
    segment(ctx, [16, h - 33], [16 + scaleM * scale, h - 33], mapColors.text, 2);

    ctx.setLineDash([5, 7]);
    for (let i = 1; i < coords.length; i++) segment(ctx, at(coords[i - 1]!), at(coords[i]!), "#bfaa7a", 1.25);
    ctx.setLineDash([]);
    const frames = variant ? distanceCourseFrames(coords)
      : coords.length === 4 ? courseFrames([coords[0]!, coords[1]!, coords[2]!, coords[3]!]) : null;
    if (frames) {
      const tapes = [variant?.startKind === "release" ? null : frames.start, variant?.finishKind === "fix" ? null : frames.finish];
      for (const tape of tapes) {
        if (!tape) continue;
        segment(ctx, at(destinationWgs84(tape.center, tape.forwardAzimuthDeg - 90, diamondProfile.lineLengthM / 2)),
          at(destinationWgs84(tape.center, tape.forwardAzimuthDeg + 90, diamondProfile.lineLengthM / 2)), mapColors.route, 2);
      }
      for (const turn of frames.turns) {
        const [x, y] = at(turn.center);
        const radius = Math.max(1, scale * diamondProfile.cylinderRadiusM);
        const axis = (turn.forwardAzimuthDeg - 90) * Math.PI / 180;
        ctx.strokeStyle = "#c0a77b";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.stroke();
        if (!turn.sectorAvailable) continue;
        ctx.setLineDash([3, 5]);
        for (const edge of [axis - Math.PI / 4, axis + Math.PI / 4]) {
          const len = range ? Math.max(w, h) * 2 : 20;
          segment(ctx, [x, y], [x + len * Math.cos(edge), y + len * Math.sin(edge)], "#a88f67");
        }
        ctx.setLineDash([]);
      }
    }
    drawSeries(ctx, inView, (fix) => fix.coordinates ? at(fix.coordinates) : null, mapColors.track, 1.5);
    const labels: { left: number; right: number; top: number; bottom: number }[] = [
      { left: 12, right: 42, top: 10, bottom: 29 },
      { left: 12, right: 22 + scaleM * scale, top: h - 36, bottom: h - 10 },
    ];
    for (const [index, point] of route.entries()) {
      const [x, y] = at(point.coordinates);
      if (x < 0 || x > w || y < 0 || y > h) continue;
      dot(ctx, [x, y], mapColors.route);
      const code = index === 0 ? "VBT" : index === route.length - 1 ? "KBT" : "OB " + index;
      const fullName = code + " · " + point.name;
      const label = ctx.measureText(fullName).width < w / 2 - 20 ? fullName : code;
      const width = ctx.measureText(label).width;
      const candidates = [[x + 9, y - 6], [x + 9, y + 17], [x - width - 9, y - 6], [x - width - 9, y + 17]]
        .map(([left, baseline]) => ({ left: left! - 3, right: left! + width + 3, top: baseline! - 11,
          bottom: baseline! + 3 }));
      const position = candidates.find((box) => box.left >= 0 && box.right <= w && box.top >= 0 && box.bottom <= h &&
        labels.every((placed) => box.right < placed.left || box.left > placed.right ||
          box.bottom < placed.top || box.top > placed.bottom));
      if (!position) continue;
      labels.push(position);
      ctx.fillStyle = mapColors.base;
      ctx.fillRect(position.left, position.top, position.right - position.left, position.bottom - position.top);
      ctx.fillStyle = mapColors.text;
      ctx.fillText(label, position.left + 3, position.bottom - 3);
    }
    if (focus?.coordinates) {
      const here = at(focus.coordinates);
      dot(ctx, here, "#f4faf7", 7);
      dot(ctx, here, "#bd5837", 4.5);
    }
    if (!inView.length) {
      ctx.fillStyle = mapColors.text;
      ctx.fillText("V tomto rozsahu není zaznamenaná platná poloha.", 16, h / 2);
    }
  });

  function select(event: MouseEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const target: Point = [event.clientX - bounds.left, event.clientY - bounds.top];
    const { at, inView } = projectMap(flight, coords, range, bounds.width, bounds.height);
    let closest: IgcFix | undefined;
    let min = Infinity;
    for (const fix of inView) {
      const [x, y] = at(fix.coordinates);
      const distance = (x - target[0]) ** 2 + (y - target[1]) ** 2;
      if (distance < min) { closest = fix; min = distance; }
    }
    if (closest) onFix(closest);
  }

  return <canvas ref={ref} className="track-map" role="img" aria-label="Mapa letové stopy, deklarované trati a zón" onClick={select} />;
}

const plotLeft = 48;
const plotRight = 20;
const plotTop = 18;
const plotBottom = 28;

const numericSignal = (fix: IgcFix, code: string) => {
  const raw = fix.extensions[code]?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
};

export function FlightProfile({ fixes, range, focus, calibration, onFix }:
  { fixes: readonly IgcFix[]; range: WindowRange | null; focus: Focus | null;
    calibration: ConfirmedCalibration | null; onFix: (fix: IgcFix) => void }) {
  const timed = fixes.filter((fix) => fix.time?.elapsedSeconds != null);
  const first = timed[0]?.time;
  const last = timed.at(-1)?.time;
  const start = range?.[0] ?? first?.elapsedSeconds ?? 0;
  const duration = Math.max(1, (range?.[1] ?? last?.elapsedSeconds ?? 0) - start);
  const offset = (first?.secondsOfDay ?? 0) - (first?.elapsedSeconds ?? 0);
  const windowed = timed.filter((fix) => fix.time!.elapsedSeconds! >= start && fix.time!.elapsedSeconds! <= start + duration);
  const codes = ["ENL", "MOP"].filter((code) => timed.some((fix) => numericSignal(fix, code) !== null));

  const ref = useCanvas((ctx, w, h) => {
    const hasSignals = codes.length > 0;
    const height = Math.max(18, h - plotTop - plotBottom - (hasSignals ? 42 : 0));
    const x = (t: number) => plotLeft + (t - start) / duration * Math.max(1, w - plotLeft - plotRight);
    const channels = [
      { color: "#357080", value: (fix: IgcFix) => isPositionFix(fix) ? fix.gnssM : null },
      { color: "#08735f", value: (fix: IgcFix) => fix.pressureM },
      ...(calibration ? [{ color: "#bf5633", value: (fix: IgcFix) =>
        fix.pressureM === null ? null : calibration.calibrate(fix.pressureM) }] : []),
    ];
    let min = Infinity; let max = -Infinity;
    for (const fix of windowed) for (const channel of channels) {
      const value = channel.value(fix);
      if (value === null) continue;
      min = Math.min(min, value); max = Math.max(max, value);
    }
    if (!Number.isFinite(min)) { min = 0; max = 1000; }
    const step = Math.max(100, 100 * Math.ceil((max - min) / 400));
    const lower = Math.floor(min / step) * step;
    const upper = Math.max(lower + step, Math.ceil(max / step) * step);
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
      segment(ctx, [x(time), plotTop], [x(time), h - plotBottom], "#dce4dd");
      ctx.fillStyle = "#52665f";
      ctx.fillText(timeLabel(time, offset), x(time) - 15, h - 8);
    }
    for (const channel of channels) drawSeries(ctx, windowed, (fix) => {
      const value = channel.value(fix);
      return value === null ? null : [x(fix.time!.elapsedSeconds!), y(value)];
    }, channel.color, 1.3);
    codes.forEach((code, index) => drawSeries(ctx, windowed, (fix) => {
      const value = numericSignal(fix, code);
      return value === null ? null : [x(fix.time!.elapsedSeconds!), h - plotBottom - 32 * Math.min(value, 999) / 999];
    }, index ? "#744e9c" : "#a67932", 1.2));
    if (focus?.elapsed != null && focus.elapsed >= start && focus.elapsed <= start + duration) {
      segment(ctx, [x(focus.elapsed), plotTop], [x(focus.elapsed), h - plotBottom], "#923a20", 1.6);
    }
  });

  function select(event: MouseEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const t = start + duration * (event.clientX - bounds.left - plotLeft) /
      Math.max(1, bounds.width - plotLeft - plotRight);
    let closest: IgcFix | undefined;
    let min = Infinity;
    for (const fix of windowed) {
      const distance = Math.abs(t - fix.time!.elapsedSeconds!);
      if (distance < min) { min = distance; closest = fix; }
    }
    if (closest) onFix(closest);
  }

  return <>
    <canvas ref={ref} className="height-plot" role="img" aria-label="Barogram tlakových a GNSS výšek a dostupných kanálů pohonu" onClick={select} />
    <div className="plot-key"><span className="raw">Tlaková</span><span className="gnss">GNSS</span>
      {calibration && <span className="adjusted">Korigovaná</span>}{codes.map((code) => <span key={code} className="signal">{code}</span>)}
      <span className="plot-unit">m · UTC</span></div>
  </>;
}
