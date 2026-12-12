import { Model, type KaldiRecognizer } from '../vendor/vosk';

const MODEL_URL = new URL(`${import.meta.env.BASE_URL}models/vosk-model-small-pt-0.3.tar.gz`, document.baseURI).href;
const CACHE = 'meridian-voice-model-v1';
const EXPECTED_BYTES = 32358832;
const EXPECTED_SHA256 = 'd7c0e5abc0a0f7457d511fd4e12bc8e9be1fc1e21893beb77189c28e5adcca4e';

async function verifiedBlob(response: Response): Promise<Blob> {
  if (!response.ok) throw new Error(`Falha ao obter o modelo (${response.status}).`);
  const blob = await response.blob();
  if (blob.size !== EXPECTED_BYTES) throw new Error('O modelo baixado está incompleto.');
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const hash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
  if (hash !== EXPECTED_SHA256) throw new Error('A verificação do modelo falhou.');
  return blob;
}

export async function hasOfflineModel(): Promise<boolean> {
  if (!('caches' in window)) return false;
  const response = await (await caches.open(CACHE)).match(MODEL_URL);
  if (!response) return false;
  try { await verifiedBlob(response); return true; } catch { return false; }
}

export async function downloadOfflineModel(onProgress: (message: string) => void): Promise<void> {
  if (!('caches' in window)) throw new Error('Este navegador não oferece armazenamento offline para o modelo.');
  if (await hasOfflineModel()) return;
  onProgress('Baixando modelo de português (31 MB)…');
  const response = await fetch(MODEL_URL, { cache: 'no-store' });
  const blob = await verifiedBlob(response);
  await (await caches.open(CACHE)).put(MODEL_URL, new Response(blob, {
    headers: { 'content-type': 'application/gzip', 'content-length': String(blob.size) },
  }));
  onProgress('Modelo salvo para uso offline.');
}

export interface OfflineRecognizer {
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
}

export async function startOfflineRecognition(
  onResult: (phrase: string) => void,
  onPartial: (phrase: string) => void,
  onError: (message: string) => void,
  onProgress: (message: string) => void = () => {},
): Promise<OfflineRecognizer> {
  const cached = await (await caches.open(CACHE)).match(MODEL_URL);
  if (!cached) throw new Error('Baixe o modelo de português antes de ligar a escuta.');
  onProgress('Validando modelo português…');
  const blob = await verifiedBlob(cached);
  if (blob.size !== EXPECTED_BYTES) throw new Error('Modelo offline incompleto. Baixe novamente.');
  const objectUrl = URL.createObjectURL(blob);
  let model: Model | undefined;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let processor: ScriptProcessorNode | undefined;
  let recognizer: KaldiRecognizer | undefined;
  let paused = false;
  try {
    onProgress('Iniciando Worker, WebAssembly e modelo local…');
    model = new Model(objectUrl, -1);
    const loadingModel = model;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Tempo limite de 90 segundos ao inicializar Worker/WASM/modelo. Tente novamente.')), 90_000);
      const fail = (message: string) => { clearTimeout(timer); reject(new Error(message)); };
      loadingModel.on('load', message => {
        if (message.event !== 'load') return;
        clearTimeout(timer);
        if (message.result) resolve(); else reject(new Error('Vosk não conseguiu carregar o modelo local.'));
      });
      loadingModel.on('error', message => { if (message.event === 'error') fail(message.error); });
      // Vosk 0.0.8 does not forward native Worker failures through createModel.
      const worker = (loadingModel as unknown as { worker: Worker }).worker;
      worker.addEventListener('error', event => fail(`Worker/WASM: ${event.message || 'falha ao executar reconhecimento local'}`));
      worker.addEventListener('messageerror', () => fail('Falha na comunicação com o Worker Vosk.'));
    });
    model.on('error', message => { if (message.event === 'error') onError(message.error); });
    onProgress('Aguardando autorização do microfone…');
    stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      channelCount: { ideal: 1 }, sampleRate: { ideal: 16000 },
    } });
    context = new AudioContext({ sampleRate: 16000 });
    await context.resume();
    recognizer = new model.KaldiRecognizer(context.sampleRate);
    onProgress('Microfone conectado; fale seu comando.');
    recognizer.on('result', message => { if (message.event === 'result' && !paused) onResult(message.result.text); });
    recognizer.on('partialresult', message => { if (message.event === 'partialresult' && !paused) onPartial(message.result.partial); });
    recognizer.on('error', message => { if (message.event === 'error') onError(message.error); });
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = event => {
      if (!paused) recognizer?.acceptWaveform(event.inputBuffer);
    };
    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 80;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 20;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.2;
    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(processor);
    processor.connect(context.destination);
    return {
      pause() { paused = true; },
      resume() { paused = false; },
      async stop() {
        paused = true;
        processor?.disconnect();
        source?.disconnect();
        processor!.onaudioprocess = null;
        stream?.getTracks().forEach(track => track.stop());
        await context?.close();
        recognizer?.remove();
        model?.terminate();
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (error) {
    processor?.disconnect();
    source?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    await context?.close();
    recognizer?.remove();
    model?.terminate();
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}
