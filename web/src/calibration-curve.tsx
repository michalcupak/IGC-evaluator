import { dot, segment, useCanvas, type Point } from "./plot-canvas.js";
import { fmt, FullscreenButton, useFullscreenPanel } from "./ui.js";

export function CalibrationCurve({ label, rows }:
  { label: string; rows: readonly { indicated: number; etalon: number }[] }) {
  const panel = useFullscreenPanel();
  const ref = useCanvas((ctx, width, height) => {
    const left = 52; const right = width - 22;
    const top = 24; const bottom = height - 45;
    const minX = rows[0]!.indicated;
    const maxX = rows.at(-1)!.indicated;
    const corrections = rows.map(({ indicated, etalon }) => etalon - indicated);
    let min = 0; let max = 0;
    for (const correction of corrections) {
      min = Math.min(min, correction);
      max = Math.max(max, correction);
    }
    const padding = Math.max(1, (max - min) / 10);
    const minY = min - padding;
    const maxY = max + padding;
    const x = (value: number) => left + (value - minX) / (maxX - minX) * (right - left);
    const y = (value: number) => bottom - (value - minY) / (maxY - minY) * (bottom - top);
    ctx.fillStyle = "#fbfcf9";
    ctx.fillRect(0, 0, width, height);
    ctx.font = "12px ui-monospace, monospace";
    const divisions = width < 450 ? 3 : 5;
    for (let index = 0; index <= divisions; index++) {
      const displayedX = minX + (maxX - minX) * index / divisions;
      const displayedY = minY + (maxY - minY) * index / divisions;
      segment(ctx, [x(displayedX), top], [x(displayedX), bottom], "#d6e1d8");
      segment(ctx, [left, y(displayedY)], [right, y(displayedY)], "#d6e1d8");
      ctx.fillStyle = "#52665f";
      ctx.textAlign = "center";
      ctx.fillText(fmt(Math.round(displayedX)), x(displayedX), bottom + 17);
      ctx.textAlign = "right";
      ctx.fillText(fmt(displayedY), left - 6, y(displayedY) + 4);
    }
    segment(ctx, [left, y(0)], [right, y(0)], "#8f9d92");
    const points: Point[] = rows.map(({ indicated }, index) => [x(indicated), y(corrections[index]!)]);
    ctx.strokeStyle = "#126658";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(...points[0]!);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.stroke();
    for (const point of points) dot(ctx, point, "#126658", 3.5);
    ctx.textAlign = "left";
    ctx.fillText("Korekce (m)", left, 16);
    ctx.textAlign = "center";
    ctx.fillText("Indikovaná výška (m)", (left + right) / 2, height - 8);
  });

  return <section ref={panel.ref} id="calibration-curve" aria-labelledby="calibration-curve-title"
    className={"panel calibration-curve fullscreen-panel" + (panel.fallback ? " is-expanded" : "")}>
    <header className="panel-head">
      <h2 id="calibration-curve-title">Kalibrační křivka</h2>
      <div className="actions compact"><small>{label}</small><FullscreenButton panel={panel} /></div>
    </header>
    <canvas ref={ref} className="curve-plot" role="img" aria-label="Korekce výšky v metrech podle potvrzené kalibrace" />
  </section>;
}
