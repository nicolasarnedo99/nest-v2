// Copies into the app the two things it shares with the Mac build, so the
// phone runs exactly what was measured in FINDINGS.md:
//   turtle.config.json         the prompt, the JSON schema, the settings, the Arc testnet USDC and
//                              index seller the phone pays (contracts/deployments/arc-index.json, see
//                              stocks.mjs), and the ERC-8004 agents of the paid lookup, the demo shop
//                              and the Bitrefill mirror it may call (registered on Sepolia, read only)
//   assets/turtle-adapter.gguf the Qwen3.5 2B adapter that reads Chat (the app's merchant decisions use EmbeddingGemma);
//                              run-2b-mixed-v2-lr1e5, retrained 23 Nov 2026 (tasks/chat-adapter-retrain.md); run-2b-mixed was the first
// Run with `npm run sync` after retraining, and before the first build.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMPANIES, DEMO_ORDER, GENERATION, SYSTEM, responseFormat } from '../../classifier/lib.mjs';
import { indexSeller } from './stocks.mjs';

const here = name => fileURLToPath(new URL(name, import.meta.url));
const optional = path => existsSync(here(path)) ? JSON.parse(readFileSync(here(path), 'utf8')) : undefined;
// The Sepolia stock seller is not paid any more: its stocks only keep the short company names (see stocks.mjs).
const stockDeployment = JSON.parse(readFileSync(here('../../contracts/deployments/sepolia.json'), 'utf8'));
const arc = JSON.parse(readFileSync(here('../../contracts/deployments/arc-index.json'), 'utf8'));
const ARC_USDC = '0x3600000000000000000000000000000000000000';
if (arc.chainId !== 5042002 || arc.token.toLowerCase() !== ARC_USDC) throw new Error('arc-index.json is not the index seller for USDC on Arc testnet');
const { chainId, token } = arc;
const { seller, sellerKind, stocks, tickers } = indexSeller(arc, optional('../assets/brands.json')?.companies, stockDeployment.stocks);
// Base mainnet, real USDC: the Chainlink-priced seller, once deployed. The app shows "Buy on Base mainnet" only when this is set.
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const baseDeployment = optional('../../contracts/deployments/base-chainlink.json');
if (baseDeployment && (baseDeployment.chainId !== 8453 || baseDeployment.token.toLowerCase() !== BASE_USDC || baseDeployment.kind !== 'ChainlinkIndexSeller'))
  throw new Error('base-chainlink.json is not the Chainlink seller for USDC on Base mainnet');
// Base USDC signs EIP-712 as "USD Coin" version "2".
const baseChain = baseDeployment && { chainId: 8453, token: baseDeployment.token, seller: baseDeployment.seller, tokenName: 'USD Coin', tokenVersion: '2', sellerKind: 'chainlink' };
// The agents stay registered on the ERC-8004 registry on Sepolia; the phone only reads it there.
const REGISTRY_CHAIN = 11155111;
const lookupFile = here('../../contracts/deployments/lookup.json');
if (!existsSync(lookupFile)) throw new Error(`No lookup service at ${lookupFile}. Deploy it first (scripts/deploy-lookup.sh).`);
const lookup = JSON.parse(readFileSync(lookupFile, 'utf8'));
// The phone finds the URL and payTo through the registry, so only the agent is copied.
if (typeof lookup.registry !== 'string' || typeof lookup.agentId !== 'string' || !/^\d+$/.test(lookup.agentId) || lookup.chainId !== REGISTRY_CHAIN)
  throw new Error(`${lookupFile} needs a registry, a numeric agentId string and chainId ${REGISTRY_CHAIN}. Register the agent first (scripts/register-lookup-agent.ts).`);
const shopFile = here('../../contracts/deployments/shop.json');
if (!existsSync(shopFile)) throw new Error(`No demo shop at ${shopFile}. Deploy it first (scripts/deploy-lookup.sh).`);
const shop = JSON.parse(readFileSync(shopFile, 'utf8'));
if (typeof shop.registry !== 'string' || typeof shop.agentId !== 'string' || !/^\d+$/.test(shop.agentId) || shop.chainId !== REGISTRY_CHAIN)
  throw new Error(`${shopFile} needs a registry, a numeric agentId string and chainId ${REGISTRY_CHAIN}. Register the agent first (scripts/register-lookup-agent.ts --deployment contracts/deployments/shop.json).`);
const mirrorFile = here('../../contracts/deployments/mirror.json');
if (!existsSync(mirrorFile)) throw new Error(`No Bitrefill mirror at ${mirrorFile}. Deploy it first (scripts/deploy-lookup.sh).`);
const mirrorDeployment = JSON.parse(readFileSync(mirrorFile, 'utf8'));
// Until the mirror agent is registered the app hides Bitrefill results; after registration the same checks as the shop apply.
let mirror = null;
if (mirrorDeployment.agentId === undefined) console.warn(`${mirrorFile} has no agentId yet: Bitrefill results stay hidden in the app. Register it with scripts/register-lookup-agent.ts --deployment contracts/deployments/mirror.json.`);
else if (typeof mirrorDeployment.registry !== 'string' || typeof mirrorDeployment.agentId !== 'string' || !/^\d+$/.test(mirrorDeployment.agentId) || mirrorDeployment.chainId !== REGISTRY_CHAIN)
  throw new Error(`${mirrorFile} needs a registry, a numeric agentId string and chainId ${REGISTRY_CHAIN}.`);
else mirror = { registry: mirrorDeployment.registry, agentId: mirrorDeployment.agentId, chainId: mirrorDeployment.chainId };
writeFileSync(here('../turtle.config.json'), JSON.stringify({
  model: 'QWEN3_5_2B_MULTIMODAL_Q4_K_M', order: DEMO_ORDER, companies: COMPANIES, stocks, tickers, system: SYSTEM,
  generationParams: GENERATION, responseFormat: responseFormat(DEMO_ORDER),
  // Circle's USDC signs EIP-712 as "USDC" version "2".
  chain: { chainId, token, seller, tokenName: 'USDC', tokenVersion: '2', sellerKind },
  ...(baseChain ? { baseChain } : {}),
  lookup: { registry: lookup.registry, agentId: lookup.agentId, chainId: lookup.chainId },
  shop: { registry: shop.registry, agentId: shop.agentId, chainId: shop.chainId }, mirror }, null, 2) + '\n');
const adapter = here('../../classifier/adapters/run-2b-mixed-v2-lr1e5/trained-lora-adapter.gguf');
if (!existsSync(adapter)) throw new Error(`No adapter at ${adapter}. Train and select one first (see classifier/).`);
copyFileSync(adapter, here('../assets/turtle-adapter.gguf'));
console.log('Wrote turtle.config.json and assets/turtle-adapter.gguf');
