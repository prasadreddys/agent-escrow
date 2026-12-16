import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Account,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  InvokeError,
  invokeContract,
  type InvokePhase,
  type InvokeServer,
} from "./invoke";
import { milestoneInputScVal, nativeTokenContractId } from "./write";
import { fetchNativeBalance, parseHorizonBalance } from "./balance";

const keypair = Keypair.random();
const ADDRESS = keypair.publicKey();

function fakeServer(overrides: Partial<InvokeServer> = {}): InvokeServer {
  return {
    getAccount: async () => new Account(ADDRESS, "1"),
    getLedgerEntry: async () => {
      throw new Error("failed to find an entry for key AAAA");
    },
    simulateTransaction: async () => ({ result: { retval: nativeToScVal(1) } }),
    sendTransaction: async () => ({ status: "PENDING", hash: "abc123" }),
    getTransaction: async () => ({
      status: "SUCCESS",
      returnValue: nativeToScVal(42, { type: "u64" }),
    }),
    ...overrides,
  };
}

async function signLocally(xdrText: string): Promise<string> {
  const tx = TransactionBuilder.fromXDR(xdrText, Networks.TESTNET);
  tx.sign(keypair);
  return tx.toXDR();
}

const baseOptions = {
  method: "fund",
  args: [nativeToScVal(ADDRESS, { type: "address" })],
  sourceAddress: ADDRESS,
  sign: signLocally,
  assemble: (tx: Transaction) => tx,
  sleep: async () => {},
  pollDelayMs: 0,
};

describe("invokeContract", () => {
  it("runs simulate -> sign -> send -> poll and returns hash and value", async () => {
    const phases: InvokePhase[] = [];
    const result = await invokeContract({
      ...baseOptions,
      server: fakeServer(),
      onPhase: (p) => phases.push(p),
    });
    expect(result.hash).toBe("abc123");
    expect(result.returnValue).toBe(42n);
    expect(phases).toEqual([
      "simulating",
      "signing",
      "sending",
      "confirming",
      "done",
    ]);
  });

  it("maps a simulation contract error to the plain message and never signs", async () => {
    let signCalls = 0;
    const promise = invokeContract({
      ...baseOptions,
      server: fakeServer({
        simulateTransaction: async () => ({
          error: "HostError: Error(Contract, #9)",
        }),
      }),
      sign: async (xdrText) => {
        signCalls++;
        return signLocally(xdrText);
      },
    });
    await expect(promise).rejects.toMatchObject({
      name: "InvokeError",
      phase: "simulating",
      code: 9,
      message: "Approve the milestone before releasing it",
    });
    expect(signCalls).toBe(0);
  });

  it("surfaces a signing refusal (testnet block) at the signing phase", async () => {
    const promise = invokeContract({
      ...baseOptions,
      server: fakeServer(),
      sign: async () => {
        throw new Error(
          "Switch Freighter to Testnet before signing. This app never signs mainnet transactions.",
        );
      },
    });
    await expect(promise).rejects.toMatchObject({
      phase: "signing",
      message: expect.stringContaining("never signs mainnet"),
    });
  });

  it("fails when send returns ERROR and when polling reports FAILED", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          sendTransaction: async () => ({ status: "ERROR", hash: "x" }),
        }),
      }),
    ).rejects.toMatchObject({ phase: "sending" });

    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          getTransaction: async () => ({ status: "FAILED" }),
        }),
      }),
    ).rejects.toMatchObject({ phase: "confirming" });
  });

  it("times out polling with the hash in the message", async () => {
    const promise = invokeContract({
      ...baseOptions,
      server: fakeServer({
        getTransaction: async () => ({ status: "NOT_FOUND" }),
      }),
      pollAttempts: 3,
    });
    await expect(promise).rejects.toBeInstanceOf(InvokeError);
    await expect(promise).rejects.toMatchObject({
      message: expect.stringContaining("abc123"),
    });
  });

  it("wraps a send-time network failure as a sending-phase error", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          sendTransaction: async () => {
            throw new Error("fetch failed");
          },
        }),
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "sending",
      message: expect.stringContaining("could not reach the network"),
    });
  });

  it("keeps polling through transient status-check failures", async () => {
    let calls = 0;
    const result = await invokeContract({
      ...baseOptions,
      server: fakeServer({
        getTransaction: async () => {
          calls++;
          if (calls < 3) throw new Error("fetch failed");
          return { status: "SUCCESS", returnValue: nativeToScVal(7, { type: "u64" }) };
        },
      }),
      pollAttempts: 5,
    });
    expect(result.hash).toBe("abc123");
    expect(result.returnValue).toBe(7n);
    expect(calls).toBe(3);
  });

  it("reports pending with the hash when status checks keep failing", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          getTransaction: async () => {
            throw new Error("fetch failed");
          },
        }),
        pollAttempts: 3,
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "confirming",
      message: expect.stringContaining("abc123"),
    });
  });

  it("reports an unfunded source account plainly", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          getAccount: async () => {
            throw new Error("not found");
          },
        }),
      }),
    ).rejects.toMatchObject({
      phase: "simulating",
      message: expect.stringContaining("Friendbot"),
    });
  });

  it("does not blame an unfunded account when the RPC is unreachable (SDK catch-all)", async () => {
    // The SDK's getAccountEntry catches every failure — transport
    // outages included — and rethrows "Account not found: <address>".
    // A liveness probe must separate a real outage from a missing
    // account before the Friendbot hint is shown.
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          getAccount: async () => {
            throw new Error(`Account not found: ${ADDRESS}`);
          },
          getLedgerEntry: async () => {
            throw new Error("fetch failed");
          },
        }),
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "simulating",
      message: expect.stringContaining("Could not reach Stellar testnet"),
    });
  });

  it("does not blame an unfunded account for a network failure", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          getAccount: async () => {
            throw new Error("fetch failed");
          },
        }),
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "simulating",
      message: expect.stringContaining("Could not reach Stellar testnet"),
    });
  });

  it("wraps a simulation network failure as a simulating-phase error", async () => {
    let signCalls = 0;
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer({
          simulateTransaction: async () => {
            throw new Error("fetch failed");
          },
        }),
        sign: async (xdrText) => {
          signCalls++;
          return signLocally(xdrText);
        },
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "simulating",
      message: expect.stringContaining("Could not reach Stellar testnet"),
    });
    expect(signCalls).toBe(0);
  });

  it("wraps an assemble failure instead of leaking a raw throw", async () => {
    await expect(
      invokeContract({
        ...baseOptions,
        server: fakeServer(),
        assemble: () => {
          throw new Error("simulation missing footprint");
        },
      }),
    ).rejects.toMatchObject({
      name: "InvokeError",
      phase: "simulating",
      message: expect.stringContaining("Could not prepare"),
    });
  });

  it("resends once when the network asks to try again later", async () => {
    let sends = 0;
    const result = await invokeContract({
      ...baseOptions,
      server: fakeServer({
        sendTransaction: async () => {
          sends++;
          return sends === 1
            ? { status: "TRY_AGAIN_LATER", hash: "abc123" }
            : { status: "PENDING", hash: "abc123" };
        },
      }),
    });
    expect(result.hash).toBe("abc123");
    expect(sends).toBe(2);
  });
});

describe("write argument encoding", () => {
  it("native SAC id matches the testnet asset contract the stage 1 run used", () => {
    expect(nativeTokenContractId()).toBe(
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    );
  });

  it("milestone input encodes as a sorted symbol map", () => {
    const value = milestoneInputScVal({ amount: 5n, deadline: 99n });
    const native = scValToNative(value) as Record<string, unknown>;
    expect(Object.keys(native)).toEqual(["amount", "deadline"]);
    expect(native.amount).toBe(5n);
    expect(native.deadline).toBe(99n);
  });
});

describe("parseHorizonBalance", () => {
  it("parses Horizon decimal strings to stroops", () => {
    expect(parseHorizonBalance("10000.0000000")).toBe(100_000_000_000n);
    expect(parseHorizonBalance("0.5")).toBe(5_000_000n);
    expect(parseHorizonBalance("3")).toBe(30_000_000n);
    expect(parseHorizonBalance("nope")).toBeNull();
  });
});

describe("fetchNativeBalance", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the native balance in stroops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          balances: [
            { asset_type: "credit_alphanum4", balance: "5.0" },
            { asset_type: "native", balance: "12.5" },
          ],
        }),
      })),
    );
    await expect(fetchNativeBalance(ADDRESS)).resolves.toBe(125_000_000n);
  });

  it("returns null only when the account does not exist (404)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })),
    );
    await expect(fetchNativeBalance(ADDRESS)).resolves.toBeNull();
  });

  it("throws when Horizon is unreachable instead of claiming no account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("fetch failed");
      }),
    );
    await expect(fetchNativeBalance(ADDRESS)).rejects.toThrow();
  });
});
