import { SAMPLE_INPUT } from "@/config/site";
import { parseBatch } from "@/engine/assess";
import type { ParsedTarget } from "@/engine/types";

/** The locking scripts of the built-in sample, as the engine itself reads them. */
const SAMPLE_SCRIPTS = new Set(parseBatch(SAMPLE_INPUT).targets.map((t) => t.scriptPubKey));

/**
 * The one word the counter is told about a finished check: "sample" when every
 * script checked belongs to the built-in sample, "own" otherwise. It is decided
 * from what the engine checked, so a sample address written in capitals, in
 * quotes or with a "bitcoin:" prefix is still the sample.
 */
export function checkKind(targets: readonly Pick<ParsedTarget, "scriptPubKey">[]): "own" | "sample" {
  return targets.length > 0 && targets.every((t) => SAMPLE_SCRIPTS.has(t.scriptPubKey)) ? "sample" : "own";
}
