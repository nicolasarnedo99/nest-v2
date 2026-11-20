// Spike for Nest v2: one UserOperation on Sepolia whose gas is paid in USDC through Circle Paymaster.
// A throwaway WDK account (seed in memory only, never printed) delegates to the Simple7702Account WDK uses,
// signs a USDC permit for the paymaster and the UserOperation, and Pimlico's public bundler submits it.
// Then it checks that an EIP-3009 signature from the delegated account verifies against USDC (ERC-1271 path).
// Fund the printed address from faucet.circle.com (Ethereum Sepolia) while it waits.
//
//   npx tsx scripts/spike-circle-paymaster.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { concat, createPublicClient, decodeErrorResult, encodeFunctionData, parseAbi, encodePacked, erc20Abi, formatUnits, hexToBigInt, http, parseUnits, toHex, type Hex } from 'viem';
import { english, generateMnemonic } from 'viem/accounts';
import { sepolia } from 'viem/chains';
// The phone's packages, installed only under mobile/, so the spike runs the exact versions the app ships.
// @ts-expect-error plain JavaScript package without types for this path
import WalletManagerEvm from '../mobile/node_modules/@tetherto/wdk-wallet-evm/index.js';
// Resolved from the phone's node_modules (abstractionkit 0.4.3).
import { Simple7702Account, sendJsonRpcRequest } from '../mobile/node_modules/abstractionkit/dist/index.mjs';

const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const BUNDLER = process.env.SPIKE_BUNDLER ?? 'https://public.pimlico.io/v2/11155111/rpc';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as const;
const PAYMASTER = '0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966' as const;
const DELEGATE = '0xe6Cae83BdE06E4c305530e199D7217f42808555B' as const;
const PERMIT_CAP = parseUnits('10', 6); // the paymaster reserves the worst-case gas cost (~3 USDC at 1.2 gwei) in USDC, then refunds; it charges actual cost
const SEND = parseUnits('0.01', 6);

const client = createPublicClient({ chain: sepolia, transport: http(RPC) });
if (await client.getChainId() !== sepolia.id) throw new Error('RPC is not Sepolia');
const usdcAbi = [...erc20Abi,
  { type: 'function', name: 'version', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'nonces', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'transferWithAuthorization', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'address' },
    { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes' }], outputs: [] }] as const;
const read = <T>(functionName: string, args: unknown[] = []) =>
  client.readContract({ address: USDC, abi: usdcAbi, functionName: functionName as never, args: args as never }) as Promise<T>;
const name = await read<string>('name');
const version = await read<string>('version');
const domain = { name, version, chainId: sepolia.id, verifyingContract: USDC };
console.log(`USDC domain: "${name}" version "${version}"`);

// SPIKE_SEED_FILE keeps the throwaway seed between runs (a failed run must not strand faucet USDC); never printed.
const seedFile = process.env.SPIKE_SEED_FILE;
const seed = seedFile && existsSync(seedFile) ? readFileSync(seedFile, 'utf8').trim() : generateMnemonic(english);
if (seedFile && !existsSync(seedFile)) writeFileSync(seedFile, seed, { mode: 0o600 });
const wallet = new WalletManagerEvm(seed, { provider: RPC });
const account = await wallet.getAccount(0);
const owner = await account.getAddress() as Hex;
const balance = () => read<bigint>('balanceOf', [owner]);
console.log(`\nThrowaway address: ${owner}\nSend it USDC from https://faucet.circle.com (Ethereum Sepolia). Waiting up to 20 min...`);
for (let waited = 0; await balance() < PERMIT_CAP; waited += 10) {
  if (waited >= 1200) throw new Error('No USDC after 20 minutes');
  await new Promise(done => setTimeout(done, 10_000));
}
const before = await balance();
console.log(`Funded: ${formatUnits(before, 6)} USDC, ${formatUnits(await client.getBalance({ address: owner }), 18)} ETH`);

// The permit lets the paymaster pull up to PERMIT_CAP USDC for gas.
const permitSignature = await account.signTypedData({ domain, types: { Permit: [
  { name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
  message: { owner, spender: PAYMASTER, value: PERMIT_CAP, nonce: await read<bigint>('nonces', [owner]), deadline: 2n ** 256n - 1n } }) as Hex;
const paymasterData = encodePacked(['uint8', 'address', 'uint256', 'bytes'], [0, USDC, PERMIT_CAP, permitSignature]);
const paymasterFields = { paymaster: PAYMASTER, paymasterVerificationGasLimit: BigInt(process.env.SPIKE_PM_VGL ?? 200000), paymasterPostOpGasLimit: 35000n, paymasterData };

const auth = await account.signAuthorization({ address: DELEGATE });
const eip7702Auth = { chainId: BigInt(auth.chainId), address: auth.address, nonce: BigInt(auth.nonce),
  yParity: Number(auth.signature.yParity) === 0 ? '0x0' : '0x1', r: auth.signature.r, s: auth.signature.s };

// Pimlico wants its own gas price; other bundlers get abstractionkit's default (from the RPC).
const fees = BUNDLER.includes('pimlico')
  ? await (async () => { const { fast } = await sendJsonRpcRequest(BUNDLER, 'pimlico_getUserOperationGasPrice', []) as unknown as { fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } };
    return { maxFeePerGas: hexToBigInt(fast.maxFeePerGas), maxPriorityFeePerGas: hexToBigInt(fast.maxPriorityFeePerGas) }; })()
  : {};
const smart = new Simple7702Account(owner);
const transfer = { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [owner, SEND] }) };
// abstractionkit presets paymaster fields for estimation only on EntryPoint v0.9, so build unestimated, add the paymaster, then estimate.
const op = await smart.createUserOperation([transfer], RPC, BUNDLER, { eip7702Auth, skipGasEstimation: true, ...fees });
Object.assign(op, paymasterFields);
const [preVerificationGas, verificationGasLimit, callGasLimit] = await smart.estimateUserOperationGas(op, BUNDLER);
// Pimlico's estimate (304k) fell short of its own send-time check for the EIP-8037 state gas reservoir (392k), so add 40%.
Object.assign(op, { preVerificationGas: preVerificationGas * 140n / 100n, verificationGasLimit: verificationGasLimit + 55000n, callGasLimit }); // +55k as abstractionkit adds itself
const maxGasWei = (op.callGasLimit + op.verificationGasLimit + op.preVerificationGas + paymasterFields.paymasterVerificationGasLimit + paymasterFields.paymasterPostOpGasLimit) * op.maxFeePerGas;
console.log(`UserOperation built: max gas ${formatUnits(maxGasWei, 18)} ETH at ${formatUnits(op.maxFeePerGas, 9)} gwei`);

op.signature = await smart.signUserOperationWithSigner(op, { address: owner,
  signTypedData: ({ domain: d, types, message }: { domain: object; types: Record<string, unknown>; message: object }) => {
    const { EIP712Domain: _, ...rest } = types; // ethers derives the domain type itself
    return account.signTypedData({ domain: d, types: rest, message });
  } }, BigInt(sepolia.id));

// SPIKE_SIMULATE=1: run the bundler's final step ourselves (handleOps with the 7702 authorization, eth_call only) and print why it reverts.
if (process.env.SPIKE_SIMULATE) {
  const u128 = (high: bigint, low: bigint) => toHex((high << 128n) | low, { size: 32 });
  const packed = { sender: op.sender as Hex, nonce: op.nonce, initCode: op.factory ? concat([op.factory as Hex, (op.factoryData ?? '0x') as Hex]) : '0x',
    callData: op.callData as Hex, accountGasLimits: u128(op.verificationGasLimit, op.callGasLimit), preVerificationGas: op.preVerificationGas,
    gasFees: u128(op.maxPriorityFeePerGas, op.maxFeePerGas),
    paymasterAndData: concat([PAYMASTER, toHex(paymasterFields.paymasterVerificationGasLimit, { size: 16 }), toHex(paymasterFields.paymasterPostOpGasLimit, { size: 16 }), paymasterData]),
    signature: op.signature as Hex };
  const entryPointAbi = parseAbi(['struct P { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
    'function handleOps(P[] ops, address beneficiary)', 'error FailedOp(uint256 opIndex, string reason)', 'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)']);
  console.log(`factory ${op.factory}, nonce ${op.nonce}, vgl ${op.verificationGasLimit}, cgl ${op.callGasLimit}, pvg ${op.preVerificationGas}`);
  try {
    await client.call({ account: '0x000000000000000000000000000000000000dEaD', to: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108', gas: 3_000_000n,
      data: encodeFunctionData({ abi: entryPointAbi, functionName: 'handleOps', args: [[packed], '0x000000000000000000000000000000000000dEaD'] }),
      authorizationList: [{ address: DELEGATE, chainId: sepolia.id, nonce: Number(eip7702Auth.nonce), r: eip7702Auth.r as Hex, s: eip7702Auth.s as Hex, yParity: Number(eip7702Auth.yParity) }] });
    console.log('handleOps simulation: OK');
  } catch (error) {
    const data = ((error as { walk?: (f: (e: unknown) => boolean) => { data?: Hex } }).walk?.(e => typeof (e as { data?: unknown }).data === 'string'))?.data;
    console.log(data ? decodeErrorResult({ abi: entryPointAbi, data }) : (error as Error).message.split('\n').slice(0, 4).join(' | '));
    if (data) try { const inner = decodeErrorResult({ abi: entryPointAbi, data }).args?.[2] as Hex | undefined; if (inner) console.log('inner', inner); } catch { /* not FailedOpWithRevert */ }
  }
  wallet.dispose();
  process.exit(0);
}
const sent = await smart.sendUserOperation(op, BUNDLER);
console.log(`UserOperation ${sent.userOperationHash}`);
const receipt = await sent.included(300, 15); // poll every 15 s: the public bundlers rate-limit
if (!receipt) throw new Error('UserOperation not included after 180 s');
const after = await balance();
console.log(`Transaction https://sepolia.etherscan.io/tx/${receipt.receipt.transactionHash} (${receipt.success ? 'success' : 'FAILED'})`);
console.log(`actualGasCost ${formatUnits(BigInt(receipt.actualGasCost), 18)} ETH; USDC charged for gas: ${formatUnits(before - after, 6)} (the transfer went to itself)`);
console.log(`Delegated: ${(await client.getCode({ address: owner }))?.toLowerCase() === `0xef0100${DELEGATE.slice(2).toLowerCase()}`}`);

// EIP-3009 from the now-delegated account: USDC must verify it through ERC-1271. eth_call only, nothing is sent.
const now = BigInt(Math.floor(Date.now() / 1000));
const transferAuth = { from: owner, to: PAYMASTER, value: SEND, validAfter: 0n, validBefore: now + 600n, nonce: toHex(crypto.getRandomValues(new Uint8Array(32))) };
const authSignature = await account.signTypedData({ domain, types: { TransferWithAuthorization: [
  { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] }, message: transferAuth }) as Hex;
try {
  await client.simulateContract({ address: USDC, abi: usdcAbi, functionName: 'transferWithAuthorization', account: PAYMASTER,
    args: [owner, transferAuth.to, transferAuth.value, transferAuth.validAfter, transferAuth.validBefore, transferAuth.nonce, authSignature] });
  console.log('EIP-3009 from the delegated account: verifies');
} catch (error) {
  console.log(`EIP-3009 from the delegated account: REJECTED (${(error as Error).message.split('\n')[0]})`);
  process.exitCode = 1;
}
wallet.dispose();
if (!receipt.success) process.exit(1);
