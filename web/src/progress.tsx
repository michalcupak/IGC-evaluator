import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

function ProgressText({ label }: { label: string }) {
  return <p className="progress-text" role="status"><span className="progress-spinner" aria-hidden="true" />{label}</p>;
}

export function PanelProgress({ label, overlay = false }: { label: string; overlay?: boolean }) {
  return <div className={overlay ? "panel-progress-overlay" : "panel-progress"}><ProgressText label={label} /></div>;
}

export function ProcessingDialog({ label }: { label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog ref={ref} className="processing-dialog" aria-label="Zpracování letu"
      onCancel={(event) => event.preventDefault()}>
      <ProgressText label={label} />
    </dialog>,
    document.fullscreenElement ?? document.body,
  );
}
