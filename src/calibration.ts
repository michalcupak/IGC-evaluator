import type { RecorderIdentity } from "./igc.js";

export interface CalibrationRef {
  readonly id: string;
  readonly revision: number;
  readonly sourceSha256: string;
  readonly calibrationSha256?: string;
}

interface CalibrationRow {
  readonly indicated: number;
  readonly etalon: number;
  readonly correction?: number;
}

interface CalibrationInput {
  readonly ref: CalibrationRef;
  readonly recorder: { readonly manufacturer: string; readonly model: string; readonly deviceId: string };
  readonly serial: string;
  readonly date: string;
  readonly unit: "m";
  readonly rows: readonly CalibrationRow[];
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Kalibrace musí obsahovat platný objekt JSON.");
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError("Chybí textový údaj kalibrace " + field + ".");
  }
  return value.trim();
}

function requiredNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("Neplatná číselná hodnota kalibrace " + field + ".");
  }
  return value;
}

export class ConfirmedCalibration {
  private constructor(
    readonly ref: CalibrationRef,
    readonly recorder: CalibrationInput["recorder"],
    readonly serial: string,
    readonly date: string,
    readonly rows: readonly CalibrationRow[],
  ) {}

  static fromNumbers(input: CalibrationInput): ConfirmedCalibration {
    const id = requiredText(input.ref.id, "ID");
    const { revision, calibrationSha256 } = input.ref;
    const sourceSha256 = requiredText(input.ref.sourceSha256, "SHA-256 zdroje").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sourceSha256) || !Number.isSafeInteger(revision) || revision < 1) {
      throw new TypeError("Neplatný SHA-256 zdroje nebo revize kalibrace.");
    }
    if (calibrationSha256 !== undefined && !/^[a-f0-9]{64}$/.test(calibrationSha256)) {
      throw new TypeError("Neplatný otisk potvrzeného přepisu.");
    }
    const recorder = Object.freeze({
      manufacturer: requiredText(input.recorder.manufacturer, "výrobce"),
      model: requiredText(input.recorder.model, "model"),
      deviceId: requiredText(input.recorder.deviceId, "IGC ID"),
    });
    const serial = requiredText(input.serial, "sériové číslo");
    const date = requiredText(input.date, "datum");
    const dateMs = Date.parse(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(dateMs) ||
        new Date(dateMs).toISOString().slice(0, 10) !== date) {
      throw new TypeError("Datum kalibrace musí být platné datum ve formátu RRRR-MM-DD.");
    }
    if (input.unit !== "m" || !Array.isArray(input.rows) || input.rows.length < 2) {
      throw new TypeError("Kalibrace vyžaduje alespoň dvě dvojice indikace–etalon v metrech.");
    }

    const rows: CalibrationRow[] = [];
    for (const row of input.rows) {
      const indicated = requiredNumber(row.indicated, "indikace");
      const etalon = requiredNumber(row.etalon, "etalon");
      const previous = rows.at(-1);
      if (previous && (indicated <= previous.indicated || etalon <= previous.etalon)) {
        throw new RangeError("Indikace a etalon musí v tabulce přísně růst.");
      }
      if (row.correction !== undefined &&
          Math.abs(requiredNumber(row.correction, "korekce") - (etalon - indicated)) > 0.000001) {
        throw new RangeError("Korekce neodpovídá rozdílu etalon − indikace.");
      }
      rows.push(Object.freeze({ indicated, etalon, correction: row.correction }));
    }
    const ref = Object.freeze({ id, revision, sourceSha256, ...(calibrationSha256 === undefined ? {} : { calibrationSha256 }) });
    return Object.freeze(new ConfirmedCalibration(ref, recorder, serial, date, Object.freeze(rows)));
  }

  /** Volající výslovně vybírá číselný přepis, který již ověřil se zdrojem. */
  static fromVerifiedJson(value: unknown, revision: Pick<CalibrationRef, "id" | "revision">): ConfirmedCalibration {
    const data = jsonObject(value);
    if (data.schema_version !== 1 || data.unit !== "m" || !Array.isArray(data.rows) ||
        ("status" in data && data.status !== "confirmed")) {
      throw new TypeError("Vyžaduje se ověřený přepis kalibrace JSON verze 1 v metrech.");
    }
    const sourceSha256 = requiredText(data.source_sha256, "SHA-256 zdroje");
    const rows = data.rows.map((value): CalibrationRow => {
      const row = jsonObject(value);
      return {
        indicated: requiredNumber(row.indicated, "indikace"),
        etalon: requiredNumber(row.etalon, "etalon"),
        correction: "correction" in row ? requiredNumber(row.correction, "korekce") : undefined,
      };
    });
    return ConfirmedCalibration.fromNumbers({
      ref: { id: revision.id, revision: revision.revision, sourceSha256 },
      recorder: {
        manufacturer: requiredText(data.manufacturer, "výrobce"),
        model: requiredText(data.model, "model"),
        deviceId: requiredText(data.igc_device_id, "IGC ID"),
      },
      serial: requiredText(data.serial, "sériové číslo"),
      date: requiredText(data.date, "datum"),
      unit: "m",
      rows,
    });
  }

  matches(recorder: RecorderIdentity): boolean {
    return (["manufacturer", "model", "deviceId"] as const).every(
      (field) => this.recorder[field].toLowerCase() === recorder[field]?.trim().toLowerCase(),
    );
  }

  calibrate(indicated: number): number | null {
    const first = this.rows[0]!;
    const last = this.rows.at(-1)!;
    if (!Number.isFinite(indicated) || indicated < first.indicated || indicated > last.indicated) return null;
    let lower = 0;
    let upper = this.rows.length - 1;
    while (upper - lower > 1) {
      const middle = Math.floor((lower + upper) / 2);
      if (this.rows[middle]!.indicated <= indicated) lower = middle;
      else upper = middle;
    }
    const left = this.rows[lower]!;
    const right = this.rows[upper]!;
    if (indicated === right.indicated) return right.etalon;
    const fraction = (indicated - left.indicated) / (right.indicated - left.indicated);
    return left.etalon + fraction * (right.etalon - left.etalon);
  }
}
