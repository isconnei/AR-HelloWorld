// Llamada mínima a la API de Mensajes de Anthropic (sin SDK, para que la función sea liviana).
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ClaudeRequest {
  apiKey: string;
  model: string;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  timeoutMs: number;
  fetchFn?: FetchLike;
}

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function askClaude(req: ClaudeRequest): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  try {
    const response = await (req.fetchFn ?? fetch)('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': req.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: req.messages,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new UpstreamError(`Anthropic respondió ${response.status}`, response.status);
    const data = (await response.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text!)
      .join('')
      .trim();
    if (!text) throw new UpstreamError('Respuesta vacía', 502);
    return text;
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    const aborted = (error as Error).name === 'AbortError';
    throw new UpstreamError(aborted ? 'Tiempo de espera agotado' : 'Error de red', aborted ? 504 : 502);
  } finally {
    clearTimeout(timer);
  }
}
