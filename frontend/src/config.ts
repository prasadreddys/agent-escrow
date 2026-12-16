// AgentEscrow frontend configuration.
// Testnet only. Mainnet deployment is a separate, explicitly approved step
// and is not wired anywhere in this app.
import { Networks } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const CONTRACT_ID =
  "CDFL5XMYYIS4JNSTN7MUIRLF3DPH7OUWEG75XTTTUCD4HUE6BDG35ENK";
export const EXPLORER_BASE = "https://stellar.expert/explorer/testnet";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

/**
 * Read-only simulations still need a source account for the transaction
 * envelope. This is the contract creator's public testnet address; it is
 * used only as the simulation source and never signs anything here.
 */
export const SIMULATION_SOURCE =
  "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU";

/** The seeded demo escrow created during the stage 1 lifecycle run. */
export const DEMO_ESCROW_ID = 1;

/** Cap list reads at the latest N escrows (testnet state is small). */
export const MAX_LIST_ESCROWS = 20;
