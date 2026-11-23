import GeographicLib from "geographiclib-geodesic";

export interface Coordinates {
  readonly lat: number;
  readonly lon: number;
}

export function inverseWgs84(from: Coordinates, to: Coordinates) {
  for (const { lat, lon } of [from, to]) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new RangeError("Souřadnice musí být v rozsahu ±90° šířky a ±180° délky.");
    }
  }
  const { Geodesic } = GeographicLib;
  const { s12, azi1, azi2 } = Geodesic.WGS84.Inverse(from.lat, from.lon, to.lat, to.lon,
    Geodesic.DISTANCE | Geodesic.AZIMUTH);
  if (s12 === undefined || azi1 === undefined || azi2 === undefined ||
      !Number.isFinite(s12) || !Number.isFinite(azi1) || !Number.isFinite(azi2)) {
    throw new Error("Geodetiku WGS84 se nepodařilo určit.");
  }
  return { distanceM: s12, initialAzimuthDeg: azi1, finalAzimuthDeg: azi2 };
}

export function distanceWgs84M(from: Coordinates, to: Coordinates): number {
  return inverseWgs84(from, to).distanceM;
}

export function destinationWgs84(from: Coordinates, azimuthDeg: number, distanceM: number): Coordinates {
  const { WGS84 } = GeographicLib.Geodesic;
  const { lat2, lon2 } = WGS84.Direct(from.lat, from.lon, azimuthDeg, distanceM);
  if (lat2 === undefined || lon2 === undefined || !Number.isFinite(lat2) || !Number.isFinite(lon2)) {
    throw new Error("Cílové souřadnice na WGS84 se nepodařilo určit.");
  }
  return { lat: lat2, lon: lon2 };
}

export function routeDistancesWgs84(points: readonly Coordinates[]) {
  const legsM = points.slice(1).map((point, index) => distanceWgs84M(points[index]!, point));
  return { legsM, totalM: legsM.reduce((total, leg) => total + leg, 0) };
}
