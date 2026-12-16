// XDR helper for the cases 3-5 E2E (16 Dec 2026). Called by the
// Playwright script to (a) identify intercepted simulateTransaction
// calls and (b) craft simulation responses for escrow states that do
// not exist on testnet right now (Created, refund-open Funded), so
// role gating can be exercised at browser level without creating
// escrows or moving funds.
//
// Usage:
//   node e2e-xdr-helper.mjs decode <txXdrBase64>
//     -> {"method":"get_escrow","id":5} / {"method":"release_milestone",...}
//   node e2e-xdr-helper.mjs escrow <json>
//     -> base64 ScVal XDR of an Escrow struct retval
//   node e2e-xdr-helper.mjs i128 <stroops>
//     -> base64 ScVal XDR
//   node e2e-xdr-helper.mjs simdata
//     -> base64 SorobanTransactionData XDR (minimal, parseable)
import { Networks, TransactionBuilder, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";

const PASS = Networks.TESTNET;
const cmd = process.argv[2];

function sym(name) {
  return xdr.ScVal.scvSymbol(name);
}

function escrowScVal(e) {
  const milestone = (m) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: sym("amount"), val: nativeToScVal(BigInt(m.amount), { type: "i128" }) }),
      new xdr.ScMapEntry({ key: sym("approved"), val: xdr.ScVal.scvBool(!!m.approved) }),
      new xdr.ScMapEntry({ key: sym("deadline"), val: nativeToScVal(BigInt(m.deadline), { type: "u64" }) }),
      new xdr.ScMapEntry({ key: sym("refunded"), val: xdr.ScVal.scvBool(!!m.refunded) }),
      new xdr.ScMapEntry({ key: sym("released"), val: xdr.ScVal.scvBool(!!m.released) }),
    ]);
  const entries = [
    ["client", nativeToScVal(e.client, { type: "address" })],
    ["created_at", nativeToScVal(BigInt(e.createdAt ?? 1797300000), { type: "u64" })],
    ["milestones", xdr.ScVal.scvVec(e.milestones.map(milestone))],
    ["refunded_amount", nativeToScVal(BigInt(e.refundedAmount ?? 0), { type: "i128" })],
    ["released_amount", nativeToScVal(BigInt(e.releasedAmount ?? 0), { type: "i128" })],
    ["status", nativeToScVal(e.status, { type: "u32" })],
    ["token", nativeToScVal(e.token, { type: "address" })],
    ["total_amount", nativeToScVal(BigInt(e.totalAmount), { type: "i128" })],
    ["worker", nativeToScVal(e.worker, { type: "address" })],
  ];
  return xdr.ScVal.scvMap(
    entries.map(([k, v]) => new xdr.ScMapEntry({ key: sym(k), val: v })),
  );
}

if (cmd === "decode") {
  const tx = TransactionBuilder.fromXDR(process.argv[3], PASS);
  const op = tx.operations[0];
  // SDK v17 parsed operations expose func.invokeContract as a plain
  // object { contractAddress, functionName (string), args (ScVal[]) }.
  const invoke = op.func.invokeContract;
  const method = String(invoke.functionName);
  const args = invoke.args.map((a) => {
    try {
      return scValToNative(a);
    } catch {
      return null;
    }
  });
  const out = { method, args };
  if (method === "get_escrow" || method === "remaining_amount") {
    out.id = Number(args[0]);
  }
  console.log(
    JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
} else if (cmd === "escrow") {
  const e = JSON.parse(process.argv[3]);
  console.log(escrowScVal(e).toXDR("base64"));
} else if (cmd === "i128") {
  console.log(nativeToScVal(BigInt(process.argv[3]), { type: "i128" }).toXDR("base64"));
} else if (cmd === "simdata") {
  const data = new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 0,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString("0"),
  });
  console.log(data.toXDR("base64"));
} else {
  console.error("unknown command");
  process.exit(1);
}
