# AgentEscrow frontend

Milestone escrow for paying AI agents and freelancers on Stellar. This is
the web frontend for the AgentEscrow Soroban contract in
`../contracts/agent-escrow`. Testnet only; no real funds move here.

Built for Stellar Hacks: Full Orbit (build window 14–30 Dec 2026) with AI
assistance, disclosed here per the hackathon rules.

## Live demo

https://agent-escrow-bv4.pages.dev — escrow #1 (Completed, 3 XLM) is
visible on load with no wallet; `?escrow=2` shows the refund lifecycle
(1 XLM paid, 2 XLM refunded), `?escrow=3` a cancelled escrow, and
`?escrow=4` an escrow created and signed in Freighter through the demo
itself.

## What works today

- Wallet-free live reads from Stellar testnet: escrow list, escrow
  detail with milestone timeline, remaining amount. Every read is a free
  Soroban simulation; no wallet or fees needed to browse.
- Deep links by escrow id (`?escrow=1` opens the seeded demo escrow).
- Freighter connect: extension detection, access request, connected
  address and network display, testnet warning when Freighter is on
  another network.
- Full write path: create form with validation (worker address,
  1–20 milestones, positive amounts, future non-decreasing deadlines),
  fund, cancel, approve, release (client pays or worker claims), and
  refund with the reclaimable amount shown. Buttons are role-aware:
  each party sees only the actions it can take.
- Every write simulates first, so a call the contract would reject
  never reaches the wallet; contract errors map to plain messages.
  Signing re-checks the network and refuses anything but testnet.
  After sending, the app polls to confirmation, tolerates transient
  status-check failures, and links the transaction on StellarExpert.
- Horizon balance shown before funding, with a Friendbot top-up hint
  when the wallet is short.
- Amounts in XLM with 7-decimal stroop precision; deadlines as dates
  with countdowns.

## Design

The interface is built around one idea: the escrow is a vault you can
watch. Deep ink background with a warm radial glow and a faint
engineering grid; a single molten-amber signature colour for money in
motion; glass panels with hairline borders. Space Grotesk carries
headings and figures, Inter the text, JetBrains Mono the ledger
numbers and addresses (all self-hosted variable fonts, bundled with
the app).

- A vault-dial wordmark and a live totals strip (escrows on chain,
  XLM in the vault, paid out, refunded) computed from contract reads.
- Escrow cards with a milestone progress rail: one segment per
  milestone, sized by amount, coloured by state (paid amber, approved
  ice, awaiting grey, refunded violet).
- Detail view with a state-matched amount caption ("XLM in the
  vault", "XLM paid in full"), a four-cell money split, and a
  milestone timeline with human countdowns that turn amber inside
  24 hours and red once a deadline passes undelivered.
- A three-step create flow (name the worker, set the milestones,
  seal the vault) with a live total and a funding coverage bar that
  compares wallet balance against the escrow total before signing.
- Transaction feedback as a four-phase stepper (simulate, sign, send,
  confirm). Skeleton loading, designed empty and error states,
  visible focus rings, and `prefers-reduced-motion` support
  throughout. Fully responsive down to phone widths.

## Try the write path on testnet

1. Install Freighter, switch it to Testnet, and fund the account free
   with Friendbot (testnet XLM only).
2. Open the demo, connect Freighter, and create an escrow naming a
   second testnet address as the worker, with one or two milestones.
3. Fund it, approve a milestone, then release it — or connect as the
   worker and claim the approved milestone directly.
4. Let a milestone deadline pass undelivered and refund the remainder.

## Tests

88 unit tests (vitest): formatting, read parsing, role gating and
create-form validation, the wallet state machine, and the invoke
state machine including network-failure handling and the
missing-account versus outage distinction. `npm test` runs them;
`npx tsc --noEmit` type-checks. `scripts/audit-simulations.mjs`
additionally simulates every contract call against the deployed
testnet contract (22 cases, expected-failure guards included)
without sending anything. A full 8-case browser E2E pass (156
checks) covers wallet states, role gating, failure surfaces, and
layout states against the production build.

## Run it

```bash
cd frontend
npm install
npm run dev      # local dev server
npm test         # vitest unit tests
npm run build    # production build into dist/
npm run preview  # serve the production build
```

Requires Node 22+ (`@stellar/stellar-sdk` v17). Configuration lives in
`src/config.ts`: testnet RPC URL, network passphrase, contract id.

## Stellar usage

- Soroban contract calls via `@stellar/stellar-sdk`: `escrow_count`,
  `get_escrow`, `remaining_amount` run as simulations against
  `https://soroban-testnet.stellar.org`.
- Native XLM moves through its Stellar Asset Contract; the SAC id is
  computed at runtime with `Asset.native().contractId(passphrase)`.
- Freighter via `@stellar/freighter-api` (`isConnected`, `isAllowed`,
  `requestAccess`, `getAddress`, `getNetwork`). Note: Freighter's API
  package was renamed to `@stellar/varial-sdk`; `freighter-api` remains
  the widely compatible choice.
- Contract (testnet): `CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK`

## Layout

- `src/config.ts` — RPC, passphrase, contract id, explorer base
- `src/stellar/escrow.ts` — read calls, response parsing, error mapping
- `src/stellar/wallet.ts` — Freighter connection and testnet-only signing
- `src/stellar/invoke.ts` — shared simulate/assemble/sign/send/poll path
- `src/stellar/write.ts` — typed write wrappers, argument encoding
- `src/stellar/balance.ts` — Horizon native balance
- `src/lib/` — types, formatting, role gating, validation, unit tests
- `src/components/` — connect bar, escrow views, create form, actions

MIT licence, same as the contract.
