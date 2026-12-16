import { describe, expect, it } from "vitest";
import {
  extractContractErrorCode,
  listIdsFor,
  loadSimulationSource,
  parseEscrow,
  probeAccountState,
} from "../stellar/escrow";
import {
  EscrowStatus,
  contractErrorMessage,
  milestoneState,
  type Milestone,
} from "../lib/types";

// Mirrors the live testnet shape of seeded escrow #1 (verified 15 Dec 2026
// via the Stellar CLI): Completed, two paid milestones of 1 and 2 XLM.
const liveEscrowShape = {
  client: "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU",
  created_at: 1797264833n,
  milestones: [
    {
      amount: 10000000n,
      approved: true,
      deadline: 1797351220n,
      refunded: false,
      released: true,
    },
    {
      amount: 20000000n,
      approved: true,
      deadline: 1797437620n,
      refunded: false,
      released: true,
    },
  ],
  refunded_amount: 0n,
  released_amount: 30000000n,
  status: 2,
  token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  total_amount: 30000000n,
  worker: "GDAUZJ6ZDNFGFNQZ57SFUAAW54ROZKU2ASXMDPRDICFSZMJ4PZGBSG7C",
};

describe("parseEscrow", () => {
  it("parses the live escrow shape", () => {
    const escrow = parseEscrow(liveEscrowShape, 1);
    expect(escrow.id).toBe(1);
    expect(escrow.status).toBe(EscrowStatus.Completed);
    expect(escrow.statusLabel).toBe("Completed");
    expect(escrow.totalAmount).toBe(30_000_000n);
    expect(escrow.releasedAmount).toBe(30_000_000n);
    expect(escrow.milestones).toHaveLength(2);
    expect(escrow.milestones[0].amount).toBe(10_000_000n);
    expect(escrow.milestones[1].released).toBe(true);
    expect(escrow.client).toContain("GBM7");
  });

  it("accepts string and number integer encodings", () => {
    const escrow = parseEscrow(
      {
        ...liveEscrowShape,
        total_amount: "30000000",
        created_at: 1797264833,
        status: 1n,
      },
      7,
    );
    expect(escrow.totalAmount).toBe(30_000_000n);
    expect(escrow.statusLabel).toBe("Funded");
  });

  it("rejects malformed values", () => {
    expect(() => parseEscrow(null, 1)).toThrow();
    expect(() =>
      parseEscrow({ ...liveEscrowShape, total_amount: "soon" }, 1),
    ).toThrow();
  });
});

describe("milestoneState", () => {
  const base: Milestone = {
    amount: 10_000_000n,
    deadline: 1797351220n,
    approved: false,
    released: false,
    refunded: false,
  };

  it("labels paid and refunded first", () => {
    expect(milestoneState({ ...base, released: true }, 2)).toBe("Paid");
    expect(milestoneState({ ...base, refunded: true }, 4)).toBe("Refunded");
  });

  it("labels unfunded escrows as pending funding", () => {
    expect(milestoneState(base, EscrowStatus.Created)).toBe(
      "Pending funding",
    );
  });

  it("labels cancelled escrow milestones as cancelled, not awaiting", () => {
    expect(milestoneState(base, EscrowStatus.Cancelled)).toBe("Cancelled");
  });

  it("distinguishes approved from awaiting approval", () => {
    expect(
      milestoneState({ ...base, approved: true }, EscrowStatus.Funded),
    ).toBe("Approved — ready to claim");
    expect(milestoneState(base, EscrowStatus.Funded)).toBe(
      "Awaiting approval",
    );
  });
});

describe("listIdsFor", () => {
  it("lists latest ids first, capped", () => {
    expect(listIdsFor(0, 20)).toEqual([]);
    expect(listIdsFor(3, 20)).toEqual([3, 2, 1]);
    expect(listIdsFor(25, 20)).toHaveLength(20);
    expect(listIdsFor(25, 20)[0]).toBe(25);
    expect(listIdsFor(25, 20)[19]).toBe(6);
  });
});

describe("loadSimulationSource", () => {
  it("returns the account when it exists", async () => {
    const account = { accountId: () => "GABC" };
    await expect(
      loadSimulationSource(
        async () => account,
        async () => {},
      ),
    ).resolves.toBe(account);
  });

  it("Friendbot-funds and retries once when the source is missing", async () => {
    // Testnet resets wipe accounts; reads must self-heal.
    const account = { accountId: () => "GABC" };
    let loads = 0;
    let funds = 0;
    const loaded = await loadSimulationSource(
      async () => {
        loads++;
        if (loads === 1) throw new Error("Account not found: 404");
        return account;
      },
      async () => {
        funds++;
      },
    );
    expect(loaded).toBe(account);
    expect(loads).toBe(2);
    expect(funds).toBe(1);
  });

  it("does not Friendbot-fund when the SDK reports an outage as 'not found'", async () => {
    // The SDK's getAccountEntry rethrows transport failures as
    // "Account not found"; the liveness probe must veto the heal.
    let funds = 0;
    await expect(
      loadSimulationSource(
        async () => {
          throw new Error("Account not found: GABC");
        },
        async () => {
          funds++;
        },
        async () => false,
      ),
    ).rejects.toThrow("Account not found: GABC");
    expect(funds).toBe(0);
  });

  it("does not Friendbot-fund on a plain network failure", async () => {
    let funds = 0;
    await expect(
      loadSimulationSource(
        async () => {
          throw new Error("fetch failed");
        },
        async () => {
          funds++;
        },
      ),
    ).rejects.toThrow("fetch failed");
    expect(funds).toBe(0);
  });
});

describe("probeAccountState", () => {
  const ADDRESS = "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU";

  it("reports missing only when the ledger-entry read finds no entry", async () => {
    await expect(
      probeAccountState(async () => {
        throw new Error("failed to find an entry for key AAAA");
      }, ADDRESS),
    ).resolves.toBe("missing");
  });

  it("reports exists when the entry read resolves", async () => {
    await expect(
      probeAccountState(async () => ({ val: {} }), ADDRESS),
    ).resolves.toBe("exists");
  });

  it("reports unreachable on a transport failure", async () => {
    await expect(
      probeAccountState(async () => {
        throw new Error("fetch failed");
      }, ADDRESS),
    ).resolves.toBe("unreachable");
  });
});

describe("contract errors", () => {
  it("extracts codes from simulation error text", () => {
    expect(
      extractContractErrorCode("HostError: Error(Contract, #1)"),
    ).toBe(1);
    expect(extractContractErrorCode("some other failure")).toBeNull();
  });

  it("maps codes to plain messages", () => {
    expect(contractErrorMessage(1)).toBe("No escrow with that id");
    expect(contractErrorMessage(9)).toBe(
      "Approve the milestone before releasing it",
    );
    expect(contractErrorMessage(99)).toContain("error 99");
  });
});
