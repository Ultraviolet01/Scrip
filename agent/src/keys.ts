// Every key the agent uses comes from one 32-byte secret, so one backup is enough
// to recover the money. Whoever has it can spend the agent's balance and read its records.

import { createUserKeyring, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import { hkdfSync } from "node:crypto";
import { bytesToHex, type LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export interface Keys {
  /** Encrypts the records on disk. */
  state: Uint8Array;
  /** Picks when payments go out. */
  timing: Uint8Array;
  /** The public BNB wallet that draws the allowance and deposits it. */
  account: LocalAccount;
  /** The private AnomaPay balance. Call `startSdk` first. */
  keyring: () => UserKeyring;
}

export function deriveKeys(secret: string): Keys {
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(secret)) throw new Error("the secret must be 64 hex characters");
  const from = Buffer.from(secret.replace(/^0x/, ""), "hex");
  const key = (use: string) => new Uint8Array(hkdfSync("sha256", from, "", `scrip/v1/${use}`, 32));
  return { state: key("state"), timing: key("timing"), account: privateKeyToAccount(bytesToHex(key("bnb-wallet"))), keyring: () => createUserKeyring(key("anomapay")) };
}
