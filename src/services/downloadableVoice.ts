export const PIPER_VOICE = 'piper:pt_BR-faber-medium';
let worker: Worker | undefined;
export async function renderDownloadedVoice(text: string, progress?: (message: string) => void): Promise<Blob> {
  worker ??= new Worker(new URL('./piper.worker.ts', import.meta.url), { type: 'module' });
  const current = worker;
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); current.onmessage = current.onerror = null; };
    const timer = setTimeout(() => { finish(); current.terminate(); worker = undefined; reject(new Error('Tempo limite ao preparar voz. Tente novamente.')); }, 180000);
    current.onerror = event => { finish(); current.terminate(); worker = undefined; reject(new Error(event.message)); };
    current.onmessage = ({ data }) => {
      if (data.progress) progress?.(data.progress);
      if (data.error) { finish(); reject(new Error(data.error)); }
      if (data.audio) { finish(); resolve(data.audio); }
    };
    current.postMessage({ text, base: new URL(`${import.meta.env.BASE_URL}tts/`, document.baseURI).href });
  });
}
export async function downloadVoice(progress: (message: string) => void): Promise<void> {
  if (!navigator.serviceWorker?.controller) throw new Error('Reabra o site após a atualização para ativar o armazenamento offline.');
  const cache = await caches.open('meridian-tts-runtime-v1');
  for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'piper_phonemize.wasm', 'piper_phonemize.data']) {
    progress('Baixando sintetizador offline…');
    const url = new URL(`${import.meta.env.BASE_URL}tts/${name}`, document.baseURI).href;
    if (!(await cache.match(url))) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Falha no download: ${response.status}`);
      await cache.put(url, response);
    }
  }
  await renderDownloadedVoice('Voz brasileira pronta para uso.', progress);
  localStorage.setItem('meridian_piper_ready_v1', '1');
  progress('Voz Faber disponível offline neste aparelho.');
}
