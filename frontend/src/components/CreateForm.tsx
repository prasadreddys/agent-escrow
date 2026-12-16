import { useMemo, useState } from "react";
import { FRIENDBOT_URL } from "../config";
import {
  MAX_MILESTONES,
  deadlineToUnixSeconds,
  validateCreateForm,
  type CreateFormDraft,
  type MilestoneDraft,
} from "../lib/actions";
import { formatXlm, formatXlmWithUnit, parseXlmToStroops } from "../lib/format";
import { useNowSeconds } from "../lib/useNowSeconds";
import { InvokeError, type InvokePhase } from "../stellar/invoke";
import { createEscrow } from "../stellar/write";
import { TxFeedback, type TxState } from "./TxFeedback";

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultDeadline(daysFromNow: number): string {
  return toLocalInputValue(new Date(Date.now() + daysFromNow * 86_400_000));
}

function defaultDraft(): CreateFormDraft {
  return {
    worker: "",
    milestones: [
      { amountXlm: "1", deadlineLocal: defaultDeadline(2) },
      { amountXlm: "2", deadlineLocal: defaultDeadline(5) },
    ],
  };
}

export function CreateForm({
  address,
  onTestnet,
  onCreated,
  onRefresh,
}: {
  address: string | null;
  onTestnet: boolean;
  /** Called with the new escrow id after confirmation. */
  onCreated: (escrowId: number) => void;
  /** Re-read chain state when a create confirms without a readable id. */
  onRefresh: () => void;
}) {
  const [draft, setDraft] = useState<CreateFormDraft>(defaultDraft);
  const [submitted, setSubmitted] = useState(false);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const busy = tx.kind === "pending";

  const nowSeconds = useNowSeconds();
  const result = useMemo(
    () => validateCreateForm(draft, address, nowSeconds),
    [draft, address, nowSeconds],
  );
  const showErrors = submitted;
  const total = draft.milestones.reduce((sum, row) => {
    const parsed = parseXlmToStroops(row.amountXlm);
    return parsed === null ? sum : sum + parsed;
  }, 0n);

  function updateMilestone(index: number, patch: Partial<MilestoneDraft>) {
    setDraft((prev) => ({
      ...prev,
      milestones: prev.milestones.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    }));
  }

  function addMilestone() {
    setDraft((prev) => {
      // Default the new deadline after the last one on the form, so
      // adding a row never starts out-of-order against edited rows.
      const last = prev.milestones[prev.milestones.length - 1];
      const lastSeconds = last ? deadlineToUnixSeconds(last.deadlineLocal) : null;
      const deadlineLocal =
        lastSeconds !== null
          ? toLocalInputValue(
              new Date(Number(lastSeconds) * 1000 + 3 * 86_400_000),
            )
          : defaultDeadline(2 + prev.milestones.length * 3);
      return {
        ...prev,
        milestones: [...prev.milestones, { amountXlm: "1", deadlineLocal }],
      };
    });
  }

  function removeMilestone(index: number) {
    setDraft((prev) => ({
      ...prev,
      milestones: prev.milestones.filter((_, i) => i !== index),
    }));
  }

  async function handleSubmit() {
    setSubmitted(true);
    // Revalidate against the current clock: the rendered result can be
    // minutes old, and a deadline may have slipped into the past.
    const fresh = validateCreateForm(
      draft,
      address,
      BigInt(Math.floor(Date.now() / 1000)),
    );
    if (!address || !fresh.parsed) return;
    try {
      const created = await createEscrow(
        {
          caller: address,
          onPhase: (phase: InvokePhase) =>
            setTx({ kind: "pending", phase, label: "Create escrow" }),
        },
        fresh.parsed.worker,
        fresh.parsed.milestones,
      );
      setTx({ kind: "success", hash: created.hash, label: "Create escrow" });
      // Reset the form so a second click cannot duplicate the escrow.
      setDraft(defaultDraft());
      setSubmitted(false);
      const newId = Number(created.returnValue);
      if (Number.isInteger(newId) && newId >= 1) {
        onCreated(newId);
      } else {
        onRefresh();
      }
    } catch (error) {
      setTx({
        kind: "error",
        message:
          error instanceof InvokeError || error instanceof Error
            ? error.message
            : "Creating the escrow failed. Check the form and retry.",
      });
    }
  }

  return (
    <div className="create-zone panel">
      <h2>Open a new vault</h2>
      <p className="muted" style={{ margin: 0 }}>
        You are the client. Funds lock in native XLM on Stellar testnet
        and release per approved milestone. Need testnet XLM?{" "}
        <a href={FRIENDBOT_URL} target="_blank" rel="noreferrer">
          Friendbot
        </a>{" "}
        funds a testnet account for free.
      </p>

      {!address && (
        <p className="muted" style={{ marginTop: 14 }}>
          Connect Freighter on testnet above to create an escrow.
        </p>
      )}
      {address && !onTestnet && (
        <p className="error-box" style={{ marginTop: 14 }}>
          Freighter is not on Testnet. Switch networks to create an
          escrow; this app never signs mainnet transactions.
        </p>
      )}

      <div className="step">
        <span className="step-badge" aria-hidden="true">
          1
        </span>
        <p className="step-title">Name the worker</p>
        <p className="step-hint">
          The agent or freelancer being paid. They can claim each approved
          milestone directly, without waiting for you.
        </p>
        <label className="field">
          <span>Worker address</span>
          <input
            type="text"
            className={`mono-input${showErrors && result.errors.worker ? " invalid" : ""}`}
            placeholder="G… (the agent or freelancer being paid)"
            value={draft.worker}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, worker: e.target.value }))
            }
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={showErrors && result.errors.worker ? true : undefined}
          />
          {showErrors && result.errors.worker && (
            <span className="field-error">{result.errors.worker}</span>
          )}
        </label>
      </div>

      <div className="step">
        <span className="step-badge" aria-hidden="true">
          2
        </span>
        <p className="step-title">Set the milestones</p>
        <p className="step-hint">
          Each milestone pays out on your approval. If its deadline passes
          undelivered, that amount returns to you on refund.
        </p>
        <div className="milestone-rows">
          {draft.milestones.map((row, index) => (
            <div key={index} className="milestone-card">
              <div className="milestone-card-head">
                <span className="m-title">
                  <span className="m-num">{index + 1}</span>
                  Milestone {index + 1}
                </span>
                {draft.milestones.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-small btn-danger-ghost"
                    onClick={() => removeMilestone(index)}
                    disabled={busy}
                    aria-label={`Remove milestone ${index + 1}`}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="milestone-grid">
                <label className="field">
                  <span>Amount</span>
                  <span className="amount-wrap">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={row.amountXlm}
                      onChange={(e) =>
                        updateMilestone(index, { amountXlm: e.target.value })
                      }
                      disabled={busy}
                      aria-label={`Milestone ${index + 1} amount in XLM`}
                      aria-invalid={
                        showErrors && result.errors.milestones[index]
                          ? true
                          : undefined
                      }
                    />
                    <span className="suffix" aria-hidden="true">
                      XLM
                    </span>
                  </span>
                </label>
                <label className="field">
                  <span>Deadline</span>
                  <input
                    type="datetime-local"
                    value={row.deadlineLocal}
                    onChange={(e) =>
                      updateMilestone(index, { deadlineLocal: e.target.value })
                    }
                    disabled={busy}
                    aria-label={`Milestone ${index + 1} deadline`}
                    aria-invalid={
                      showErrors && result.errors.milestones[index]
                        ? true
                        : undefined
                    }
                  />
                </label>
              </div>
              {showErrors && result.errors.milestones[index] && (
                <span className="field-error">
                  {result.errors.milestones[index]}
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="form-row">
          <button
            type="button"
            className="btn"
            onClick={addMilestone}
            disabled={busy || draft.milestones.length >= MAX_MILESTONES}
          >
            + Add milestone
          </button>
          <span className="muted small">
            {draft.milestones.length} of {MAX_MILESTONES} milestones
          </span>
        </div>
      </div>

      <div className="step">
        <span className="step-badge" aria-hidden="true">
          3
        </span>
        <p className="step-title">Seal the vault</p>
        <div className="total-bar" aria-live="polite">
          <div>
            <div className="total-label">Total to lock</div>
            <div className="total-value">
              {formatXlm(total)}
              <span className="unit">XLM</span>
            </div>
          </div>
          <span className="muted small" style={{ maxWidth: "26ch" }}>
            Creating moves no funds. Funding is a separate step, and you
            can cancel free any time before it.
          </span>
        </div>

        {showErrors && result.errors.form && (
          <p className="error-box">{result.errors.form}</p>
        )}

        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={handleSubmit}
          disabled={busy || !address || !onTestnet}
        >
          {busy
            ? "Creating…"
            : `Create escrow · ${formatXlmWithUnit(total)}`}
        </button>
        <p className="muted small" style={{ marginTop: 10 }}>
          Creating does not move funds. You fund the escrow as a separate
          step, and can cancel free any time before funding.
        </p>

        <TxFeedback state={tx} />
      </div>
    </div>
  );
}
