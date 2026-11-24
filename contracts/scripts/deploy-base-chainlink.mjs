// Deployed contracts/deployments/base-chainlink.json on 24 Nov 2026. Deploys ChainlinkIndexSeller on Base mainnet from the relayer key in morty's env, lists contracts/chainlink-companies.json,
// reads every listing back, and prints the deployment as JSON. Run on morty from ~/turtle-lookup (for its viem), with the
// artifact and the listing file in one directory: node deploy-base-chainlink.mjs <dir>. The key never leaves morty.
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, formatEther, http, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

const dir = process.argv[2];
const artifact = JSON.parse(readFileSync(`${dir}/ChainlinkIndexSeller.json`, 'utf8'));
const companies = JSON.parse(readFileSync(`${dir}/chainlink-companies.json`, 'utf8'));
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const MAX_AGE = 90_000n; // 25 h: the feeds' heartbeat is 24 h
const key = process.env.TURTLE_RELAYER_KEY ?? '';
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
const transport = http('https://mainnet.base.org');
const pub = createPublicClient({ chain: base, transport });
const wallet = createWalletClient({ account, chain: base, transport });
const start = await pub.getBalance({ address: account.address });

const deployHash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args: [USDC, MAX_AGE] });
const deployed = await pub.waitForTransactionReceipt({ hash: deployHash });
if (deployed.status !== 'success' || !deployed.contractAddress) throw new Error(`deploy failed: ${deployHash}`);
const seller = deployed.contractAddress;

const listHash = await wallet.writeContract({ address: seller, abi: artifact.abi, functionName: 'list', args: [
  companies.map(c => c.id), companies.map(c => c.stockName), companies.map(c => c.symbol),
  companies.map(c => c.marketFeed), companies.map(c => c.alwaysOnFeed ?? zeroAddress)] });
const listed = await pub.waitForTransactionReceipt({ hash: listHash });
if (listed.status !== 'success') throw new Error(`listing failed: ${listHash}`);

for (const c of companies) {
  const [marketFeed, alwaysOnFeed, name, symbol] = await pub.readContract({ address: seller, abi: artifact.abi, functionName: 'listings', args: [c.id] });
  if (marketFeed.toLowerCase() !== c.marketFeed.toLowerCase() || alwaysOnFeed.toLowerCase() !== (c.alwaysOnFeed ?? zeroAddress).toLowerCase()
    || name !== c.stockName || symbol !== c.symbol) throw new Error(`listing ${c.id} (${c.ticker}) reads back wrong`);
}
const owner = await pub.readContract({ address: seller, abi: artifact.abi, functionName: 'owner' });
const spent = start - await pub.getBalance({ address: account.address });
console.log(JSON.stringify({ chainId: 8453, token: USDC, seller, owner, maxAge: Number(MAX_AGE), companies: companies.length,
  deployTransaction: deployHash, listTransaction: listHash, deployedAt: new Date().toISOString(), spentEth: formatEther(spent) }, null, 2));
