export function downloadBlob(filename: string, data: BlobPart, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function reportStem(generatedAt: string, tip: number | null): string {
  const day = generatedAt.slice(0, 10);
  return `key-exposure-${day}${tip ? `-block-${tip}` : ""}`;
}
