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

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: { transcript: string };
      isFinal?: boolean;
    };
    length: number;
  };
}

interface SpeechRecognitionLike {
  processLocally: boolean;
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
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
  const { data, refreshData, showToast } = useApp();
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
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const stopListening = useCallback(() => {
    session.current++;
    setListenStatus('');
    try {
      recognitionRef.current?.stop();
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
          if (fromVoice) await playback;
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

  const startListening = useCallback(async () => {
    unlockMeridianAudio();
    stopListening();
    stopMeridianVoice();
    const id = session.current;
    const active = () => session.current === id;
    type LocalRecognizer = {
      new (): SpeechRecognitionLike;
      available?: (options: { langs: string[]; processLocally: true }) => Promise<string>;
    };
    const win = window as unknown as {
      SpeechRecognition?: LocalRecognizer;
      webkitSpeechRecognition?: LocalRecognizer;
    };
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
    const unavailable = 'Reconhecimento offline em português indisponível. Verifique o navegador e o pacote de idioma pt-BR.';
    setErrorText('');
    setListening(true);
    let until = 0;
    try {
      if (!Recognition || !('processLocally' in Recognition.prototype)) throw new Error();
      if (Recognition.available &&
          await Recognition.available({ langs: ['pt-BR'], processLocally: true }) !== 'available') {
        throw new Error();
      }
      if (!active()) return;
      playVoiceCue('start');

      const listen = () => {
        if (!active()) return;
        setListenStatus(Date.now() < until ? 'Aguardando comando…' : 'Diga “Meridian” para ativar.');
        const rec = new Recognition();
        rec.processLocally = true;
        rec.lang = 'pt-BR';
        rec.interimResults = false;
        rec.continuous = false;
        recognitionRef.current = rec;
        let phrase = '';
        rec.onresult = ({ results }) => {
          if (results[0]?.isFinal) phrase = results[0][0].transcript.trim();
        };
        rec.onerror = ({ error }) => {
          if (!active() || error === 'no-speech') return;
          stopListening();
          setErrorText(error === 'not-allowed' || error === 'audio-capture'
            ? 'Verifique a permissão e a disponibilidade do microfone.' : unavailable);
        };
        rec.onend = async () => {
          if (!active()) return;
          recognitionRef.current = null;
          const wake = /^mer[ií]dian\b[\s,.!?:-]*/i;
          const called = wake.test(phrase);
          if (phrase && (called || Date.now() < until)) {
            const command = phrase.replace(wake, '').trim();
            setListenStatus('');
            if (!command) {
              const answer = 'Sim, Senhor Igor?';
              setReplyText(answer);
              const sound = soundRef.current;
              if (!sound.mutedSpeech) {
                await speakMeridianNeural(answer, '', { overrideMode: sound.voiceMode });
              }
              until = Date.now() + 15000;
            } else {
              until = await submitRef.current(command, true) ? Date.now() + 60000 : 0;
            }
          }
          if (active()) window.setTimeout(listen, 250);
        };
        try {
          rec.start();
        } catch {
          stopListening();
          setErrorText(unavailable);
        }
      };
      listen();
    } catch {
      if (active()) {
        stopListening();
        setErrorText(unavailable);
      }
    }
  }, [stopListening]);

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
      startListening();
      navigate(location.pathname, { replace: true });
    }
  }, [location.pathname, location.search, navigate, startListening]);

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
        {(thinking || syncingVoice) && !replyText && (
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', padding: '2px 4px' }}>
            {syncingVoice ? 'Sincronizando voz neural...' : 'Consultando registros internos...'}
          </div>
        )}

        {errorText && (
          <div className="meridian-ai-error">
            <span>{errorText}</span>
            {!data.userPreferences.geminiApiKey && (
              <button
                type="button"
                className="popover-edit-link"
                style={{ marginLeft: 8, color: 'var(--accent-bronze)' }}
                onClick={() => {
                  setOpen(false);
                  navigate('/configuracoes');
                }}
              >
                Configurar chave
              </button>
            )}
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
