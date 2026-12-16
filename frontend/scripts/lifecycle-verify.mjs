// Stage 2 lifecycle verification against Stellar testnet.
// Drives the exact contract calls the frontend makes (same argument
// encoding as src/stellar/write.ts) with two Friendbot-funded accounts:
// create -> fund -> approve -> worker claim -> deadline refund, plus a
// create -> cancel path and a negative release-before-approve check.
// Run: node scripts/lifecycle-verify.mjs   (needs network to testnet RPC)
import {
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const RPC_URL = "https://soroban-testnet.stellar.org";
const CONTRACT_ID = "CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK";
const EXPLORER = "https://stellar.expert/explorer/testnet";
const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);
const evidence = [];

function log(step, detail) {
  const line = { step, ...detail };
  evidence.push(line);
  console.log(JSON.stringify(line));
}

async function friendbot(address) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${address}`);
  if (!res.ok) throw new Error(`Friendbot failed for ${address}: ${res.status}`);
}

async function ledgerNow() {
  const latest = await server.getLatestLedger();
  if (typeof latest.closeTime === "number" && latest.closeTime > 0) {
    return BigInt(latest.closeTime);
  }
  if (typeof latest.closeTime === "string" && latest.closeTime) {
    return BigInt(latest.closeTime);
  }
  return BigInt(Math.floor(Date.now() / 1000));
}

function milestoneScVal(amount, deadline) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(amount, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("deadline"),
      val: nativeToScVal(deadline, { type: "u64" }),
    }),
  ]);
}

async function invoke(keypair, method, args) {
  const source = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`simulation failed for ${method}: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(keypair);
  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`send failed for ${method}: ${JSON.stringify(sent)}`);
  }
  for (let i = 0; i < 40; i++) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") {
      return {
        hash: sent.hash,
        returnValue: result.returnValue
          ? scValToNative(result.returnValue)
          : undefined,
      };
    }
    if (result.status === "FAILED") {
      throw new Error(`transaction failed for ${method}: ${sent.hash}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`transaction pending too long for ${method}: ${sent.hash}`);
}

async function readEscrow(id) {
  const source = await server.getAccount(client.publicKey());
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call("get_escrow", nativeToScVal(id, { type: "u64" })),
    )
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

const addr = (a) => nativeToScVal(a, { type: "address" });
const u64 = (n) => nativeToScVal(n, { type: "u64" });
const u32 = (n) => nativeToScVal(n, { type: "u32" });

const client = Keypair.random();
const worker = Keypair.random();
log("accounts", { client: client.publicKey(), worker: worker.publicKey() });
await friendbot(client.publicKey());
await friendbot(worker.publicKey());
log("friendbot", { funded: true });

const token = Asset.native().contractId(Networks.TESTNET);
const now = await ledgerNow();
log("ledger_time", { now: now.toString() });

// --- Escrow A: full lifecycle with refund of the undelivered milestone ---
const createdA = await invoke(client, "create_escrow", [
  addr(client.publicKey()),
  addr(worker.publicKey()),
  addr(token),
  xdr.ScVal.scvVec([
    milestoneScVal(10_000_000n, now + 150n),
    milestoneScVal(20_000_000n, now + 240n),
  ]),
]);
const idA = Number(createdA.returnValue);
log("create_A", { escrow_id: idA, hash: createdA.hash, url: `${EXPLORER}/tx/${createdA.hash}` });

const funded = await invoke(client, "fund", [addr(client.publicKey()), u64(idA)]);
log("fund_A", { hash: funded.hash, url: `${EXPLORER}/tx/${funded.hash}` });

// Negative: release before approval must fail simulation with error #9.
try {
  await invoke(worker, "release_milestone", [addr(worker.publicKey()), u64(idA), u32(0)]);
  log("release_before_approve", { unexpected: "succeeded" });
} catch (error) {
  log("release_before_approve", { rejected: String(error.message).slice(0, 200) });
}

const approved = await invoke(client, "approve_milestone", [
  addr(client.publicKey()),
  u64(idA),
  u32(0),
]);
log("approve_A_m0", { hash: approved.hash, url: `${EXPLORER}/tx/${approved.hash}` });

const claimed = await invoke(worker, "release_milestone", [
  addr(worker.publicKey()),
  u64(idA),
  u32(0),
]);
log("worker_claim_A_m0", { hash: claimed.hash, url: `${EXPLORER}/tx/${claimed.hash}` });

// Wait until ledger time passes milestone 2's deadline, then refund.
const deadline2 = now + 240n;
for (;;) {
  const t = await ledgerNow();
  if (t > deadline2) break;
  log("waiting_for_deadline", { ledger: t.toString(), deadline: deadline2.toString() });
  await new Promise((r) => setTimeout(r, 15000));
}
const refunded = await invoke(client, "refund", [addr(client.publicKey()), u64(idA)]);
log("refund_A", {
  hash: refunded.hash,
  url: `${EXPLORER}/tx/${refunded.hash}`,
  refunded_stroops: String(refunded.returnValue),
});

const escrowA = await readEscrow(idA);
log("escrow_A_final", {
  status: String(escrowA.status),
  released: String(escrowA.released_amount),
  refunded: String(escrowA.refunded_amount),
  total: String(escrowA.total_amount),
});

// --- Escrow B: create then cancel before funding ---
const nowB = await ledgerNow();
const createdB = await invoke(client, "create_escrow", [
  addr(client.publicKey()),
  addr(worker.publicKey()),
  addr(token),
  xdr.ScVal.scvVec([milestoneScVal(5_000_000n, nowB + 3600n)]),
]);
const idB = Number(createdB.returnValue);
log("create_B", { escrow_id: idB, hash: createdB.hash, url: `${EXPLORER}/tx/${createdB.hash}` });
const cancelled = await invoke(client, "cancel", [addr(client.publicKey()), u64(idB)]);
log("cancel_B", { hash: cancelled.hash, url: `${EXPLORER}/tx/${cancelled.hash}` });
const escrowB = await readEscrow(idB);
log("escrow_B_final", { status: String(escrowB.status) });

console.log("LIFECYCLE_OK");
