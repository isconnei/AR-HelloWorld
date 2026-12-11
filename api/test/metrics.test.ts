import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleEvent, parseConnectionString, parseEvent } from '../src/lib/metrics';

const sessionId = '0b7a4f8e-3c1d-4e2a-9f6b-1a2b3c4d5e6f';
const cs = 'InstrumentationKey=abc-123;IngestionEndpoint=https://southamerica-0.in.applicationinsights.azure.com/;LiveEndpoint=https://x/';

test('solo eventos y campos de la lista cerrada', () => {
  assert.equal(typeof parseEvent({ name: 'otro', instanceId: 'demo', sessionId }), 'string');
  assert.equal(typeof parseEvent({ name: 'sesion_iniciada', instanceId: 'demo', sessionId: 'abc' }), 'string');
  const e = parseEvent({
    name: 'conversacion_completada',
    instanceId: 'demo',
    sessionId,
    props: { turnos: 5, modo: 'ia', lat: -39.8, lon: -73.2, texto: 'hola', ip: '1.2.3.4', plataforma: 'ios', debug: true },
  });
  assert.notEqual(typeof e, 'string');
  if (typeof e === 'string') return;
  assert.deepEqual(e.properties, { instancia: 'demo', modo: 'ia', plataforma: 'ios', debug: 'si' });
  assert.deepEqual(e.measurements, { turnos: 5 });
});

test('connection string', () => {
  assert.deepEqual(parseConnectionString(cs), { iKey: 'abc-123', endpoint: 'https://southamerica-0.in.applicationinsights.azure.com/' });
  assert.equal(parseConnectionString(''), null);
});

test('envía a Application Insights sin IP', async () => {
  const calls: { url: string; body: string }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    return new Response('{}', { status: 200 });
  };
  const r = await handleEvent({ body: { name: 'pajaro_aparecio', instanceId: 'demo', sessionId }, ip: '1.2.3.4', connectionString: cs, fetchFn });
  assert.equal(r.status, 204);
  assert.equal(calls[0].url, 'https://southamerica-0.in.applicationinsights.azure.com/v2/track');
  const [envelope] = JSON.parse(calls[0].body);
  assert.equal(envelope.tags['ai.location.ip'], '0.0.0.0');
  assert.equal(envelope.data.baseData.name, 'pajaro_aparecio');
  assert.doesNotMatch(calls[0].body, /1\.2\.3\.4/);
});

test('sin Application Insights configurado no falla', async () => {
  const r = await handleEvent({ body: { name: 'sesion_iniciada', instanceId: 'demo', sessionId }, ip: '1.2.3.5' });
  assert.equal(r.status, 204);
});
