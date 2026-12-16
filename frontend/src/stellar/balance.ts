// Native XLM balance reads from Horizon testnet, shown before funding
// so the client sees the total against what the wallet actually holds,
// and next to the connected address so the wallet state is visible at
// a glance.
import { formatXlmWithUnit } from "../lib/format";

const HORIZON_URL = "https://horizon-testnet.stellar.org";

/** Balance as the connect bar tracks it: stroops, missing, or unreadable. */
export type WalletBalance = bigint | null | "unavailable";

/**
 * Label for the connected wallet's balance. `undefined` means the
 * read is still in flight and renders nothing; `null` means the
 * account does not exist on testnet yet.
 */
export function walletBalanceLabel(
  balance: WalletBalance | undefined,
): string | null {
  if (balance === undefined) return null;
  if (balance === null) return "not funded yet";
  if (balance === "unavailable") return "balance unavailable";
  return formatXlmWithUnit(balance);
}

/** Parse a Horizon balance string ("123.4567890") into stroops. */
export function parseHorizonBalance(balance: string): bigint | null {
  const match = balance.trim().match(/^(\d+)(?:\.(\d{1,7}))?$/);
  if (!match) return null;
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? "").padEnd(7, "0") || "0");
  return whole * 10_000_000n + frac;
}

/**
 * Native balance in stroops, or null when the account does not exist
 * on testnet yet (never funded). Throws when Horizon cannot be
 * reached, so the UI never reports an outage as a missing account.
 */
export async function fetchNativeBalance(
  address: string,
): Promise<bigint | null> {
  const response = await fetch(`${HORIZON_URL}/accounts/${address}`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Horizon balance read failed (${response.status})`);
  }
  const data = (await response.json()) as {
    balances?: { asset_type?: string; balance?: string }[];
  };
  const native = data.balances?.find((b) => b.asset_type === "native");
  return native?.balance ? parseHorizonBalance(native.balance) : null;
}
