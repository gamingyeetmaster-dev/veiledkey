"use client";

import { useEffect, useId, useRef, useState } from "react";
import { site } from "@/config/site";

type State = "idle" | "sending" | "sent" | "failed" | "unconfigured";

const field = "mt-1.5 block w-full border border-rule bg-sheet px-3 py-2.5 outline-none focus:border-ink";

export function InquiryForm({ canDeliver }: { canDeliver: boolean }) {
  const id = useId();
  const [state, setState] = useState<State>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  // Time on the page, from the browser's monotonic clock: a wrong system clock cannot affect it.
  const startedAt = useRef(0);
  useEffect(() => {
    startedAt.current = performance.now();
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const payload = Object.fromEntries(form.entries());
    setState("sending");
    setProblem(null);
    try {
      const res = await fetch("/api/inquiry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload, elapsedMs: Math.round(performance.now() - startedAt.current) }),
      });
      if (res.ok) {
        setState("sent");
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (res.status === 503 && body?.error === "not_configured") {
        setState("unconfigured");
        return;
      }
      setProblem(body?.message ?? "The request could not be sent. Try again in a moment.");
      setState("failed");
    } catch {
      setProblem("The request could not be sent. Check your connection and try again.");
      setState("failed");
    }
  }

  if (state === "sent") {
    return (
      <div role="status" className="border-l-4 border-veil bg-veil-wash p-5">
        <p className="font-semibold">Request sent.</p>
        <p className="mt-1 text-[0.9375rem]">
          You will get a reply at the email address you gave, with a secure way to share your address list. Do not send
          addresses by replying to an automated message.
        </p>
      </div>
    );
  }

  const mailto = site.contactEmail
    ? `mailto:${site.contactEmail}?subject=${encodeURIComponent("Business exposure assessment")}`
    : null;

  // With no delivery channel behind the form, showing it would only collect
  // details that go nowhere. Point to email, or say plainly that requests are closed.
  if (!canDeliver) {
    return mailto ? (
      <div className="grid gap-3">
        <p className="font-semibold">Request an assessment by email</p>
        <p className="text-[0.9375rem] text-ink-soft">
          Write to <a className="link font-semibold" href={mailto}>{site.contactEmail}</a> with your organisation and
          roughly how many addresses are involved. Do not include addresses, keys or xpubs; we will agree a channel for
          the address list first.
        </p>
      </div>
    ) : (
      <p role="status" className="border-l-4 border-amber bg-amber-wash px-4 py-3 text-[0.9375rem]">
        Assessment requests are not open yet. The free check on the home page is fully available.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-5" noValidate={false}>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-name`}>
          Your name
          <input id={`${id}-name`} name="name" required maxLength={120} autoComplete="name" className={field} />
        </label>
        <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-email`}>
          Work email
          <input id={`${id}-email`} name="email" type="email" required maxLength={200} autoComplete="email" className={field} />
        </label>
        <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-org`}>
          Organisation
          <input id={`${id}-org`} name="organisation" required maxLength={160} autoComplete="organization" className={field} />
        </label>
        <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-size`}>
          Roughly how many addresses
          <select id={`${id}-size`} name="addressCount" required defaultValue="" className={field}>
            <option value="" disabled>Choose a range</option>
            <option>Under 100</option>
            <option>100 to 500</option>
            <option>500 to 5,000</option>
            <option>More than 5,000</option>
            <option>Not sure yet</option>
          </select>
        </label>
      </div>
      <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-plan`}>
        What you are interested in
        <select id={`${id}-plan`} name="plan" required defaultValue="Portfolio report" className={field}>
          <option>Portfolio report</option>
          <option>Treasury assessment</option>
          <option>Something else</option>
        </select>
      </label>
      <label className="block text-[0.9375rem] font-semibold" htmlFor={`${id}-msg`}>
        Anything we should know
        <span className="block font-normal text-muted">
          Do not paste addresses, keys or xpubs here. We will agree a channel for the address list first.
        </span>
        <textarea id={`${id}-msg`} name="message" rows={4} maxLength={2000} className={field} />
      </label>
      {/* Honeypot: hidden from people, tempting to bots. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={state === "sending"} className="bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft disabled:opacity-50">
          {state === "sending" ? "Sending…" : "Request an assessment"}
        </button>
        <p className="text-[0.875rem] text-muted">Used only to reply to you. No newsletter.</p>
      </div>
      {state === "failed" && problem && (
        <p role="alert" className="border-l-4 border-bare bg-bare-wash px-4 py-3 text-[0.9375rem]">
          {problem}
          {mailto && (
            <>
              {" "}
              You can also write to <a className="link font-semibold" href={mailto}>{site.contactEmail}</a>.
            </>
          )}
        </p>
      )}
      {state === "unconfigured" && (
        <p role="alert" className="border-l-4 border-amber bg-amber-wash px-4 py-3 text-[0.9375rem]">
          The request form is not connected yet.{" "}
          {mailto ? (
            <>
              Email <a className="link font-semibold" href={mailto}>{site.contactEmail}</a> instead.
            </>
          ) : (
            "Nothing was sent."
          )}
        </p>
      )}
    </form>
  );
}
