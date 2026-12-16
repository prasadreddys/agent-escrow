// Pure formatting helpers. All money math stays in bigint stroops;
// these functions only turn values into display strings.

export const STROOPS_PER_XLM = 10_000_000n;

/** Format stroops as XLM with up to 7 decimals, trailing zeros trimmed. */
export function formatXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = abs % STROOPS_PER_XLM;
  const fracStr = frac.toString().padStart(7, "0").replace(/0+$/, "");
  const body = fracStr ? `${whole}.${fracStr}` : `${whole}`;
  return negative ? `-${body}` : body;
}

export function formatXlmWithUnit(stroops: bigint): string {
  return `${formatXlm(stroops)} XLM`;
}

/** Parse a user-typed XLM amount into stroops. Returns null when invalid. */
export function parseXlmToStroops(input: string): bigint | null {
  const trimmed = input.trim();
  // Accept the shorthand forms people actually type: "1", "1.5", "1.", ".5".
  const match = trimmed.match(/^(?:(\d+)(?:\.(\d{0,7}))?|\.(\d{1,7}))$/);
  if (!match) return null;
  const whole = match[1] ?? "0";
  const frac = match[2] ?? match[3] ?? "";
  const stroops =
    BigInt(whole) * STROOPS_PER_XLM +
    BigInt(frac.padEnd(7, "0") || "0");
  return stroops > 0n ? stroops : null;
}

/** Shorten a Stellar address for display: GABC…WXYZ. */
export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Human date for a unix-seconds timestamp, e.g. "16 Dec 2026". */
export function formatDate(unixSeconds: bigint): string {
  const date = new Date(Number(unixSeconds) * 1000);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Local date + time for a deadline, e.g. "20 Dec 2026, 18:00". Deadlines
 * are picked in local time (datetime-local), so they are shown back in
 * local time; a UTC rendering can shift the calendar day.
 */
export function formatDateTime(unixSeconds: bigint): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const day = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${day}, ${time}`;
}

/**
 * Countdown label for a deadline: "in 3d 4h", "in 5h 12m", "in 9m",
 * or "passed 2d ago". `nowSeconds` is injectable for tests.
 */
export function countdownLabel(
  deadlineSeconds: bigint,
  nowSeconds: bigint,
): string {
  const diff = Number(deadlineSeconds - nowSeconds);
  if (diff >= 0 && diff < 60) return "in under a minute";
  if (diff < 0 && diff > -60) return "just passed";
  const abs = Math.abs(diff);
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  let span: string;
  if (days > 0) span = `${days}d ${hours}h`;
  else if (hours > 0) span = `${hours}h ${minutes}m`;
  else span = `${minutes}m`;
  return diff >= 0 ? `in ${span}` : `passed ${span} ago`;
}

/** Sum of milestone amounts, in stroops. */
export function milestonesTotal(amounts: bigint[]): bigint {
  return amounts.reduce((sum, a) => sum + a, 0n);
}
