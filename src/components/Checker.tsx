"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { assessTargets, deepenEvidence, parseBatch, TooManyTargetsError } from "@/engine/assess";
import { BLOCKSTREAM, EsploraClient, EsploraError, MEMPOOL_SPACE } from "@/engine/esplora";
import type { Assessment } from "@/engine/types";
import { SAMPLE_INPUT, site } from "@/config/site";
import { checkKind } from "@/lib/check-kind";
import { Results } from "./Results";
import { reportCheck } from "./VisitCounter";

type Phase = "idle" | "running" | "done";

const never = () => () => {};
/** False in the page as the server sent it, true once the page's script is running. */
const useStarted = () => useSyncExternalStore(never, () => true, () => false);

/**
 * The form and what comes out of it are two separate boxes, laid out by the
 * page: the home page puts the form beside the headline and the results
 * across the full width below. `formClassName` and `outputClassName` place
 * them in the page's grid.
 */
export function Checker({ formClassName = "", outputClassName = "" }: { formClassName?: string; outputClassName?: string }) {
  const inputId = useId();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secretWarning, setSecretWarning] = useState<string | null>(null);
  const [crossCheck, setCrossCheck] = useState(true);
  const [scanning, setScanning] = useState<number | null>(null);
  /** The text the results on screen were made from, so the status line can say they are current. */
  const [finishedFor, setFinishedFor] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const started = useStarted();

  // Leaving the page stops a check that is still running. Without this it would
  // carry on behind the next page and be counted as finished.
  useEffect(() => () => abortRef.current?.abort(), []);

  const preview = useMemo(() => parseBatch(text), [text]);
  const overLimit = preview.targets.length > site.freeLimit;
  /** True while the field holds something that may be a private key. Nothing is checked until it is gone. */
  const held = Boolean(preview.secret) || preview.rejected.some((r) => r.secret);
  /** How long the field's contents were before the latest change. */
  const lengthRef = useRef(0);

  /**
   * Secret material is wiped from the field the moment it is recognised.
   * `inputType` is the browser's own description of the change ("insertText",
   * "insertFromPaste", "deleteContentBackward"...) and `inserted` the text it
   * added; both are missing when a script or an autofill set the value.
   */
  const onChange = useCallback((value: string, inputType?: string, inserted?: string | null) => {
    const grewBy = value.length - lengthRef.current;
    const keep = (next: string) => {
      lengthRef.current = next.length;
      setText(next);
    };
    const b = parseBatch(value);
    if (b.secret?.code === "secret_seed_phrase") {
      keep("");
      setSecretWarning(
        "That looked like a seed phrase, so the field was cleared. Nothing was sent anywhere. Never type a seed phrase into any website, including this one.",
      );
      return;
    }
    const secret = b.secret ?? b.rejected.find((r) => r.secret);
    if (secret) {
      // A public key typed by hand passes through 63 to 65 hex characters on
      // its way to 66, and at that length it cannot be told from a private key.
      // Typing is therefore left alone, with a warning and the check switched
      // off, while a paste of that length is cleared like any other secret.
      // Typing adds one character at a time or deletes. A paste, a drop, an
      // autofill, or any insertion of more than one character is not typing.
      // Phone keyboards report the whole word being composed each time, so for
      // those the growth of the field is what shows one character was added.
      const oneCharacter =
        (inputType === "insertText" && (inserted?.length ?? 0) <= 1) ||
        (inputType === "insertCompositionText" && grewBy <= 1);
      const byKeyboard = oneCharacter || (inputType?.startsWith("delete") ?? false);
      const typed = secret.code === "ambiguous_hex" && byKeyboard;
      if (typed) {
        keep(value);
        setError(null);
        setSecretWarning(
          "A hex string of about 64 characters could be a private key, so it will not be checked, and nothing has been sent. If you are typing a public key, keep going: a public key has 66 or 130 hex characters. If this is a private key, delete it.",
        );
        return;
      }
      keep("");
      setSecretWarning(`${secret.message} The field was cleared.`);
      return;
    }
    setSecretWarning(null);
    setError(null);
    keep(value);
  }, []);

  const run = useCallback(
    async (value: string) => {
      const batch = parseBatch(value);
      if (batch.secret || batch.rejected.some((r) => r.secret)) return;
      if (batch.targets.length === 0) {
        setError(
          batch.rejected.length > 0
            ? `Nothing to check: ${batch.rejected[0].message}`
            : "Paste at least one Bitcoin address to check.",
        );
        return;
      }
      if (batch.targets.length > site.freeLimit) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      setAssessment(null);
      setPhase("running");
      setProgress({ done: 0, total: batch.targets.length });

      try {
        const result = await assessTargets(batch.targets, batch.rejected, {
          // One retry each: in the browser it is better to fail over to the second explorer than to wait.
          primary: new EsploraClient(MEMPOOL_SPACE, { signal: controller.signal, retries: 1 }),
          secondary: new EsploraClient(BLOCKSTREAM, { signal: controller.signal, retries: 1 }),
          crossCheck,
          evidencePages: batch.targets.length === 1 ? 3 : 1,
          concurrency: 3,
          maxTargets: site.freeLimit,
          onProgress: (done, total) => setProgress({ done, total }),
        });
        if (controller.signal.aborted) return;
        setAssessment(result);
        setPhase("done");
        setFinishedFor(value);
        // One word to the site's own counter: that a check finished. Never what was checked or found.
        // A check in which no address could be read from the explorers is not counted.
        if (result.findings.length > 0) reportCheck(checkKind(batch.targets));
        // No `behavior` here: the page's own CSS scrolls smoothly, and not at all for people who ask for less motion.
        requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ block: "start" }));
      } catch (e) {
        if (controller.signal.aborted || (e instanceof EsploraError && e.kind === "aborted")) {
          setPhase("idle");
          return;
        }
        setPhase("idle");
        setError(
          e instanceof TooManyTargetsError
            ? e.message
            : "The assessment could not be completed. Check your connection and try again.",
        );
      }
    },
    [crossCheck],
  );

  const locate = useCallback(
    async (index: number) => {
      if (!assessment) return;
      setScanning(index);
      try {
        const next = await deepenEvidence(assessment, index, new EsploraClient(MEMPOOL_SPACE), 12);
        setAssessment(next);
      } finally {
        setScanning(null);
      }
    },
    [assessment],
  );

  const stop = () => {
    abortRef.current?.abort();
    setPhase("idle");
  };

  const loadSample = () => {
    setSecretWarning(null);
    setError(null);
    lengthRef.current = SAMPLE_INPUT.length;
    setText(SAMPLE_INPUT);
    void run(SAMPLE_INPUT);
  };

  const counted = preview.targets.length;
  const rejected = preview.rejected.length;

  const hasOutput = Boolean(secretWarning || error || (assessment && phase === "done"));

  return (
    <div className="contents">
      <form
        id="check"
        onSubmit={(e) => {
          e.preventDefault();
          void run(text);
        }}
        aria-label="Check Bitcoin addresses"
        className={`scroll-mt-4 border border-ink bg-sheet ${formClassName}`}
      >
        <div className="flex items-center justify-between gap-4 px-4 pt-3.5 sm:px-5">
          <label htmlFor={inputId} className="text-[0.9375rem] font-semibold">
            Bitcoin addresses to check
          </label>
          <button
            type="button"
            onClick={loadSample}
            disabled={!started || phase === "running"}
            className="shrink-0 border border-ink px-3 py-1.5 text-[0.9375rem] font-semibold hover:bg-paper disabled:opacity-50"
          >
            Try a sample
          </button>
        </div>
        <p id={`${inputId}-help`} className="px-4 pt-1.5 text-[0.875rem] text-muted sm:px-5">
          Paste up to {site.freeLimit}, one per line. They go from your browser to public block explorers, never to us.
        </p>
        <noscript>
          <p className="px-4 pt-1.5 text-[0.875rem] text-bare sm:px-5">
            The check runs in your browser and needs JavaScript, which is switched off here.
          </p>
        </noscript>
        <textarea
          id={inputId}
          aria-describedby={`${inputId}-help ${inputId}-status`}
          value={text}
          onChange={(e) => {
            const native = e.nativeEvent as InputEvent;
            onChange(e.target.value, native.inputType, native.data);
          }}
          rows={3}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          placeholder={"bc1q…\n1…\n3…"}
          className="hex mt-3 block w-full resize-y border-y border-rule bg-paper/50 px-4 py-3 text-[0.9375rem] leading-relaxed outline-none placeholder:text-muted/70 focus:bg-sheet sm:min-h-[8.5rem] sm:px-5"
        />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 sm:px-5">
          {phase === "running" ? (
            // Distinct keys: if React reused one element for both buttons, a click on
            // Stop would turn it into the submit button mid-click and restart the run.
            <button
              key="stop"
              type="button"
              onClick={stop}
              className="border border-ink px-5 py-2.5 font-semibold hover:bg-paper"
            >
              Stop
            </button>
          ) : (
            <button
              key="submit"
              type="submit"
              disabled={overLimit || counted === 0 || held}
              className="bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft disabled:cursor-not-allowed disabled:opacity-45"
            >
              {counted > 1 ? `Check ${counted} addresses` : "Check exposure"}
            </button>
          )}
          <label className="flex items-center gap-2 text-[0.875rem] text-muted">
            <input
              type="checkbox"
              checked={crossCheck}
              onChange={(e) => setCrossCheck(e.target.checked)}
              className="h-4 w-4 accent-ink"
            />
            Cross-check with a second block explorer
          </label>
        </div>
        <div id={`${inputId}-status`} aria-live="polite" className="border-t border-rule-soft px-4 py-2.5 text-[0.875rem] text-muted sm:px-5">
          {phase === "running" ? (
            <span className="text-ink">
              Reading public chain data: {progress.done} of {progress.total} done
            </span>
          ) : overLimit ? (
            <span className="text-bare">
              {counted} addresses pasted. The free check covers {site.freeLimit} at a time.{" "}
              <Link href="/business" className="link">
                Larger portfolios are handled as a business assessment
              </Link>
              .
            </span>
          ) : phase === "done" && assessment && finishedFor === text ? (
            <span className="text-ink">Check finished. The results are below.</span>
          ) : counted === 0 && rejected > 0 && !held ? (
            <span className="text-bare">Not recognised: {preview.rejected[0].message}</span>
          ) : counted > 0 ? (
            <span>
              {counted} recognised{rejected > 0 ? `, ${rejected} not recognised` : ""}
              {preview.duplicates > 0 ? `, ${preview.duplicates} duplicate${preview.duplicates > 1 ? "s" : ""} ignored` : ""}.
            </span>
          ) : (
            <span>
              Never paste a private key or seed phrase. <Link href="/privacy" className="link">What this site sees</Link>
            </span>
          )}
        </div>
      </form>

      {/* Left out of the page until there is something in it, so it takes no room in the page's grid. */}
      <div className={hasOutput ? `grid min-w-0 gap-4 ${outputClassName}` : "hidden"}>
        {secretWarning && (
          <p role="alert" className="border-l-4 border-bare bg-bare-wash px-4 py-3 text-[0.9375rem]">
            {secretWarning}
          </p>
        )}
        {error && (
          <p role="alert" className="border-l-4 border-bare bg-bare-wash px-4 py-3 text-[0.9375rem]">
            {error}
          </p>
        )}
        <div ref={resultsRef} className="min-w-0 scroll-mt-6">
          {assessment && phase === "done" && (
            <Results assessment={assessment} onLocate={locate} scanning={scanning} />
          )}
        </div>
      </div>
    </div>
  );
}
