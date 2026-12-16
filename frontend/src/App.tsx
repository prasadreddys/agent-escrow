import { useCallback, useEffect, useState } from "react";
import { CONTRACT_ID, DEMO_ESCROW_ID, EXPLORER_BASE } from "./config";
import { ConnectBar } from "./components/ConnectBar";
import { CreateForm } from "./components/CreateForm";
import { EscrowDetail, EscrowSummary } from "./components/EscrowViews";
import { VaultMark } from "./components/VaultMark";
import {
  ContractReadError,
  fetchEscrow,
  fetchEscrowList,
  fetchRemainingAmount,
} from "./stellar/escrow";
import { EscrowStatus, type Escrow } from "./lib/types";
import { formatXlm } from "./lib/format";
import "./App.css";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; escrows: Escrow[]; totalCount: number };

function initialEscrowId(): number {
  const param = new URLSearchParams(window.location.search).get("escrow");
  const parsed = param ? Number(param) : NaN;
  // Safe-integer guard: ids beyond float precision (or u64 range)
  // fall back to the demo escrow like any other invalid deep link.
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : DEMO_ESCROW_ID;
}

function HeroStats({
  escrows,
  totalCount,
}: {
  escrows: Escrow[] | null;
  totalCount: number | null;
}) {
  const inVault =
    escrows?.reduce(
      (sum, e) =>
        e.status === EscrowStatus.Funded
          ? sum + (e.totalAmount - e.releasedAmount - e.refundedAmount)
          : sum,
      0n,
    ) ?? null;
  const paidOut =
    escrows?.reduce((sum, e) => sum + e.releasedAmount, 0n) ?? null;
  const refunded =
    escrows?.reduce((sum, e) => sum + e.refundedAmount, 0n) ?? null;

  const capped =
    escrows !== null && totalCount !== null && totalCount > escrows.length;
  const cells: Array<{ value: string; unit?: string; label: string }> = [
    {
      value: totalCount === null ? "—" : String(totalCount),
      label: "Escrows on testnet",
    },
    {
      value: inVault === null ? "—" : formatXlm(inVault),
      unit: "XLM",
      label: "In the vault now",
    },
    {
      value: paidOut === null ? "—" : formatXlm(paidOut),
      unit: "XLM",
      label: "Paid to workers",
    },
    {
      value: refunded === null ? "—" : formatXlm(refunded),
      unit: "XLM",
      label: "Refunded on deadline",
    },
  ];

  return (
    <>
      <div className="hero-stats" aria-label="Live vault totals">
        {cells.map((cell) => (
          <div className="hero-stat" key={cell.label}>
            <div className="hs-value">
              {cell.value}
              {cell.unit && <span className="hs-unit">{cell.unit}</span>}
            </div>
            <div className="hs-label">{cell.label}</div>
          </div>
        ))}
      </div>
      {capped && (
        <p className="muted small" style={{ marginTop: -12, marginBottom: 18 }}>
          Money totals cover the latest {escrows.length} escrows.
        </p>
      )}
    </>
  );
}

export default function App() {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [selectedId, setSelectedId] = useState<number>(initialEscrowId);
  const [detail, setDetail] = useState<Escrow | null>(null);
  const [remaining, setRemaining] = useState<bigint | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [onTestnet, setOnTestnet] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const onWalletChange = useCallback(
    (next: string | null, testnet: boolean) => {
      setAddress(next);
      setOnTestnet(testnet);
    },
    [],
  );

  const refresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchEscrowList()
      .then(({ escrows, totalCount }) => {
        if (!cancelled) setLoad({ kind: "ready", escrows, totalCount });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoad({
          kind: "error",
          message:
            error instanceof ContractReadError
              ? error.message
              : "Could not reach Stellar testnet. Check your connection and reload.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchEscrow(selectedId), fetchRemainingAmount(selectedId)])
      .then(([escrow, remainingAmount]) => {
        if (cancelled) return;
        setDetail(escrow);
        setRemaining(remainingAmount);
        setDetailError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setDetailError(
          error instanceof ContractReadError
            ? error.message
            : "Could not load this escrow from testnet.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, refreshTick]);

  function selectEscrow(id: number) {
    // Switching escrows must never leave the previous escrow's detail
    // (and its action buttons) on screen under the new selection.
    setDetail(null);
    setRemaining(null);
    setDetailError(null);
    setSelectedId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("escrow", String(id));
    window.history.replaceState(null, "", url);
  }

  function handleCreated(id: number) {
    selectEscrow(id);
    refresh();
  }

  return (
    <div className="page">
      <header>
        <div className="topbar rise rise-1">
          <a className="wordmark" href="/" aria-label="AgentEscrow home">
            <VaultMark />
            <span>
              <span className="wordmark-text">
                AGENT<em>ESCROW</em>
              </span>
              <span className="wordmark-sub">Milestone vault · Stellar</span>
            </span>
          </a>
          <span className="net-badge">Stellar testnet</span>
        </div>

        <div className="hero">
          <h1 className="rise rise-2">
            Pay by milestone. <span className="glow-word">Refund</span> by
            deadline.
          </h1>
          <p className="hero-sub rise rise-3">
            Funds lock in a Soroban contract, release per approved
            milestone, and return automatically when deadlines pass
            undelivered. The worker can claim approved pay directly, so
            payout never waits on a busy client.
          </p>
          <div className="rise rise-3">
            <HeroStats
              escrows={load.kind === "ready" ? load.escrows : null}
              totalCount={load.kind === "ready" ? load.totalCount : null}
            />
          </div>
          <div className="rise rise-4">
            <ConnectBar onWalletChange={onWalletChange} />
          </div>
        </div>
      </header>

      <main className="layout">
        <section className="list-zone" aria-label="Escrows on testnet">
          <div className="section-head">
            <h2>Live escrows</h2>
            <span className="count">
              {load.kind === "ready"
                ? load.totalCount > load.escrows.length
                  ? `latest ${load.escrows.length} of ${load.totalCount} on chain`
                  : `${load.totalCount} on chain`
                : "reading chain"}
            </span>
          </div>
          {load.kind === "loading" && (
            <div aria-label="Loading escrows">
              <div className="skeleton skeleton-card" />
              <div className="skeleton skeleton-card" />
              <p className="loading-note">
                <span className="spinner" aria-hidden="true" />
                Reading escrows from Stellar testnet…
              </p>
            </div>
          )}
          {load.kind === "error" && (
            <div className="error-box" role="alert">
              <p style={{ margin: "0 0 10px" }}>{load.message}</p>
              <button type="button" className="btn btn-small" onClick={refresh}>
                Retry
              </button>
            </div>
          )}
          {load.kind === "ready" && load.escrows.length === 0 && (
            <div className="empty-box">
              <VaultMark className="empty-mark" />
              <p>
                <strong>The vault is empty.</strong>
              </p>
              <p className="muted">
                No escrows exist on this contract yet. Connect Freighter
                on testnet and create the first one.
              </p>
            </div>
          )}
          {load.kind === "ready" &&
            load.escrows.map((escrow) => (
              <EscrowSummary
                key={escrow.id}
                escrow={escrow}
                selected={escrow.id === selectedId}
                onSelect={selectEscrow}
              />
            ))}
          <p className="muted small contract-note">
            Contract{" "}
            <a
              className="mono"
              href={`${EXPLORER_BASE}/contract/${CONTRACT_ID}`}
              target="_blank"
              rel="noreferrer"
            >
              {CONTRACT_ID.slice(0, 6)}…{CONTRACT_ID.slice(-4)}
            </a>{" "}
            · reads are free simulations, no wallet needed.
          </p>
        </section>

        <section className="detail-zone" aria-label="Escrow detail">
          {detailError && (
            <p className="error-box" role="alert">
              {detailError}
            </p>
          )}
          {!detailError && !detail && (
            <div className="panel detail" aria-label="Loading escrow">
              <div className="skeleton skeleton-line" style={{ width: "38%" }} />
              <div className="skeleton skeleton-line" style={{ width: "62%", height: 34 }} />
              <div className="skeleton skeleton-line" style={{ width: "100%", height: 64, marginTop: 18 }} />
              <p className="loading-note">
                <span className="spinner" aria-hidden="true" />
                Loading escrow #{selectedId}…
              </p>
            </div>
          )}
          {detail && (
            <EscrowDetail
              key={detail.id}
              escrow={detail}
              remaining={remaining}
              connectedAddress={address}
              onTestnet={onTestnet}
              onChanged={refresh}
            />
          )}

          <CreateForm
            address={address}
            onTestnet={onTestnet}
            onCreated={handleCreated}
            onRefresh={refresh}
          />
        </section>
      </main>

      <footer className="footer">
        <p>
          Testnet only: no real funds move here. Built for Stellar Hacks:
          Full Orbit. Contract and frontend are MIT open source.
        </p>
        <p className="mono">SOROBAN · FREIGHTER · NATIVE XLM</p>
      </footer>
    </div>
  );
}
