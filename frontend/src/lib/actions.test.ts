import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  allDeadlinesPassed,
  availableActions,
  canRefund,
  refundableAmount,
  refundOpensAfter,
  roleOf,
  validateCreateForm,
} from "./actions";
import { EscrowStatus, type Escrow, type Milestone } from "./types";

const CLIENT = "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU";
const WORKER = Keypair.random().publicKey();
const STRANGER = Keypair.random().publicKey();
const NOW = 1_800_000_000n;

function milestone(partial: Partial<Milestone> = {}): Milestone {
  return {
    amount: 10_000_000n,
    deadline: NOW + 86_400n,
    approved: false,
    released: false,
    refunded: false,
    ...partial,
  };
}

function escrow(partial: Partial<Escrow> = {}): Escrow {
  return {
    id: 7,
    client: CLIENT,
    worker: WORKER,
    token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    milestones: [milestone(), milestone({ deadline: NOW + 172_800n })],
    status: EscrowStatus.Funded,
    statusLabel: "Funded",
    totalAmount: 20_000_000n,
    releasedAmount: 0n,
    refundedAmount: 0n,
    createdAt: NOW - 1000n,
    ...partial,
  };
}

describe("roleOf", () => {
  it("matches client, worker, third party, and none", () => {
    expect(roleOf(escrow(), CLIENT)).toBe("client");
    expect(roleOf(escrow(), WORKER)).toBe("worker");
    expect(roleOf(escrow(), STRANGER)).toBe("third-party");
    expect(roleOf(escrow(), null)).toBe("none");
  });
});

describe("availableActions", () => {
  it("client on a Created escrow can fund or cancel", () => {
    const actions = availableActions(
      escrow({ status: EscrowStatus.Created }),
      CLIENT,
      NOW,
    );
    expect(actions.map((a) => a.kind)).toEqual(["fund", "cancel"]);
  });

  it("worker and strangers get no actions on a Created escrow", () => {
    const e = escrow({ status: EscrowStatus.Created });
    expect(availableActions(e, WORKER, NOW)).toEqual([]);
    expect(availableActions(e, STRANGER, NOW)).toEqual([]);
    expect(availableActions(e, null, NOW)).toEqual([]);
  });

  it("client can approve unapproved milestones on a Funded escrow", () => {
    const actions = availableActions(escrow(), CLIENT, NOW);
    expect(actions.map((a) => [a.kind, a.milestoneIndex])).toEqual([
      ["approve", 0],
      ["approve", 1],
    ]);
  });

  it("worker can claim an approved milestone, client can release it", () => {
    const e = escrow({
      milestones: [
        milestone({ approved: true }),
        milestone({ deadline: NOW + 172_800n }),
      ],
    });
    const workerActions = availableActions(e, WORKER, NOW);
    expect(workerActions).toHaveLength(1);
    expect(workerActions[0].kind).toBe("release");
    expect(workerActions[0].label).toContain("Claim payment");

    const clientActions = availableActions(e, CLIENT, NOW);
    expect(clientActions.map((a) => a.kind)).toEqual(["release", "approve"]);
    expect(clientActions[0].label).toContain("Release");
  });

  it("released milestones offer no actions", () => {
    const e = escrow({
      milestones: [
        milestone({ approved: true, released: true }),
        milestone({ deadline: NOW + 172_800n }),
      ],
    });
    expect(availableActions(e, WORKER, NOW)).toEqual([]);
  });

  it("terminal escrows offer no actions", () => {
    for (const status of [
      EscrowStatus.Completed,
      EscrowStatus.Cancelled,
      EscrowStatus.Refunded,
    ]) {
      expect(availableActions(escrow({ status }), CLIENT, NOW)).toEqual([]);
    }
  });

  it("refund appears for the client only after the last unreleased deadline", () => {
    const e = escrow();
    const after = NOW + 200_000n;
    expect(canRefund(e, NOW)).toBe(false);
    expect(canRefund(e, after)).toBe(true);
    expect(
      availableActions(e, CLIENT, after).some((a) => a.kind === "refund"),
    ).toBe(true);
    expect(
      availableActions(e, WORKER, after).some((a) => a.kind === "refund"),
    ).toBe(false);
  });

  it("allDeadlinesPassed is true only when every deadline is past", () => {
    expect(allDeadlinesPassed(escrow(), NOW)).toBe(false);
    expect(allDeadlinesPassed(escrow(), NOW + 200_000n)).toBe(true);
    // Exactly at the last deadline the contract still refuses refund
    // (now <= deadline), so "passed" must be strict.
    expect(allDeadlinesPassed(escrow(), NOW + 172_800n)).toBe(false);
    expect(allDeadlinesPassed(escrow(), NOW + 172_801n)).toBe(true);
  });

  it("refundableAmount and refundOpensAfter ignore released milestones", () => {
    const e = escrow({
      milestones: [
        milestone({ approved: true, released: true, amount: 5_000_000n }),
        milestone({ deadline: NOW + 500n, amount: 7_000_000n }),
      ],
    });
    expect(refundableAmount(e)).toBe(7_000_000n);
    expect(refundOpensAfter(e)).toBe(NOW + 500n);
  });
});

describe("validateCreateForm", () => {
  const future = (seconds: bigint) =>
    new Date(Number(NOW + seconds) * 1000).toISOString().slice(0, 16);

  it("accepts a valid form and computes the total", () => {
    const result = validateCreateForm(
      {
        worker: WORKER,
        milestones: [
          { amountXlm: "1.5", deadlineLocal: future(86_400n) },
          { amountXlm: "2", deadlineLocal: future(172_800n) },
        ],
      },
      CLIENT,
      NOW,
    );
    expect(result.errors.worker).toBeUndefined();
    expect(result.parsed?.total).toBe(35_000_000n);
    expect(result.parsed?.milestones).toHaveLength(2);
  });

  it("rejects an invalid worker address and same-party worker", () => {
    const bad = validateCreateForm(
      {
        worker: "not-an-address",
        milestones: [{ amountXlm: "1", deadlineLocal: future(100n) }],
      },
      CLIENT,
      NOW,
    );
    expect(bad.errors.worker).toContain("not a valid Stellar address");
    expect(bad.parsed).toBeUndefined();

    const same = validateCreateForm(
      {
        worker: CLIENT,
        milestones: [{ amountXlm: "1", deadlineLocal: future(100n) }],
      },
      CLIENT,
      NOW,
    );
    expect(same.errors.worker).toContain("different addresses");
  });

  it("rejects zero amounts, past deadlines, and decreasing deadlines", () => {
    const zero = validateCreateForm(
      {
        worker: WORKER,
        milestones: [{ amountXlm: "0", deadlineLocal: future(100n) }],
      },
      CLIENT,
      NOW,
    );
    expect(zero.errors.milestones[0]).toContain("above zero");

    const past = validateCreateForm(
      {
        worker: WORKER,
        milestones: [{ amountXlm: "1", deadlineLocal: future(-100n) }],
      },
      CLIENT,
      NOW,
    );
    expect(past.errors.milestones[0]).toContain("in the future");

    const decreasing = validateCreateForm(
      {
        worker: WORKER,
        milestones: [
          { amountXlm: "1", deadlineLocal: future(200n) },
          { amountXlm: "1", deadlineLocal: future(100n) },
        ],
      },
      CLIENT,
      NOW,
    );
    expect(decreasing.errors.milestones[1]).toContain("in order");
  });

  it("accepts equal deadlines and rejects a deadline exactly at now", () => {
    const equal = validateCreateForm(
      {
        worker: WORKER,
        milestones: [
          { amountXlm: "1", deadlineLocal: future(100n) },
          { amountXlm: "1", deadlineLocal: future(100n) },
        ],
      },
      CLIENT,
      NOW,
    );
    expect(equal.parsed?.milestones).toHaveLength(2);

    const atNow = validateCreateForm(
      {
        worker: WORKER,
        milestones: [{ amountXlm: "1", deadlineLocal: future(0n) }],
      },
      CLIENT,
      NOW,
    );
    expect(atNow.errors.milestones[0]).toContain("in the future");
  });

  it("rejects amounts beyond the contract's i128 range", () => {
    // 10^32 XLM = 10^39 stroops, beyond i128 max (~1.7e38).
    const huge = validateCreateForm(
      {
        worker: WORKER,
        milestones: [
          {
            amountXlm: "100000000000000000000000000000000",
            deadlineLocal: future(100n),
          },
        ],
      },
      CLIENT,
      NOW,
    );
    expect(huge.parsed).toBeUndefined();
    expect(huge.errors.milestones[0]).toContain("too large");
  });

  it("requires a connected client and at least one milestone", () => {
    const noWallet = validateCreateForm(
      {
        worker: WORKER,
        milestones: [{ amountXlm: "1", deadlineLocal: future(100n) }],
      },
      null,
      NOW,
    );
    expect(noWallet.errors.form).toContain("Connect Freighter");

    const empty = validateCreateForm(
      { worker: WORKER, milestones: [] },
      CLIENT,
      NOW,
    );
    expect(empty.errors.form).toContain("at least one milestone");
  });
});
