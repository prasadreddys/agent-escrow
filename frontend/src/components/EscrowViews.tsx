import { EXPLORER_BASE } from "../config";
import { ActionPanel } from "./ActionPanel";
import {
  countdownLabel,
  formatDate,
  formatDateTime,
  formatXlm,
  formatXlmWithUnit,
  shortAddress,
} from "../lib/format";
import { useNowSeconds } from "../lib/useNowSeconds";
import {
  EscrowStatus,
  milestoneState,
  type Escrow,
  type MilestoneState,
} from "../lib/types";

/** Amount caption that matches what the escrow state actually means. */
function amountCaption(status: number): string {
  switch (status) {
    case EscrowStatus.Created:
      return "XLM to lock";
    case EscrowStatus.Funded:
      return "XLM in the vault";
    case EscrowStatus.Completed:
      return "XLM paid in full";
    case EscrowStatus.Refunded:
      return "XLM settled";
    case EscrowStatus.Cancelled:
      return "XLM cancelled";
    default:
      return "XLM";
  }
}

function StatusChip({ label }: { label: string }) {
  return <span className={`chip chip-${label.toLowerCase()}`}>{label}</span>;
}

function segmentClass(state: MilestoneState): string {
  switch (state) {
    case "Paid":
      return "seg-paid";
    case "Approved — ready to claim":
      return "seg-approved";
    case "Refunded":
      return "seg-refunded";
    default:
      return "seg-awaiting";
  }
}

function dotClass(state: MilestoneState): string {
  switch (state) {
    case "Paid":
      return "dot-paid";
    case "Approved — ready to claim":
      return "dot-approved";
    case "Refunded":
      return "dot-refunded";
    default:
      return "dot-open";
  }
}

/** Milestone progress rail: one segment per milestone, sized by amount. */
function MilestoneRail({ escrow, legend }: { escrow: Escrow; legend?: boolean }) {
  return (
    <>
      <div
        className="rail"
        role="img"
        aria-label={`Milestone progress: ${escrow.milestones
          .map((m, i) => `milestone ${i + 1} ${milestoneState(m, escrow.status)}`)
          .join(", ")}`}
      >
        {escrow.milestones.map((milestone, index) => (
          <span
            key={index}
            className={`rail-seg ${segmentClass(milestoneState(milestone, escrow.status))}`}
            style={{ flexGrow: Number(milestone.amount) / 10_000_000 }}
          />
        ))}
      </div>
      {legend && (
        <div className="rail-legend" aria-hidden="true">
          <span>
            <i style={{ background: "var(--amber)" }} /> Paid
          </span>
          <span>
            <i style={{ background: "var(--ice)" }} /> Approved
          </span>
          <span>
            <i style={{ background: "rgba(255,255,255,0.2)" }} /> Awaiting
          </span>
          <span>
            <i style={{ background: "var(--violet)" }} /> Refunded
          </span>
        </div>
      )}
    </>
  );
}

export function EscrowSummary({
  escrow,
  selected,
  onSelect,
}: {
  escrow: Escrow;
  selected: boolean;
  onSelect: (id: number) => void;
}) {
  const paid = escrow.milestones.filter((m) => m.released).length;
  return (
    <button
      className={`escrow-card panel${selected ? " selected" : ""}`}
      onClick={() => onSelect(escrow.id)}
      aria-pressed={selected}
    >
      <div className="escrow-card-head">
        <span className="escrow-id">Escrow #{escrow.id}</span>
        <StatusChip label={escrow.statusLabel} />
      </div>
      <div className="escrow-card-amount">
        {formatXlm(escrow.totalAmount)}
        <span className="unit">XLM</span>
      </div>
      <MilestoneRail escrow={escrow} />
      <div className="escrow-card-meta">
        <span>
          {paid} of {escrow.milestones.length} milestones paid
        </span>
        <span aria-hidden="true">·</span>
        <span>created {formatDate(escrow.createdAt)}</span>
      </div>
      <div className="escrow-card-meta mono" style={{ fontSize: 12.5 }}>
        <span>{shortAddress(escrow.client)}</span>
        <span className="arrow" aria-hidden="true">
          →
        </span>
        <span>{shortAddress(escrow.worker)}</span>
      </div>
    </button>
  );
}

export function EscrowDetail({
  escrow,
  remaining,
  connectedAddress,
  onTestnet,
  onChanged,
}: {
  escrow: Escrow;
  remaining: bigint | null;
  connectedAddress: string | null;
  onTestnet: boolean;
  onChanged: () => void;
}) {
  const nowSeconds = useNowSeconds();
  const role =
    connectedAddress === escrow.client
      ? "You are the client"
      : connectedAddress === escrow.worker
        ? "You are the worker"
        : connectedAddress
          ? "You are viewing as a third party"
          : null;

  return (
    <section className="detail panel" aria-label={`Escrow ${escrow.id} detail`}>
      <div className="detail-head">
        <div>
          <p className="detail-title">Escrow #{escrow.id} · vault detail</p>
          <div className="detail-amount">
            {formatXlm(escrow.totalAmount)}
            <span className="unit">{amountCaption(escrow.status)}</span>
          </div>
          <p className="detail-sub">
            Created {formatDate(escrow.createdAt)} ·{" "}
            {escrow.milestones.length}{" "}
            {escrow.milestones.length === 1 ? "milestone" : "milestones"}
          </p>
        </div>
        <StatusChip label={escrow.statusLabel} />
      </div>

      <MilestoneRail escrow={escrow} legend />

      <div className="stat-row">
        <div className="stat-cell">
          <span className="label">Escrow total</span>
          <span className="value">{formatXlmWithUnit(escrow.totalAmount)}</span>
        </div>
        <div className="stat-cell">
          <span className="label">Paid to worker</span>
          <span className="value amber">
            {formatXlmWithUnit(escrow.releasedAmount)}
          </span>
        </div>
        <div className="stat-cell">
          <span className="label">Refunded</span>
          <span className="value">{formatXlmWithUnit(escrow.refundedAmount)}</span>
        </div>
        <div className="stat-cell">
          <span className="label">Still in contract</span>
          <span className="value">
            {remaining === null ? "reading…" : formatXlmWithUnit(remaining)}
          </span>
        </div>
      </div>

      <dl className="parties">
        <div>
          <dt>Client</dt>
          <dd>
            <a
              className="addr-link"
              href={`${EXPLORER_BASE}/account/${escrow.client}`}
              target="_blank"
              rel="noreferrer"
              title={escrow.client}
            >
              {shortAddress(escrow.client)}
            </a>
          </dd>
        </div>
        <div>
          <dt>Worker</dt>
          <dd>
            <a
              className="addr-link"
              href={`${EXPLORER_BASE}/account/${escrow.worker}`}
              target="_blank"
              rel="noreferrer"
              title={escrow.worker}
            >
              {shortAddress(escrow.worker)}
            </a>
          </dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDate(escrow.createdAt)}</dd>
        </div>
        {role && (
          <div>
            <dt>Your role</dt>
            <dd>
              <span className="role-tag">{role}</span>
            </dd>
          </div>
        )}
      </dl>

      <h3>Milestones</h3>
      <ol className="timeline">
        {escrow.milestones.map((milestone, index) => {
          const state = milestoneState(milestone, escrow.status);
          const diff = Number(milestone.deadline - nowSeconds);
          const countdownClass =
            diff < 0 ? "passed" : diff < 86_400 ? "soon" : "";
          return (
            <li key={index} className="timeline-item">
              <span className={`dot ${dotClass(state)}`} aria-hidden="true" />
              <div className="timeline-body">
                <div className="timeline-top">
                  <span className="timeline-title">
                    <span className="idx">M{index + 1}</span>
                    {formatXlmWithUnit(milestone.amount)}
                  </span>
                  <span className="chip chip-state">{state}</span>
                </div>
                <div className="timeline-meta">
                  <span>Deadline {formatDateTime(milestone.deadline)}</span>
                  {state !== "Paid" &&
                    state !== "Refunded" &&
                    state !== "Cancelled" && (
                    <span className={`countdown ${countdownClass}`}>
                      {countdownLabel(milestone.deadline, nowSeconds)}
                    </span>
                  )}
                  {milestone.approved && !milestone.released && (
                    <span>· approved by client</span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="detail-note">
        Approval alone does not pay: once the client approves, either party
        can release, so the worker can claim approved pay directly. If a
        deadline passes undelivered, the client refunds the unreleased
        remainder and delivered milestones stay paid.
      </p>

      <ActionPanel
        escrow={escrow}
        remaining={remaining}
        address={connectedAddress}
        onTestnet={onTestnet}
        onChanged={onChanged}
      />
    </section>
  );
}
