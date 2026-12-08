import {
  CreateWebWorkerMLCEngine,
  type InitProgressReport,
  type MLCEngineInterface,
} from '@mlc-ai/web-llm';

export const WEBLLM_MODEL_F16 = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
export const WEBLLM_MODEL_F32 = 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC';

export interface LocalLlmCommandOutput {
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

let engineInstance: MLCEngineInterface | null = null;
let engineInitPromise: Promise<MLCEngineInterface> | null = null;
let activeModelId: string | null = null;

function formatWebLlmError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.startsWith('[ERRO WEBLLM]:')) return new Error(raw);
  return new Error(`[ERRO WEBLLM]: ${raw}`);
}

function formatProgressMessage(report: InitProgressReport, modelTag: string): string {
  const pct = Math.max(0, Math.min(100, Math.round((report.progress || 0) * 100)));
  const detail = String(report.text || '').trim();
  return detail
    ? `Inicializando WebLLM (${modelTag}): ${pct}% — ${detail}`
    : `Inicializando WebLLM (${modelTag}): ${pct}%`;
}

async function getOrInitLocalLlmEngine(
  onProgress?: (statusText: string) => void
): Promise<MLCEngineInterface> {
  if (engineInstance) return engineInstance;
  if (engineInitPromise) return engineInitPromise;

  engineInitPromise = (async () => {
    if (typeof navigator === 'undefined') {
      throw new Error('WebGPU não suportado ou desativado neste navegador.');
    }

    const gpu = (
      navigator as unknown as {
        gpu?: { requestAdapter: () => Promise<{ features?: { has: (f: string) => boolean } } | null> };
      }
    ).gpu;

    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      throw new Error('WebGPU não suportado ou desativado neste navegador.');
    }

    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      throw new Error('Nenhum adaptador WebGPU encontrado.');
    }

    const hasF16 = Boolean(adapter.features?.has('shader-f16'));
    const selectedModel = hasF16 ? WEBLLM_MODEL_F16 : WEBLLM_MODEL_F32;
    const modelTag = hasF16 ? 'Qwen2.5-1.5B f16' : 'Qwen2.5-1.5B f32';
    activeModelId = selectedModel;

    onProgress?.(`Inicializando WebLLM (${modelTag}): 0% — Preparando Worker...`);

    const worker = new Worker(new URL('./webLlmWorker.ts', import.meta.url), {
      type: 'module',
    });

    const engine = await CreateWebWorkerMLCEngine(worker, selectedModel, {
      initProgressCallback: (report) => {
        onProgress?.(formatProgressMessage(report, modelTag));
      },
    });

    engineInstance = engine;
    return engine;
  })();

  try {
    return await engineInitPromise;
  } catch (err) {
    engineInitPromise = null;
    activeModelId = null;
    throw formatWebLlmError(err);
  }
}

const VALID_ACTIONS = new Set<LocalLlmCommandOutput['acao']>([
  'criar_lembrete',
  'concluir_lembrete',
  'excluir_lembrete',
  'registrar_financa',
  'criar_evento',
  'consultar',
]);

function extractJson(raw: string): string {
  const withoutFences = String(raw || '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = withoutFences.indexOf('{');
  const lastBrace = withoutFences.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error(
      `Nenhum objeto JSON encontrado na resposta do modelo. Trecho bruto: "${withoutFences.slice(0, 180)}"`
    );
  }
  return withoutFences.slice(firstBrace, lastBrace + 1);
}

function parseStrictJsonOutput(raw: string): LocalLlmCommandOutput {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('O modelo retornou uma resposta vazia.');
  }

  const candidate = extractJson(trimmed);

  let obj: unknown;
  try {
    obj = JSON.parse(candidate);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`JSON inválido retornado pelo modelo (${msg}). Trecho bruto: "${trimmed.slice(0, 180)}"`);
  }

  if (!obj || typeof obj !== 'object') {
    throw new Error('Estrutura JSON inválida retornada pelo modelo.');
  }

  const parsed = obj as Partial<LocalLlmCommandOutput>;
  if (!parsed.acao || !VALID_ACTIONS.has(parsed.acao)) {
    throw new Error(`Ação inválida ou ausente no JSON retornado: "${String(parsed.acao || '')}".`);
  }

  return {
    acao: parsed.acao,
    dados: (parsed.dados && typeof parsed.dados === 'object' ? parsed.dados : {}) as LocalLlmCommandOutput['dados'],
    resposta: typeof parsed.resposta === 'string' ? parsed.resposta : undefined,
  };
}

export function getActiveWebLlmModelId(): string | null {
  return activeModelId;
}

export async function runLocalLlmCommand(
  systemPrompt: string,
  userMessage: string,
  onProgress?: (statusText: string) => void
): Promise<LocalLlmCommandOutput> {
  try {
    const engine = await getOrInitLocalLlmEngine(onProgress);
    onProgress?.('Processando comando na IA local (WebLLM)...');

    const completion = await engine.chat.completions.create({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.1,
      max_tokens: 350,
    });

    const content = completion.choices?.[0]?.message?.content || '';
    return parseStrictJsonOutput(content);
  } catch (err) {
    throw formatWebLlmError(err);
  }
}
