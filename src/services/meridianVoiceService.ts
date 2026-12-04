/**
 * Seletor inteligente de voz feminina moderna em pt-BR (custo R$ 0,00 via Web Speech API).
 * Prioriza vozes neurais/naturais disponíveis no aparelho e higieniza o texto antes de falar.
 */

const VOICE_PREF_KEY = 'meridian_cc_voice_name_v1';

const EXCLUDED_MALE_PATTERNS = [
  'antonio',
  'antônio',
  'daniel',
  'humberto',
  'fabio',
  'fábio',
  'nicolau',
  'julio',
  'júlio',
  'thiago',
  'lucas',
  'felipe',
  'ricardo',
  'male',
  'masculino',
];

const PREFERRED_FEMALE_ORDER = [
  'francisca',
  'thalita',
  'google português do brasil',
  'google portugues do brasil',
  'vitória',
  'vitoria',
  'camila',
  'raquel',
];

export function getSavedVoiceName(): string {
  try {
    return localStorage.getItem(VOICE_PREF_KEY) || '';
  } catch {
    return '';
  }
}

export function saveVoiceName(name: string): void {
  try {
    if (name) {
      localStorage.setItem(VOICE_PREF_KEY, name);
    } else {
      localStorage.removeItem(VOICE_PREF_KEY);
    }
  } catch {
    // ignora
  }
}

function isMaleVoiceName(name: string): boolean {
  const lower = name.toLowerCase();
  return EXCLUDED_MALE_PATTERNS.some((p) => lower.includes(p));
}

function isPtBrVoice(v: SpeechSynthesisVoice): boolean {
  const lang = (v.lang || '').toLowerCase().replace('_', '-');
  return lang === 'pt-br' || lang.startsWith('pt-br-') || lang === 'pt';
}

export function getFemalePtBrVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices() || [];
  return all.filter((v) => isPtBrVoice(v) && !isMaleVoiceName(v.name));
}

export function selectFemalePtBrVoice(preferredName?: string): SpeechSynthesisVoice | null {
  const females = getFemalePtBrVoices();
  if (females.length === 0) return null;

  const targetName = (preferredName ?? getSavedVoiceName()).trim();
  if (targetName) {
    const exact = females.find((v) => v.name === targetName);
    if (exact) return exact;
  }

  // 1. Ordem de prioridade explícita
  for (const keyword of PREFERRED_FEMALE_ORDER) {
    const match = females.find((v) => v.name.toLowerCase().includes(keyword));
    if (match) return match;
  }

  // 2. Qualquer voz pt-BR contendo "Natural" ou "Neural" não-masculina
  const neural = females.find((v) => {
    const lower = v.name.toLowerCase();
    return lower.includes('natural') || lower.includes('neural');
  });
  if (neural) return neural;

  // 3. Fallback: primeira voz pt-BR não-masculina
  return females[0] || null;
}

/**
 * Remove símbolos de Markdown, URLs, emojis e marcadores de lista para uma leitura limpa e natural.
 */
export function sanitizeTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/[*#_~>]/g, ' ')
    .replace(/^\s*[-•–—]\s+/gm, '')
    .replace(/[•▪◦●■□▸►⚡✨📅✅❌🔴🟢🟡]/gu, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speakMeridianPtBr(rawText: string, preferredName?: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return;

  const run = () => {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'pt-BR';
      utter.rate = 1.04;
      utter.pitch = 1.02;
      const voice = selectFemalePtBrVoice(preferredName);
      if (voice) {
        utter.voice = voice;
      }
      window.speechSynthesis.speak(utter);
    } catch {
      // ignora
    }
  };

  if (window.speechSynthesis.getVoices().length > 0) {
    run();
  } else {
    const handler = () => {
      window.speechSynthesis.removeEventListener('voiceschanged', handler);
      run();
    };
    window.speechSynthesis.addEventListener('voiceschanged', handler);
    // Fallback de segurança caso onvoiceschanged não dispare
    window.setTimeout(run, 250);
  }
}
