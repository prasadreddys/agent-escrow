// Freighter wallet connection and signing. Signing is testnet-only:
// the network is re-checked immediately before every signature, and a
// mainnet wallet is refused outright.
import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import { NETWORK_PASSPHRASE } from "../config";

export type WalletState =
  | { kind: "checking" }
  | { kind: "not-installed" }
  | { kind: "disconnected" }
  | { kind: "connected"; address: string; network: string; onTestnet: boolean }
  | { kind: "error"; message: string };

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "Wallet connection failed";
}

/** Initial state: installed? already allowed for this site? */
export async function detectWallet(): Promise<WalletState> {
  try {
    const connected = await isConnected();
    if (!connected.isConnected) return { kind: "not-installed" };
    const allowed = await isAllowed();
    if (!allowed.isAllowed) return { kind: "disconnected" };
    return await readConnectedState();
  } catch (error) {
    return { kind: "error", message: errorMessage(error) };
  }
}

async function readConnectedState(): Promise<WalletState> {
  const addressResult = await getAddress();
  if (addressResult.error || !addressResult.address) {
    return { kind: "disconnected" };
  }
  const networkResult = await getNetwork();
  const passphrase = networkResult.networkPassphrase ?? "";
  return {
    kind: "connected",
    address: addressResult.address,
    network: networkResult.network ?? "unknown",
    onTestnet: passphrase === NETWORK_PASSPHRASE,
  };
}

/** Prompt the user in Freighter to grant this site access. */
export async function connectWallet(): Promise<WalletState> {
  try {
    const connected = await isConnected();
    if (!connected.isConnected) return { kind: "not-installed" };
    const access = await requestAccess();
    if (access.error || !access.address) {
      return {
        kind: "error",
        message: access.error
          ? errorMessage(access.error)
          : "Access was not granted",
      };
    }
    return await readConnectedState();
  } catch (error) {
    return { kind: "error", message: errorMessage(error) };
  }
}

/**
 * Sign an assembled transaction XDR in Freighter. The network is
 * re-read immediately before signing: anything other than the testnet
 * passphrase is refused, so this app can never produce a mainnet
 * signature.
 */
export async function signWithFreighter(
  transactionXdr: string,
  expectedAddress: string,
): Promise<string> {
  const network = await getNetwork();
  if (network.error) {
    throw new Error(
      `Freighter could not report its network (${errorMessage(network.error)}). Nothing was signed; retry.`,
    );
  }
  if (network.networkPassphrase !== NETWORK_PASSPHRASE) {
    throw new Error(
      "Switch Freighter to Testnet before signing. This app never signs mainnet transactions.",
    );
  }
  const result = await signTransaction(transactionXdr, {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: expectedAddress,
  });
  if (result.error || !result.signedTxXdr) {
    throw new Error(
      result.error
        ? errorMessage(result.error)
        : "Signing was cancelled in Freighter.",
    );
  }
  if (result.signerAddress && result.signerAddress !== expectedAddress) {
    throw new Error(
      "Freighter signed with a different account than the connected one. Reconnect and retry.",
    );
  }
  return result.signedTxXdr;
}
