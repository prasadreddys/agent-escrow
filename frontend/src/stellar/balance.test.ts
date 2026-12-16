// E2E case 2: a connected testnet wallet shows its balance next to
// the address. The label distinguishes loading, a real balance, an
// unfunded account, and a Horizon outage.
import { describe, expect, it } from "vitest";
import { walletBalanceLabel } from "./balance";

describe("walletBalanceLabel", () => {
  it("renders nothing while the balance is still loading", () => {
    expect(walletBalanceLabel(undefined)).toBeNull();
  });

  it("shows the balance with its unit", () => {
    expect(walletBalanceLabel(99_841_000_000n)).toBe("9984.1 XLM");
    expect(walletBalanceLabel(30_000_000n)).toBe("3 XLM");
    expect(walletBalanceLabel(0n)).toBe("0 XLM");
  });

  it("says not funded yet for an account missing on testnet", () => {
    expect(walletBalanceLabel(null)).toBe("not funded yet");
  });

  it("says balance unavailable when Horizon cannot be read", () => {
    expect(walletBalanceLabel("unavailable")).toBe("balance unavailable");
  });
});
