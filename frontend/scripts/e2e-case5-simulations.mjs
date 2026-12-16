// E2E case 5 (contract layer), 16 Dec 2026: simulation-first rejections
// against the deployed testnet contract. Simulations only — nothing is
// signed, sent, created, or funded. Each case proves the contract
// rejects the call at simulation with the guard code the frontend maps
// to a plain message, so the wallet is never reached (invokeContract
// throws at the simulating phase; pinned by invoke.test.ts).
import {
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";

const RPC_URL = "https://soroban-testnet.stellar.org";
const CONTRACT_ID = "CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK";
const PASS = Networks.TESTNET;
const GBGO = "GBGOPHWTKFAKUSGBFVAWM76RMLXWMOZUXJFTTYN6PNHOB3XOYCYLX6RL"; // client #5 (Prasad)
const GBM7 = "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU"; // worker #5
const GBIH = "GBIH6KVBOONQ4ZB434ORUBAW3PJGWRIC55TKCOPM5MTAN46PT6DBQPRH"; // stranger to #5

const MESSAGES = {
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
  return { ok: true };
}

// Escrow #5 at run time: Funded, M1 approved+released, M2 unapproved
// with deadline 08:30 IST 16 Dec 2026 (1797390000). The refund drive
// lands 08:31 IST; after it, #5 is Refunded and several guards change
// code. Expectations accept the pre/post-refund codes and record the
// actual one.
const now = Math.floor(Date.now() / 1000);
const refundOpen = now > 1797390000;

const cases = [
  {
    name: "release before approve (M2 unapproved)",
    run: () => simulate(GBGO, "release_milestone", [addr(GBGO), u64(5), u32(1)]),
    expect: refundOpen ? [2] : [9],
  },
  {
    name: "refund before deadline",
    run: () => simulate(GBGO, "refund", [addr(GBGO), u64(5)]),
    expect: refundOpen ? "ok-or-2" : [12],
  },
  {
    name: "unauthorized approve (stranger)",
    run: () => simulate(GBIH, "approve_milestone", [addr(GBIH), u64(5), u32(1)]),
    expect: refundOpen ? [2, 3] : [3],
  },
  {
    name: "unauthorized approve (worker cannot approve)",
    run: () => simulate(GBM7, "approve_milestone", [addr(GBM7), u64(5), u32(1)]),
    expect: refundOpen ? [2, 3] : [3],
  },
  {
    name: "double-release (M1 already paid)",
    run: () => simulate(GBGO, "release_milestone", [addr(GBGO), u64(5), u32(0)]),
    expect: refundOpen ? [2, 11] : [11],
  },
  {
    name: "cancel after funding",
    run: () => simulate(GBGO, "cancel", [addr(GBGO), u64(5)]),
    expect: [2],
  },
  {
    name: "approve already-approved milestone (M1)",
    run: () => simulate(GBGO, "approve_milestone", [addr(GBGO), u64(5), u32(0)]),
    expect: refundOpen ? [2, 10, 11] : [10, 11],
  },
  {
    name: "refund by worker (client-only)",
    run: () => simulate(GBM7, "refund", [addr(GBM7), u64(5)]),
    expect: refundOpen ? [2, 3] : [3],
  },
  {
    name: "fund an already-funded escrow",
    run: () => simulate(GBGO, "fund", [addr(GBGO), u64(5)]),
    expect: [2],
  },
  {
    name: "release by stranger",
    run: () => simulate(GBIH, "release_milestone", [addr(GBIH), u64(5), u32(1)]),
    expect: refundOpen ? [2, 3] : [3],
  },
];

const results = [];
let fail = 0;
for (const c of cases) {
  const r = await c.run();
  let good;
  if (c.expect === "ok-or-2") good = r.ok || r.code === 2;
  else good = !r.ok && c.expect.includes(r.code);
  if (!good) fail++;
  const detail = r.ok
    ? "simulation succeeded (refund window open; nothing sent)"
    : `contract error #${r.code} -> "${MESSAGES[r.code] ?? "unmapped"}"`;
  console.log(`${good ? "PASS" : "FAIL"} ${c.name}: ${detail} (expected ${c.expect === "ok-or-2" ? "ok or #2" : c.expect.map((n) => "#" + n).join("/")})`);
  results.push({ case: 5, check: c.name, pass: good, code: r.code ?? null, detail });
}

writeFileSync(
  "./e2e-case5-simulation-results.json",
  JSON.stringify({ ranAtUnix: now, refundOpen, results }, null, 2),
);
console.log(JSON.stringify({ total: results.length, failed: fail }));
process.exit(fail ? 1 : 0);
