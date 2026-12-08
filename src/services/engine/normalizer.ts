/**
 * Pré-processamento determinístico de fala e texto em Português (PT-BR)
 * para o motor offline da Inteligência Meridian.
 */

export interface NormalizedInput {
  raw: string;
  cleaned: string;
  normalized: string;
}

export function stripAccents(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function capitalizeFirst(text: string): string {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const LOWERCASE_PARTICLES = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'a',
  'o',
  'as',
  'os',
  'e',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'para',
  'por',
  'com',
]);

export function titleCaseListName(text: string): string {
  const words = String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean);

  return words
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && LOWERCASE_PARTICLES.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

const COMPOUND_NUMBERS: Array<[RegExp, string]> = [
  [/\btrinta\s+e\s+um\b/gi, '31'],
  [/\bvinte\s+e\s+nove\b/gi, '29'],
  [/\bvinte\s+e\s+oito\b/gi, '28'],
  [/\bvinte\s+e\s+sete\b/gi, '27'],
  [/\bvinte\s+e\s+seis\b/gi, '26'],
  [/\bvinte\s+e\s+cinco\b/gi, '25'],
  [/\bvinte\s+e\s+quatro\b/gi, '24'],
  [/\bvinte\s+e\s+tr[eê]s\b/gi, '23'],
  [/\bvinte\s+e\s+dois\b/gi, '22'],
  [/\bvinte\s+e\s+um\b/gi, '21'],
  [/\bdezenove\b/gi, '19'],
  [/\bdezoito\b/gi, '18'],
  [/\bdezesseis\b/gi, '16'],
  [/\bdezessete\b/gi, '17'],
  [/\bquinze\b/gi, '15'],
  [/\bcatorze\b/gi, '14'],
  [/\bquatorze\b/gi, '14'],
  [/\btreze\b/gi, '13'],
  [/\bdoze\b/gi, '12'],
  [/\bonze\b/gi, '11'],
  [/\btrinta\b/gi, '30'],
  [/\bvinte\b/gi, '20'],
  [/\bcinquenta\b/gi, '50'],
  [/\bquarenta\b/gi, '40'],
  [/\bsessenta\b/gi, '60'],
  [/\bsetenta\b/gi, '70'],
  [/\boitenta\b/gi, '80'],
  [/\bnoventa\b/gi, '90'],
  [/\bdez\b/gi, '10'],
  [/\bnove\b/gi, '9'],
  [/\boito\b/gi, '8'],
  [/\bsete\b/gi, '7'],
  [/\bseis\b/gi, '6'],
  [/\bcinco\b/gi, '5'],
  [/\bquatro\b/gi, '4'],
  [/\btr[eê]s\b/gi, '3'],
  [/\bdois\b/gi, '2'],
  [/\bduas\b/gi, '2'],
];

function convertSpokenNumbersAndDays(input: string): string {
  let out = input;

  // Normaliza dias da semana com "-feira"
  out = out
    .replace(/\bsegunda[\s-]feira\b/gi, 'segunda')
    .replace(/\bter[çc]a[\s-]feira\b/gi, 'terça')
    .replace(/\bquarta[\s-]feira\b/gi, 'quarta')
    .replace(/\bquinta[\s-]feira\b/gi, 'quinta')
    .replace(/\bsexta[\s-]feira\b/gi, 'sexta');

  // Ordinais comuns de data
  out = out
    .replace(/\bdia\s+primeiro\b/gi, 'dia 1')
    .replace(/\bdia\s+1[º°o]\b/gi, 'dia 1')
    .replace(/\bdia\s+um\b/gi, 'dia 1')
    .replace(/\bprimeiro\s+dia\b/gi, 'dia 1');

  // Números compostos e cardinais por extenso
  for (const [pattern, replacement] of COMPOUND_NUMBERS) {
    out = out.replace(pattern, replacement);
  }

  return out;
}

const LEADING_NOISE_PATTERNS: RegExp[] = [
  /^(?:ei|oi|ol[áa]|fala|escuta|ouve)\s+meridian[\s,:.!?-]*/i,
  /^meridian[\s,:.!?-]*/i,
  /^por\s+(?:favor|gentileza)[\s,:.!?-]*/i,
  /^tem\s+como\s+(?:voc[êe]\s+)?/i,
  /^(?:eu\s+)?(?:quero|queria|preciso|gostaria)\s+que\s+(?:voc[êe]\s+)?/i,
  /^(?:voc[êe]\s+)?(?:pode|poderia|consegue)\s+/i,
  /^faz\s+o\s+favor\s+de\s+/i,
];

const TRAILING_NOISE_PATTERNS: RegExp[] = [
  /[\s,]+(?:por\s+favor|por\s+gentileza|por\s+obs[ée]quio)[\s.!?]*$/i,
  /[\s,]+(?:pra\s+mim|para\s+mim|a[íi]\s+pra\s+mim)[\s.!?]*$/i,
  /[\s,]+(?:meridian)[\s.!?]*$/i,
];

export function normalizeSpokenInput(raw: string): NormalizedInput {
  let cleaned = String(raw || '').replace(/\s+/g, ' ').trim();

  // Remove ruídos e vocativos iniciais iterativamente
  let changed = true;
  while (changed) {
    changed = false;
    for (const pat of LEADING_NOISE_PATTERNS) {
      const next = cleaned.replace(pat, '').trim();
      if (next !== cleaned) {
        cleaned = next;
        changed = true;
      }
    }
    for (const pat of TRAILING_NOISE_PATTERNS) {
      const next = cleaned.replace(pat, '').trim();
      if (next !== cleaned) {
        cleaned = next;
        changed = true;
      }
    }
  }

  cleaned = convertSpokenNumbersAndDays(cleaned).replace(/\s+/g, ' ').trim();

  return {
    raw,
    cleaned,
    normalized: stripAccents(cleaned),
  };
}
