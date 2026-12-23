/**
 * Lists the models your .env keys can use (Gemini, Groq and your own AI).
 *
 *   npm run agent:models
 *
 * Use it to choose LLM_GOOGLE_MODEL, LLM_GROQ_MODEL and LLM_CUSTOM_MODEL. Keys are never displayed.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

async function groq(): Promise<void> {
  const key = process.env.GROQ_API_KEY;
  console.log('\n══ Groq ══');
  if (!key) return console.log('  (no GROQ_API_KEY in .env)');
  const res = await fetch('https://api.groq.com/openai/v1/models', { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) return console.log(`  HTTP error ${res.status}`);
  const body = (await res.json()) as { data: { id: string; active?: boolean; context_window?: number }[] };
  const ids = body.data
    .filter((m) => m.active !== false && !/whisper|tts|guard|orpheus|playai/i.test(m.id))
    .map((m) => m.id)
    .sort();
  for (const id of ids) console.log(`  ${id}`);
  console.log(`\n  Current: ${process.env.LLM_GROQ_MODEL || 'openai/gpt-oss-120b (default)'}`);
}

async function google(): Promise<void> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GOOGLE_API_KEY;
  console.log('\n══ Gemini ══');
  if (!key) return console.log('  (no GOOGLE_GENERATIVE_AI_API_KEY in .env)');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': key },
  });
  if (!res.ok) return console.log(`  HTTP error ${res.status}`);
  const body = (await res.json()) as { models: { name: string; supportedGenerationMethods?: string[] }[] };
  const ids = body.models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name))
    .filter((m) => !/image|tts|live|embedding|audio/i.test(m.name))
    .map((m) => m.name.replace('models/', ''))
    .sort();
  for (const id of ids) console.log(`  ${id}`);
  console.log(`\n  Current: ${process.env.LLM_GOOGLE_MODEL || 'gemini-flash-lite-latest (default)'}`);
}

async function custom(): Promise<void> {
  const baseUrl = process.env.LLM_CUSTOM_BASE_URL?.trim().replace(/\/+$/, '');
  console.log('\n══ Your own AI ══');
  if (!baseUrl) return console.log('  (no LLM_CUSTOM_BASE_URL in .env)');
  const key = process.env.LLM_CUSTOM_API_KEY?.trim();
  const res = await fetch(`${baseUrl}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
  if (!res.ok) return console.log(`  HTTP error ${res.status} (not every server lists its models)`);
  const body = (await res.json()) as { data?: { id: string }[] };
  for (const id of (body.data ?? []).map((m) => m.id).sort()) console.log(`  ${id}`);
  console.log(`\n  Current: ${process.env.LLM_CUSTOM_MODEL || '(LLM_CUSTOM_MODEL is empty)'}`);
}

await groq().catch((e: unknown) => console.log(`  failed: ${e instanceof Error ? e.message : String(e)}`));
await google().catch((e: unknown) => console.log(`  failed: ${e instanceof Error ? e.message : String(e)}`));
await custom().catch((e: unknown) => console.log(`  failed: ${e instanceof Error ? e.message : String(e)}`));
