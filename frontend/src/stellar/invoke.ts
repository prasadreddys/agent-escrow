// Shared write path for every contract call: simulate, assemble, sign
// in Freighter, send, poll to confirmation. Simulation runs before any
// signature, so a call the contract would reject never reaches the
// wallet. The signer callback enforces the testnet-only block.
import {
  Account,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  rpc,
  scValToNative,
  type Transaction,
  type xdr,
} from "@stellar/stellar-sdk";
import { CONTRACT_ID, NETWORK_PASSPHRASE, RPC_URL } from "../config";
import { contractErrorMessage } from "../lib/types";
import { extractContractErrorCode, probeAccountState } from "./escrow";

export type InvokePhase =
  | "simulating"
  | "signing"
  | "sending"
  | "confirming"
  | "done";

export interface InvokeResult {
  hash: string;
  /** Native value of the contract call's return, when it returns one. */
  returnValue: unknown;
}

export class InvokeError extends Error {
  readonly phase: InvokePhase;
  readonly code: number | null;
  constructor(message: string, phase: InvokePhase, code: number | null = null) {
    super(message);
    this.name = "InvokeError";
    this.phase = phase;
    this.code = code;
  }
}

/** The slice of rpc.Server the invoke helper needs (injectable for tests). */
export interface InvokeServer {
  getAccount(address: string): Promise<Account>;
  /** Ledger-entry read, used to tell a missing account from an outage. */
  getLedgerEntry(key: xdr.LedgerKey): Promise<unknown>;
  simulateTransaction(tx: Transaction): Promise<unknown>;
  sendTransaction(
    tx: Transaction,
  ): Promise<{ status: string; hash: string; errorResult?: unknown }>;
  getTransaction(hash: string): Promise<{
    status: string;
    returnValue?: xdr.ScVal;
  }>;
}

export interface InvokeOptions {
  method: string;
  args: xdr.ScVal[];
  sourceAddress: string;
  /** Signs the assembled XDR; must refuse non-testnet networks. */
  sign: (xdr: string) => Promise<string>;
  onPhase?: (phase: InvokePhase) => void;
  server?: InvokeServer;
  /** Injectable for tests; defaults to rpc.assembleTransaction. */
  assemble?: (tx: Transaction, sim: unknown) => Transaction;
  sleep?: (ms: number) => Promise<void>;
  pollAttempts?: number;
  pollDelayMs?: number;
}

function simulationErrorText(sim: unknown): string | null {
  if (typeof sim === "object" && sim !== null && "error" in sim) {
    const error = (sim as { error?: unknown }).error;
    if (typeof error === "string" && error.length > 0) return error;
  }
  return null;
}

function defaultAssemble(tx: Transaction, sim: unknown): Transaction {
  return rpc
    .assembleTransaction(tx, sim as rpc.Api.SimulateTransactionResponse)
    .build();
}

export async function invokeContract(
  options: InvokeOptions,
): Promise<InvokeResult> {
  const {
    method,
    args,
    sourceAddress,
    sign,
    onPhase,
    pollAttempts = 30,
    pollDelayMs = 2000,
  } = options;
  const server: InvokeServer =
    options.server ?? (new rpc.Server(RPC_URL) as unknown as InvokeServer);
  const assemble = options.assemble ?? defaultAssemble;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const phase = (p: InvokePhase) => onPhase?.(p);

  phase("simulating");
  let source: Awaited<ReturnType<InvokeServer["getAccount"]>>;
  try {
    source = await server.getAccount(sourceAddress);
  } catch (error) {
    // The SDK's getAccountEntry rethrows every failure — transport
    // outages included — as "Account not found", so the error text
    // alone cannot separate a missing account from an unreachable
    // RPC. Probe the ledger entry before showing the Friendbot hint.
    const text = error instanceof Error ? error.message : String(error);
    const looksMissing = /404|not found/i.test(text);
    const state = looksMissing
      ? await probeAccountState(
          (key) => server.getLedgerEntry(key),
          sourceAddress,
        ).catch(() => "unreachable" as const)
      : "unreachable";
    throw new InvokeError(
      state === "missing"
        ? "Your testnet account was not found. Fund it free with Friendbot, then retry."
        : "Could not reach Stellar testnet. Check your connection and retry.",
      "simulating",
    );
  }
  const contract = new Contract(CONTRACT_ID);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(120)
    .build();

  let sim: unknown;
  try {
    sim = await server.simulateTransaction(tx);
  } catch {
    throw new InvokeError(
      "Could not reach Stellar testnet to simulate this call. Check your connection and retry.",
      "simulating",
    );
  }
  const simError = simulationErrorText(sim);
  if (simError !== null) {
    const code = extractContractErrorCode(simError);
    throw new InvokeError(
      code !== null
        ? contractErrorMessage(code)
        : `The contract rejected this call: ${simError}`,
      "simulating",
      code,
    );
  }

  let assembled: Transaction;
  try {
    assembled = assemble(tx, sim);
  } catch {
    throw new InvokeError(
      "Could not prepare this transaction from the simulation. Re-read the escrow state and retry.",
      "simulating",
    );
  }

  phase("signing");
  let signedXdr: string;
  try {
    signedXdr = await sign(assembled.toXDR());
  } catch (error) {
    throw new InvokeError(
      error instanceof Error ? error.message : "Signing was cancelled.",
      "signing",
    );
  }
  let signedTx: Transaction;
  try {
    signedTx = TransactionBuilder.fromXDR(
      signedXdr,
      NETWORK_PASSPHRASE,
    ) as Transaction;
  } catch {
    throw new InvokeError(
      "Freighter returned a transaction this app could not read. Nothing was submitted; retry.",
      "signing",
    );
  }

  phase("sending");
  let sent: Awaited<ReturnType<InvokeServer["sendTransaction"]>>;
  try {
    sent = await server.sendTransaction(signedTx);
    if (sent.status === "TRY_AGAIN_LATER") {
      // The network asked for a resend; the same signed transaction is
      // safe to submit again once.
      await sleep(pollDelayMs);
      sent = await server.sendTransaction(signedTx);
    }
  } catch {
    throw new InvokeError(
      "Sending could not reach the network. Nothing was submitted; check your connection and retry.",
      "sending",
    );
  }
  if (sent.status === "ERROR") {
    throw new InvokeError(
      "The network rejected the transaction. Re-read the escrow state and retry.",
      "sending",
    );
  }
  const hash = sent.hash;

  phase("confirming");
  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    let result: Awaited<ReturnType<InvokeServer["getTransaction"]>>;
    try {
      result = await server.getTransaction(hash);
    } catch {
      // A failed status check says nothing about the transaction
      // itself; treat it as still pending and keep polling.
      await sleep(pollDelayMs);
      continue;
    }
    if (result.status === "SUCCESS") {
      phase("done");
      return {
        hash,
        returnValue: result.returnValue
          ? scValToNative(result.returnValue)
          : undefined,
      };
    }
    if (result.status === "FAILED") {
      throw new InvokeError(
        "The transaction failed on-chain. Re-read the escrow state before retrying.",
        "confirming",
      );
    }
    await sleep(pollDelayMs);
  }
  throw new InvokeError(
    `Transaction ${hash} is still pending. Check it on the explorer before retrying.`,
    "confirming",
  );
}
