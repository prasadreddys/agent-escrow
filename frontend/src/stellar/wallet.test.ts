// E2E case 2 (Freighter states) pinned at the state-machine level:
// not-installed, disconnected, connected on testnet, connected off
// testnet, connect grant/refusal, and the testnet-only signing guard.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Networks } from "@stellar/stellar-sdk";

const freighter = vi.hoisted(() => ({
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  requestAccess: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => freighter);

import { connectWallet, detectWallet, signWithFreighter } from "./wallet";

const ADDRESS = "GBGOPHWTKFAKUSGBFVAWM76RMLXWMOZUXJFTTYN6PNHOB3XOYCYLX6RL";
const OTHER = "GBM7SXHU5KSZZJ3K22HIEXMCXXJIYHYWZQ4CG7KUZJ5R56PVUGSVILXU";

function onTestnet() {
  freighter.getNetwork.mockResolvedValue({
    network: "TESTNET",
    networkPassphrase: Networks.TESTNET,
  });
}

function onMainnet() {
  freighter.getNetwork.mockResolvedValue({
    network: "PUBLIC",
    networkPassphrase: Networks.PUBLIC,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("detectWallet", () => {
  it("reports not-installed when Freighter is absent", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: false });
    await expect(detectWallet()).resolves.toEqual({ kind: "not-installed" });
  });

  it("reports disconnected when the site is not allowed yet", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.isAllowed.mockResolvedValue({ isAllowed: false });
    await expect(detectWallet()).resolves.toEqual({ kind: "disconnected" });
  });

  it("reports connected on testnet with address and testnet flag", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.isAllowed.mockResolvedValue({ isAllowed: true });
    freighter.getAddress.mockResolvedValue({ address: ADDRESS });
    onTestnet();
    await expect(detectWallet()).resolves.toEqual({
      kind: "connected",
      address: ADDRESS,
      network: "TESTNET",
      onTestnet: true,
    });
  });

  it("reports connected off testnet when Freighter is on mainnet", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.isAllowed.mockResolvedValue({ isAllowed: true });
    freighter.getAddress.mockResolvedValue({ address: ADDRESS });
    onMainnet();
    await expect(detectWallet()).resolves.toEqual({
      kind: "connected",
      address: ADDRESS,
      network: "PUBLIC",
      onTestnet: false,
    });
  });

  it("falls back to disconnected when no address comes back", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.isAllowed.mockResolvedValue({ isAllowed: true });
    freighter.getAddress.mockResolvedValue({
      address: "",
      error: { code: -1, message: "no account" },
    });
    await expect(detectWallet()).resolves.toEqual({ kind: "disconnected" });
  });

  it("surfaces a thrown wallet error as the error state", async () => {
    freighter.isConnected.mockRejectedValue(new Error("boom"));
    await expect(detectWallet()).resolves.toEqual({
      kind: "error",
      message: "boom",
    });
  });
});

describe("connectWallet", () => {
  it("reports not-installed without prompting when Freighter is absent", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: false });
    await expect(connectWallet()).resolves.toEqual({ kind: "not-installed" });
    expect(freighter.requestAccess).not.toHaveBeenCalled();
  });

  it("connects after the user grants access", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.requestAccess.mockResolvedValue({ address: ADDRESS });
    freighter.getAddress.mockResolvedValue({ address: ADDRESS });
    onTestnet();
    await expect(connectWallet()).resolves.toEqual({
      kind: "connected",
      address: ADDRESS,
      network: "TESTNET",
      onTestnet: true,
    });
  });

  it("reports the wallet's message when access is refused", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.requestAccess.mockResolvedValue({
      address: "",
      error: { code: -4, message: "User declined access" },
    });
    await expect(connectWallet()).resolves.toEqual({
      kind: "error",
      message: "User declined access",
    });
  });
});

describe("signWithFreighter", () => {
  it("refuses to sign on mainnet and never opens the signing prompt", async () => {
    onMainnet();
    await expect(signWithFreighter("AAAA", ADDRESS)).rejects.toThrow(
      "Switch Freighter to Testnet before signing",
    );
    expect(freighter.signTransaction).not.toHaveBeenCalled();
  });

  it("refuses when Freighter cannot report its network", async () => {
    freighter.getNetwork.mockResolvedValue({
      network: "",
      networkPassphrase: "",
      error: { code: -1, message: "wallet locked" },
    });
    await expect(signWithFreighter("AAAA", ADDRESS)).rejects.toThrow(
      "could not report its network",
    );
    expect(freighter.signTransaction).not.toHaveBeenCalled();
  });

  it("signs on testnet and returns the signed XDR", async () => {
    onTestnet();
    freighter.signTransaction.mockResolvedValue({
      signedTxXdr: "SIGNED",
      signerAddress: ADDRESS,
    });
    await expect(signWithFreighter("AAAA", ADDRESS)).resolves.toBe("SIGNED");
    expect(freighter.signTransaction).toHaveBeenCalledWith("AAAA", {
      networkPassphrase: Networks.TESTNET,
      address: ADDRESS,
    });
  });

  it("rejects a signature from a different account", async () => {
    onTestnet();
    freighter.signTransaction.mockResolvedValue({
      signedTxXdr: "SIGNED",
      signerAddress: OTHER,
    });
    await expect(signWithFreighter("AAAA", ADDRESS)).rejects.toThrow(
      "different account",
    );
  });

  it("surfaces a rejected signature with the wallet's message", async () => {
    onTestnet();
    freighter.signTransaction.mockResolvedValue({
      signedTxXdr: "",
      signerAddress: "",
      error: { code: -4, message: "User rejected the request" },
    });
    await expect(signWithFreighter("AAAA", ADDRESS)).rejects.toThrow(
      "User rejected the request",
    );
  });

  it("treats a silent cancel as a cancellation", async () => {
    onTestnet();
    freighter.signTransaction.mockResolvedValue({
      signedTxXdr: "",
      signerAddress: "",
    });
    await expect(signWithFreighter("AAAA", ADDRESS)).rejects.toThrow(
      "Signing was cancelled in Freighter.",
    );
  });
});
