import { useId, useRef, useState } from "react";

export interface EventAction {
  readonly label: string;
  readonly enabled: boolean;
  readonly separated?: boolean;
  readonly choose: () => void;
}

export function MarkEvent({ actions, disabled }: { actions: readonly EventAction[]; disabled: boolean }) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const unavailable = disabled || !actions.some(({ enabled }) => enabled);
  function close() {
    setOpen(false);
    toggle.current?.focus();
  }
  return <div className="mark-event" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.stopPropagation(); close(); }
    if (open && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")) toggle.current?.focus({ preventScroll: true });
  }}>
    <button type="button" className="button small" ref={toggle} aria-expanded={open} aria-controls={id}
      aria-disabled={unavailable && !open}
      onClick={() => { if (open || !unavailable) setOpen(!open); }}>Označit událost</button>
    <div className="mark-event-options" id={id} hidden={!open}>
      {actions.map(({ label, enabled, separated, choose }) => <button key={label} type="button"
        className={separated ? "table-button mark-event-separated" : "table-button"}
        disabled={disabled || !enabled} onClick={() => { close(); choose(); }}>{label}</button>)}
    </div>
  </div>;
}
