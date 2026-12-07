/**
 * A public key (or the hash hiding it) drawn one hex character per cell.
 * "bare" shows the characters; "veil" hatches them out.
 */
export function KeyStrip({
  hex,
  mode,
  label,
  wide = false,
  unveil = false,
  cols,
}: {
  hex: string;
  mode: "bare" | "veil";
  label: string;
  wide?: boolean;
  unveil?: boolean;
  /** Fixed number of cells per row. Defaults to a width-dependent count. */
  cols?: number;
}) {
  const cls = [
    "strip",
    mode === "bare" ? "strip-bare" : "strip-veil",
    wide ? "strip-wide" : "",
    unveil ? "strip-unveil" : "",
  ].join(" ");
  return (
    <div className={cls} role="img" aria-label={label} style={cols ? ({ "--cols": cols } as React.CSSProperties) : undefined}>
      {hex.split("").map((ch, i) => (
        <span key={i} aria-hidden="true" style={unveil ? ({ "--i": i } as React.CSSProperties) : undefined}>
          {ch}
        </span>
      ))}
    </div>
  );
}
