// Pure write-path logic: which actions a connected wallet may take on an
// escrow, and create-form validation. Mirrors the contract's guards in
// contracts/agent-escrow/src/lib.rs so doomed calls never reach the
// wallet; the contract remains the final authority.
import { StrKey } from "@stellar/stellar-sdk";
import { parseXlmToStroops } from "./format";
import { EscrowStatus, type Escrow } from "./types";

export type Role = "client" | "worker" | "third-party" | "none";

export function roleOf(escrow: Escrow, address: string | null): Role {
  if (!address) return "none";
  if (address === escrow.client) return "client";
  if (address === escrow.worker) return "worker";
  return "third-party";
}

export type EscrowActionKind =
  | "fund"
  | "cancel"
  | "approve"
  | "release"
  | "refund";

export interface AvailableAction {
  kind: EscrowActionKind;
  /** Set for approve/release. */
  milestoneIndex?: number;
  label: string;
}

/** Sum of milestone amounts not yet released (what refund would return). */
export function refundableAmount(escrow: Escrow): bigint {
  return escrow.milestones
    .filter((m) => !m.released)
    .reduce((sum, m) => sum + m.amount, 0n);
}

/**
 * Latest deadline among unreleased milestones, or null when nothing is
 * unreleased. The contract allows refund only when ledger time is past
 * this deadline.
 */
export function refundOpensAfter(escrow: Escrow): bigint | null {
  let latest: bigint | null = null;
  for (const m of escrow.milestones) {
    if (!m.released && (latest === null || m.deadline > latest)) {
      latest = m.deadline;
    }
  }
  return latest;
}

/**
 * True when every milestone deadline is strictly in the past. Funding
 * such an escrow is allowed by the contract but goes straight to the
 * refund path, so the UI warns instead of presenting fund as progress.
 */
export function allDeadlinesPassed(
  escrow: Escrow,
  nowSeconds: bigint,
): boolean {
  return (
    escrow.milestones.length > 0 &&
    escrow.milestones.every((m) => nowSeconds > m.deadline)
  );
}

export function canRefund(escrow: Escrow, nowSeconds: bigint): boolean {
  if (escrow.status !== EscrowStatus.Funded) return false;
  const opensAfter = refundOpensAfter(escrow);
  return (
    opensAfter !== null &&
    refundableAmount(escrow) > 0n &&
    nowSeconds > opensAfter
  );
}

/**
 * Actions the connected wallet may take right now, per the contract's
 * guards. Empty for third parties and terminal escrows.
 */
export function availableActions(
  escrow: Escrow,
  address: string | null,
  nowSeconds: bigint,
): AvailableAction[] {
  const role = roleOf(escrow, address);
  const actions: AvailableAction[] = [];

  if (escrow.status === EscrowStatus.Created && role === "client") {
    actions.push({ kind: "fund", label: "Fund escrow" });
    actions.push({ kind: "cancel", label: "Cancel (not funded yet)" });
    return actions;
  }

  if (escrow.status !== EscrowStatus.Funded) return actions;

  escrow.milestones.forEach((milestone, index) => {
    if (milestone.released || milestone.refunded) return;
    if (role === "client" && !milestone.approved) {
      actions.push({
        kind: "approve",
        milestoneIndex: index,
        label: `Approve milestone ${index + 1}`,
      });
    }
    if (milestone.approved && (role === "client" || role === "worker")) {
      actions.push({
        kind: "release",
        milestoneIndex: index,
        label:
          role === "worker"
            ? `Claim payment for milestone ${index + 1}`
            : `Release milestone ${index + 1}`,
      });
    }
  });

  if (role === "client" && canRefund(escrow, nowSeconds)) {
    actions.push({ kind: "refund", label: "Refund unreleased funds" });
  }

  return actions;
}

// ---------------------------------------------------------------------------
// Create-form validation
// ---------------------------------------------------------------------------

export interface MilestoneDraft {
  /** XLM amount as typed, e.g. "2.5". */
  amountXlm: string;
  /** `datetime-local` value, e.g. "2026-12-20T18:00". */
  deadlineLocal: string;
}

export interface CreateFormDraft {
  worker: string;
  milestones: MilestoneDraft[];
}

export interface ParsedMilestone {
  amount: bigint;
  /** Unix seconds. */
  deadline: bigint;
}

export interface CreateFormResult {
  errors: {
    worker?: string;
    /** Per-row message, index-aligned with the draft milestones. */
    milestones: (string | undefined)[];
    form?: string;
  };
  /** Present only when there are no errors. */
  parsed?: {
    worker: string;
    milestones: ParsedMilestone[];
    total: bigint;
  };
}

export const MAX_MILESTONES = 20;

/** Largest amount the contract's i128 fields can hold, in stroops. */
export const MAX_AMOUNT_STROOPS = (1n << 127n) - 1n;

export function isValidAccountAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address.trim());
}

/** Parse a datetime-local value to unix seconds; null when unparseable. */
export function deadlineToUnixSeconds(value: string): bigint | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return null;
  return BigInt(Math.floor(ms / 1000));
}

export function validateCreateForm(
  draft: CreateFormDraft,
  clientAddress: string | null,
  nowSeconds: bigint,
): CreateFormResult {
  const errors: CreateFormResult["errors"] = {
    milestones: draft.milestones.map(() => undefined),
  };

  if (!clientAddress) {
    errors.form = "Connect Freighter on testnet to create an escrow.";
  }

  const worker = draft.worker.trim();
  if (!worker) {
    errors.worker = "Enter the worker's Stellar address.";
  } else if (!isValidAccountAddress(worker)) {
    errors.worker = "That is not a valid Stellar address (starts with G).";
  } else if (clientAddress && worker === clientAddress) {
    errors.worker = "Client and worker must be different addresses.";
  }

  if (draft.milestones.length === 0) {
    errors.form = "Add at least one milestone.";
  } else if (draft.milestones.length > MAX_MILESTONES) {
    errors.form = `Use at most ${MAX_MILESTONES} milestones.`;
  }

  const parsed: ParsedMilestone[] = [];
  let previousDeadline: bigint | null = null;
  draft.milestones.forEach((row, index) => {
    const amount = parseXlmToStroops(row.amountXlm);
    if (amount === null) {
      errors.milestones[index] =
        "Amount must be above zero (up to 7 decimals).";
      return;
    }
    if (amount > MAX_AMOUNT_STROOPS) {
      errors.milestones[index] = "Amount is too large for the contract.";
      return;
    }
    const deadline = deadlineToUnixSeconds(row.deadlineLocal);
    if (deadline === null) {
      errors.milestones[index] = "Pick a deadline date and time.";
      return;
    }
    if (deadline <= nowSeconds) {
      errors.milestones[index] = "Deadline must be in the future.";
      return;
    }
    if (previousDeadline !== null && deadline < previousDeadline) {
      errors.milestones[index] =
        "Deadlines must be in order (each at or after the one above).";
      return;
    }
    previousDeadline = deadline;
    parsed.push({ amount, deadline });
  });

  if (
    parsed.length === draft.milestones.length &&
    parsed.reduce((sum, m) => sum + m.amount, 0n) > MAX_AMOUNT_STROOPS
  ) {
    errors.form = "The milestone total is too large for the contract.";
  }

  const hasErrors =
    errors.worker !== undefined ||
    errors.form !== undefined ||
    errors.milestones.some((m) => m !== undefined);

  if (hasErrors || parsed.length !== draft.milestones.length) {
    return { errors };
  }
  return {
    errors,
    parsed: {
      worker,
      milestones: parsed,
      total: parsed.reduce((sum, m) => sum + m.amount, 0n),
    },
  };
}
