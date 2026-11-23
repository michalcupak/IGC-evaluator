export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const downloadJson = (name: string, data: unknown) =>
  download(name, new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
