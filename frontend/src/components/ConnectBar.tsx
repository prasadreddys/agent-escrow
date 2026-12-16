import { useEffect, useState } from "react";
import { shortAddress } from "../lib/format";
import {
  fetchNativeBalance,
  walletBalanceLabel,
  type WalletBalance,
} from "../stellar/balance";
import {
  connectWallet,
  detectWallet,
  type WalletState,
} from "../stellar/wallet";

export function ConnectBar({
  onWalletChange,
}: {
  onWalletChange: (address: string | null, onTestnet: boolean) => void;
}) {
  const [state, setState] = useState<WalletState>({ kind: "checking" });
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState<WalletBalance | undefined>(undefined);

  const connectedAddress = state.kind === "connected" ? state.address : null;
  const connectedOnTestnet =
    state.kind === "connected" ? state.onTestnet : false;

  // A connected testnet wallet shows its balance next to the address,
  // refreshed on connect and every 30 s (funding changes it).
  useEffect(() => {
    if (!connectedAddress || !connectedOnTestnet) {
      setBalance(undefined);
      return;
    }
    let cancelled = false;
    const read = () => {
      fetchNativeBalance(connectedAddress)
        .then((value) => {
          if (!cancelled) setBalance(value);
        })
        .catch(() => {
          if (!cancelled) setBalance("unavailable");
        });
    };
    read();
    const timer = window.setInterval(read, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [connectedAddress, connectedOnTestnet]);

  const balanceLabel = walletBalanceLabel(balance);

  useEffect(() => {
    let cancelled = false;
    const detect = () => {
      detectWallet().then((next) => {
        if (!cancelled) setState(next);
      });
    };
    detect();
    // Freighter account/network switches do not notify the page; a
    // light re-detect keeps role gating and the testnet flag honest.
    const timer = window.setInterval(detect, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    onWalletChange(
      state.kind === "connected" ? state.address : null,
      state.kind === "connected" ? state.onTestnet : false,
    );
  }, [state, onWalletChange]);

  async function handleConnect() {
    setBusy(true);
    try {
      setState(await connectWallet());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="connect-bar panel">
      <div className="connect-status">
        {state.kind === "checking" && (
          <span className="loading-note">
            <span className="spinner" aria-hidden="true" />
            Checking for Freighter…
          </span>
        )}
        {state.kind === "not-installed" && (
          <span>
            Freighter not detected. Reads work without a wallet; install{" "}
            <a
              href="https://www.freighter.app/"
              target="_blank"
              rel="noreferrer"
            >
              Freighter
            </a>{" "}
            to create and fund escrows.
          </span>
        )}
        {state.kind === "disconnected" && (
          <span>Wallet not connected. Browsing live testnet escrows.</span>
        )}
        {state.kind === "connected" && (
          <>
            <span
              className={`addr-pill${state.onTestnet ? "" : " off-testnet"}`}
              title={state.address}
            >
              {shortAddress(state.address)}
            </span>
            <span>
              Connected · {state.network}
              {state.onTestnet && balanceLabel && <> · {balanceLabel}</>}
              {!state.onTestnet && (
                <strong className="warn">
                  {" "}
                  — switch Freighter to Testnet to transact
                </strong>
              )}
            </span>
          </>
        )}
        {state.kind === "error" && (
          <span className="warn">{state.message}</span>
        )}
      </div>
      {(state.kind === "disconnected" || state.kind === "error") && (
        <button
          className="btn btn-primary"
          onClick={handleConnect}
          disabled={busy}
        >
          {busy ? "Connecting…" : "Connect Freighter"}
        </button>
      )}
      {state.kind === "connected" && state.onTestnet && (
        <span className="chip chip-ok">Testnet reads live</span>
      )}
      {state.kind === "connected" && !state.onTestnet && (
        <span className="chip chip-cancelled">Off testnet</span>
      )}
    </div>
  );
}
