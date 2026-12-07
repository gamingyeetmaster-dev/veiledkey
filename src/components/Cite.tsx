import { CITATIONS } from "@/engine/citations";

/** Inline source link, e.g. <Cite id="bip360" />. */
export function Cite({ id, children }: { id: string; children?: React.ReactNode }) {
  const c = CITATIONS[id];
  if (!c) return null;
  return (
    <a className="link" href={c.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {children ?? c.title}
    </a>
  );
}

export function SourceList({ ids }: { ids: readonly string[] }) {
  return (
    <ul className="grid gap-1.5 text-[0.9375rem]">
      {ids.map((id) => {
        const c = CITATIONS[id];
        if (!c) return null;
        return (
          <li key={id}>
            <Cite id={id} />
            <span className="text-muted">. {c.publisher}, {c.date}.</span>
          </li>
        );
      })}
    </ul>
  );
}
