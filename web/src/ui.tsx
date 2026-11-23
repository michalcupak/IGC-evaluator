import { useRef, type ChangeEvent, type ReactNode } from "react";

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

export const cm = new Intl.NumberFormat("cs", { maximumFractionDigits: 2 });
export const km = new Intl.NumberFormat("cs", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const fmt = (value: number | null | undefined, unit = "") =>
  value == null ? "—" : cm.format(value) + (unit ? " " + unit : "");
