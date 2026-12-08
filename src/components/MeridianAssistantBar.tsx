import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { askMeridianAssistant, getStoredGroqApiKey } from '../services/meridianAiService';
import {
  speakMeridianNeural,
  stopMeridianVoice,
  unlockMeridianAudio,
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
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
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
  const [errorText, setErrorText] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceProgress, setVoiceProgress] = useState('');
  const [undoInfo, setUndoInfo] = useState<{ summary: string; fn: () => Promise<void> } | null>(
    null
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignora
    }
    setListening(false);
  }, []);

  const handleSubmit = useCallback(
    async (promptText: string) => {
      const clean = promptText.trim();
      if (!clean || thinking) return;

      stopListening();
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
        const groqKey = getStoredGroqApiKey(data.userPreferences.groqApiKey);
        const geminiKey = data.userPreferences.geminiApiKey || '';
        const res = await askMeridianAssistant(clean, groqKey, {
          onProgress: (msg) => setVoiceProgress(msg),
        });
        setInput('');
        // Exibe o texto imediatamente na tela (nunca trava esperando rede de áudio)
        setSyncingVoice(false);
        setVoiceProgress('');
        setReplyText(res.reply);

        if (!mutedSpeech) {
          setVoiceNotice('');
          setVoiceProgress('');
          void speakMeridianNeural(res.reply, geminiKey, {
            onProgress: (msg) => setVoiceProgress(msg),
            onAudioStart: () => {
              setVoiceProgress('');
              setSpeaking(true);
            },
            onAudioEnd: () => {
              setVoiceProgress('');
              setSpeaking(false);
            },
          }).then((voiceRes) => {
            setVoiceProgress('');
            setSpeaking(false);
            if (voiceRes.fallbackReason) {
              setVoiceNotice(voiceRes.fallbackReason);
            }
          });
        }

        if (res.actionSummary && res.undo) {
          await refreshData();
          setUndoInfo({ summary: res.actionSummary, fn: res.undo });
          undoTimerRef.current = window.setTimeout(() => {
            setUndoInfo(null);
          }, 10_000);
        }
      } catch (err) {
        setSyncingVoice(false);
        setVoiceProgress('');
        setReplyText('');
        setErrorText(
          err instanceof Error ? err.message : '[ERRO GROQ]: Falha desconhecida ao processar comando.'
        );
      } finally {
        setThinking(false);
      }
    },
    [
      data.userPreferences.geminiApiKey,
      data.userPreferences.groqApiKey,
      mutedSpeech,
      refreshData,
      stopListening,
      thinking,
    ]
  );

  const startListening = useCallback(() => {
    unlockMeridianAudio();
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorText('Reconhecimento de voz não suportado neste navegador. Digite sua pergunta.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'pt-BR';
      rec.interimResults = true;
      rec.continuous = false;
      let latestTranscript = '';

      rec.onresult = (event) => {
        let full = '';
        for (let i = 0; i < event.results.length; i += 1) {
          full += event.results[i][0]?.transcript || '';
        }
        latestTranscript = full.trim();
        setInput(latestTranscript);
      };

      rec.onerror = () => {
        setListening(false);
      };

      rec.onend = () => {
        setListening(false);
        if (latestTranscript) {
          void handleSubmit(latestTranscript);
        }
      };

      recognitionRef.current = rec;
      setErrorText('');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  }, [handleSubmit]);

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
    await fn();
    await refreshData();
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
