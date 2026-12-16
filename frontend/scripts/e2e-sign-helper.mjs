// Signing helper for the cases 6-8 E2E (16 Dec 2026). Lets the
// Playwright Freighter stub perform REAL testnet signatures with a
// throwaway keypair generated for the run, so the production write
// path (simulate -> sign -> send -> confirm) is exercised end to end
// in the browser without the Freighter extension.
//
// Usage:
//   node e2e-sign-helper.mjs keygen
//     -> {"publicKey":"G...","secret":"S..."} (testnet throwaway)
//   node e2e-sign-helper.mjs sign   (stdin: {"secret":"S...","xdr":"..."})
//     -> signed transaction XDR (base64)
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";

const cmd = process.argv[2];

if (cmd === "keygen") {
  const kp = Keypair.random();
  console.log(JSON.stringify({ publicKey: kp.publicKey(), secret: kp.secret() }));
} else if (cmd === "sign") {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
  const { secret, xdr } = JSON.parse(input);
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  tx.sign(Keypair.fromSecret(secret));
  console.log(tx.toXDR());
} else {
  console.error("unknown command");
  process.exit(1);
}
