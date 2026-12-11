// T06 · POST /api/event — métricas anónimas hacia Application Insights. Ver lib/metrics.ts.
import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { handleEvent } from '../lib/metrics';
import { clientIp } from '../lib/rateLimit';
import { originAllowed, readJson } from './http';

app.http('event', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'event',
  handler: async (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> => {
    if (!originAllowed(request)) return { status: 403 };
    const result = await handleEvent({
      body: await readJson(request, 2_000),
      ip: clientIp(request.headers.get('x-forwarded-for')),
      connectionString: process.env.APPLICATIONINSIGHTS_CONNECTION_STRING,
    });
    if (result.status !== 204) context.log(`event ${result.status} ${result.logNote}`);
    return { status: result.status };
  },
});
