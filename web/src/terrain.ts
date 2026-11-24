import { useEffect, useState } from "react";
import { isPositionFix } from "../../src/flight-evidence.js";
import type { IgcFix } from "../../src/igc.js";
import { mercator, mercatorLatitudeLimit, tileSize, wrapTileX } from "./map-tiles.js";

const terrainZoom = 11;
const tileCount = 2 ** terrainZoom;

export interface TerrainProfile {
  readonly elevations: ReadonlyMap<number, number>;
  readonly loading: boolean;
  readonly incomplete: boolean;
}

const emptyProfile: TerrainProfile = { elevations: new Map(), loading: false, incomplete: false };

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

function terrainTiles(fixes: readonly IgcFix[]) {
  const groups = new Map<string, { fixIndex: number; offset: number }[]>();
  for (const fix of fixes) {
    if (!isPositionFix(fix) || Math.abs(fix.coordinates.lat) > mercatorLatitudeLimit) continue;
    const [x, y] = mercator(fix.coordinates);
    const px = Math.floor(x * tileCount * tileSize);
    const py = Math.min(tileCount * tileSize - 1, Math.floor(y * tileCount * tileSize));
    const tx = wrapTileX(Math.floor(px / tileSize), tileCount);
    const ty = Math.floor(py / tileSize);
    const key = `${terrainZoom}/${tx}/${ty}`;
    const sample = { fixIndex: fix.index, offset: 4 * ((py % tileSize) * tileSize + px % tileSize) };
    const group = groups.get(key);
    if (group) group.push(sample);
    else groups.set(key, [sample]);
  }
  return [...groups.entries()];
}

async function terrainPixels(key: string, signal: AbortSignal) {
  const response = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`, {
    signal, credentials: "omit", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("Terénní dlaždice není dostupná.");
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
  try {
    if (bitmap.width !== tileSize || bitmap.height !== tileSize) throw new Error("Neplatný rozměr terénní dlaždice.");
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, tileSize, tileSize).data;
  } finally {
    bitmap.close();
  }
}

export function useTerrain(fixes: readonly IgcFix[], enabled: boolean, online: boolean): TerrainProfile {
  const [profile, setProfile] = useState<(TerrainProfile & { fixes: readonly IgcFix[] }) | null>(null);
  useEffect(() => {
    if (!enabled || !online) return;
    const tiles = terrainTiles(fixes);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    let current = true;
    let frame = 0;
    let next = 0;
    let incomplete = tiles.length === 0;
    const elevations = new Map<number, number>();
    const publish = (loading: boolean) => setProfile({ fixes, elevations: new Map(elevations), loading, incomplete });
    publish(tiles.length > 0);
    async function load() {
      for (let tile = tiles[next++]; tile && !controller.signal.aborted; tile = tiles[next++]) {
        const [key, samples] = tile;
        try {
          const rgba = await terrainPixels(key, controller.signal);
          for (const { fixIndex, offset } of samples) {
            if (!rgba[offset + 3]) continue;
            const elevation = rgba[offset]! * 256 + rgba[offset + 1]! + rgba[offset + 2]! / 256 - 32_768;
            elevations.set(fixIndex, elevation);
          }
          if (current && !frame) frame = requestAnimationFrame(() => { frame = 0; publish(true); });
        } catch {
          incomplete = true;
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(6, tiles.length) }, load)).then(() => {
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      if (controller.signal.aborted) incomplete = true;
      if (current) publish(false);
    });
    return () => {
      current = false;
      controller.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [fixes, enabled, online]);

  if (!enabled) return emptyProfile;
  if (!online) return { ...emptyProfile, incomplete: true };
  return profile?.fixes === fixes ? profile : { ...emptyProfile, loading: true };
}
