import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { EventKind } from "../../src/evaluation-events.js";
import type { Coordinates } from "../../src/geodesy.js";
import { PanelProgress } from "./progress.js";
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
  readonly mapLocation?: Coordinates;
  readonly state: string;
  readonly provisional?: boolean;
  readonly editable?: {
    readonly kind: EventKind;
    readonly selected: boolean;
    readonly candidates: readonly EventCandidate[];
    readonly suggestedIndex: number | undefined;
    readonly tone: "missing" | "proposed" | "chosen";
  };
}

export const eventNames: Readonly<Record<EventKind, string>> = {
  rollStart: "Začátek rozjezdu", release: "Vypnutí", end: "Konec úseku", landing: "Přistání",
};

export function evidenceTime(evidence: FixEvidence) {
  return evidence.timestampUtc?.slice(11, evidence.kind === "recorded" ? 19 : 23) ??
    (evidence.kind === "recorded" ? evidence.clockUtc : fmt(evidence.elapsedSeconds, "s"));
}

export function FlightEvents({ events, evidence, calibrated, busy, previewPending, collapsed, onToggle, onSelect, onEvent }: {
  events: readonly FlightEvent[];
  evidence: FixEvidence | null;
  calibrated: boolean;
  busy: boolean;
  previewPending: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onSelect: (evidence: FixEvidence | null, mapLocation?: Coordinates) => void;
  onEvent: (kind: EventKind, index: number | null, status: "confirmed" | "manual_override") => Promise<boolean>;
}) {
  const tableId = useId();
  const collapseId = tableId + "-collapse";
  const [expanded, setExpanded] = useState<Set<EventKind>>(() => new Set());
  const [returnFocus, setReturnFocus] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const lastDisplayed = useRef(events);
  useLayoutEffect(() => {
    if (!previewPending) lastDisplayed.current = events;
  }, [events, previewPending]);
  const displayed = previewPending ? lastDisplayed.current : events;
  useEffect(() => {
    if (busy || previewPending || !returnFocus) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || panel.current?.contains(active)) {
        (document.getElementById(returnFocus) ?? document.getElementById(collapseId))?.focus({ preventScroll: true });
      }
      setReturnFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [busy, previewPending, returnFocus, collapseId]);
  function setOpen(kind: EventKind, open: boolean) {
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(kind);
      else next.delete(kind);
      return next;
    });
  }
  function altitude(item: FixEvidence) {
    return fmt(calibrated ? item.pressureCalibratedM : item.pressureRawM, "m");
  }
  const collapseLabel = collapsed ? "Rozbalit události" : "Sbalit události";
  return <section className="events-panel" ref={panel} aria-labelledby={tableId + "-title"}>
    <header className="panel-head">
      <button type="button" className="button small events-collapse" id={collapseId}
        aria-label={collapseLabel} title={collapseLabel} aria-expanded={!collapsed} aria-controls={tableId}
        disabled={previewPending} onClick={onToggle}><span aria-hidden="true">{collapsed ? "«" : "»"}</span></button>
      <h2 id={tableId + "-title"}>Události</h2>
      {!collapsed && <small>{calibrated ? "Kalibrovaná výška" : "Tlaková výška"}</small>}
    </header>
    <div className="table-wrap events-scroll" id={tableId} tabIndex={0} aria-label="Tabulka událostí" aria-busy={previewPending} inert={previewPending}>
      <table className={"event-table" + (collapsed ? " events-collapsed" : "")}>
        {!collapsed && <><colgroup><col /><col className="event-time-col" /><col className="event-height-col" /><col className="event-status-col" /></colgroup>
          <thead><tr><th scope="col">Bod</th><th scope="col">Čas UTC</th><th scope="col">Výška</th><th scope="col">Stav</th></tr></thead></>}
        {displayed.map(({ name, evidence: item, mapLocation, state, provisional, editable }) => {
          const open = !collapsed && !!editable && expanded.has(editable.kind);
          const candidateId = tableId + "-" + editable?.kind;
          const toggleId = candidateId + "-toggle";
          return <tbody className="event-group" key={name}>
            <tr className={[editable?.tone ?? (provisional ? "provisional" : ""), evidence === item && item ? "selected" : ""]
              .filter(Boolean).join(" ")}>
              <th scope="row">{item || mapLocation ? <button type="button" className="table-button"
                onClick={() => onSelect(item, mapLocation)}>{name}</button> : name}</th>
              {!collapsed && <>
                <td className="numeric">{item ? evidenceTime(item) : "—"}</td>
                <td className="numeric">{item ? altitude(item) : "—"}</td>
                <td><div className="event-status"><span>{state}</span><div className="event-tools">
                    {!!editable?.candidates.length && <button type="button" id={toggleId}
                      className="table-button event-toggle" aria-expanded={open} aria-controls={candidateId}
                      aria-label={`Návrhy (${editable.candidates.length}) · ${name}`} title="Návrhy"
                      onClick={() => setOpen(editable.kind, !open)}>
                      <span aria-hidden="true">{open ? "▾" : "▸"} {editable.candidates.length}</span>
                    </button>}
                    {editable?.selected && <button type="button" className="event-clear" disabled={busy}
                      title="Zrušit volbu" aria-label={"Zrušit volbu · " + name} onClick={async () => {
                        if (await onEvent(editable.kind, null, "manual_override")) setReturnFocus(toggleId);
                      }}><span aria-hidden="true">×</span></button>}
                  </div></div></td>
              </>}
            </tr>
            {!collapsed && !!editable?.candidates.length && <tr className="event-proposals" id={candidateId} hidden={!open}>
              <td colSpan={4}>
                {open && <div className="event-candidates">
                  {editable.candidates.map(({ evidence: candidate, note, samples }) => {
                    const active = item?.kind === "recorded" && candidate.fixIndex === item.fixIndex;
                    return <div key={candidate.fixIndex} className={"candidate event-candidate" + (active ? " active" : "")}>
                      <button className="table-button" onClick={() => onSelect(candidate)}>
                        <strong className="numeric">{evidenceTime(candidate)} UTC · {altitude(candidate)}</strong>
                        <small>{note}{candidate.fixIndex === editable.suggestedIndex ? " · Doporučený návrh" : ""}</small>
                      </button>
                      <button className="button small" disabled={busy || (active && state === "Potvrzeno")}
                        onClick={async () => {
                          if (await onEvent(editable.kind, candidate.fixIndex, "confirmed")) {
                            setReturnFocus(toggleId);
                            setOpen(editable.kind, false);
                          }
                        }}>Potvrdit</button>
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
                </div>}
              </td>
            </tr>}
          </tbody>;
        })}
      </table>
    </div>
    {previewPending && <PanelProgress label="Dopočítávám události…" overlay />}
  </section>;
}
