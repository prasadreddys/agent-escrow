// Audit integration check (16 Dec 2026): simulate every write wrapper's
// call shape against the deployed testnet contract. Simulations only —
// nothing is signed, sent, created, or funded. Expected-failure cases
// prove argument encoding and guard mapping; the valid create case
// proves the happy-path encoding without submitting it.
import {
  Asset,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const RPC_URL = "https://soroban-testnet.stellar.org";
const CONTRACT_ID = "CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK";
const PASS = Networks.TESTNET;
const GBM7 = "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU"; // client #1, simulation source
const GBIH = "GBIH6KVBOONQ4ZB434ORUBAW3PJGWRIC55TKCOPM5MTAN46PT6DBQPRH"; // client #2/#3
const GAVT = "GAVTWLJMQ6BQYJ3P53KYD6OMXYYONO2O7PTP67I7UTTYOMWRZ5W6CATM"; // worker #2/#3
const GBGO = "GBGOPHWTKFAKUSGBFVAWM76RMLXWMOZUXJFTTYN6PNHOB3XOYCYLX6RL"; // client #4 (Prasad)

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);
const accounts = new Map();

async function account(address) {
  if (!accounts.has(address)) accounts.set(address, await server.getAccount(address));
  return accounts.get(address);
}

const addr = (a) => nativeToScVal(a, { type: "address" });
const u64 = (n) => nativeToScVal(n, { type: "u64" });
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const milestone = (amount, deadline) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(amount, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("deadline"),
      val: nativeToScVal(deadline, { type: "u64" }),
    }),
  ]);
const vec = (items) => xdr.ScVal.scvVec(items);
const token = Asset.native().contractId(PASS);
const now = Math.floor(Date.now() / 1000);

async function simulate(sourceAddress, method, args) {
  const source = await account(sourceAddress);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: PASS })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const match = (sim.error ?? "").match(/Error\(Contract,\s*#(\d+)\)/);
    return { ok: false, code: match ? Number(match[1]) : null, error: sim.error };
  }
  return { ok: true, value: sim.result?.retval ? scValToNative(sim.result.retval) : undefined };
}

let pass = 0;
let fail = 0;
function check(name, result, expect) {
  const good =
    expect === "ok" ? result.ok : !result.ok && result.code === expect;
  console.log(
    `${good ? "PASS" : "FAIL"} ${name}: ${
      result.ok
        ? `ok${result.value !== undefined ? ` -> ${typeof result.value === "object" ? "struct" : result.value}` : ""}`
        : `contract error #${result.code}`
    } (expected ${expect === "ok" ? "ok" : `#${expect}`})`,
  );
  if (good) pass++;
  else fail++;
}

// Reads
check("escrow_count", await simulate(GBM7, "escrow_count", []), "ok");
for (const id of [1, 2, 3, 4]) {
  check(`get_escrow(${id})`, await simulate(GBM7, "get_escrow", [u64(id)]), "ok");
}
check("remaining_amount(2)", await simulate(GBM7, "remaining_amount", [u64(2)]), "ok");
check("get_escrow(999)", await simulate(GBM7, "get_escrow", [u64(999)]), 1);

// create_escrow guards + happy-path encoding (simulation only, never sent)
check(
  "create same party",
  await simulate(GBM7, "create_escrow", [addr(GBM7), addr(GBM7), addr(token), vec([milestone(10_000_000n, now + 3600)])]),
  7,
);
check(
  "create past deadline",
  await simulate(GBM7, "create_escrow", [addr(GBM7), addr(GAVT), addr(token), vec([milestone(10_000_000n, now - 60)])]),
  6,
);
check(
  "create zero milestones",
  await simulate(GBM7, "create_escrow", [addr(GBM7), addr(GAVT), addr(token), vec([])]),
  4,
);
check(
  "create zero amount",
  await simulate(GBM7, "create_escrow", [addr(GBM7), addr(GAVT), addr(token), vec([milestone(0n, now + 3600)])]),
  5,
);
check(
  "create decreasing deadlines",
  await simulate(GBM7, "create_escrow", [
    addr(GBM7), addr(GAVT), addr(token),
    vec([milestone(10_000_000n, now + 7200), milestone(10_000_000n, now + 3600)]),
  ]),
  6,
);
check(
  "create valid (simulated, not sent)",
  await simulate(GBM7, "create_escrow", [
    addr(GBM7), addr(GAVT), addr(token),
    vec([milestone(10_000_000n, now + 3600), milestone(20_000_000n, now + 7200)]),
  ]),
  "ok",
);

// fund / cancel / approve / release / refund guards on settled escrows
check("fund #4 (Cancelled) by its client", await simulate(GBGO, "fund", [addr(GBGO), u64(4)]), 2);
check("fund #2 by non-client", await simulate(GBM7, "fund", [addr(GBM7), u64(2)]), 3);
check("cancel #1 (Completed) by its client", await simulate(GBM7, "cancel", [addr(GBM7), u64(1)]), 2);
check("approve #1 (Completed)", await simulate(GBM7, "approve_milestone", [addr(GBM7), u64(1), u32(0)]), 2);
check("approve #2 by worker (not client)", await simulate(GAVT, "approve_milestone", [addr(GAVT), u64(2), u32(0)]), 3);
check("release #1 (Completed)", await simulate(GBM7, "release_milestone", [addr(GBM7), u64(1), u32(0)]), 2);
check("release #2 by third party", await simulate(GBM7, "release_milestone", [addr(GBM7), u64(2), u32(0)]), 3);
check("refund #2 (already Refunded)", await simulate(GBIH, "refund", [addr(GBIH), u64(2)]), 2);
check("refund #1 by worker (not client)", await simulate(GAVT, "refund", [addr(GAVT), u64(1)]), 3);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
