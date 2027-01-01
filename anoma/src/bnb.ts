// AnomaPay's published contracts on BNB mainnet. Fixed here rather than taken
// from its server, so a wrong or hostile server cannot point payments elsewhere.
// Sources: crates/bindings/deployments.json in github.com/anoma/pa-evm and
// github.com/anoma/anomapay-erc20-forwarder. `npm run test:live` checks them on chain.

import type { Token } from "@scrip/core";
import type { Address, Hex } from "viem";

export const BNB = {
  chainId: 56,
  adapter: "0x96F77C57a9fD3C3bD9fa249dEd3D81335BFD053b",
  forwarder: "0x4902fDf89CaA9F5957892367FE6ef2fa65Daa607",
  /** Identifies the transfer rules that a note follows. */
  transferLogic: "0xbcab4a348e091a47923a602d09d79077ff8a31f227355c9acdf628b6900db9f3",
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  tokens: {
    USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    USDT: "0x55d398326f99059fF775485246999027B3197955",
  },
} as const satisfies { chainId: number; adapter: Address; forwarder: Address; transferLogic: Hex; permit2: Address; tokens: Record<Token, Address> };
