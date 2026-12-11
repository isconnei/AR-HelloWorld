# Backend (T06) — funciones de Azure Static Web Apps

Dos funciones HTTP **administradas** (se publican junto con el sitio, en el mismo dominio):

| Ruta | Qué hace |
|---|---|
| `POST /api/chat` | Proxy a **Claude Haiku 5.5** solo para instancias con `"ai": { "enabled": true }`. Lee la personalidad de su propia copia de la instancia (nunca del navegador), limita 10 preguntas/min y 150/día por IP (sin guardar la IP), `maxTurns` por conversación y un tope diario global (`AI_DAILY_CAP`). No guarda ni registra el texto. Si algo falla responde `{ "error": "…", "fallback": true }` y el navegador sigue con el guion. |
| `POST /api/event` | Métricas anónimas a Application Insights: `sesion_iniciada`, `pajaro_aparecio`, `conversacion_completada`, `conversacion_abandonada`. Lista cerrada de campos (instancia, modo, turnos, segundos, plataforma, debug). IP forzada a `0.0.0.0`, sin ubicación ni texto. |

> **Por qué funciones administradas y no una Function App propia:** el plan gratuito de Static Web Apps solo admite funciones administradas (una app propia, "bring your own", exige el plan Standard). Las administradas solo tienen disparadores HTTP, que es justo lo que se necesita.

## Probar en el Mac

```bash
cd api
npm install
npm test                 # 14 pruebas, sin red ni clave (Claude y Application Insights simulados)
```

Para probar de verdad con Claude (necesita Azure Functions Core Tools: `brew tap azure/functions && brew install azure-functions-core-tools@4`):

```bash
cp local.settings.example.json local.settings.json   # y pega tu ANTHROPIC_API_KEY (este archivo no va al repo)
npm start                                            # funciones en http://localhost:7071
# en otra terminal, en la raíz del repo:
npm run dev                                          # Vite reenvía /api a localhost:7071
curl -s localhost:7071/api/chat -H 'content-type: application/json' \
  -d '{"instanceId":"demo","messages":[{"role":"user","content":"¿Qué comes?"}]}'
```

## Variables de entorno (Azure: Static Web App → Configuración de entorno)

| Variable | Obligatoria | Valor |
|---|---|---|
| `ANTHROPIC_API_KEY` | Sí, para la IA | Clave de console.anthropic.com. Solo aquí, nunca en el código. |
| `ANTHROPIC_MODEL` | No | `claude-haiku-5-5` (por defecto). |
| `AI_DAILY_CAP` | No | Respuestas de IA por día, en total (por defecto 3000 ≈ US$0,50/día con Haiku 5.5). |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | No | Connection string del recurso de Application Insights. Sin ella, `/api/event` responde 204 y no envía nada. |
| `ALLOWED_ORIGINS` | No | Dominios permitidos, separados por coma (por ejemplo, `https://xxx.azurestaticapps.net`). |

**No actives** la integración automática de Application Insights del propio Static Web App: registra las peticiones con la ciudad aproximada de cada visitante. Basta con la variable de arriba.

## Instancias

`npm run build` copia `../public/instances/*.json` a `api/instances/` (sin los `*.local.json`). El formato está en `../schemas/instance.schema.json` y se valida con `npm run check:instances` en la raíz (también corre antes de cada build).
