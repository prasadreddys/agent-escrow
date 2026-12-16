import { useEffect, useState } from "react";
import { FRIENDBOT_URL } from "../config";
import {
  allDeadlinesPassed,
  availableActions,
  canRefund,
  refundOpensAfter,
  refundableAmount,
  roleOf,
  type AvailableAction,
} from "../lib/actions";
import {
  countdownLabel,
  formatDateTime,
  formatXlmWithUnit,
} from "../lib/format";
import { useNowSeconds } from "../lib/useNowSeconds";
import { EscrowStatus, type Escrow } from "../lib/types";
import { fetchNativeBalance } from "../stellar/balance";
import { InvokeError, type InvokePhase } from "../stellar/invoke";
import {
  approveMilestone,
  cancelEscrow,
  fundEscrow,
  refundEscrow,
  releaseMilestone,
} from "../stellar/write";
import { TxFeedback, type TxState } from "./TxFeedback";

// Button text comes from lib/actions (availableActions), so the worker
// sees "Claim payment for milestone N" and the client sees "Release
// milestone N" for the same contract call.

export function ActionPanel({
  escrow,
  remaining,
  address,
  onTestnet,
  onChanged,
}: {
  escrow: Escrow;
  remaining: bigint | null;
  address: string | null;
  onTestnet: boolean;
  /** Re-read escrow state after a confirmed transaction. */
  onChanged: () => void;
}) {
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  // Balance is keyed by the address it was read for, so an account
  // switch shows "loading" by derivation instead of a stale figure.
  const [balanceRead, setBalanceRead] = useState<{
    address: string;
    value: bigint | null | "unreachable";
  } | null>(null);
  const balance: bigint | null | "loading" | "unreachable" =
    balanceRead !== null && balanceRead.address === address
      ? balanceRead.value
      : "loading";
  const nowSeconds = useNowSeconds();
  const role = roleOf(escrow, address);
  const actions = availableActions(escrow, address, nowSeconds);
  const busy = tx.kind === "pending";

  useEffect(() => {
    let cancelled = false;
    if (address && escrow.status === EscrowStatus.Created) {
      fetchNativeBalance(address)
        .then((value) => {
          if (!cancelled) setBalanceRead({ address, value });
        })
        .catch(() => {
          if (!cancelled)
            setBalanceRead({ address, value: "unreachable" });
        });
    }
    return () => {
      cancelled = true;
    };
  }, [address, escrow.status]);

  async function run(action: AvailableAction) {
    if (!address || busy) return;
    const label = action.label;
    const ctx = {
      caller: address,
      onPhase: (phase: InvokePhase) =>
        setTx({ kind: "pending", phase, label }),
    };
    try {
      const result =
        action.kind === "fund"
          ? await fundEscrow(ctx, escrow.id)
          : action.kind === "cancel"
            ? await cancelEscrow(ctx, escrow.id)
            : action.kind === "approve"
              ? await approveMilestone(
                  ctx,
                  escrow.id,
                  action.milestoneIndex ?? 0,
                )
              : action.kind === "release"
                ? await releaseMilestone(
                    ctx,
                    escrow.id,
                    action.milestoneIndex ?? 0,
                  )
                : await refundEscrow(ctx, escrow.id);
      setTx({ kind: "success", hash: result.hash, label });
      onChanged();
    } catch (error) {
      setTx({
        kind: "error",
        message:
          error instanceof InvokeError || error instanceof Error
            ? error.message
            : "The transaction failed. Re-read the escrow state and retry.",
      });
    }
  }

  if (!address) {
    return (
      <div className="action-panel">
        <p className="muted">
          Connect Freighter on testnet to act on this escrow. Reads stay
          free without a wallet.
        </p>
      </div>
    );
  }

  if (!onTestnet) {
    return (
      <div className="action-panel">
        <p className="error-box">
          Freighter is not on Testnet. Switch networks to transact; this
          app never signs mainnet transactions.
        </p>
      </div>
    );
  }

  const refundable = refundableAmount(escrow);
  const opensAfter = refundOpensAfter(escrow);
  const refundPending =
    role === "client" &&
    escrow.status === EscrowStatus.Funded &&
    refundable > 0n &&
    !canRefund(escrow, nowSeconds);

  return (
    <div className="action-panel">
      {role === "third-party" && (
        <p className="muted">
          You are neither the client nor the worker on this escrow, so no
          actions are available to your wallet.
        </p>
      )}

      {escrow.status === EscrowStatus.Created && role === "client" && (
        <div className="fund-box">
          {allDeadlinesPassed(escrow, nowSeconds) && (
            <p>
              <strong>Every deadline on this escrow has passed.</strong>{" "}
              Funding now locks the money only for the refund path to
              return it. Cancelling (free, below) and creating a fresh
              escrow is the cleaner route.
            </p>
          )}
          <p>
            Funding locks{" "}
            <strong>{formatXlmWithUnit(escrow.totalAmount)}</strong> in the
            contract. Your wallet balance:{" "}
            {balance === "loading"
              ? "reading…"
              : balance === "unreachable"
                ? "could not be read right now"
                : balance === null
                  ? "account not found on testnet"
                  : formatXlmWithUnit(balance)}
            {typeof balance === "bigint" &&
              balance < escrow.totalAmount && (
                <>
                  {" "}
                  — that is below the escrow total.{" "}
                  <a href={FRIENDBOT_URL} target="_blank" rel="noreferrer">
                    Friendbot
                  </a>{" "}
                  tops up testnet accounts free.
                </>
              )}
          </p>
          {typeof balance === "bigint" && (
            <>
              <div
                className="coverage"
                role="img"
                aria-label={`Wallet covers ${formatXlmWithUnit(balance)} of the ${formatXlmWithUnit(escrow.totalAmount)} needed`}
              >
                <div
                  className={`coverage-fill${balance < escrow.totalAmount ? " short" : ""}`}
                  style={{
                    width: `${Math.min(
                      100,
                      escrow.totalAmount === 0n
                        ? 100
                        : Number((balance * 100n) / escrow.totalAmount),
                    )}%`,
                  }}
                />
              </div>
              <div className="coverage-labels">
                <span>Balance {formatXlmWithUnit(balance)}</span>
                <span>Locks {formatXlmWithUnit(escrow.totalAmount)}</span>
              </div>
            </>
          )}
        </div>
      )}

      {refundPending && opensAfter !== null && (
        <p className="muted">
          Refund of {formatXlmWithUnit(refundable)} opens after{" "}
          {formatDateTime(opensAfter)} (
          {countdownLabel(opensAfter, nowSeconds)}), once every
          unreleased deadline has passed. Delivered milestones stay paid.
        </p>
      )}

      {actions.length > 0 && (
        <div className="action-buttons">
          {actions.map((action) => (
            <button
              key={`${action.kind}-${action.milestoneIndex ?? "all"}`}
              className={
                action.kind === "cancel"
                  ? "btn btn-danger-ghost"
                  : "btn btn-primary"
              }
              disabled={busy}
              onClick={() => run(action)}
            >
              {action.kind === "refund"
                ? `${action.label} (${formatXlmWithUnit(remaining ?? refundable)})`
                : action.label}
            </button>
          ))}
        </div>
      )}

      {role === "client" &&
        escrow.status === EscrowStatus.Funded &&
        actions.some((a) => a.kind === "approve") && (
          <p className="muted small">
            Approval alone does not pay. Once you approve, the worker can
            claim the payment directly.
          </p>
        )}

      <TxFeedback state={tx} />
    </div>
  );
}
