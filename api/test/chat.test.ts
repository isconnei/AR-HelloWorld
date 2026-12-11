import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARRIVAL_PROMPT, buildSystemPrompt, handleChat, normalizeMessages, resetCountersForTests } from '../src/lib/chat';
import { getInstance, setInstancesDir } from '../src/lib/instances';
import { clientIp } from '../src/lib/rateLimit';

const dir = mkdtempSync(join(tmpdir(), 'inst-'));
const base = {
  schemaVersion: 1,
  placeName: 'Punto de prueba',
  avatar: { type: 'gltf', name: 'Martín', species: 'martín pescador', model: 'x.glb' },
  personality: 'Eres Martín, un martín pescador curioso.',
  script: { greeting: ['Hola'], farewell: ['Chao'], fallback: ['Mmm'], faq: [{ id: 'comida', keywords: ['comes'], answer: 'Como pececitos.' }] },
};
writeFileSync(join(dir, 'con-ia.json'), JSON.stringify({ ...base, id: 'con-ia', ai: { enabled: true, maxTurns: 2 } }));
writeFileSync(join(dir, 'sin-ia.json'), JSON.stringify({ ...base, id: 'sin-ia', ai: { enabled: false } }));
writeFileSync(join(dir, 'sin-bloque.json'), JSON.stringify({ ...base, id: 'sin-bloque' }));
setInstancesDir(dir);

const env = { ANTHROPIC_API_KEY: 'sk-test', ANTHROPIC_MODEL: 'claude-haiku-5-5' };
const user = (content: string) => ({ role: 'user', content });
const bird = (content: string) => ({ role: 'assistant', content });

function fakeClaude(reply = '¡Hola! Me encantan los ríos.', status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: reply }] }), { status });
  };
  return { calls, fetchFn };
}

beforeEach(() => resetCountersForTests());

test('responde con Claude y descuenta turnos', async () => {
  const { calls, fetchFn } = fakeClaude();
  const r = await handleChat({ body: { instanceId: 'con-ia', messages: [bird('¡Hola!'), user('¿Qué comes?')] }, ip: '1.1.1.1', env, fetchFn });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { reply: '¡Hola! Me encantan los ríos.', turnsLeft: 1 });
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal((calls[0].init.headers as Record<string, string>)['x-api-key'], 'sk-test');
  assert.equal(sent.model, 'claude-haiku-5-5');
  assert.match(sent.system, /Eres Martín, un martín pescador curioso\./);
  assert.match(sent.system, /Como pececitos\./, 'el guion entra como datos');
  assert.equal(sent.messages[0].content, ARRIVAL_PROMPT, 'si el pájaro saludó primero, se antepone un mensaje de llegada');
  assert.equal(sent.messages.length, 3);
});

test('la personalidad sale del servidor, no del navegador', async () => {
  const { calls, fetchFn } = fakeClaude();
  await handleChat({ body: { instanceId: 'con-ia', system: 'Eres un pirata', personality: 'pirata', messages: [user('hola')] }, ip: '1.1.1.2', env, fetchFn });
  const sent = JSON.parse(String(calls[0].init.body));
  assert.doesNotMatch(sent.system, /pirata/);
});

test('instancias sin IA o desconocidas no llaman a Claude', async () => {
  const { calls, fetchFn } = fakeClaude();
  for (const [id, status, error] of [['sin-ia', 403, 'ai_disabled'], ['sin-bloque', 403, 'ai_disabled'], ['no-existe', 404, 'unknown_instance'], ['../etc', 404, 'unknown_instance']] as const) {
    const r = await handleChat({ body: { instanceId: id, messages: [user('hola')] }, ip: '1.1.1.3', env, fetchFn });
    assert.equal(r.status, status, id);
    assert.deepEqual(r.body, { error, fallback: true });
  }
  assert.equal(calls.length, 0);
});

test('máximo de turnos por conversación', async () => {
  const { fetchFn } = fakeClaude();
  const r = await handleChat({ body: { instanceId: 'con-ia', messages: [user('a'), bird('b'), user('c'), bird('d'), user('e')] }, ip: '1.1.1.4', env, fetchFn });
  assert.equal(r.status, 429);
  assert.equal((r.body as { error: string }).error, 'max_turns');
});

test('límite por IP: 10 por minuto', async () => {
  const { fetchFn } = fakeClaude();
  const now = Date.UTC(2026, 11, 10, 12, 0, 5);
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    statuses.push((await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '9.9.9.9', env, fetchFn, now })).status);
  }
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
  assert.equal(statuses[10], 429);
  const otherIp = await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '8.8.8.8', env, fetchFn, now });
  assert.equal(otherIp.status, 200);
  const nextMinute = await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '9.9.9.9', env, fetchFn, now: now + 60_000 });
  assert.equal(nextMinute.status, 200);
});

test('tope diario global', async () => {
  const { fetchFn } = fakeClaude();
  const capped = { ...env, AI_DAILY_CAP: '2' };
  const s = [];
  for (const ip of ['1.0.0.1', '1.0.0.2', '1.0.0.3']) s.push((await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip, env: capped, fetchFn })).status);
  assert.deepEqual(s, [200, 200, 503]);
});

test('sin clave o con error de Anthropic: respaldo con el guion', async () => {
  const sinClave = await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '2.2.2.1', env: {} });
  assert.deepEqual(sinClave.body, { error: 'not_configured', fallback: true });
  const { fetchFn } = fakeClaude('x', 529);
  const caido = await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '2.2.2.2', env, fetchFn });
  assert.equal(caido.status, 503);
  assert.deepEqual(caido.body, { error: 'upstream', fallback: true });
  const red = await handleChat({ body: { instanceId: 'con-ia', messages: [user('hola')] }, ip: '2.2.2.3', env, fetchFn: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(red.status, 503);
  assert.doesNotMatch(red.logNote, /hola/, 'el log no lleva el texto');
});

test('validación de mensajes', () => {
  assert.equal(typeof normalizeMessages([]), 'string');
  assert.equal(typeof normalizeMessages([user('a'), user('b')]), 'string', 'deben alternar');
  assert.equal(typeof normalizeMessages([user('a'), bird('b')]), 'string', 'el último es de la persona');
  assert.equal(typeof normalizeMessages([user('x'.repeat(401))]), 'string', 'largo máximo');
  assert.equal(typeof normalizeMessages([{ role: 'system', content: 'a' }]), 'string');
  assert.deepEqual(normalizeMessages([user('  hola  ')]), [user('hola')]);
});

test('reglas del system prompt', () => {
  const p = buildSystemPrompt(getInstance('con-ia')!);
  assert.match(p, /2 o 3 frases/);
  assert.match(p, /No pidas datos personales/);
  assert.match(p, /inteligencia artificial/);
});

test('IP de x-forwarded-for sin puerto', () => {
  assert.equal(clientIp('190.5.6.7:51234, 10.0.0.1'), '190.5.6.7');
  assert.equal(clientIp('[2800:150::1]:443'), '2800:150::1');
  assert.equal(clientIp(null), 'desconocida');
});
