import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";

export function FileButton({ children, accept, onFile, multiple = false, disabled = false, primary = false }:
  { children: ReactNode; accept: string; onFile: (files: File[]) => void; multiple?: boolean; disabled?: boolean; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  function selected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length) onFile(files);
  }
  return <span className="file-action">
    <button type="button" className={primary ? "button primary" : "button"} disabled={disabled}
      onClick={() => input.current?.click()}>{children}</button>
    <input type="file" ref={input} accept={accept} multiple={multiple} onChange={selected} hidden />
  </span>;
}

export function useFullscreenPanel() {
  const ref = useRef<HTMLElement>(null);
  const changing = useRef(false);
  const [native, setNative] = useState(false);
  const [fallback, setFallback] = useState(false);
  const expanded = native || fallback;
  useEffect(() => {
    const sync = () => setNative(ref.current !== null && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!expanded || !ref.current) return;
    const panel = ref.current;
    const inert: HTMLElement[] = [];
    for (let branch: HTMLElement = panel; branch !== document.body && branch.parentElement; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling !== branch && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          inert.push(sibling);
        }
      }
    }
    const previous = document.body.style.overflow;
    if (fallback) document.body.style.overflow = "hidden";
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("dialog:modal")) return;
      if (fallback && event.key === "Escape") {
        event.preventDefault();
        setFallback(false);
      }
      if (event.key !== "Tab") return;
      const focusable = [...panel.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [tabindex]")]
        .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert]") &&
          element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      const active = document.activeElement;
      if ((event.shiftKey ? first : last) === active || !panel.contains(active) || (event.shiftKey && active === panel)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => {
      for (const element of inert) element.inert = false;
      if (fallback) document.body.style.overflow = previous;
      document.removeEventListener("keydown", keyboard);
    };
  }, [expanded, fallback]);

  async function toggle() {
    const panel = ref.current;
    if (!panel || changing.current) return;
    if (fallback) setFallback(false);
    else {
      changing.current = true;
      try {
        if (document.fullscreenElement === panel) await document.exitFullscreen();
        else if (panel.requestFullscreen) await panel.requestFullscreen();
        else setFallback(true);
      } catch {
        if (document.fullscreenElement !== panel) setFallback(true);
      } finally {
        changing.current = false;
      }
    }
  }

  return { ref, expanded, fallback, toggle };
}

export function FullscreenButton({ panel }: { panel: ReturnType<typeof useFullscreenPanel> }) {
  return <button type="button" className="button small" aria-pressed={panel.expanded} onClick={(event) => {
    event.currentTarget.focus();
    void panel.toggle();
  }}>
    {panel.expanded ? "Ukončit celou obrazovku" : "Celá obrazovka"}
  </button>;
}

export const cm = new Intl.NumberFormat("cs", { maximumFractionDigits: 2 });
export const km = new Intl.NumberFormat("cs", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const fmt = (value: number | null | undefined, unit = "") =>
  value == null ? "—" : cm.format(value) + (unit ? " " + unit : "");
