import type { EventKind } from "../../src/evaluation-events.js";
import type { Coordinates } from "../../src/geodesy.js";
import { fmt } from "./ui.js";

export type FixEvidence = {
  elapsedSeconds: number;
  timestampUtc: string | null;
  coordinates: Coordinates | null;
  pressureRawM: number | null;
  pressureCalibratedM: number | null;
  gnssM: number | null;
} & ({ kind: "recorded"; fixIndex: number; clockUtc: string; lineNumber: number } |
  { kind: "interpolated"; fraction: number; representativeFix: { fixIndex: number };
    before: { lineNumber: number; pressureRawM: number | null; raw: string };
    after: { lineNumber: number; pressureRawM: number | null; raw: string } });

export interface EventCandidate {
  readonly evidence: Extract<FixEvidence, { kind: "recorded" }>;
  readonly note: string;
  readonly samples?: readonly (Extract<FixEvidence, { kind: "recorded" }> & {
    readonly speedMps: number | null; readonly bearingDeg: number | null;
  })[];
}

export interface FlightEvent {
  readonly name: string;
  readonly shortName?: string;
  readonly evidence: FixEvidence | null;
  readonly state: string;
  readonly editable?: { readonly kind: EventKind; readonly selected: boolean; readonly candidates: readonly EventCandidate[] };
}

export const eventNames: Readonly<Record<EventKind, string>> = {
  rollStart: "Začátek rozjezdu", release: "Vypnutí", end: "Konec úseku", landing: "Přistání",
};

export function evidenceTime(evidence: FixEvidence) {
  return evidence.timestampUtc?.slice(11, evidence.kind === "recorded" ? 19 : 23) ??
    (evidence.kind === "recorded" ? evidence.clockUtc : fmt(evidence.elapsedSeconds, "s"));
}

export function FlightEvents({ events, evidence, calibrated, busy, onSelect, onEvent }: {
  events: readonly FlightEvent[];
  evidence: FixEvidence | null;
  calibrated: boolean;
  busy: boolean;
  onSelect: (evidence: FixEvidence) => void;
  onEvent: (kind: EventKind, index: number | null, status: "confirmed" | "manual_override") => void;
}) {
  function altitude(item: FixEvidence) {
    return fmt(calibrated ? item.pressureCalibratedM : item.pressureRawM, "m");
  }
  return <section className="panel events-panel">
    <header className="panel-head"><h2>Události</h2><small>{calibrated ? "Kalibrovaná výška" : "Tlaková výška"}</small></header>
    <div className="table-wrap">
      <table className="event-table">
        <thead><tr><th scope="col">Bod</th><th scope="col">Čas UTC</th><th scope="col">Výška</th><th scope="col">Stav</th></tr></thead>
        <tbody>{events.map(({ name, evidence: item, state, editable }) => <tr key={name} className={evidence && evidence === item ? "selected" : ""}>
          <th scope="row">{item ? <button className="table-button" onClick={() => onSelect(item)}>{name}</button> : name}</th>
          <td className="numeric">{item ? evidenceTime(item) : "—"}</td>
          <td className="numeric">{item ? altitude(item) : "—"}</td>
          <td><span>{state}</span>
            {editable && <div className="event-actions">
              {editable.candidates.length > 0 && <details>
                <summary>Návrhy ({editable.candidates.length})</summary>
                {editable.candidates.map(({ evidence: candidate, note, samples }, i) => {
                  const active = item?.kind === "recorded" && candidate.fixIndex === item.fixIndex;
                  return <div key={candidate.fixIndex} className={"candidate event-candidate" + (active ? " active" : "")}>
                    <button className="table-button" onClick={() => onSelect(candidate)}>
                      <strong className="numeric">{evidenceTime(candidate)} UTC · {altitude(candidate)}</strong>
                      <small>{note}{i === 0 ? " · Doporučený návrh" : ""}</small>
                    </button>
                    <button className="button small" disabled={busy || (active && state === "Potvrzeno")}
                      onClick={() => onEvent(editable.kind, candidate.fixIndex, "confirmed")}>Potvrdit</button>
                    {samples && samples.length > 0 && <details>
                      <summary>Okolní fixy manévru</summary>
                      <div className="table-wrap"><table className="compact-table"><thead><tr>
                        <th scope="col">Čas UTC</th><th scope="col">Výška</th>
                        <th scope="col">Rychlost km/h</th><th scope="col">Směr °</th>
                      </tr></thead><tbody>{samples.map((sample) => <tr key={sample.fixIndex}>
                        <th scope="row"><button className="table-button" onClick={() => onSelect(sample)}>{evidenceTime(sample)}</button></th>
                        <td>{altitude(sample)}</td><td>{fmt(sample.speedMps === null ? null : sample.speedMps * 3.6)}</td>
                        <td>{fmt(sample.bearingDeg)}</td>
                      </tr>)}</tbody></table></div>
                    </details>}
                  </div>;
                })}
              </details>}
              {editable.selected && <button className="button small quiet" disabled={busy}
                aria-label={"Zrušit volbu · " + name} onClick={() => onEvent(editable.kind, null, "manual_override")}>Zrušit volbu</button>}
            </div>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
