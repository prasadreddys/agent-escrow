import { useEffect, useState } from "react";

/**
 * Current unix time in seconds, refreshed on an interval so countdowns
 * and deadline-gated actions (refund) update while the page stays open.
 */
export function useNowSeconds(intervalMs = 30_000): bigint {
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(BigInt(Math.floor(Date.now() / 1000)));
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
