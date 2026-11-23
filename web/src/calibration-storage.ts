import type { CalibrationRecord } from "../../src/calibration-record.js";
import { sha256Hex } from "../../src/sha256.js";

function openStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("igc-evaluator-calibration", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("revisions", { keyPath: ["id", "revision", "calibrationSha256"] });
      request.result.createObjectStore("sources");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Úložiště kalibrací je otevřené v jiné verzi aplikace."));
  });
}

async function transaction<T>(
  stores: string | string[], mode: IDBTransactionMode, operation: (tx: IDBTransaction) => IDBRequest<T>,
) {
  const db = await openStore();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const request = operation(tx);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error ?? new Error("Operace úložiště byla přerušena."));
    });
  } finally {
    db.close();
  }
}

export const readCalibrations = (): Promise<CalibrationRecord[]> =>
  transaction("revisions", "readonly", (tx) => tx.objectStore("revisions").getAll());
export const readSource = (sha256: string): Promise<Blob | undefined> =>
  transaction("sources", "readonly", (tx) => tx.objectStore("sources").get(sha256));

export async function attachSource(sha256: string, blob: Blob) {
  if (await sha256Hex(new Uint8Array(await blob.arrayBuffer())) !== sha256) {
    throw new Error("SHA-256 originálu se neshoduje s uloženou kalibrací.");
  }
  await transaction("sources", "readwrite", (tx) => tx.objectStore("sources").put(blob, sha256));
}

export async function saveCalibration(record: CalibrationRecord, source?: Blob) {
  if (source && await sha256Hex(new Uint8Array(await source.arrayBuffer())) !== record.source.sha256) {
    throw new Error("SHA-256 originálu se neshoduje s potvrzovanou kalibrací.");
  }
  try {
    await transaction(["revisions", "sources"], "readwrite", (tx) => {
      if (source) tx.objectStore("sources").put(source, record.source.sha256);
      return tx.objectStore("revisions").add(record);
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "ConstraintError") {
      throw new Error("Tato revize už v úložišti existuje.");
    }
    throw error;
  }
}
