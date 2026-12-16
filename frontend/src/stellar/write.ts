// Typed write wrappers for the AgentEscrow contract. Each builds the
// ScVal arguments for one contract method and runs the shared invoke
// helper. The token is always native XLM via its Stellar Asset
// Contract, computed at runtime from the network passphrase.
import { Asset, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "../config";
import type { ParsedMilestone } from "../lib/actions";
import { invokeContract, type InvokePhase, type InvokeResult } from "./invoke";
import { signWithFreighter } from "./wallet";

export function nativeTokenContractId(): string {
  return Asset.native().contractId(NETWORK_PASSPHRASE);
}

function addressArg(address: string): xdr.ScVal {
  return nativeToScVal(address, { type: "address" });
}

function u64Arg(value: number | bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "u64" });
}

function u32Arg(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}

/** Soroban struct encoding: a map with symbol keys, sorted (amount < deadline). */
export function milestoneInputScVal(milestone: ParsedMilestone): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(milestone.amount, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("deadline"),
      val: nativeToScVal(milestone.deadline, { type: "u64" }),
    }),
  ]);
}

interface WriteContext {
  caller: string;
  onPhase?: (phase: InvokePhase) => void;
}

function run(
  ctx: WriteContext,
  method: string,
  args: xdr.ScVal[],
): Promise<InvokeResult> {
  return invokeContract({
    method,
    args,
    sourceAddress: ctx.caller,
    sign: (xdrText) => signWithFreighter(xdrText, ctx.caller),
    onPhase: ctx.onPhase,
  });
}

/** Creates an escrow; the result's returnValue is the new escrow id. */
export function createEscrow(
  ctx: WriteContext,
  worker: string,
  milestones: ParsedMilestone[],
): Promise<InvokeResult> {
  return run(ctx, "create_escrow", [
    addressArg(ctx.caller),
    addressArg(worker),
    addressArg(nativeTokenContractId()),
    xdr.ScVal.scvVec(milestones.map(milestoneInputScVal)),
  ]);
}

export function fundEscrow(
  ctx: WriteContext,
  escrowId: number,
): Promise<InvokeResult> {
  return run(ctx, "fund", [addressArg(ctx.caller), u64Arg(escrowId)]);
}

export function cancelEscrow(
  ctx: WriteContext,
  escrowId: number,
): Promise<InvokeResult> {
  return run(ctx, "cancel", [addressArg(ctx.caller), u64Arg(escrowId)]);
}

export function approveMilestone(
  ctx: WriteContext,
  escrowId: number,
  milestoneIndex: number,
): Promise<InvokeResult> {
  return run(ctx, "approve_milestone", [
    addressArg(ctx.caller),
    u64Arg(escrowId),
    u32Arg(milestoneIndex),
  ]);
}

export function releaseMilestone(
  ctx: WriteContext,
  escrowId: number,
  milestoneIndex: number,
): Promise<InvokeResult> {
  return run(ctx, "release_milestone", [
    addressArg(ctx.caller),
    u64Arg(escrowId),
    u32Arg(milestoneIndex),
  ]);
}

/** The result's returnValue is the refunded amount in stroops. */
export function refundEscrow(
  ctx: WriteContext,
  escrowId: number,
): Promise<InvokeResult> {
  return run(ctx, "refund", [addressArg(ctx.caller), u64Arg(escrowId)]);
}
