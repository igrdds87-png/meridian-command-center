import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Settings2,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { resetVoiceContext } from '../services/engine/voiceEngine';
import { askMeridianAssistant } from '../services/meridianAiService';
import { downloadOfflineModel, hasOfflineModel, startOfflineRecognition, type OfflineRecognizer } from '../services/offlineRecognition';
import { normalizePtBr, levenshteinDistance } from '../services/engine/voiceEngine';
import {
  getSavedNeuralVoiceMode,
  getSavedVoiceName,
  listPtBrVoices,
  playVoiceCue,
  saveNeuralVoiceMode,
  saveVoiceName,
  speakMeridianNeural,
  stopMeridianVoice,
  unlockMeridianAudio,
  type MeridianVoiceMode,
} from '../services/meridianVoice';

function wakeLength(phrase: string): number {
  const words = normalizePtBr(phrase).replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/);
  const names = ['meridian', 'miridian', 'meridia', 'miridia', 'meridiana', 'meridiano', 'meridien', 'miri', 'mire', 'miria', 'mirian', 'miriam'];
  // The Portuguese model can split an unfamiliar proper name into two words.
  for (let offset = 0; offset <= Math.min(2, words.length - 1); offset++) {
    if (offset && !words.slice(0, offset).every(word => /^(oi|ola|ei|o|a|hey)$/.test(word))) break;
    for (const count of [1, 2, 3]) {
      if (offset + count > words.length) continue;
      const candidate = words.slice(offset, offset + count).join('');
      if (names.includes(candidate) || (candidate.length >= 6 && names.some(name => name.length >= 6 && levenshteinDistance(candidate, name) <= 2))) return offset + count;
    }
  }
  return 0;
}

function renderInlineMarkdown(line: string) {
  const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return <code key={i}>{tok.slice(1, -1)}</code>;
    }
    return <Fragment key={i}>{tok.replace(/\*\*/g, '')}</Fragment>;
  });
}

function renderFormattedReply(text: string) {
  const lines = text.split('\n');
  return lines.map((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return <div key={idx} style={{ height: 6 }} />;
    const cleaned = trimmed.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '• ');
    return (
      <div key={idx} style={{ marginBottom: 2 }}>
        {renderInlineMarkdown(cleaned)}
      </div>
    );
  });
}

export function MeridianAssistantBar() {
  const { refreshData, showToast } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [syncingVoice, setSyncingVoice] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [mutedSpeech, setMutedSpeech] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [understoodText, setUnderstoodText] = useState('');
  const [errorText, setErrorText] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceProgress, setVoiceProgress] = useState('');
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [voiceMode, setVoiceMode] = useState<MeridianVoiceMode>(() => getSavedNeuralVoiceMode());
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(() => getSavedVoiceName());
  const [undoInfo, setUndoInfo] = useState<{ summary: string; fn: () => Promise<void> } | null>(
    null
  );

  const session = useRef(0);
  const [listenStatus, setListenStatus] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<OfflineRecognizer | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [modelBusy, setModelBusy] = useState(false);
  const [partialText, setPartialText] = useState('');
  const undoTimerRef = useRef<number | null>(null);

  const stopListening = useCallback(() => {
    session.current++;
    setListenStatus('');
    try {
      void recognitionRef.current?.stop();
      recognitionRef.current = null;
    } catch {
      // ignora
    }
    setListening(false);
  }, []);

  const handleSubmit = useCallback(
    async (promptText: string, fromVoice = false) => {
      const clean = promptText.trim();
      if (!clean || thinking) return;

      if (!fromVoice) stopListening();
      stopMeridianVoice();
      setSpeaking(false);
      unlockMeridianAudio();
      setThinking(true);
      setErrorText('');
      setVoiceNotice('');
      setReplyText('');
      setUndoInfo(null);
      if (undoTimerRef.current != null) {
        window.clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }

      try {
        const res = await askMeridianAssistant(clean);
        setInput('');
        setSyncingVoice(false);
        setVoiceProgress('');
        setUnderstoodText(res.understoodText || clean);
        setReplyText(res.reply);
        if (res.route) {
          navigate(res.route);
          setOpen(false);
        }

        if (!mutedSpeech) {
          setVoiceNotice('');
          setVoiceProgress('');
          const playback = speakMeridianNeural(res.speechText, '', {
            overrideMode: voiceMode,
            isError: res.isError,
            onAudioStart: () => setSpeaking(true),
            onAudioEnd: () => setSpeaking(false),
          });
          if (fromVoice) {
            const spoken = await playback;
            if (spoken.fallbackReason) setVoiceNotice(spoken.fallbackReason);
          }
        }

        if (res.actionSummary) await refreshData({ skipCloudPush: true });
        if (res.actionSummary && res.undo) {
          setUndoInfo({ summary: res.actionSummary, fn: res.undo });
          undoTimerRef.current = window.setTimeout(() => {
            setUndoInfo(null);
          }, 10_000);
        }
        return res.expectFollowUp;
      } catch {
        setSyncingVoice(false);
        setVoiceProgress('');
        setReplyText('');
        playVoiceCue('error');
        setErrorText('Não consegui concluir o pedido. Confira seus registros.');
      } finally {
        setThinking(false);
      }
    },
    [navigate, mutedSpeech, refreshData, stopListening, thinking, voiceMode]
  );

  const submitRef = useRef(handleSubmit);
  const soundRef = useRef({ mutedSpeech, voiceMode });
  useEffect(() => {
    submitRef.current = handleSubmit;
    soundRef.current = { mutedSpeech, voiceMode };
  }, [handleSubmit, mutedSpeech, voiceMode]);

  useEffect(() => {
    void hasOfflineModel().then(setModelReady).catch(() => setModelReady(false));
  }, []);

  const handleModelDownload = useCallback(async () => {
    setModelBusy(true);
    setErrorText('');
    try {
      await downloadOfflineModel(setVoiceProgress);
      setModelReady(true);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : 'Falha ao baixar o modelo.');
    } finally {
      setModelBusy(false);
    }
  }, []);

  const startListening = useCallback(async () => {
    unlockMeridianAudio();
    stopListening();
    stopMeridianVoice();
    const id = session.current;
    const active = () => session.current === id;
    if (!modelReady) {
      setErrorText('Baixe o modelo de português antes de ativar a escuta.');
      return;
    }
    setErrorText('');
    setListenStatus('Carregando reconhecimento local…');
    let until = 0;
    let lastSpeech = Date.now();
    let busy = false;
    let recognizer: OfflineRecognizer | null = null;
    const onPhrase = async (phrase: string) => {
      if (!active() || busy || !phrase.trim()) return;
      const normalized = normalizePtBr(phrase).trim();
      const nameWords = wakeLength(normalized);
      const called = nameWords > 0;
      setUnderstoodText(phrase);
      setPartialText('');
      lastSpeech = Date.now();
      if (!called && Date.now() >= until) return;
      const command = called ? phrase.trim().split(/\s+/).slice(nameWords).join(' ').trim() : phrase.trim();
      if (/^(?:cancelar|cancela|pare|parar)$/i.test(normalizePtBr(command))) {
        until = 0;
        setListenStatus('Aguardando “Meridian”…');
        return;
      }
      busy = true;
      recognizer?.pause();
      try {
        if (!command) {
          setReplyText('Sim, Senhor Igor?');
          setListenStatus('Aguardando comando…');
          if (!soundRef.current.mutedSpeech) {
            const spoken = await speakMeridianNeural('Sim, Senhor Igor?', '', { overrideMode: soundRef.current.voiceMode });
            if (spoken.fallbackReason) setVoiceNotice(spoken.fallbackReason);
          }
          until = Date.now() + 30_000;
        } else {
          setListenStatus('Processando comando…');
          await submitRef.current(command, true);
          until = Date.now() + 30_000;
        }
      } finally {
        if (active()) {
          busy = false;
          lastSpeech = Date.now();
          recognizer?.resume();
          setListenStatus(Date.now() < until ? 'Aguardando continuação (30 s)…' : 'Aguardando “Meridian”…');
        }
      }
    };
    try {
      recognizer = await startOfflineRecognition(
        phrase => { void onPhrase(phrase); },
        partial => { if (active() && !busy) { setPartialText(partial); if (partial) lastSpeech = Date.now(); } },
        error => { if (active()) { stopListening(); setErrorText(error); } },
        message => { if (active()) setListenStatus(message); },
      );
      if (!active()) { await recognizer.stop(); return; }
      recognitionRef.current = recognizer;
      setListening(true);
      setListenStatus('Aguardando “Meridian”…');
      playVoiceCue('start');
      const timer = window.setInterval(() => {
        if (!active()) { window.clearInterval(timer); return; }
        if (until && Date.now() > until && Date.now() - lastSpeech > 2000) {
          until = 0;
          setListenStatus('Aguardando “Meridian”…');
        }
      }, 1000);
    } catch (error) {
      if (active()) {
        stopListening();
        setErrorText(error instanceof Error ? error.message : 'Microfone ou modelo indisponível.');
      }
    }
  }, [modelReady, stopListening]);

  useEffect(() => () => stopListening(), [stopListening]);

  // Evento do botão no Header + atalho Alt + M + ESC
  useEffect(() => {
    const onToggle = () => {
      setOpen((prev) => {
        const next = !prev;
        if (next) {
          window.setTimeout(() => inputRef.current?.focus(), 60);
        } else {
          stopListening();
          stopMeridianVoice();
          setSpeaking(false);
        }
        return next;
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        onToggle();
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
        stopListening();
        stopMeridianVoice();
        setSpeaking(false);
      }
    };

    window.addEventListener('meridian:toggle-assistant', onToggle);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('meridian:toggle-assistant', onToggle);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, stopListening]);

  useEffect(() => {
    if (!open) { resetVoiceContext(); stopListening(); }
  }, [open, stopListening]);

  // Abertura direta em escuta via parâmetro #/?voice=1
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('voice') === '1') {
      setOpen(true);
      navigate(location.pathname, { replace: true });
    }
  }, [location.pathname, location.search, navigate]);

  const handleUndo = async () => {
    if (!undoInfo) return;
    const fn = undoInfo.fn;
    setUndoInfo(null);
    if (undoTimerRef.current != null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    try {
      await fn();
      await refreshData({ skipCloudPush: true });
    } catch {
      setErrorText('Não consegui desfazer. Confira os registros.');
      return;
    }
    showToast('Ação desfeita com sucesso.', 'info');
  };

  if (!open) return null;

  return (
    <div className="meridian-ai-overlay" role="dialog" aria-label="Inteligência Meridian">
      <div className="meridian-ai-bar">
        <div className="meridian-ai-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AudioLines size={15} color="var(--accent-bronze)" />
            <span className="meridian-ai-title">Inteligência Meridian</span>
            {listening && (
              <span className="meridian-ai-wave" aria-label="Ouvindo">
                <i />
                <i />
                <i />
                <i />
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setShowVoiceSettings((v) => !v)}
              aria-label="Preferências de voz e sons"
              title="Voz ou Só Sons"
            >
              <Settings2 size={14} />
            </button>
            {speaking && (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28, color: '#ef4444' }}
                onClick={() => {
                  stopMeridianVoice();
                  setSpeaking(false);
                }}
                title="Parar leitura em áudio"
                aria-label="Parar leitura em áudio"
              >
                <Square size={12} fill="currentColor" />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => {
                setMutedSpeech((m) => {
                  const next = !m;
                  if (next) {
                    stopMeridianVoice();
                    setSpeaking(false);
                  }
                  return next;
                });
              }}
              title={mutedSpeech ? 'Ativar resposta falada' : 'Silenciar resposta falada'}
              aria-label={mutedSpeech ? 'Ativar resposta falada' : 'Silenciar resposta falada'}
            >
              {mutedSpeech ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => {
                stopListening();
                stopMeridianVoice();
                setSpeaking(false);
                setOpen(false);
              }}
              aria-label="Fechar assistente"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <form
          className="meridian-ai-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit(input);
          }}
        >
          <button
            type="button"
            className={`meridian-ai-mic-btn ${listening ? 'listening' : ''}`}
            onClick={() => (listening ? stopListening() : startListening())}
            title={listening ? 'Parar escuta' : 'Falar em português'}
            aria-label={listening ? 'Parar escuta' : 'Falar em português'}
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>

          <input
            ref={inputRef}
            type="text"
            className="meridian-ai-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Pergunte sobre agenda, finanças, PDF acadêmico ou dê uma ordem..."
            disabled={thinking}
          />

          <button
            type="submit"
            className="meridian-ai-send-btn"
            disabled={thinking || syncingVoice || !input.trim()}
            aria-label="Enviar"
          >
            {thinking || syncingVoice ? <Loader2 size={15} className="spin-icon" /> : <Send size={14} />}
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', fontSize: '0.74rem' }}>
          <span>{modelReady ? 'Modelo pt-BR offline disponível' : 'Modelo pt-BR necessário (31 MB)'}</span>
          {!modelReady && <button type="button" className="btn btn-secondary" disabled={modelBusy} onClick={() => void handleModelDownload()}>
            {modelBusy ? 'Baixando…' : 'Baixar modelo'}
          </button>}
        </div>

        {showVoiceSettings && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              alignItems: 'center',
              padding: '8px 0 10px',
              borderBottom: '1px solid var(--border-subtle)',
              marginBottom: 8,
              fontSize: '0.78rem',
            }}
          >
            <button
              type="button"
              className={`btn ${voiceMode === 'voice' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ minHeight: 28, padding: '0 10px', fontSize: '0.74rem' }}
              onClick={() => {
                setVoiceMode('voice');
                saveNeuralVoiceMode('voice');
              }}
            >
              Voz
            </button>
            <button
              type="button"
              className={`btn ${voiceMode === 'sounds' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ minHeight: 28, padding: '0 10px', fontSize: '0.74rem' }}
              onClick={() => {
                setVoiceMode('sounds');
                saveNeuralVoiceMode('sounds');
                stopMeridianVoice();
              }}
            >
              Só Sons
            </button>
            {voiceMode === 'voice' && (
              <select
                className="select"
                style={{ flex: '1 1 160px', minHeight: 28, fontSize: '0.74rem', padding: '2px 8px' }}
                value={selectedVoiceName}
                onChange={(e) => {
                  setSelectedVoiceName(e.target.value);
                  saveVoiceName(e.target.value);
                }}
              >
                <option value="">Automática (Neural PT-BR)</option>
                {listPtBrVoices().map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {listenStatus && <small role="status">{listenStatus}</small>}
        {partialText && <small>Transcrição: {partialText}</small>}
        {voiceProgress && !replyText && <small role="status">{voiceProgress}</small>}
        {(thinking || syncingVoice) && !replyText && (
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', padding: '2px 4px' }}>
            {syncingVoice ? 'Sincronizando voz neural...' : 'Consultando registros internos...'}
          </div>
        )}

        {errorText && (
          <div className="meridian-ai-error">
            <span>{errorText}</span>
            <button type="button" className="btn btn-secondary" onClick={() => void startListening()}>Tentar novamente</button>
          </div>
        )}

        {replyText && (
          <div className="meridian-ai-reply">
            {understoodText && (
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                Entendido: “{understoodText}”
              </div>
            )}
            <div>{renderFormattedReply(replyText)}</div>
            {voiceProgress && (
              <div style={{ marginTop: 6, fontSize: '0.74rem', color: 'var(--accent-bronze)' }}>
                {voiceProgress}
              </div>
            )}
            {voiceNotice && (
              <div style={{ marginTop: 6, fontSize: '0.73rem', color: '#ef4444' }}>
                {voiceNotice}
              </div>
            )}
            {undoInfo && (
              <div className="meridian-ai-undo-row">
                <span>Ação gravada na Meridian e sincronizada.</span>
                <button type="button" className="btn btn-secondary" onClick={() => void handleUndo()}>
                  <RotateCcw size={13} />
                  <span>Desfazer (10s)</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
