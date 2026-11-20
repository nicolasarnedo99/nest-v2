// Spike for Nest v2 on Arc testnet: a plain WDK EVM account (the phone's package) pays its own gas in USDC,
// Arc's native gas token, with an ordinary transaction, and its EIP-3009 signature verifies against USDC.
// SPIKE_SEED_FILE keeps the throwaway seed between runs so a failed run can't strand faucet USDC; never printed.
// Fund the printed address from faucet.circle.com (Arc Testnet) while it waits.
//
//   SPIKE_SEED_FILE=<path> npx tsx scripts/spike-arc.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, defineChain, encodeFunctionData, erc20Abi, formatUnits, http, parseAbi, parseGwei, parseUnits, toHex, type Hex } from 'viem';
import { english, generateMnemonic } from 'viem/accounts';
// @ts-expect-error plain JavaScript package without types for this path
import WalletManagerEvm from '../mobile/node_modules/@tetherto/wdk-wallet-evm/index.js';

const RPC = 'https://rpc.testnet.arc.io';
const arc = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const USDC = '0x3600000000000000000000000000000000000000' as const; // ERC-20 interface of the native USDC, 6 decimals
const SEND = parseUnits('0.01', 6);
const MAX_FEE = parseGwei('40'); // Arc drops transactions under its 20 gwei base fee floor without a receipt

const client = createPublicClient({ chain: arc, transport: http(RPC) });
if (await client.getChainId() !== arc.id) throw new Error('RPC is not Arc testnet');
const usdcAbi = [...erc20Abi, ...parseAbi(['function version() view returns (string)',
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)'])];
const name = await client.readContract({ address: USDC, abi: usdcAbi, functionName: 'name' });
const version = await client.readContract({ address: USDC, abi: usdcAbi, functionName: 'version' });
const domain = { name, version, chainId: arc.id, verifyingContract: USDC };
console.log(`USDC domain: "${name}" version "${version}", base fee ${formatUnits((await client.getBlock()).baseFeePerGas ?? 0n, 9)} gwei`);

const seedFile = process.env.SPIKE_SEED_FILE;
if (!seedFile) throw new Error('Set SPIKE_SEED_FILE so the throwaway seed survives a failed run');
const seed = existsSync(seedFile) ? readFileSync(seedFile, 'utf8').trim() : generateMnemonic(english);
if (!existsSync(seedFile)) writeFileSync(seedFile, seed, { mode: 0o600 });
// transactionMaxFee is in wei of the native token, which on Arc is USDC: 0.01 USDC.
const wallet = new WalletManagerEvm(seed, { provider: RPC, transactionMaxFee: parseUnits('0.01', 18) });
const account = await wallet.getAccount(0);
const owner = await account.getAddress() as Hex;
const balance = () => client.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [owner] });
console.log(`\nThrowaway address: ${owner}\nSend it USDC from https://faucet.circle.com (Arc Testnet). Waiting up to 20 min...`);
for (let waited = 0; await balance() < parseUnits('1', 6); waited += 10) {
  if (waited >= 1200) throw new Error('No USDC after 20 minutes');
  await new Promise(done => setTimeout(done, 10_000));
}
const before = await client.getBalance({ address: owner });
console.log(`Funded: ${formatUnits(before, 18)} USDC (native view), ${formatUnits(await balance(), 6)} USDC (ERC-20 view)`);

const started = Date.now();
const { hash, fee } = await account.sendTransaction({ to: USDC, value: 0n, maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [owner, SEND] }) });
const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
const after = await client.getBalance({ address: owner });
console.log(`Transaction https://explorer.testnet.arc.io/tx/${hash} (${receipt.status}, ${(Date.now() - started) / 1000} s)`);
console.log(`Gas: ${receipt.gasUsed} at ${formatUnits(receipt.effectiveGasPrice, 9)} gwei = ${formatUnits(before - after, 18)} USDC (WDK quoted ${formatUnits(BigInt(fee), 18)})`);

// EIP-3009, as the phone signs x402 payments; eth_call only, nothing is sent.
const transferAuth = { from: owner, to: USDC, value: SEND, validAfter: 0n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 600),
  nonce: toHex(crypto.getRandomValues(new Uint8Array(32))) };
const signature = await account.signTypedData({ domain, types: { TransferWithAuthorization: [
  { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] }, message: transferAuth }) as Hex;
try {
  await client.simulateContract({ address: USDC, abi: usdcAbi, functionName: 'transferWithAuthorization', account: '0x1111111111111111111111111111111111111111', // not 0x…dEaD: Arc's USDC rejects it
    args: [owner, '0x1111111111111111111111111111111111111111', transferAuth.value, transferAuth.validAfter, transferAuth.validBefore, transferAuth.nonce, signature] });
  console.log('EIP-3009 signed by WDK: verifies');
} catch (error) {
  console.log(`EIP-3009 signed by WDK: REJECTED (${(error as Error).message.split('\n')[0]})`);
  process.exitCode = 1;
}
wallet.dispose();
if (receipt.status !== 'success') process.exit(1);
