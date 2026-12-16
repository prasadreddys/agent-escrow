import { describe, expect, it } from "vitest";
import {
  countdownLabel,
  formatDate,
  formatDateTime,
  formatXlm,
  formatXlmWithUnit,
  milestonesTotal,
  parseXlmToStroops,
  shortAddress,
} from "./format";

describe("formatXlm", () => {
  it("formats whole XLM", () => {
    expect(formatXlm(10_000_000n)).toBe("1");
    expect(formatXlm(30_000_000n)).toBe("3");
    expect(formatXlm(0n)).toBe("0");
  });

  it("trims trailing fractional zeros", () => {
    expect(formatXlm(15_000_000n)).toBe("1.5");
    expect(formatXlm(12_340_000n)).toBe("1.234");
  });

  it("keeps full 7-decimal precision", () => {
    expect(formatXlm(1n)).toBe("0.0000001");
    expect(formatXlm(10_000_001n)).toBe("1.0000001");
  });

  it("handles negatives", () => {
    expect(formatXlm(-25_000_000n)).toBe("-2.5");
  });

  it("adds the unit", () => {
    expect(formatXlmWithUnit(20_000_000n)).toBe("2 XLM");
  });
});

describe("parseXlmToStroops", () => {
  it("parses valid amounts", () => {
    expect(parseXlmToStroops("1")).toBe(10_000_000n);
    expect(parseXlmToStroops("1.5")).toBe(15_000_000n);
    expect(parseXlmToStroops("0.0000001")).toBe(1n);
    expect(parseXlmToStroops(" 12.25 ")).toBe(122_500_000n);
  });

  it("rejects invalid amounts", () => {
    expect(parseXlmToStroops("0")).toBeNull();
    expect(parseXlmToStroops("-1")).toBeNull();
    expect(parseXlmToStroops("abc")).toBeNull();
    expect(parseXlmToStroops("1.12345678")).toBeNull();
    expect(parseXlmToStroops("")).toBeNull();
    expect(parseXlmToStroops(".")).toBeNull();
    expect(parseXlmToStroops("1,5")).toBeNull();
  });

  it("accepts shorthand decimal forms users actually type", () => {
    expect(parseXlmToStroops(".5")).toBe(5_000_000n);
    expect(parseXlmToStroops("1.")).toBe(10_000_000n);
    expect(parseXlmToStroops(".0000001")).toBe(1n);
  });
});

describe("shortAddress", () => {
  it("shortens long addresses", () => {
    expect(
      shortAddress("GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU"),
    ).toBe("GBM7…ILXU");
  });

  it("leaves short strings alone", () => {
    expect(shortAddress("GABC")).toBe("GABC");
  });
});

describe("formatDate", () => {
  it("formats unix seconds in UTC", () => {
    // 2026-12-14T16:13:53Z, the demo escrow creation time.
    expect(formatDate(1797264833n)).toBe("14 Dec 2026");
  });
});

describe("formatDateTime", () => {
  it("includes the local time so deadlines match what was picked", () => {
    const label = formatDateTime(1797264833n);
    expect(label).toContain("2026");
    // Local HH:MM (24h) must be present; the exact hour is timezone-local.
    expect(label).toMatch(/\d{1,2}:\d{2}/);
  });
});

describe("countdownLabel", () => {
  const now = 1_000_000n;

  it("labels future deadlines", () => {
    expect(countdownLabel(now + 3n * 86400n + 4n * 3600n, now)).toBe(
      "in 3d 4h",
    );
    expect(countdownLabel(now + 5n * 3600n + 12n * 60n, now)).toBe(
      "in 5h 12m",
    );
    expect(countdownLabel(now + 9n * 60n, now)).toBe("in 9m");
  });

  it("labels passed deadlines", () => {
    expect(countdownLabel(now - 2n * 86400n, now)).toBe("passed 2d 0h ago");
  });

  it("labels sub-minute spans without a misleading 0m", () => {
    expect(countdownLabel(now + 30n, now)).toBe("in under a minute");
    expect(countdownLabel(now, now)).toBe("in under a minute");
    expect(countdownLabel(now - 30n, now)).toBe("just passed");
    expect(countdownLabel(now - 90n, now)).toBe("passed 1m ago");
  });
});

describe("milestonesTotal", () => {
  it("sums stroops", () => {
    expect(milestonesTotal([10_000_000n, 20_000_000n])).toBe(30_000_000n);
    expect(milestonesTotal([])).toBe(0n);
  });
});
