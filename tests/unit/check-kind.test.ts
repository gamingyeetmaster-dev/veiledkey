import { describe, expect, it } from "vitest";
import { SAMPLE_INPUT } from "@/config/site";
import { parseBatch } from "@/engine/assess";
import { checkKind } from "@/lib/check-kind";

/** What the checker does with a box of text: the engine reads it, and the word is chosen from what it read. */
const kindOf = (text: string) => checkKind(parseBatch(text).targets);

const SAMPLE = SAMPLE_INPUT.split("\n");
const OTHER = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

describe("the one word a finished check is counted under", () => {
  it("is the sample for the built-in sample, whole or in part", () => {
    expect(kindOf(SAMPLE_INPUT)).toBe("sample");
    expect(kindOf(SAMPLE[1])).toBe("sample");
    expect(kindOf(`${SAMPLE[2]}\n${SAMPLE[4]}`)).toBe("sample");
  });

  it("is still the sample however the same addresses are written", () => {
    expect(kindOf(`  ${SAMPLE[1]} ,\n\n${SAMPLE[1]}  `)).toBe("sample");
    expect(kindOf(SAMPLE[2].toUpperCase())).toBe("sample");
    expect(kindOf(`"${SAMPLE[1]}", "${SAMPLE[4]}"`)).toBe("sample");
    expect(kindOf(`bitcoin:${SAMPLE[1]}`)).toBe("sample");
  });

  it("is own as soon as one address is not from the sample", () => {
    expect(kindOf(OTHER)).toBe("own");
    expect(kindOf(`${SAMPLE_INPUT}\n${OTHER}`)).toBe("own");
  });

  it("ignores text the engine did not check, and never calls nothing the sample", () => {
    expect(kindOf(`${SAMPLE[1]}\nnot-an-address`)).toBe("sample");
    expect(checkKind([])).toBe("own");
  });
});
