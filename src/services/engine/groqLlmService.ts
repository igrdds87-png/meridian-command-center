export const GROQ_STORAGE_KEY = 'meridian_groq_api_key';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const PRIMARY_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] as const;

export interface GroqLlmCommandOutput {
  acao:
    | 'criar_lembrete'
    | 'concluir_lembrete'
    | 'excluir_lembrete'
    | 'registrar_financa'
    | 'criar_evento'
    | 'consultar';
  dados: {
    titulo?: string | null;
    lista?: string | null;
    valor?: number | null;
    dataInicio?: string | null;
    horario?: string | null;
    recorrencia?: 'nenhuma' | 'diaria' | 'semanal' | 'mensal' | 'anual' | null;
    diaDoMes?: number | null;
    diasSemanaRecorrentes?: string[] | null;
    recorrenteContinuo?: boolean | null;
    tipoFinanca?: 'despesa' | 'receita' | null;
    categoriaFinanca?: string | null;
    parcelas?: number | null;
  };
  resposta?: string;
}

const VALID_ACTIONS = new Set<GroqLlmCommandOutput['acao']>([
  'criar_lembrete',
  'concluir_lembrete',
  'excluir_lembrete',
  'registrar_financa',
  'criar_evento',
  'consultar',
]);

export function sanitizeGroqApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export function getStoredGroqApiKey(prefKey?: string): string {
  const fromPref = sanitizeGroqApiKey(prefKey || '');
  if (fromPref) return fromPref;
  try {
    return sanitizeGroqApiKey(localStorage.getItem(GROQ_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function saveStoredGroqApiKey(raw: string): void {
  const clean = sanitizeGroqApiKey(raw);
  try {
    if (clean) localStorage.setItem(GROQ_STORAGE_KEY, clean);
    else localStorage.removeItem(GROQ_STORAGE_KEY);
  } catch {
    // ignora storage bloqueado
  }
}

export function extractJson(raw: string): string {
  const withoutFences = String(raw || '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = withoutFences.indexOf('{');
  const lastBrace = withoutFences.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error(
      `[ERRO GROQ]: Nenhum objeto JSON encontrado na resposta. Trecho bruto: "${withoutFences.slice(0, 180)}"`
    );
  }
  return withoutFences.slice(firstBrace, lastBrace + 1);
}

function parseStrictGroqJson(raw: string): GroqLlmCommandOutput {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('[ERRO GROQ]: O modelo retornou uma resposta vazia.');
  }

  const candidate = extractJson(trimmed);
  let obj: unknown;
  try {
    obj = JSON.parse(candidate);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `[ERRO GROQ]: JSON inválido retornado pelo modelo (${msg}). Trecho bruto: "${trimmed.slice(0, 180)}"`
    );
  }

  if (!obj || typeof obj !== 'object') {
    throw new Error('[ERRO GROQ]: Estrutura JSON inválida retornada pelo modelo.');
  }

  const parsed = obj as Partial<GroqLlmCommandOutput>;
  if (!parsed.acao || !VALID_ACTIONS.has(parsed.acao)) {
    throw new Error(
      `[ERRO GROQ]: Ação inválida ou ausente no JSON retornado: "${String(parsed.acao || '')}".`
    );
  }

  return {
    acao: parsed.acao,
    dados: (parsed.dados && typeof parsed.dados === 'object' ? parsed.dados : {}) as GroqLlmCommandOutput['dados'],
    resposta: typeof parsed.resposta === 'string' ? parsed.resposta : undefined,
  };
}

async function parseErrorMessage(res: Response): Promise<string> {
  const rawBody = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: string; code?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // mantém texto bruto
  }
  return rawBody.slice(0, 240) || res.statusText || 'Erro desconhecido';
}

async function discoverFallbackTextModel(cleanKey: string): Promise<string | null> {
  const res = await fetch(GROQ_MODELS_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
    },
  });
  if (!res.ok) return null;

  const json = (await res.json()) as {
    data?: Array<{ id?: string; active?: boolean }>;
  };
  const models = Array.isArray(json?.data) ? json.data : [];
  const candidate = models.find((m) => {
    const id = String(m.id || '').toLowerCase();
    if (!id) return false;
    if (m.active === false) return false;
    if (/(whisper|guard|tts|audio|orpheus|playai)/.test(id)) return false;
    return true;
  });
  return candidate?.id || null;
}

async function callGroqWithModel(
  model: string,
  systemPrompt: string,
  userMessage: string,
  cleanKey: string
): Promise<{ ok: true; content: string } | { ok: false; status: number; detail: string }> {
  const res = await fetch(GROQ_CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.1,
      max_tokens: 400,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const detail = await parseErrorMessage(res);
    return { ok: false, status: res.status, detail };
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return {
    ok: true,
    content: json.choices?.[0]?.message?.content || '',
  };
}

export async function runGroqLlmCommand(
  systemPrompt: string,
  userMessage: string,
  rawApiKey: string,
  onProgress?: (statusText: string) => void
): Promise<GroqLlmCommandOutput> {
  const cleanKey = sanitizeGroqApiKey(rawApiKey);
  if (!cleanKey) {
    throw new Error(
      'Configure sua chave gratuita da Groq (console.groq.com) em Configurações para ativar o motor de comandos, Senhor Igor.'
    );
  }

  let lastStatus = 0;
  let lastDetail = '';

  // 1. Cascata primária: llama-3.3-70b-versatile -> llama-3.1-8b-instant
  for (const model of PRIMARY_MODELS) {
    onProgress?.(`Processando via Groq (${model})...`);
    let attempt: Awaited<ReturnType<typeof callGroqWithModel>>;
    try {
      attempt = await callGroqWithModel(model, systemPrompt, userMessage, cleanKey);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`[ERRO GROQ REDE]: ${msg}`);
    }

    if (attempt.ok) {
      return parseStrictGroqJson(attempt.content);
    }

    lastStatus = attempt.status;
    lastDetail = attempt.detail;

    // 401/403 = chave inválida -> falha imediata sem tentar cascata
    if (attempt.status === 401 || attempt.status === 403) {
      throw new Error(`[ERRO GROQ HTTP ${attempt.status}]: ${attempt.detail}`);
    }

    // 404, 400 (modelo descontinuado) ou 429 (rate limit temporário) -> tenta próximo modelo
    if (attempt.status !== 404 && attempt.status !== 400 && attempt.status !== 429) {
      throw new Error(`[ERRO GROQ HTTP ${attempt.status}]: ${attempt.detail}`);
    }
  }

  // 2. Descoberta dinâmica de modelo ativo em /openai/v1/models
  onProgress?.('Consultando modelos ativos da Groq...');
  let discovered: string | null = null;
  try {
    discovered = await discoverFallbackTextModel(cleanKey);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`[ERRO GROQ REDE]: ${msg}`);
  }

  if (discovered && !(PRIMARY_MODELS as readonly string[]).includes(discovered)) {
    onProgress?.(`Processando via Groq (${discovered})...`);
    const retry = await callGroqWithModel(discovered, systemPrompt, userMessage, cleanKey);
    if (retry.ok) {
      return parseStrictGroqJson(retry.content);
    }
    throw new Error(`[ERRO GROQ HTTP ${retry.status}]: ${retry.detail}`);
  }

  throw new Error(`[ERRO GROQ HTTP ${lastStatus || 500}]: ${lastDetail || 'Nenhum modelo disponível na Groq.'}`);
}

export async function testGroqApiKey(
  rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  const cleanKey = sanitizeGroqApiKey(rawApiKey);
  if (!cleanKey) {
    return { ok: false, message: 'Cole sua chave gsk_... da Groq antes de testar.' };
  }

  try {
    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: PRIMARY_MODELS[0],
        messages: [{ role: 'user', content: 'Responda apenas: OK' }],
        temperature: 0,
        max_tokens: 8,
      }),
    });

    if (res.ok) {
      return { ok: true, message: `Conexão ativa com Groq (${PRIMARY_MODELS[0]})` };
    }

    const detail = await parseErrorMessage(res);
    return { ok: false, message: `[ERRO GROQ HTTP ${res.status}]: ${detail}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `[ERRO GROQ REDE]: ${msg}` };
  }
}
