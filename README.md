# AgentEscrow

Milestone escrow for AI-agent work, built on Soroban (Stellar smart contracts).

A client locks XLM or USDC in the contract for work performed by an AI agent
or freelancer. Payment is split into milestones, each with an amount and a
deadline. The client approves each delivered milestone on-chain, then the
payment releases to the worker. If the work never arrives, the client reclaims
every unreleased amount after the deadlines pass. Every state change emits an
event, so the full payment history of an escrow is auditable on-chain.

Built for **Stellar Hacks: Full Orbit** (14–30 Dec 2026).

## Why Stellar

Agent and freelancer payments are small, frequent and cross-border. Stellar
settles in seconds for a fraction of a cent, and Soroban gives the escrow
programmable rules (milestones, deadlines, refunds) without a custodian. The
same escrow on a slow, expensive chain would cost more in fees than many of
the milestones are worth.

## How it works

1. **Create** — the client creates an escrow naming the worker, the token
   (native XLM via its Stellar Asset Contract, or any SEP-41 token such as
   USDC) and 1–20 milestones with amounts and deadlines.
2. **Fund** — the client transfers the full milestone total into the contract.
   Before funding, the client can cancel at no cost.
3. **Approve** — when a milestone is delivered, the client approves it
   on-chain. Approval alone moves no money.
4. **Release** — either the client or the worker triggers release of an
   approved milestone; the worker can claim without waiting for the client.
   Releasing the last milestone completes the escrow.
5. **Refund** — if the deadlines pass with milestones still unreleased, the
   client reclaims the unreleased remainder. Delivered, released milestones
   stay paid.

Auth checks guard every mutating call: only the client can fund, approve,
refund or cancel; only the client or worker can release, and only after
approval.

Deadline semantics, stated plainly: approve and release stay available
after a milestone's deadline until a refund lands, and refund opens once
the deadlines pass. If both sides act at the deadline, the first
transaction to land wins and the other fails on-chain at fee cost only.
This was proven live on escrow #9 (refund landed first; the worker's held
release failed).

## Contract interface

| Function | Caller | Description |
|---|---|---|
| `create_escrow(client, worker, token, milestones)` | client | Create an unfunded escrow, returns its id |
| `fund(caller, escrow_id)` | client | Lock the milestone total in the contract |
| `approve_milestone(caller, escrow_id, index)` | client | Mark a milestone delivered |
| `release_milestone(caller, escrow_id, index)` | client or worker | Pay an approved milestone to the worker |
| `refund(caller, escrow_id)` | client | Reclaim unreleased funds after the deadlines |
| `cancel(caller, escrow_id)` | client | Cancel before funding |
| `get_escrow(escrow_id)` | anyone | Read the full escrow record |
| `get_milestone(escrow_id, index)` | anyone | Read one milestone |
| `remaining_amount(escrow_id)` | anyone | Funds still locked for the escrow |
| `escrow_count()` | anyone | Number of escrows created |

Typed events (`#[contractevent]`): `EscrowCreated`, `EscrowFunded`,
`MilestoneApproved`, `MilestoneReleased`, `EscrowCompleted`, `EscrowRefunded`,
`EscrowCancelled` — one per state change, each carrying the escrow id and
amounts.

## Deployment

- Network: Stellar testnet only. No real funds have moved; mainnet is a
  separate step after external review.
- Contract ID: `CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK`
- Explorer: https://stellar.expert/explorer/testnet/contract/CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK
- Live demo: https://agent-escrow-bv4.pages.dev

## Frontend

Live demo (testnet): https://agent-escrow-bv4.pages.dev — escrow #1 is
visible on load with no wallet; `?escrow=2` shows the refund lifecycle.

The frontend (`frontend/`, Vite + React + TypeScript) covers the full
write path: create with validation, fund, cancel, approve, release
(client pays or worker claims), and refund. Every write simulates
before signing, signing refuses any network but testnet, and buttons
are role-aware per connected address. 88 unit tests pass
(`npm test` in `frontend/`), alongside 19 contract tests.

![AgentEscrow home: live vault totals and escrow list](docs/screenshots/home.png)

![Escrow #2 detail: delivered milestone paid, missed milestone refunded](docs/screenshots/escrow-detail.png)

![AgentEscrow on mobile](docs/screenshots/mobile.png)

## Evidence on testnet

Every escrow below is live on the deployed contract; open the demo deep
link or the StellarExpert transaction to audit it.

| Escrow | Story | Evidence |
|---|---|---|
| #1 | Paid in full (seeded demo escrow) | [demo](https://agent-escrow-bv4.pages.dev/?escrow=1) |
| #2 | 1 XLM paid and stayed paid, 2 XLM refunded at deadline | [demo](https://agent-escrow-bv4.pages.dev/?escrow=2) |
| #3 | Create → cancel before funding | [demo](https://agent-escrow-bv4.pages.dev/?escrow=3) |
| #4 | Freighter-signed create and cancel through the live demo | [demo](https://agent-escrow-bv4.pages.dev/?escrow=4) |
| #5 | Full Freighter-signed lifecycle: 1 XLM released, 2 XLM deadline-refunded | [create](https://stellar.expert/explorer/testnet/tx/dd476aa396e6acef6e21ee8724d6de8fc56a4361a0ca953b43f23f17353bb8c5) · [fund](https://stellar.expert/explorer/testnet/tx/f761faec746b9a6a4278adb052ec0c583361bcf4eef62934739a70877673947c) · [approve](https://stellar.expert/explorer/testnet/tx/f6f2eab0a6a946b9b3f5130685f79776f7467f933ede47f28b91f13d799105ec) · [release](https://stellar.expert/explorer/testnet/tx/1d8ae288b1018b73c9eeb6eadd27d15c38db4b2fb13349cef65de18da1f7d02a) · [refund](https://stellar.expert/explorer/testnet/tx/52fe6c28db055b99cc8630c3d39df8d957c06c00025377fc19b56d46ba22d82c) |
| #6 | Completed; 39,999,999 stroops released across two milestones | [fund](https://stellar.expert/explorer/testnet/tx/f0e2f4b9082cad15f138661cb0bbff619f9e98aa7616364adfbbc910558a5731) · [worker claim](https://stellar.expert/explorer/testnet/tx/fc8e6e4690282c03e51d60454947e4e5a8cae1d1f793c6b42581c0156cfedf09) |
| #8 | 9,876,543 stroops paid, exactly 20,123,457 refunded after deadline | [refund](https://stellar.expert/explorer/testnet/tx/9566e5947fdda7dedb18c5a811c2ebf62e31629d96732b8751071afce3f6d04c) |
| #9 | Deadline race: refund landed first, held release failed on-chain | [failed release](https://stellar.expert/explorer/testnet/tx/9b6b62c91ef2501d8dd676aec9a77e61ceef62a8b355cd3b920df5d25033beb5) |
| #14 | Full lifecycle through the production UI with real signatures, 1.5 XLM | [create](https://stellar.expert/explorer/testnet/tx/05b9fe4a52cfcbfdd8128695d7285fb15d7352370156254b742da2966b386b41) · [release](https://stellar.expert/explorer/testnet/tx/0ab3287966c80a74986d45b2457001498c0f08282cc833b273b840c5a505b9df) |

Money flows were verified to the stroop on Horizon (92 assertions, fees
included); final client, worker, and contract balances reconciled exactly.

## Architecture and tests

- `contracts/agent-escrow` — Soroban contract in Rust. Role checks,
  deadline logic, partial refunds, typed events. **19 contract tests**,
  all passing (`cargo test`).
- `frontend` — React + TypeScript + Vite, Freighter for signing.
  Simulation-first writes: every transaction simulates before the wallet
  opens, so a doomed call is rejected with a plain message and never
  reaches signing. Signing refuses any network but testnet; buttons are
  role-aware per connected address; reads need no wallet.
  **88 frontend unit tests**, all passing (`npm test` in `frontend/`).
- A full 8-case browser E2E pass (**156 checks**) covers wallet-free
  reads, deep links, every Freighter wallet state, create-form
  validation, role gating, simulation-first rejections, failure
  surfaces, and layout states. The verification scripts live in
  `frontend/scripts/`.

Run locally:

```sh
cd frontend
npm install
npm run dev
```

## Setup

Requirements: Rust 1.84+ with the `wasm32v1-none` target, and the Stellar CLI.

```sh
rustup target add wasm32v1-none
cargo test               # unit tests (host-side)
stellar contract build   # build the WASM contract
```

Deploy to testnet:

```sh
stellar keys generate --network testnet my-key
# fund the account with Friendbot, then:
stellar contract deploy \
  --wasm target/wasm32v1-none/release/agent_escrow.wasm \
  --source-account my-key \
  --network testnet \
  --alias agent-escrow
```

## Go-to-market

The first users are the people already paying agents and freelancers without
protection: bounty platforms, agent marketplaces and cross-border freelance
clients who today either pay upfront (and risk non-delivery) or pay after
(and make the worker carry the risk). AgentEscrow removes that trade-off for
the cost of a Stellar transaction.

Rollout plan:

1. **Now** — testnet demo with a Freighter frontend; share with agent-bounty
   and Web3 freelancer communities for feedback.
2. **Next** — mainnet launch for XLM and USDC escrows, a public milestone
   timeline page per escrow, and optional third-party arbiter approvals for
   disputed milestones.
3. **Later** — embeddable escrow links and an API so marketplaces can offer
   milestone escrow at checkout; revenue from an optional 0.5% release fee
   charged only on completed escrows, waived for the first cohort.

The builder is a first-time Stellar developer; this project is the first
Soroban contract they have shipped.

## AI assistance disclosure

Per the Stellar Hacks originality rules: this project's code was written with
AI assistance (Muse) during the hackathon build window, directed and
reviewed by the entrant. All contract code in this repository was written
from scratch for this hackathon.

## Licence

MIT — see [LICENSE](LICENSE).
