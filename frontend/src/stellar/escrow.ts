// Wallet-free read calls against the AgentEscrow contract on Stellar
// testnet. Every read is a Soroban simulation: no signature, no fees,
// no wallet required. Write calls (create/fund/approve/release/refund/
// cancel) land with the stage 2 write path and will reuse the same
// simulate-then-assemble pattern before Freighter signing.
import {
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  CONTRACT_ID,
  FRIENDBOT_URL,
  MAX_LIST_ESCROWS,
  NETWORK_PASSPHRASE,
  RPC_URL,
  SIMULATION_SOURCE,
} from "../config";
import {
  STATUS_LABELS,
  contractErrorMessage,
  type Escrow,
  type Milestone,
} from "../lib/types";

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

export class ContractReadError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = "ContractReadError";
    this.code = code;
  }
}

/** Extract a contract error code from a simulation failure, if present. */
export function extractContractErrorCode(text: string): number | null {
  // Soroban surfaces contract errors as e.g. "Error(Contract, #1)".
  const match = text.match(/Error\(Contract,\s*#(\d+)\)/);
  return match ? Number(match[1]) : null;
}

function isAccountMissing(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /404|not found/i.test(text);
}

export type AccountState = "missing" | "exists" | "unreachable";

/**
 * Tell a genuinely missing account from an RPC outage. The SDK's
 * getAccount rethrows every failure — transport outages included —
 * as "Account not found", so error text alone cannot separate the
 * two. This probes the same ledger-entry read getAccount uses:
 * "failed to find an entry" means the endpoint answered and the
 * account is absent; any other failure means unreachable.
 * Exported for tests.
 */
export async function probeAccountState(
  getEntry: (key: xdr.LedgerKey) => Promise<unknown>,
  address: string,
): Promise<AccountState> {
  const key = xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({
      accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
    }),
  );
  try {
    await getEntry(key);
    return "exists";
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return /failed to find an entry/i.test(text) ? "missing" : "unreachable";
  }
}

/**
 * Load the simulation source account, self-healing across testnet
 * resets: a reset wipes the account, so on a missing-account error we
 * Friendbot-fund it once and retry. The SDK reports transport
 * outages as "Account not found" too, so the heal only runs when
 * the liveness probe confirms the RPC endpoint is reachable.
 * Exported for tests.
 */
export async function loadSimulationSource<T>(
  load: () => Promise<T>,
  fundFriendbot: () => Promise<void>,
  probeReachable: () => Promise<boolean> = async () => true,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!isAccountMissing(error)) throw error;
    if (!(await probeReachable().catch(() => false))) throw error;
    await fundFriendbot().catch(() => undefined);
    return load();
  }
}

let simulationSourcePromise: Promise<
  Awaited<ReturnType<typeof server.getAccount>>
> | null = null;

function simulationSource() {
  simulationSourcePromise ??= loadSimulationSource(
    () => server.getAccount(SIMULATION_SOURCE),
    async () => {
      await fetch(`${FRIENDBOT_URL}/?addr=${SIMULATION_SOURCE}`);
    },
    async () =>
      (await probeAccountState(
        (key) => server.getLedgerEntry(key),
        SIMULATION_SOURCE,
      )) !== "unreachable",
  ).catch((error: unknown) => {
    // Do not cache a failure: the next read retries from scratch.
    simulationSourcePromise = null;
    throw error;
  });
  return simulationSourcePromise;
}

async function simulateRead(
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
): Promise<unknown> {
  const source = await simulationSource();
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const code = extractContractErrorCode(sim.error ?? "");
    throw new ContractReadError(
      code !== null
        ? contractErrorMessage(code)
        : `Read failed: ${sim.error ?? "unknown simulation error"}`,
      code,
    );
  }
  if (!sim.result?.retval) {
    throw new ContractReadError("Read returned no value");
  }
  return scValToNative(sim.result.retval);
}

function toBigInt(value: unknown, field: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  throw new ContractReadError(`Unexpected ${field} value from contract`);
}

function toBool(value: unknown): boolean {
  return value === true;
}

/** Parse the native value of a contract `Escrow` struct. Exported for tests. */
export function parseEscrow(raw: unknown, id: number): Escrow {
  if (typeof raw !== "object" || raw === null) {
    throw new ContractReadError("Unexpected escrow value from contract");
  }
  const r = raw as Record<string, unknown>;
  const rawMilestones = Array.isArray(r.milestones) ? r.milestones : [];
  const milestones: Milestone[] = rawMilestones.map((m) => {
    const mm = m as Record<string, unknown>;
    return {
      amount: toBigInt(mm.amount, "milestone.amount"),
      deadline: toBigInt(mm.deadline, "milestone.deadline"),
      approved: toBool(mm.approved),
      released: toBool(mm.released),
      refunded: toBool(mm.refunded),
    };
  });
  const status = Number(toBigInt(r.status, "status"));
  return {
    id,
    client: String(r.client ?? ""),
    worker: String(r.worker ?? ""),
    token: String(r.token ?? ""),
    milestones,
    status,
    statusLabel: STATUS_LABELS[status] ?? `Status ${status}`,
    totalAmount: toBigInt(r.total_amount, "total_amount"),
    releasedAmount: toBigInt(r.released_amount, "released_amount"),
    refundedAmount: toBigInt(r.refunded_amount, "refunded_amount"),
    createdAt: toBigInt(r.created_at, "created_at"),
  };
}

export async function fetchEscrowCount(): Promise<number> {
  const value = await simulateRead("escrow_count", []);
  return Number(toBigInt(value, "escrow_count"));
}

export async function fetchEscrow(id: number): Promise<Escrow> {
  const value = await simulateRead("get_escrow", [
    nativeToScVal(id, { type: "u64" }),
  ]);
  return parseEscrow(value, id);
}

export async function fetchRemainingAmount(id: number): Promise<bigint> {
  const value = await simulateRead("remaining_amount", [
    nativeToScVal(id, { type: "u64" }),
  ]);
  return toBigInt(value, "remaining_amount");
}

/** Latest ids first, capped. Exported for tests. */
export function listIdsFor(count: number, cap: number): number[] {
  const ids: number[] = [];
  for (let id = count; id >= 1 && ids.length < cap; id--) {
    ids.push(id);
  }
  return ids;
}

export interface EscrowListResult {
  /** Latest escrows first, capped at MAX_LIST_ESCROWS. */
  escrows: Escrow[];
  /** True on-chain count, which can exceed the capped list. */
  totalCount: number;
}

/**
 * Latest escrows first, capped at MAX_LIST_ESCROWS, read in parallel.
 * One failed escrow read does not blank the whole list; the list only
 * fails when every read fails.
 */
export async function fetchEscrowList(): Promise<EscrowListResult> {
  const totalCount = await fetchEscrowCount();
  const ids = listIdsFor(totalCount, MAX_LIST_ESCROWS);
  const settled = await Promise.allSettled(ids.map((id) => fetchEscrow(id)));
  const escrows: Escrow[] = [];
  let firstError: unknown = null;
  for (const result of settled) {
    if (result.status === "fulfilled") escrows.push(result.value);
    else firstError ??= result.reason;
  }
  if (escrows.length === 0 && firstError !== null) throw firstError;
  return { escrows, totalCount };
}
