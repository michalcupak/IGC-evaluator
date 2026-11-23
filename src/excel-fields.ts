export const administrationFields = [
  { key: "club", label: "Aeroklub", cell: "C2" },
  { key: "pilot", label: "Jméno a příjmení pilota", cell: "F6" },
  { key: "birthDate", label: "Datum narození", cell: "F7", date: true },
  { key: "address", label: "Bydliště", cell: "F8" },
  { key: "pilotLicense", label: "Číslo pilotního průkazu", cell: "F9" },
  { key: "badge", label: "Plachtařský odznak", cell: "F10" },
  { key: "glider", label: "Typ a poznávací značka kluzáku", cell: "F11" },
  { key: "logger", label: "Logger, výrobní číslo a firmware", cell: "F12" },
  { key: "secondLogger", label: "Druhý logger", cell: "F13" },
  { key: "launchMethod", label: "Způsob vzletu", cell: "F15" },
  { key: "towAircraft", label: "Vlečný letoun a poznávací značka", cell: "F16" },
  { key: "towPilot", label: "Pilot vlečného letounu", cell: "F17" },
  { key: "towDuration", label: "Doba letu vlečného letounu dle šmíráku", cell: "F18" },
  { key: "pilotName", label: "Pilot kluzáku v potvrzení údajů", cell: "D21" },
  { key: "towPilotName", label: "Pilot vlečného letounu v potvrzení údajů", cell: "D22" },
  { key: "towPilotLicense", label: "Číslo průkazu pilota vleku", cell: "F22" },
  { key: "observer", label: "Rozhodčí", cell: "D23" },
  { key: "observerLicense", label: "Číslo průkazu rozhodčího", cell: "F23" },
  { key: "additionalPerson", label: "Další uvedená osoba", cell: "D24" },
  { key: "additionalLicense", label: "Číslo průkazu další osoby", cell: "F24" },
  { key: "extraPerson", label: "Druhá další uvedená osoba", cell: "D25" },
  { key: "extraLicense", label: "Číslo průkazu druhé další osoby", cell: "F25" },
  { key: "cpsId", label: "CPS ID", cell: "B30" },
  { key: "attachment", label: "Další příloha", cell: "B31" },
  { key: "evaluator", label: "Hodnotitel" },
] as const;

export type Administration = Partial<Record<typeof administrationFields[number]["key"], string>>;
export type GroundEvent = "takeoff" | "landing";

export interface ExcelInputs {
  readonly takeoff: number | null;
  readonly landing: number | null;
  readonly administration: Administration;
}

export function readExcelInputs(value: unknown): ExcelInputs {
  if (value === undefined) return { takeoff: null, landing: null, administration: {} };
  if (value === null || typeof value !== "object" || !("administration" in value) ||
      value.administration === null || typeof value.administration !== "object" || Array.isArray(value.administration)) {
    throw new Error("Neplatné administrativní vstupy exportu.");
  }
  function fix(kind: GroundEvent) {
    const index: unknown = Reflect.get(value as object, kind);
    if (index === null || (typeof index === "number" && Number.isSafeInteger(index) && index >= 0)) return index;
    throw new Error("Export vyžaduje index fixu vzletu nebo přistání od nuly.");
  }
  const administration: Administration = {};
  for (const { key } of administrationFields) {
    const field: unknown = Reflect.get(value.administration, key);
    if (field === undefined) continue;
    if (typeof field !== "string") throw new Error("Neplatný administrativní údaj " + key + ".");
    if (field.trim()) administration[key] = field.trim();
  }
  return { takeoff: fix("takeoff"), landing: fix("landing"), administration };
}
