// Counts the tokens of the longest rows of a training file, so contextLength can be set with a margin: the fine-tuning guide
// does not say what happens to a sample longer than the context. No training, no adapter.
//
//   node probe-tokens.mjs data/probe-mixed-v2-train.jsonl [--top=25] [--only=Read]
//
// A row's count is the prompt tokens of [system, user] plus those of the answer sent alone as a user turn, which counts the
// chat template's wrapper twice, so it errs on the long side.
import { readFileSync } from 'node:fs';
import * as sdk from '@qvac/sdk';

const file = process.argv[2], top = Number(process.argv.find(a => a.startsWith('--top='))?.split('=')[1] ?? 25);
const only = process.argv.find(a => a.startsWith('--only='))?.split('=')[1]; // keep rows whose system prompt starts with this
const rows = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).messages).filter(m => !only || m[0].content.startsWith(only));
const longest = [...rows].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length).slice(0, top);
const modelId = await sdk.loadModel({ modelSrc: sdk.QWEN3_5_2B_MULTIMODAL_Q8_0, modelType: 'llamacpp-completion', modelConfig: { device: 'gpu', ctx_size: 2048 } });
const count = async history => (await sdk.completion({ modelId, kvCache: false, stream: false, history, generationParams: { temp: 0, predict: 1, reasoning_budget: 0 } }).final).stats.promptTokens;
let max = 0;
for (const [system, user, assistant] of longest) {
  const tokens = await count([system, user]) + await count([{ role: 'user', content: assistant.content }]);
  max = Math.max(max, tokens);
  console.log(String(tokens).padStart(4), JSON.stringify(user.content).length, user.content.slice(0, 70).replace(/\n/g, ' '));
}
console.log(`longest of the top ${top}: ${max} tokens`);
await sdk.unloadModel({ modelId });
await sdk.close();
process.exit(0);
