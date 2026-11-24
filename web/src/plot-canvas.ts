import { useEffect, useRef, useState, type RefObject } from "react";
import type { IgcFix } from "../../src/igc.js";
import { diamondProfile } from "../../src/m3-rules.js";

export type Point = readonly [x: number, y: number];

export function useCanvasSize(ref: RefObject<HTMLCanvasElement | null>) {
  const [size, setSize] = useState<Point>([0, 0]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize([entry.contentRect.width, entry.contentRect.height]);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

export function useCanvasDrawing(ref: RefObject<HTMLCanvasElement | null>, size: Point, draw: Draw) {
  useEffect(() => {
    const canvas = ref.current;
    const [width, height] = size;
    if (!canvas || !width || !height) return;
    const dpr = window.devicePixelRatio;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    draw(ctx, width, height);
  }, [ref, size, draw]);
}

export function useCanvas(draw: Draw) {
  const ref = useRef<HTMLCanvasElement>(null);
  useCanvasDrawing(ref, useCanvasSize(ref), draw);
  return ref;
}

export function segment(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.stroke();
}

export function dot(ctx: CanvasRenderingContext2D, [x, y]: Point, color: string, radius = 4) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

export function drawSeries(
  ctx: CanvasRenderingContext2D, rows: readonly IgcFix[], point: (fix: IgcFix) => Point | null,
  color: string, width: number, maxHorizontalJump = Infinity,
) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  let last: { fix: IgcFix; point: Point } | null = null;
  for (const fix of rows) {
    const here = point(fix);
    if (!here) { last = null; continue; }
    const dt = (fix.time?.elapsedSeconds ?? Infinity) - (last?.fix.time?.elapsedSeconds ?? -Infinity);
    if (last && fix.index === last.fix.index + 1 && dt >= 0 && dt <= diamondProfile.gapReviewSeconds &&
        Math.abs(here[0] - last.point[0]) <= maxHorizontalJump) ctx.lineTo(...here);
    else ctx.moveTo(...here);
    last = { fix, point: here };
  }
  ctx.stroke();
}
