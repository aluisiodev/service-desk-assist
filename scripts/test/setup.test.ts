import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { configProblems, EnvSchema } from '../../apps/web/src/server/env';
import { parseEnv, quote, updateEnv } from '../env-file.mjs';

vi.mock('server-only', () => ({}));

const root = fileURLToPath(new URL('../../', import.meta.url));
const example = readFileSync(join(root, '.env.example'), 'utf8');

/** A copy of the project's setup in an empty folder, answered from the keyboard. */
function runSetup(answers: string[], existing?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'sda-setup-'));
  mkdirSync(join(dir, 'scripts'));
  for (const f of ['setup.mjs', 'questions.mjs', 'env-file.mjs']) {
    copyFileSync(join(root, 'scripts', f), join(dir, 'scripts', f));
  }
  writeFileSync(join(dir, '.env.example'), example);
  if (existing !== undefined) writeFileSync(join(dir, '.env'), existing);
  const run = spawnSync(process.execPath, [join(dir, 'scripts/setup.mjs')], {
    input: answers.map((a) => `${a}\n`).join(''),
    encoding: 'utf8',
  });
  const file = join(dir, '.env');
  return {
    status: run.status,
    output: run.stdout + run.stderr,
    env: existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : null,
    backup: existsSync(`${file}.backup`) ? readFileSync(`${file}.backup`, 'utf8') : null,
  };
}

describe('.env file', () => {
  it('changes only the given variables and keeps the comments', () => {
    const before = '# title\nA=1\nB="two words"\n\n# end\n';
    expect(updateEnv(before, { B: 'x y', C: '3' })).toBe(
      "# title\nA=1\nB='x y'\n\n# end\n\n# Added by npm run setup\nC=3\n",
    );
  });

  it.each(['#', "D'Ávila", 'Acme & Co', 'a$b"c', 'sk-123=', 'SD-,REQ-', ''])('writes and reads back %j', (value) => {
    const file = join(mkdtempSync(join(tmpdir(), 'sda-env-')), '.env');
    writeFileSync(file, updateEnv('X=', { X: value }));
    expect(parseEnv(readFileSync(file, 'utf8'))['X']).toBe(value);
    // What Node itself reads, which is what the app gets.
    const node = spawnSync(process.execPath, [`--env-file=${file}`, '-p', 'process.env.X'], { encoding: 'utf8' });
    expect(node.stdout.replace(/\r?\n$/, '')).toBe(value);
  });

  it('refuses what cannot be written safely', () => {
    expect(() => quote('a\nB=1')).toThrow();
    expect(() => quote(`it's "quoted"`)).toThrow();
  });

  it('the example file is valid', () => {
    expect(configProblems(parseEnv(example) as NodeJS.ProcessEnv)).toEqual([]);
  });
});

describe('npm run setup', () => {
  it('pressing Enter on everything gives a valid demo, with its own key', () => {
    const { status, env } = runSetup(Array(8).fill(''));
    expect(status).toBe(0);
    expect(configProblems(env as NodeJS.ProcessEnv)).toEqual([]);
    expect(env).toMatchObject({ TICKET_SYSTEM: 'builtin', LLM_PROVIDER: 'none', CHAOS_FAILURE_RATE: '0' });
    expect(env?.['SERVICE_DESK_API_KEY']).toMatch(/^[0-9a-f]{48}$/);
  });

  it("connects the company's own system and AI, asking again when an answer is wrong", () => {
    const { status, output, env } = runSetup([
      "D'Ávila Ltda",
      '4321',
      '3',
      'Mars/Olympus',
      'Europe/Lisbon',
      '9-17:30',
      '2',
      'tickets.acme.example',
      'https://tickets.acme.example/api',
      'secret',
      'SD-',
      'history,reopen',
      '3',
      '3',
      'https://ai.acme.example/v1/chat/completions',
      'https://ai.acme.example/v1',
      'my-model',
      '',
    ]);
    expect(status).toBe(0);
    expect(output).toContain('Use a name such as America/Sao_Paulo');
    expect(output).toContain('accepts any password');
    expect(env?.['DEFAULT_LANGUAGE']).toBe('pt');
    expect(configProblems(env as NodeJS.ProcessEnv)).toEqual([]);
    expect(EnvSchema.parse({ ...env, NODE_ENV: 'production' })).toMatchObject({
      TICKET_SYSTEM: 'http',
      TICKET_API_URL: 'https://tickets.acme.example/api',
      TICKET_NUMBER_PREFIXES: ['SD-'],
      TICKET_API_FEATURES: ['history', 'reopen'],
      LLM_PROVIDER: 'custom',
      LLM_CUSTOM_MODEL: 'my-model',
    });
    expect(env).toMatchObject({ COMPANY_NAME: "D'Ávila Ltda", BUSINESS_HOURS: '9-17:30' });
  });

  it("asks for the real sign-in with the company's system, and hides the secret the next time", () => {
    const company = ['Acme', '', '3', 'Europe/Lisbon', '', '2', 'https://tickets.acme.example/api', '', '', ''];
    const first = runSetup([
      ...company,
      ...['1', 'my-client-id', 'GOCSPX-verysecret', 'http://it.acme.example', 'https://it.acme.example/', '1'],
    ]);
    expect(first.status).toBe(0);
    expect(first.output).toContain('https://it.acme.example/api/auth/callback');
    expect(first.env).toMatchObject({
      SIGN_IN: 'oidc',
      ALLOW_DEMO_SIGN_IN: 'false',
      OIDC_ISSUER: 'https://accounts.google.com',
      OIDC_CLIENT_ID: 'my-client-id',
      OIDC_CLIENT_SECRET: 'GOCSPX-verysecret',
      APP_ORIGIN: 'https://it.acme.example',
    });
    expect(configProblems({ ...first.env, NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toEqual([]);

    const saved = Object.entries(first.env ?? {}).map(([k, v]) => `${k}=${quote(v)}`);
    const second = runSetup(Array(20).fill(''), saved.join('\n'));
    expect(second.env).toEqual(first.env);
    expect(second.output).not.toContain('verysecret');
  });

  it('connects GLPI, asking only for the address and the tokens', () => {
    const { status, env } = runSetup([
      ...['Acme', '', '', 'America/Sao_Paulo', '', '3', 'https://glpi.acme.example', 'glpi-secret-token', ''],
      ...['1', 'my-client-id', 'GOCSPX-verysecret', 'https://it.acme.example', '1'],
    ]);
    expect(status).toBe(0);
    expect(env).toMatchObject({ TICKET_SYSTEM: 'glpi', GLPI_USER_TOKEN: 'glpi-secret-token', SIGN_IN: 'oidc' });
    expect(configProblems({ ...env, NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('keeps what was already configured, with a copy, and never shows a saved key', () => {
    const existing =
      'COMPANY_NAME=Acme\nLLM_PROVIDER=groq\nGROQ_API_KEY=gsk_verysecret9876\nMY_OWN=1\nSERVICE_DESK_API_KEY=0123456789abcdef0\n';
    const { output, env, backup } = runSetup(Array(8).fill(''), existing);
    expect(env).toMatchObject({
      COMPANY_NAME: 'Acme',
      LLM_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_verysecret9876',
      MY_OWN: '1',
      SERVICE_DESK_API_KEY: '0123456789abcdef0',
    });
    expect(backup).toBe(existing);
    expect(output).toContain('…9876');
    expect(output).not.toContain('verysecret');
  });

  it('offers Groq only as the backup of Gemini, and keeps the backup the next time', () => {
    const first = runSetup([...Array(6).fill(''), '2', 'gemini-key', '2', 'gsk_backupsecret']);
    expect(first.status).toBe(0);
    expect(first.output).not.toContain('Groq, as today');
    expect(first.env).toMatchObject({
      LLM_PROVIDER: 'google',
      GOOGLE_GENERATIVE_AI_API_KEY: 'gemini-key',
      LLM_FALLBACK_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_backupsecret',
    });
    const saved = Object.entries(first.env ?? {}).map(([k, v]) => `${k}=${quote(v)}`);
    const second = runSetup(Array(20).fill(''), saved.join('\n'));
    expect(second.env).toEqual(first.env);
    expect(second.output).not.toContain('backupsecret');
  });

  it('with Gemini, Enter leaves basic mode as the backup', () => {
    const { status, env } = runSetup([...Array(6).fill(''), '2', 'gemini-key', '']);
    expect(status).toBe(0);
    expect(env).toMatchObject({ LLM_PROVIDER: 'google', LLM_FALLBACK_PROVIDER: 'none' });
  });

  it('writes nothing if it is interrupted', () => {
    const { status, env } = runSetup(['Acme']);
    expect(status).toBe(1);
    expect(env).toBeNull();
  });
});
