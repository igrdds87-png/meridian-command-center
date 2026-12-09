export const GROQ_STORAGE_KEY = 'meridian_groq_api_key';
export const GROQ_MODEL_CACHE_KEY = 'meridian_groq_working_model';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const NON_TEXT_MODEL_RE = /(whisper|tts|guard|orpheus|playai|embed|vision|audio)/i;
const PREFERRED_MODEL_PATTERNS = [
  /llama-3\.3/i,
  /llama-4/i,
  /qwen/i,
  /gpt-oss/i,
  /llama-3\.1-8b-instant/i,
];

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
    recorrencia?: 'nenhuma' | 'diaria' | 'semanal' | 'quinzenal' | 'mensal' | 'anual' | 'personalizada' | null;
    intervalo?: number | null;
    unidadeRecorrencia?: 'dias' | 'semanas' | 'meses' | 'anos' | null;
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
  try {
    const fromStorage = sanitizeGroqApiKey(localStorage.getItem(GROQ_STORAGE_KEY) || '');
    if (fromStorage) return fromStorage;
  } catch {
    // ignora storage bloqueado
  }
  return sanitizeGroqApiKey(prefKey || '');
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

export function clearCachedGroqModel(): void {
  try {
    localStorage.removeItem(GROQ_MODEL_CACHE_KEY);
  } catch {
    // ignora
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

export function pickBestGroqTextModel(modelIds: string[], excludeModel?: string): string | null {
  const eligible = modelIds
    .map((id) => String(id || '').trim())
    .filter((id) => id.length > 0 && !NON_TEXT_MODEL_RE.test(id) && id !== excludeModel);

  if (eligible.length === 0) return null;

  for (const pattern of PREFERRED_MODEL_PATTERNS) {
    const found = eligible.find((id) => pattern.test(id));
    if (found) return found;
  }

  return eligible[0];
}

export async function resolveActiveGroqModel(
  apiKey: string,
  options?: { forceRefresh?: boolean; excludeModel?: string }
): Promise<string> {
  const cleanKey = sanitizeGroqApiKey(apiKey);
  if (!cleanKey) {
    throw new Error(
      'Configure sua chave gratuita da Groq (console.groq.com) em Configurações para ativar o motor de comandos, Senhor Igor.'
    );
  }

  if (!options?.forceRefresh) {
    try {
      const cached = (localStorage.getItem(GROQ_MODEL_CACHE_KEY) || '').trim();
      if (cached && cached !== options?.excludeModel && !NON_TEXT_MODEL_RE.test(cached)) {
        return cached;
      }
    } catch {
      // ignora
    }
  }

  let res: Response;
  try {
    res = await fetch(GROQ_MODELS_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`[ERRO GROQ REDE]: ${msg}`);
  }

  if (!res.ok) {
    const detail = await parseErrorMessage(res);
    throw new Error(`[ERRO GROQ HTTP ${res.status}]: ${detail}`);
  }

  const json = (await res.json()) as {
    data?: Array<{ id?: string; active?: boolean }>;
  };
  const activeIds = (Array.isArray(json?.data) ? json.data : [])
    .filter((m) => m && m.active !== false && typeof m.id === 'string')
    .map((m) => String(m.id));

  const chosen = pickBestGroqTextModel(activeIds, options?.excludeModel);
  if (!chosen) {
    throw new Error('[ERRO GROQ]: Nenhum modelo de texto ativo encontrado na sua conta Groq.');
  }

  try {
    localStorage.setItem(GROQ_MODEL_CACHE_KEY, chosen);
  } catch {
    // ignora
  }

  return chosen;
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
  const cleanKey = sanitizeGroqApiKey(rawApiKey) || getStoredGroqApiKey();
  if (!cleanKey) {
    throw new Error(
      'Configure sua chave gratuita da Groq (console.groq.com) em Configurações para ativar o motor de comandos, Senhor Igor.'
    );
  }

  onProgress?.('Selecionando modelo ativo na Groq...');
  const primaryModel = await resolveActiveGroqModel(cleanKey, { forceRefresh: false });

  onProgress?.(`Processando via Groq (${primaryModel})...`);
  let firstAttempt: Awaited<ReturnType<typeof callGroqWithModel>>;
  try {
    firstAttempt = await callGroqWithModel(primaryModel, systemPrompt, userMessage, cleanKey);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`[ERRO GROQ REDE]: ${msg}`);
  }

  if (firstAttempt.ok) {
    return parseStrictGroqJson(firstAttempt.content);
  }

  if (firstAttempt.status === 401 || firstAttempt.status === 403) {
    throw new Error(`[ERRO GROQ HTTP ${firstAttempt.status}]: ${firstAttempt.detail}`);
  }

  // Se o modelo em cache falhar com 404/400/429, limpa cache e refaz autodescoberta
  if (firstAttempt.status === 404 || firstAttempt.status === 400 || firstAttempt.status === 429) {
    clearCachedGroqModel();
    onProgress?.('Redescobrindo modelo ativo na Groq...');
    const fallbackModel = await resolveActiveGroqModel(cleanKey, {
      forceRefresh: true,
      excludeModel: primaryModel,
    });
    onProgress?.(`Processando via Groq (${fallbackModel})...`);
    let secondAttempt: Awaited<ReturnType<typeof callGroqWithModel>>;
    try {
      secondAttempt = await callGroqWithModel(fallbackModel, systemPrompt, userMessage, cleanKey);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`[ERRO GROQ REDE]: ${msg}`);
    }
    if (secondAttempt.ok) {
      return parseStrictGroqJson(secondAttempt.content);
    }
    throw new Error(`[ERRO GROQ HTTP ${secondAttempt.status}]: ${secondAttempt.detail}`);
  }

  throw new Error(`[ERRO GROQ HTTP ${firstAttempt.status}]: ${firstAttempt.detail}`);
}

export async function testGroqApiKey(
  rawApiKey: string
): Promise<{ ok: boolean; message: string; model?: string }> {
  const cleanKey = sanitizeGroqApiKey(rawApiKey);
  if (!cleanKey) {
    return { ok: false, message: 'Cole sua chave gsk_... da Groq antes de testar.' };
  }

  try {
    clearCachedGroqModel();
    const model = await resolveActiveGroqModel(cleanKey, { forceRefresh: true });

    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Responda apenas: OK' }],
        temperature: 0,
        max_tokens: 8,
      }),
    });

    if (res.ok) {
      saveStoredGroqApiKey(cleanKey);
      return {
        ok: true,
        model,
        message: `Conexão Groq validada com sucesso (modelo: ${model})`,
      };
    }

    const detail = await parseErrorMessage(res);
    clearCachedGroqModel();
    return { ok: false, message: `[ERRO GROQ HTTP ${res.status}]: ${detail}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: msg.startsWith('[ERRO GROQ') ? msg : `[ERRO GROQ REDE]: ${msg}` };
  }
}
