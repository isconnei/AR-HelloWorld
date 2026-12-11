// T06 · POST /api/chat — proxy a Claude Haiku 5.5. La clave vive en la configuración de la app
// (ANTHROPIC_API_KEY), nunca en el navegador. Ver lib/chat.ts.
import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { handleChat } from '../lib/chat';
import { clientIp } from '../lib/rateLimit';
import { originAllowed, readJson } from './http';

app.http('chat', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'chat',
  handler: async (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> => {
    if (!originAllowed(request)) return { status: 403, jsonBody: { error: 'origin', fallback: true } };
    const result = await handleChat({
      body: await readJson(request, 32_000),
      ip: clientIp(request.headers.get('x-forwarded-for')),
      env: process.env,
    });
    context.log(`chat ${result.status} ${result.logNote}`); // sin texto ni IP
    return { status: result.status, jsonBody: result.body, headers: { 'cache-control': 'no-store' } };
  },
});
