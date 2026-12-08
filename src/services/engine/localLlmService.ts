import {
  CreateWebWorkerMLCEngine,
  type InitProgressReport,
  type MLCEngineInterface,
} from '@mlc-ai/web-llm';

export const MERIDIAN_LOCAL_LLM_MODEL = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';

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

export interface LocalLlmInferenceResult {
  parsed: LocalLlmCommandOutput | null;
  fallbackNotice?: string;
}

let engineInstance: MLCEngineInterface | null = null;
let engineInitPromise: Promise<MLCEngineInterface> | null = null;
let webGpuFailedReason: string | null = null;

export function hasWebGpuSupport(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } };
  return Boolean(nav.gpu && typeof nav.gpu.requestAdapter === 'function');
}

function formatProgressMessage(report: InitProgressReport): string {
  const raw = String(report.text || '');
  const pct = Math.max(0, Math.min(100, Math.round((report.progress || 0) * 100)));

  if (/loading\s+model\s+from\s+cache|finish\s+loading|compiling|shader|gpu/i.test(raw) || pct >= 99) {
    return 'Carregando IA local na GPU...';
  }
  return `Baixando cérebro offline (${pct}%) — ocorre apenas uma vez...`;
}

async function getOrInitLocalLlmEngine(
  onProgress?: (statusText: string) => void
): Promise<MLCEngineInterface> {
  if (engineInstance) return engineInstance;
  if (engineInitPromise) return engineInitPromise;

  engineInitPromise = (async () => {
    const nav = navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } };
    const adapter = await nav.gpu?.requestAdapter?.();
    if (!adapter) {
      throw new Error('Adaptador WebGPU indisponível');
    }

    onProgress?.('Baixando cérebro offline (0%) — ocorre apenas uma vez...');

    const worker = new Worker(new URL('./webLlmWorker.ts', import.meta.url), {
      type: 'module',
    });

    const engine = await CreateWebWorkerMLCEngine(worker, MERIDIAN_LOCAL_LLM_MODEL, {
      initProgressCallback: (report) => {
        onProgress?.(formatProgressMessage(report));
      },
    });

    engineInstance = engine;
    return engine;
  })();

  try {
    return await engineInitPromise;
  } catch (err) {
    engineInitPromise = null;
    throw err;
  }
}

function safeParseJsonObject(raw: string): LocalLlmCommandOutput | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const tryParse = (candidate: string): LocalLlmCommandOutput | null => {
    try {
      const obj = JSON.parse(candidate) as Partial<LocalLlmCommandOutput>;
      if (obj && typeof obj === 'object' && typeof obj.acao === 'string') {
        return {
          acao: obj.acao as LocalLlmCommandOutput['acao'],
          dados: (obj.dados && typeof obj.dados === 'object' ? obj.dados : {}) as LocalLlmCommandOutput['dados'],
          resposta: typeof obj.resposta === 'string' ? obj.resposta : undefined,
        };
      }
    } catch {
      // ignora
    }
    return null;
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(trimmed.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

export async function runLocalLlmCommand(
  systemPrompt: string,
  userMessage: string,
  onProgress?: (statusText: string) => void
): Promise<LocalLlmInferenceResult> {
  if (!hasWebGpuSupport()) {
    return {
      parsed: null,
      fallbackNotice: 'WebGPU indisponível neste dispositivo — usando motor rápido local',
    };
  }

  if (webGpuFailedReason) {
    return {
      parsed: null,
      fallbackNotice: webGpuFailedReason,
    };
  }

  try {
    const engine = await getOrInitLocalLlmEngine(onProgress);
    onProgress?.('Processando na IA local...');

    const completion = await engine.chat.completions.create({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.1,
      max_tokens: 350,
      response_format: { type: 'json_object' },
    });

    const content = completion.choices?.[0]?.message?.content || '';
    const parsed = safeParseJsonObject(content);
    return { parsed };
  } catch {
    webGpuFailedReason = 'WebGPU indisponível neste dispositivo — usando motor rápido local';
    return {
      parsed: null,
      fallbackNotice: webGpuFailedReason,
    };
  }
}
