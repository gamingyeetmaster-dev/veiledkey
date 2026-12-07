"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

interface Row {
  label: string;
  n: number;
}

interface Stats {
  from: string;
  to: string;
  days: { day: string; visitors: number; views: number; checks?: number; checkers?: number }[];
  pages: Row[];
  referrers: Row[];
  sources: Row[];
  countries: Row[];
  events: Row[];
  /** Finished checks: "own" addresses or the built-in "sample". */
  checks?: Row[];
  /** People who ran a check, once a day: "any", and "own" for those who checked their own addresses. */
  checkers?: Row[];
}

const SPANS = [7, 30, 90] as const;
const field = "mt-1.5 block w-full border border-rule bg-sheet px-3 py-2.5 outline-none focus:border-ink";
const number = new Intl.NumberFormat("en");
/** For the chart's axis, where there is room for a few characters: 1.2K, 3M. */
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
/** What the server accepts as a key: 12 or more letters, digits or symbols, no spaces. */
const USABLE_KEY = /^[\x21-\x7e]{12,200}$/;
/** The narrowest a day's bar gets. With more days than fit, the chart scrolls sideways. */
const MIN_BAR_PX = 7;

const PAGE_NAMES: Record<string, string> = {
  "/": "Home and checker",
  "/business": "For business",
  "/methodology": "Methodology",
  "/learn": "Learn",
  "/privacy": "Privacy",
  "/terms": "Terms",
  other: "Any other address",
};

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function countryName(code: string): string {
  if (code === "unknown") return "Not known";
  if (code === "T1") return "Tor network";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Round axis steps: 1, 2 or 5 times a power of ten, at most four of them. */
function axis(max: number): { top: number; ticks: number[] } {
  if (max <= 4) {
    const top = Math.max(1, max);
    return { top, ticks: Array.from({ length: top + 1 }, (_, i) => i) };
  }
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

function Tile({ title, visitors, views }: { title: string; visitors: number; views: number }) {
  return (
    <div className="border border-rule bg-sheet px-5 py-4">
      <p className="text-[0.9375rem] text-muted">{title}</p>
      <p className="display mt-1 text-4xl">{number.format(visitors)}</p>
      <p className="text-[0.9375rem] text-ink-soft">
        {visitors === 1 ? "visitor" : "visitors"}, {number.format(views)} page {views === 1 ? "view" : "views"}
      </p>
    </div>
  );
}

/** How much the checker was used in the period on screen. These are the figures to quote. */
function Checks({ stats }: { stats: Stats }) {
  const of = (rows: Row[] | undefined, label: string) => rows?.find((r) => r.label === label)?.n ?? 0;
  const own = of(stats.checks, "own");
  const sample = of(stats.checks, "sample");
  const cells: [string, number, string][] = [
    ["People who ran a check", of(stats.checkers, "any"), "Counted once a day each."],
    ["of them on addresses they entered", of(stats.checkers, "own"), "The rest ran only the sample."],
    ["Checks finished", own + sample, `${number.format(own)} on addresses people entered, ${number.format(sample)} of the sample.`],
  ];
  return (
    <section className="mt-10" data-testid="checks">
      <h2 className="heading text-xl">Checks run</h2>
      <p className="mt-1 text-[0.9375rem] text-muted">
        From {shortDay(stats.from)} to {shortDay(stats.to)}. Counting began on 7 December 2026. Each visitor&rsquo;s
        browser reports its own checks, so read these as approximate.
      </p>
      <dl className="mt-3 grid gap-px border border-rule bg-rule sm:grid-cols-3">
        {cells.map(([label, n, note]) => (
          <div key={label} className="bg-sheet px-5 py-4">
            <dt className="text-[0.9375rem] text-ink-soft">{label}</dt>
            <dd className="display mt-1 text-3xl">{number.format(n)}</dd>
            <dd className="mt-1 text-[0.875rem] text-muted">{note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DayChart({ days }: { days: Stats["days"] }) {
  const [active, setActive] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const bars = useRef<HTMLUListElement>(null);
  const last = days.length - 1;
  const { top, ticks } = axis(Math.max(...days.map((d) => d.visitors)));
  // A day chosen in a longer period may not exist in a shorter one.
  const shown = active === null ? null : (days[active] ?? null);
  // Dates under the plot: the latest day, then every second day, every week or every fortnight going back.
  // They are part of what scrolls, so whichever stretch of days is on screen has its own.
  const step = days.length <= 7 ? 2 : days.length <= 30 ? 7 : 14;
  const marks: number[] = [];
  // A date centred under one of the first bars would run off the left edge, so the first bar's date goes at the edge instead.
  for (let i = last; i >= 0; i -= step) if (i === 0 || i >= 2) marks.push(i);
  const firstDay = days[0]?.day;

  // With more days than fit, the plot scrolls sideways. It starts at the latest days.
  useEffect(() => {
    const box = plot.current;
    if (box) box.scrollLeft = box.scrollWidth;
  }, [days.length, firstDay]);

  /** Brings a day's bar into the part of the plot that is on screen. Only the plot moves, never the page. */
  function reveal(index: number) {
    const box = plot.current;
    const bar = bars.current?.children[index] as HTMLElement | undefined;
    if (!box || !bar) return;
    const left = bar.offsetLeft;
    const right = left + bar.offsetWidth;
    if (left < box.scrollLeft) box.scrollLeft = left;
    else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth;
  }

  // One stop for the keyboard, however many days there are. The arrow keys read the days one at a time, latest first.
  function onKey(event: KeyboardEvent) {
    const from = active === null ? null : Math.min(active, last);
    const to =
      event.key === "Home" ? 0
      : event.key === "End" ? last
      : event.key === "ArrowLeft" ? (from === null ? last : Math.max(0, from - 1))
      : event.key === "ArrowRight" ? (from === null ? last : Math.min(last, from + 1))
      : null;
    if (to === null) return;
    event.preventDefault();
    setActive(to);
    reveal(to);
  }

  return (
    <figure className="mt-4">
      {/* The day being read. It sits above the plot, so it is never cut off by the plot's edges. */}
      <div className="mb-2 min-h-6 text-[0.9375rem] sm:pl-[3.25rem]">
        <p role="status">
          {shown && (
            <>
              <span className="font-semibold">
                {number.format(shown.visitors)} {shown.visitors === 1 ? "visitor" : "visitors"}
              </span>
              , {number.format(shown.views)} page {shown.views === 1 ? "view" : "views"}, {shortDay(shown.day)}
            </>
          )}
        </p>
        {!shown && (
          <p className="text-muted" aria-hidden="true">
            Point at a bar or tap it to read that day.
          </p>
        )}
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-x-3">
        <div className="relative mt-px h-48 w-10 text-right text-[0.8125rem] text-muted" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
              {compact.format(t)}
            </span>
          ))}
        </div>
        <div
          ref={plot}
          role="group"
          tabIndex={0}
          aria-label="Visitors per day. Use the left and right arrow keys to read each day."
          className="overflow-x-auto overflow-y-hidden pt-px"
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          <div style={{ minWidth: days.length * MIN_BAR_PX }}>
            <div
              className="relative h-48"
              onPointerLeave={(event) => {
                // A finger lifting off the screen also "leaves". Only a mouse moving away clears the day.
                if (event.pointerType === "mouse") setActive(null);
              }}
            >
              {ticks.map((t) => (
                <span
                  key={t}
                  aria-hidden="true"
                  className={`absolute inset-x-0 border-t ${t === 0 ? "border-rule" : "border-rule-soft"}`}
                  style={{ bottom: `${(t / top) * 100}%` }}
                />
              ))}
              <ul ref={bars} className="absolute inset-0 flex items-stretch" aria-hidden="true">
                {days.map((d, i) => (
                  <li
                    key={d.day}
                    className="flex min-w-0 flex-1 items-end justify-center px-px"
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") setActive(i);
                    }}
                    onClick={() => setActive(i)}
                  >
                    <span
                      className={`block w-full max-w-6 rounded-t-[4px] ${active === i ? "bg-ink" : "bg-veil"}`}
                      style={{ height: `${(d.visitors / top) * 100}%`, minHeight: d.visitors > 0 ? 2 : 0 }}
                    />
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative mt-2 h-5 text-[0.8125rem] leading-5 text-muted" aria-hidden="true">
              {marks.map((i) => (
                <span
                  key={i}
                  className={`absolute whitespace-nowrap ${i === 0 ? "" : i === last ? "-translate-x-full" : "-translate-x-1/2"}`}
                  style={{ left: `${i === 0 ? 0 : i === last ? 100 : ((i + 0.5) / days.length) * 100}%` }}
                >
                  {shortDay(days[i].day)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-[0.875rem] text-muted">
        Visitors per day. A visitor is counted once a day; days run on UTC time. The table below has every figure.
      </figcaption>
    </figure>
  );
}

function Ranking({ title, note, rows, name }: { title: string; note?: string; rows: Row[]; name?: (label: string) => string }) {
  return (
    <section>
      <h2 className="heading text-xl">{title}</h2>
      {note && <p className="mt-1 text-[0.9375rem] text-muted">{note}</p>}
      {rows.length === 0 ? (
        <p className="mt-3 text-[0.9375rem] text-muted">Nothing counted yet.</p>
      ) : (
        <table className="mt-3 w-full border-collapse text-left text-[0.9375rem]">
          <tbody>
            {rows.slice(0, 12).map((r) => (
              <tr key={r.label} className="border-b border-rule-soft">
                <th scope="row" className="py-2 pr-4 font-normal [overflow-wrap:anywhere]">{name ? name(r.label) : r.label}</th>
                <td className="py-2 text-right font-mono tabular-nums">{number.format(r.n)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function StatsView() {
  const id = useId();
  const [key, setKey] = useState("");
  // The period the numbers on screen cover. It changes when new numbers arrive, not when a button is pressed.
  const [span, setSpan] = useState<(typeof SPANS)[number]>(30);
  const [stats, setStats] = useState<Stats | null>(null);
  const [state, setState] = useState<"idle" | "loading">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef(0);

  async function load(days: (typeof SPANS)[number]) {
    if (!USABLE_KEY.test(key)) {
      // Nothing is sent: the server would refuse it, and a key with other characters cannot be put in a request at all.
      setProblem(
        key
          ? "That key is not right. A key is 12 or more letters, digits or symbols, with no spaces."
          : "Enter the statistics key.",
      );
      return;
    }
    const request = (latest.current += 1);
    setState("loading");
    setProblem(null);
    try {
      const response = await fetch(`/api/stats?days=${days}`, {
        headers: { authorization: `Bearer ${key}` },
        cache: "no-store",
      });
      const body: unknown = await response.json().catch(() => null);
      // An answer that has been overtaken by a later request is dropped.
      if (request !== latest.current) return;
      if (response.ok && body && typeof body === "object" && "days" in body) {
        setStats(body as Stats);
        setSpan(days);
      } else if (response.status === 404) {
        setProblem("This copy of the site does not count visits.");
      } else {
        const message = body && typeof body === "object" && "message" in body ? String(body.message) : "";
        setProblem(message || "The numbers could not be read. Try again in a moment.");
        if (response.status === 401) setStats(null);
      }
    } catch {
      if (request !== latest.current) return;
      setProblem("The numbers could not be read. Check your connection and try again.");
    } finally {
      if (request === latest.current) setState("idle");
    }
  }

  const days = stats?.days ?? [];
  const sum = (rows: Stats["days"]) =>
    rows.reduce((total, d) => ({ visitors: total.visitors + d.visitors, views: total.views + d.views }), {
      visitors: 0,
      views: 0,
    });

  return (
    <div className="mt-8">
      <form
        className="flex max-w-xl flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void load(span);
        }}
      >
        <div className="min-w-[14rem] flex-1">
          <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-key`}>
            Statistics key
          </label>
          <input
            id={`${id}-key`}
            type="password"
            required
            autoComplete="current-password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            className={field}
          />
        </div>
        <button
          type="submit"
          disabled={state === "loading"}
          className="bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft disabled:opacity-50"
        >
          {state === "loading" ? "Reading" : stats ? "Refresh" : "Show the numbers"}
        </button>
      </form>
      {problem && (
        <p role="alert" className="mt-4 border-l-2 border-bare bg-bare-wash px-4 py-3 text-[0.9375rem]">
          {problem}
        </p>
      )}

      {stats && (
        <div className="mt-10" data-testid="stats">
          <div className={`grid gap-4 sm:grid-cols-2 ${days.length > 7 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
            <Tile title="Today" {...sum(days.slice(-1))} />
            <Tile title="Yesterday" {...sum(days.slice(-2, -1))} />
            <Tile title="Last 7 days" {...sum(days.slice(-7))} />
            {days.length > 7 && <Tile title={`Last ${days.length} days`} {...sum(days)} />}
          </div>

          <Checks stats={stats} />

          <div className="mt-10 flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="heading text-xl">Visitors by day</h2>
            <div role="group" aria-label="Period" className="flex border border-rule text-[0.9375rem]">
              {SPANS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={span === s}
                  disabled={state === "loading"}
                  onClick={() => void load(s)}
                  className={`px-3 py-1.5 disabled:opacity-60 ${span === s ? "bg-ink text-white" : "bg-sheet text-ink-soft hover:text-ink"}`}
                >
                  {s} days
                </button>
              ))}
            </div>
          </div>
          {stats.days.some((d) => d.visitors > 0) ? (
            <DayChart days={stats.days} />
          ) : (
            <p className="mt-4 text-[0.9375rem] text-muted">No visits counted in this period yet.</p>
          )}
          <details className="mt-4 text-[0.9375rem]">
            <summary className="cursor-pointer text-ink-soft">Show every day as a table</summary>
            <table className="mt-3 w-full max-w-xl border-collapse text-left">
              <thead>
                <tr className="border-b border-rule text-[0.875rem] text-muted">
                  <th scope="col" className="py-2 pr-4 font-semibold">Day</th>
                  <th scope="col" className="py-2 pr-4 text-right font-semibold">Visitors</th>
                  <th scope="col" className="py-2 pr-4 text-right font-semibold">Page views</th>
                  <th scope="col" className="py-2 pr-4 text-right font-semibold">Ran a check</th>
                  <th scope="col" className="py-2 text-right font-semibold">Checks</th>
                </tr>
              </thead>
              <tbody>
                {[...stats.days].reverse().map((d) => (
                  <tr key={d.day} className="border-b border-rule-soft">
                    <th scope="row" className="py-1.5 pr-4 font-normal">{shortDay(d.day)}</th>
                    <td className="py-1.5 pr-4 text-right font-mono tabular-nums">{number.format(d.visitors)}</td>
                    <td className="py-1.5 pr-4 text-right font-mono tabular-nums">{number.format(d.views)}</td>
                    <td className="py-1.5 pr-4 text-right font-mono tabular-nums">{number.format(d.checkers ?? 0)}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{number.format(d.checks ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <div className="mt-12 grid gap-x-12 gap-y-10 md:grid-cols-2">
            <Ranking title="Pages" note="Page views." rows={stats.pages} name={(l) => PAGE_NAMES[l] ?? l} />
            <Ranking
              title="Where visitors came from"
              note="The site each visitor arrived from, once a day. Apps and private browsers often give none."
              rows={stats.referrers}
            />
            <Ranking
              title="Tagged links"
              note="Arrivals through a link ending in ?via= and a tag."
              rows={stats.sources}
            />
            <Ranking title="Countries" note="Visitors, once a day." rows={stats.countries} name={countryName} />
            <Ranking title="Requests" note="Request forms delivered to your inbox." rows={stats.events} />
          </div>
        </div>
      )}
    </div>
  );
}
