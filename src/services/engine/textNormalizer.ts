const UNITS: Record<string, number> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
};
const TENS: Record<string, number> = {
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
};
const HUNDREDS: Record<string, number> = {
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quinhentos: 500,
  seiscentos: 600,
  setecentos: 700,
  oitocentos: 800,
  novecentos: 900,
};

export function parseSpokenNumberChunk(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let matched = false;

  for (const tok of tokens) {
    if (tok === 'e') continue;
    if (tok === 'mil') {
      current = current === 0 ? 1000 : current * 1000;
      total += current;
      current = 0;
      matched = true;
    } else if (HUNDREDS[tok] !== undefined) {
      current += HUNDREDS[tok];
      matched = true;
    } else if (TENS[tok] !== undefined) {
      current += TENS[tok];
      matched = true;
    } else if (UNITS[tok] !== undefined) {
      current += UNITS[tok];
      matched = true;
    } else if (/^\d+(?:[.,]\d+)?$/.test(tok)) {
      const normalized = tok.includes(',')
        ? tok.replace(/\./g, '').replace(',', '.')
        : /^\d{1,3}(?:\.\d{3})+$/.test(tok)
          ? tok.replace(/\./g, '')
          : tok;
      const n = Number(normalized);
      if (Number.isFinite(n)) {
        current += n;
        matched = true;
      }
    } else {
      break;
    }
  }
  if (!matched) return null;
  return total + current;
}

export function parseMoneyPtBr(text: string): number | null {
  const norm = normalizePtBr(text);

  // 1. Formato numérico direto com centavos falados: "35 e 50" ou "48 reais e 50 centavos"
  const numWithCents = norm.match(
    /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:reais?|conto|pila)?\s+e\s+(\d{1,2})\s*(?:centavos?)?\b/,
  );
  if (numWithCents) {
    const baseStr = numWithCents[1].includes(',')
      ? numWithCents[1].replace(/\./g, '').replace(',', '.')
      : numWithCents[1].replace(/\./g, '');
    const base = Number(baseStr);
    const cents = Number(numWithCents[2]);
    if (Number.isFinite(base) && Number.isFinite(cents)) {
      return Number((base + cents / 100).toFixed(2));
    }
  }

  // 2. Dígitos simples: "150,50", "r$ 80", "1.200", "50"
  const digitMatch = norm.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\b/);
  if (digitMatch) {
    const raw = digitMatch[1];
    const clean = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(?:\.\d{3})+$/.test(raw)
        ? raw.replace(/\./g, '')
        : raw;
    const val = Number(clean);
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
  }

  // 3. Extenso PT-BR: "trinta e cinco e cinquenta", "mil e quinhentos", "vinte conto", "cem pila"
  const words = norm
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const numWordSet = new Set([
    ...Object.keys(UNITS),
    ...Object.keys(TENS),
    ...Object.keys(HUNDREDS),
    'mil',
  ]);

  for (let i = 0; i < words.length; i += 1) {
    if (!numWordSet.has(words[i])) continue;
    // Verifica padrão "<reais> e <centavos>" quando há "reais e" ou "e cinquenta" no fim
    const slice = words.slice(i);
    const reaisIdx = slice.findIndex(
      (w) => w === 'real' || w === 'reais' || w === 'conto' || w === 'pila',
    );
    if (reaisIdx > 0) {
      const reaisVal = parseSpokenNumberChunk(slice.slice(0, reaisIdx));
      if (reaisVal !== null && reaisVal > 0) {
        const after = slice.slice(reaisIdx + 1);
        if (after[0] === 'e' && after.length > 1) {
          const centsVal = parseSpokenNumberChunk(after.slice(1));
          if (centsVal !== null && centsVal > 0 && centsVal < 100) {
            return Number((reaisVal + centsVal / 100).toFixed(2));
          }
        }
        return Number(reaisVal.toFixed(2));
      }
    }

    // Padrão "trinta e cinco e cinquenta" (dois "e" seguidos de dezena de centavos)
    const val = parseSpokenNumberChunk(slice);
    if (val !== null && val > 0) {
      // Verifica se sobrou "e <centavos>" após o bloco principal
      return Number(val.toFixed(2));
    }
  }

  return null;
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function fuzzyMatchName<T>(
  queryText: string,
  items: T[],
  getName: (item: T) => string,
): T | null {
  const normQuery = normalizePtBr(queryText);
  const queryWords = normQuery.split(/\s+/).filter((w) => w.length >= 2);
  let best: { item: T; score: number } | null = null;

  for (const item of items) {
    const target = normalizePtBr(getName(item));
    if (!target) continue;
    if (normQuery.includes(target)) return item;

    const targetWords = target.split(/\s+/).filter(Boolean);
    const candidates = targetWords.length === 1 ? queryWords : [normQuery, ...queryWords];
    for (const cand of candidates) {
      const dist = levenshteinDistance(cand, target);
      const maxLen = Math.max(cand.length, target.length);
      const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
      if (dist <= 2 || sim >= 0.72) {
        if (!best || sim > best.score) {
          best = { item, score: sim };
        }
      }
    }
  }
  return best?.item || null;
}

export function fold(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function clean(raw: string) {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(
      /^(?:(?:oi|olá|ola|por favor|meridian|meridiam|meridiana|miridia|merídian|poderia|pode|você pode|voce pode)\b[,!:. ]*)+/i,
      '',
    )
    .replace(/[, ]*por favor[.!?]*$/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
}

export function normalizePtBr(raw: string) {
  return fold(clean(raw))
    .replace(/,(?!\d)|!/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Number entities for command parsing; original names and descriptions stay untouched. */
export function normalizeCommand(raw:string):string {
  const words='zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|duzentas|trezentos|trezentas|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil';
  return normalizePtBr(raw).replace(new RegExp('\\b(?:'+words+')(?: (?:e )?(?:'+words+'))*\\b','g'),value=>String(parseSpokenNumberChunk(value.split(' '))??value));
}
