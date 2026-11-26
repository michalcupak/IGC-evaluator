import type { Coordinates } from "../../src/geodesy.js";
import type { Point } from "./plot-canvas.js";

export const tileSize = 256;
export const mercatorLatitudeLimit = 85.05112878;
const equatorM = 40_075_016.686;
const cssPixelM = .0254 / 96;
const minZoom = 1;
const maxZoom = 19;

export interface MapCamera {
  readonly center: Point;
  readonly zoom: number;
}

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const wrapNear = (value: number, center: number) => value + Math.round(center - value);
export const wrapTileX = (x: number, count: number) => ((x % count) + count) % count;
export const worldSize = (zoom: number) => tileSize * 2 ** zoom;

export function mercator({ lat, lon }: Coordinates): Point {
  const radians = clamp(lat, -mercatorLatitudeLimit, mercatorLatitudeLimit) * Math.PI / 180;
  return [(lon + 180) / 360, clamp((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2, 0, 1)];
}

export function fitMap(points: readonly Point[], route: readonly Point[], [width, height]: Point): MapCamera {
  const anchor = points[0] ?? route[0] ?? [.5, .5];
  let left = anchor[0]; let right = left;
  let top = anchor[1]; let bottom = top;
  for (const [x, y] of [...points, ...route]) {
    const near = wrapNear(x, anchor[0]);
    left = Math.min(left, near);
    right = Math.max(right, near);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const center: Point = [(left + right) / 2, (top + bottom) / 2];
  const minimumSpan = 900 * pixelsPerMetre(center[1], 0) / tileSize;
  const scale = Math.min(Math.max(1, width - 86) / Math.max(right - left, minimumSpan),
    Math.max(1, height - 70) / Math.max(bottom - top, minimumSpan));
  return { center, zoom: clamp(Math.log2(scale / tileSize), minZoom, maxZoom) };
}

export function screenPoint([x, y]: Point, { center, zoom }: MapCamera, [width, height]: Point): Point {
  const scale = worldSize(zoom);
  return [(wrapNear(x, center[0]) - center[0]) * scale + width / 2, (y - center[1]) * scale + height / 2];
}

export function moveCamera({ center, zoom }: MapCamera, dx: number, dy: number): MapCamera {
  const scale = worldSize(zoom);
  return { center: [center[0] - dx / scale, clamp(center[1] - dy / scale, 0, 1)], zoom };
}

export function zoomCamera(camera: MapCamera, change: number, dx = 0, dy = 0): MapCamera {
  const zoom = clamp(camera.zoom + change, minZoom, maxZoom);
  const shift = 1 / worldSize(camera.zoom) - 1 / worldSize(zoom);
  return { center: [camera.center[0] + dx * shift, clamp(camera.center[1] + dy * shift, 0, 1)], zoom };
}

export function pixelsPerMetre(worldY: number, zoom: number) {
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY)));
  return worldSize(zoom) / (equatorM * Math.cos(latitude));
}

export function cameraAtScale(coordinates: Coordinates, denominator: number): MapCamera {
  const center = mercator(coordinates);
  const zoom = Math.log2(1 / (cssPixelM * denominator * pixelsPerMetre(center[1], 0)));
  return { center, zoom: clamp(zoom, minZoom, maxZoom) };
}

export function mapScaleDenominator({ center, zoom }: MapCamera) {
  return Math.round(1 / (cssPixelM * pixelsPerMetre(center[1], zoom)));
}

export function visibleMapTiles(camera: MapCamera, [width, height]: Point) {
  if (!width || !height) return [];
  const zoom = Math.floor(camera.zoom);
  const count = 2 ** zoom;
  const size = worldSize(camera.zoom) / count;
  const left = camera.center[0] * count - width / 2 / size;
  const top = camera.center[1] * count - height / 2 / size;
  const tiles = [];
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(count, Math.ceil(top + height / size)); y++) {
    for (let x = Math.floor(left); x < Math.ceil(left + width / size); x++) {
      tiles.push({ key: `${zoom}/${x}/${y}`, url: `https://tile.openstreetmap.org/${zoom}/${wrapTileX(x, count)}/${y}.png`,
        left: (x - left) * size, top: (y - top) * size, size });
    }
  }
  return tiles;
}
