import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { distanceCourseFrames } from "../../src/course-zones.js";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import { isPositionFix } from "../../src/flight-evidence.js";
import { destinationWgs84, type Coordinates } from "../../src/geodesy.js";
import type { IgcFix } from "../../src/igc.js";
import { diamondProfile } from "../../src/m3-rules.js";
import type { DistanceVariant } from "../../src/performance-distance.js";
import type { Focus, WindowRange } from "./flight-plots.js";
import type { FlightData } from "./flight-worker.js";
import { clamp, fitMap, mercator, moveCamera, pixelsPerMetre, screenPoint, visibleMapTiles,
  worldSize, zoomCamera, type MapCamera } from "./map-tiles.js";
import { dot, drawSeries, segment, useCanvasDrawing, useCanvasSize, type Point } from "./plot-canvas.js";

const colors = {
  track: "#056853", route: "#7c3d86", assessed: "#885c24", start: "#1c59a2", finish: "#a6282e", label: "#182c34",
};
const scaleSteps = [2_000_000, 1_000_000, 500_000, 200_000, 100_000, 50_000, 20_000,
  10_000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5];
const emptyRoute: readonly { coordinates: Coordinates; name: string }[] = [];

function path(ctx: CanvasRenderingContext2D, points: readonly Point[], wrapJump: number) {
  ctx.beginPath();
  let previous: Point | undefined;
  for (const point of points) {
    if (previous && Math.abs(previous[0] - point[0]) <= wrapJump) ctx.lineTo(...point);
    else ctx.moveTo(...point);
    previous = point;
  }
}

export function FlightMap({ flight, result, range, focus, variant, basemap, online, onFix }:
  { flight: FlightData; result: EvaluationSnapshot; range: WindowRange | null; focus: Focus | null;
    variant?: DistanceVariant | null; basemap: boolean; online: boolean; onFix: (fix: IgcFix) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const claim = result.claims[0];
  const declared = flight.originalDeclaration?.route ?? emptyRoute;
  const declarationLine = useMemo(() => declared.map(({ coordinates }) => mercator(coordinates)), [declared]);
  const assessed = claim && "route" in claim.course ? claim.course.route : undefined;
  const route = useMemo(() => variant === undefined ? assessed ?? declared
    : variant?.waypoints.map((coordinates, index, waypoints) => ({
      coordinates, name: index === 0 ? variant.startKind === "release" ? "Vypnutí" : "Startovní páska"
        : index === waypoints.length - 1 ? variant.finishKind === "fix" ? "Cílový fix" : "Cílová páska"
          : "Deklarovaný OB " + variant.turnpointOrder[index - 1],
    })) ?? emptyRoute, [assessed, declared, variant]);
  const shapes = useMemo(() => {
    const coordinates = route.map((point) => point.coordinates);
    const frames = distanceCourseFrames(coordinates);
    const start = variant?.startKind === "release" ? null
      : (frames ?? distanceCourseFrames(coordinates.slice(0, 2)))?.start;
    const finish = variant?.finishKind === "fix" ? null
      : (frames ?? distanceCourseFrames(coordinates.slice(-2)))?.finish;
    return {
      line: coordinates.map(mercator),
      tapes: [start, finish].map((frame) => frame ? [-90, 90].map((angle) =>
        mercator(destinationWgs84(frame.center, frame.forwardAzimuthDeg + angle, diamondProfile.lineLengthM / 2))) : []),
      turns: coordinates.slice(1, -1).map((center, index) => ({
        center,
        sector: frames?.turns[index] ?? distanceCourseFrames(coordinates.slice(index, index + 3))?.turns[0],
        circle: Array.from({ length: 33 }, (_, step) =>
          mercator(destinationWgs84(center, step * 360 / 32, diamondProfile.cylinderRadiusM))),
      })),
    };
  }, [route, variant?.startKind, variant?.finishKind]);
  const showAssessed = shapes.line.length > 1 && (shapes.line.length !== declarationLine.length ||
    shapes.line.some(([x, y], index) => x !== declarationLine[index]![0] || y !== declarationLine[index]![1]));

  const allPoints = useMemo(() => flight.fixes.filter(isPositionFix).map((fix) => ({ fix, world: mercator(fix.coordinates) })), [flight.fixes]);
  const nearby = useMemo(() => range ? allPoints.filter(({ fix }) =>
    fix.time.elapsedSeconds >= range[0] && fix.time.elapsedSeconds <= range[1]) : allPoints, [allPoints, range]);
  const fitted = useMemo(() => fitMap(nearby.map((point) => point.world),
    range && nearby.length ? [] : [...declarationLine, ...shapes.line], size), [nearby, range, declarationLine, shapes, size]);
  const routeKey = useMemo(() => JSON.stringify([shapes.line, variant?.startKind, variant?.finishKind]), [shapes, variant]);
  const [custom, setCustom] = useState<{ range: WindowRange | null; routeKey: string; camera: MapCamera }>();
  const camera = custom?.range === range && custom.routeKey === routeKey ? custom.camera : fitted;
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; camera: MapCamera; moved: boolean } | null>(null);
  const controls = useRef({ camera, size, range, routeKey });
  useEffect(() => { controls.current = { camera, size, range, routeKey }; }, [camera, size, range, routeKey]);
  useEffect(() => {
    const view = controls.current;
    const [width, height] = view.size;
    if (!focus?.coordinates || !width || !height) return;
    const [x, y] = screenPoint(mercator(focus.coordinates), view.camera, view.size);
    if (x < 0 || x > width || y < 0 || y > height) {
      setCustom({ range: view.range, routeKey: view.routeKey, camera: moveCamera(view.camera, width / 2 - x, height / 2 - y) });
    }
  }, [focus]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const bounds = canvas!.getBoundingClientRect();
      const current = controls.current;
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 160 : 1);
      setCustom((previous) => {
        const base = previous?.range === current.range && previous.routeKey === current.routeKey ? previous.camera : current.camera;
        return { range: current.range, routeKey: current.routeKey, camera: zoomCamera(base, clamp(-pixels / 260, -1, 1),
          event.clientX - bounds.left - current.size[0] / 2, event.clientY - bounds.top - current.size[1] / 2) };
      });
    }
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  const putCamera = (next: MapCamera) => setCustom({ range, routeKey, camera: next });
  function select(target: Point) {
    let closest: IgcFix | undefined;
    let best = 26 ** 2;
    for (const { fix, world } of allPoints) {
      const [x, y] = screenPoint(world, camera, size);
      const distance = (x - target[0]) ** 2 + (y - target[1]) ** 2;
      if (distance < best) { best = distance; closest = fix; }
    }
    if (closest) onFix(closest);
  }

  function finishDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    if (!drag.current.moved) {
      const bounds = event.currentTarget.getBoundingClientRect();
      select([event.clientX - bounds.left, event.clientY - bounds.top]);
    }
    drag.current = null;
    setDragging(false);
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const offsets: Record<string, Point> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    const shift = event.shiftKey ? offsets[event.key] : undefined;
    if (shift) putCamera(moveCamera(camera, ...shift));
    else if (event.key === "+" || event.key === "=") putCamera(zoomCamera(camera, 1));
    else if (event.key === "-") putCamera(zoomCamera(camera, -1));
    else return;
    event.preventDefault();
  }

  const track = useMemo(() => ({ fixes: allPoints.map((point) => point.fix),
    points: new Map(allPoints.map(({ fix, world }) => [fix.index, world])) }), [allPoints]);
  useCanvasDrawing(ref, size, (ctx, w, h) => {
    const at = (point: Point) => screenPoint(point, camera, size);
    const wrapJump = worldSize(camera.zoom) / 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const ppm = pixelsPerMetre(camera.center[1], camera.zoom);
    const scaleM = scaleSteps.find((m) => m * ppm <= Math.min(100, w / 3)) ?? 2;
    const scaleWidth = scaleM * ppm;
    ctx.font = "12px ui-monospace, monospace";

    if (showAssessed) {
      path(ctx, shapes.line.map(at), wrapJump);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = colors.assessed;
      ctx.stroke();
    }
    ctx.setLineDash([5, 6]);
    path(ctx, declarationLine.map(at), wrapJump);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors.route;
    ctx.stroke();
    ctx.setLineDash([]);

    for (const { center, sector, circle } of shapes.turns) {
      const origin = at(mercator(center));
      if (sector?.sectorAvailable) {
        const rayLengthM = Math.min(8_000_000, (Math.hypot(origin[0] - w / 2, origin[1] - h / 2) + Math.hypot(w, h)) * 1.3 / ppm);
        for (const offset of [-diamondProfile.sectorAngleDeg / 2, diamondProfile.sectorAngleDeg / 2]) {
          const ray = Array.from({ length: 9 }, (_, step) => at(mercator(destinationWgs84(center,
            sector.forwardAzimuthDeg + offset, rayLengthM * step / 8))));
          path(ctx, ray, wrapJump);
          ctx.lineWidth = 1.75;
          ctx.strokeStyle = colors.route;
          ctx.stroke();
        }
      }
      path(ctx, circle.map(at), wrapJump);
      ctx.fillStyle = "#8754a620";
      ctx.fill();
      ctx.lineWidth = 1.75;
      ctx.strokeStyle = colors.route;
      ctx.stroke();
    }

    const trackPoint = (fix: IgcFix) => at(track.points.get(fix.index)!);
    drawSeries(ctx, track.fixes, trackPoint, "#ffffffdd", 4, wrapJump);
    drawSeries(ctx, track.fixes, trackPoint, colors.track, 2.2, wrapJump);

    shapes.tapes.forEach((tape, index) => {
      if (tape.length !== 2) return;
      const [a, b] = tape.map(at);
      if (Math.abs(a![0] - b![0]) > wrapJump) return;
      segment(ctx, a!, b!, "#fff", 5);
      segment(ctx, a!, b!, index === 0 ? colors.start : colors.finish, 2.8);
    });
    const labels = [{ left: 10, right: 49, top: 8, bottom: 30 },
      { left: 10, right: 22 + Math.max(50, scaleWidth), top: h - 37, bottom: h - 6 }];
    for (const [index, point] of route.entries()) {
      const [x, y] = at(shapes.line[index]!);
      if (x < 0 || x > w || y < 0 || y > h) continue;
      const kind = index === 0 ? variant?.startKind === "release" ? "Vypnutí" : "VBT"
        : index === route.length - 1 ? variant?.finishKind === "fix" ? "Cílový fix" : "KBT" : "OB " + index;
      const color = index === 0 ? colors.start : index === route.length - 1 ? colors.finish : colors.route;
      dot(ctx, [x, y], "#fff", 5);
      dot(ctx, [x, y], color, 3.6);
      const full = point.name === kind ? kind : kind + " · " + point.name;
      const label = ctx.measureText(full).width < w / 2 - 20 ? full : kind;
      const width = ctx.measureText(label).width;
      const candidates = [[x + 8, y - 6], [x + 8, y + 17], [x - width - 8, y - 6], [x - width - 8, y + 17]]
        .map(([left, baseline]) => ({ left: left! - 4, right: left! + width + 4, top: baseline! - 12, bottom: baseline! + 3 }));
      const box = candidates.find((candidate) => candidate.left >= 0 && candidate.right <= w && candidate.top >= 0 &&
        candidate.bottom <= h && labels.every((placed) => candidate.right < placed.left || candidate.left > placed.right ||
          candidate.bottom < placed.top || candidate.top > placed.bottom));
      if (!box) continue;
      labels.push(box);
      ctx.fillStyle = "#fffffff0";
      ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      ctx.fillStyle = color;
      ctx.fillText(label, box.left + 4, box.bottom - 3);
    }
    if (focus?.coordinates) {
      const here = at(mercator(focus.coordinates));
      dot(ctx, here, "#fff", 7);
      dot(ctx, here, "#b9381f", 4.6);
    }
    ctx.fillStyle = "#ffffffe8";
    ctx.fillRect(10, 8, 38, 22);
    ctx.fillRect(10, h - 37, 12 + Math.max(50, scaleWidth), 31);
    ctx.fillStyle = colors.label;
    ctx.fillText("↑ N", 16, 24);
    ctx.fillText(scaleM >= 1000 ? scaleM / 1000 + " km" : scaleM + " m", 16, h - 13);
    segment(ctx, [16, h - 30], [16 + scaleWidth, h - 30], colors.label, 2);
  });

  return <><div className="map-stage" onKeyDown={navigate}>
    {basemap && online && <div className="map-tiles" aria-hidden="true">
      {visibleMapTiles(camera, size).map((tile) => <img key={tile.key} src={tile.url} alt="" draggable={false}
        referrerPolicy="strict-origin-when-cross-origin" onError={(event) => { event.currentTarget.hidden = true; }}
        style={{ left: tile.left, top: tile.top, width: tile.size, height: tile.size }} />)}
    </div>}
    <canvas ref={ref} className={"track-map" + (dragging ? " dragging" : "")} role="img" tabIndex={0}
      aria-label="Mapa letové stopy, deklarované trati a zón. Výběr fixu šipkami doleva a doprava, posun mapy se Shiftem."
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, camera, moved: false };
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={(event) => {
        const started = drag.current;
        if (!started || started.id !== event.pointerId) return;
        const dx = event.clientX - started.x;
        const dy = event.clientY - started.y;
        if (!started.moved && Math.hypot(dx, dy) < 5) return;
        if (!started.moved) { started.moved = true; setDragging(true); }
        putCamera(moveCamera(started.camera, dx, dy));
      }} onPointerUp={finishDrag} onLostPointerCapture={() => { drag.current = null; setDragging(false); }} />
    {!allPoints.length && <small className="map-empty">V letu chybí platná poloha.</small>}
    <div className="map-controls" aria-label="Přiblížení mapy">
      <button type="button" className="button" aria-label="Přiblížit mapu" onClick={() => putCamera(zoomCamera(camera, 1))}>+</button>
      <button type="button" className="button" aria-label="Oddálit mapu" onClick={() => putCamera(zoomCamera(camera, -1))}>−</button>
    </div>
    {basemap && <a className="map-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
      © Přispěvatelé OpenStreetMap</a>}
  </div>
    <div className="plot-key map-key"><span className="raw">Letová stopa</span>
      {declarationLine.length > 1 && <span className="declaration">Deklarace</span>}
      {showAssessed && <span className="assessed-route">Hodnocená trať</span>}
      {shapes.tapes[0]?.length ? <span className="start">Startovní páska</span> : null}
      {shapes.tapes[1]?.length ? <span className="finish">Cílová páska</span> : null}
      {shapes.turns.length ? <span className="cylinder">Cylindr</span> : null}
      {shapes.turns.some(({ sector }) => sector?.sectorAvailable) && <span className="sector">Sektor</span>}
    </div>
  </>;
}
