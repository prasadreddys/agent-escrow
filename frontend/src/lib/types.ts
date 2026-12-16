// Domain types mirroring the AgentEscrow Soroban contract
// (contracts/agent-escrow/src/lib.rs).

export const EscrowStatus = {
  Created: 0,
  Funded: 1,
  Completed: 2,
  Cancelled: 3,
  Refunded: 4,
} as const;

export type EscrowStatusCode =
  (typeof EscrowStatus)[keyof typeof EscrowStatus];

/** The contract's own status words, used verbatim in the UI. */
export const STATUS_LABELS: Record<number, string> = {
  0: "Created",
  1: "Funded",
  2: "Completed",
  3: "Cancelled",
  4: "Refunded",
};

export interface Milestone {
  /** Amount in stroops (1 XLM = 10^7 stroops). */
  amount: bigint;
  /** Unix timestamp (seconds). */
  deadline: bigint;
  approved: boolean;
  released: boolean;
  refunded: boolean;
}

export interface Escrow {
  id: number;
  client: string;
  worker: string;
  token: string;
  milestones: Milestone[];
  status: number;
  statusLabel: string;
  totalAmount: bigint;
  releasedAmount: bigint;
  refundedAmount: bigint;
  /** Unix timestamp (seconds). */
  createdAt: bigint;
}

export type MilestoneState =
  | "Paid"
  | "Refunded"
  | "Approved — ready to claim"
  | "Awaiting approval"
  | "Pending funding"
  | "Cancelled";

export function milestoneState(
  milestone: Milestone,
  escrowStatus: number,
): MilestoneState {
  if (milestone.released) return "Paid";
  if (milestone.refunded) return "Refunded";
  if (escrowStatus === EscrowStatus.Created) return "Pending funding";
  if (escrowStatus === EscrowStatus.Cancelled) return "Cancelled";
  if (milestone.approved) return "Approved — ready to claim";
  return "Awaiting approval";
}

/** Contract error codes (lib.rs `Error` enum) mapped to plain messages. */
export const CONTRACT_ERROR_MESSAGES: Record<number, string> = {
  1: "No escrow with that id",
  2: "This escrow is not in a state that allows that",
  3: "Only the client (or, for release, the client or worker) can do this",
  4: "Use 1 to 20 milestones with increasing deadlines",
  5: "Amounts must be above zero",
  6: "Deadlines must be in the future",
  7: "Client and worker must be different addresses",
  8: "That milestone does not exist",
  9: "Approve the milestone before releasing it",
  10: "Already approved",
  11: "Already paid",
  12: "Refund opens after the milestone deadlines pass",
};

export function contractErrorMessage(code: number): string {
  return (
    CONTRACT_ERROR_MESSAGES[code] ??
    `The contract rejected this call (error ${code})`
  );
}
