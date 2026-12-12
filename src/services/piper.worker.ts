import { TtsSession } from '@mintplex-labs/piper-tts-web';

let session: Promise<TtsSession> | undefined;
self.onmessage = async ({ data }: MessageEvent<{ text: string; base: string }>) => {
  try {
    session ??= TtsSession.create({
      voiceId: 'pt_BR-faber-medium',
      wasmPaths: { onnxWasm: data.base, piperWasm: data.base + 'piper_phonemize.wasm', piperData: data.base + 'piper_phonemize.data' },
      progress: p => self.postMessage({ progress: `Baixando voz: ${p.total ? Math.round(100 * p.loaded / p.total) : 0}%` }),
    });
    const engine = await session;
    const audio = await engine.predict(data.text);
    self.postMessage({ audio });
  } catch (error) {
    session = undefined;
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
