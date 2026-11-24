import type { MouseEvent } from "react";
import type { ConfirmedCalibration } from "../../src/calibration.js";
import { isPositionFix } from "../../src/flight-evidence.js";
import type { Coordinates } from "../../src/geodesy.js";
import type { IgcFix } from "../../src/igc.js";
import { drawSeries, segment, useCanvas } from "./plot-canvas.js";
import type { TerrainProfile } from "./terrain.js";
import { fmt } from "./ui.js";

export interface Focus {
  readonly fixIndex: number;
  readonly elapsed: number | null;
  readonly coordinates: Coordinates | null;
  readonly kind: "recorded" | "interpolated";
}
export type WindowRange = readonly [from: number, to: number];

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

const plotLeft = 48;
const plotRight = 20;
const plotTop = 18;
const plotBottom = 28;

const numericSignal = (fix: IgcFix, code: string) => {
  const raw = fix.extensions[code]?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
};

export function FlightProfile({ fixes, range, focus, calibration, terrain, terrainEnabled, onFix }:
  { fixes: readonly IgcFix[]; range: WindowRange | null; focus: Focus | null;
    calibration: ConfirmedCalibration | null; terrain: TerrainProfile; terrainEnabled: boolean;
    onFix: (fix: IgcFix) => void }) {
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
      ...(terrain.elevations.size ? [{ color: "#517126", dash: [], width: 1.8,
        value: (fix: IgcFix) => terrain.elevations.get(fix.index) ?? null }] : []),
      { color: "#b33218", dash: [], width: 2, value: (fix: IgcFix) => fix.pressureM },
      { color: "#174da5", dash: [5, 3], width: 1.9, value: (fix: IgcFix) => isPositionFix(fix) ? fix.gnssM : null },
      ...(calibration ? [{ color: "#783599", dash: [2, 3], width: 1.9, value: (fix: IgcFix) =>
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
    for (const channel of channels) {
      ctx.setLineDash(channel.dash);
      drawSeries(ctx, windowed, (fix) => {
        const value = channel.value(fix);
        return value === null ? null : [x(fix.time!.elapsedSeconds!), y(value)];
      }, channel.color, channel.width);
    }
    ctx.setLineDash([]);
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

  const elevation = focus?.kind === "recorded" ? terrain.elevations.get(focus.fixIndex) : undefined;
  return <>
    <canvas ref={ref} className="height-plot" role="img" aria-label="Barogram tlakových a GNSS výšek a dostupných kanálů pohonu" onClick={select} />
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
