// Where the app links a transaction. On Arc's explorer (Blockscout) the token-transfers tab lists what moved: the USDC paid
// or received and, for a buy, the stand-in share minted. Etherscan has no anchor for a transaction's token transfers, but its overview lists them.
export const txUrl = (transaction: string, arc: boolean) =>
  arc ? `https://explorer.testnet.arc.io/tx/${transaction}?tab=token_transfers` : `https://sepolia.etherscan.io/tx/${transaction}`;
// A buy on Base mainnet, from the Pyth seller.
export const baseTxUrl = (transaction: string) => `https://basescan.org/tx/${transaction}`;
