import GeographicLib from "geographiclib-geodesic";

export interface Coordinates {
  readonly lat: number;
  readonly lon: number;
}

export function distanceWgs84M(from: Coordinates, to: Coordinates): number {
  for (const { lat, lon } of [from, to]) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new RangeError("Souřadnice musí být v rozsahu ±90° šířky a ±180° délky.");
    }
  }
  const { Geodesic } = GeographicLib;
  const { s12 } = Geodesic.WGS84.Inverse(from.lat, from.lon, to.lat, to.lon, Geodesic.DISTANCE);
  if (s12 === undefined || !Number.isFinite(s12)) {
    throw new Error("Délku geodetiky WGS84 se nepodařilo určit.");
  }
  return s12;
}

export function routeDistancesWgs84(points: readonly Coordinates[]) {
  const legsM = points.slice(1).map((point, index) => distanceWgs84M(points[index]!, point));
  return { legsM, totalM: legsM.reduce((total, leg) => total + leg, 0) };
}
