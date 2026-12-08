import Fuse from 'fuse.js';

export function stripAccents(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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
  'para',
  'por',
  'com',
]);

function titleCaseListName(text: string): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && LOWERCASE_PARTICLES.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function compactListKey(text: string): string {
  return stripAccents(text)
    .split(/\s+/)
    .filter((w) => w && !['de', 'da', 'do', 'das', 'dos', 'a', 'e'].includes(w))
    .join(' ');
}

/**
 * Blindagem de listas com Fuse.js (fim das listas duplicadas):
 * Normaliza acentos/maiúsculas e faz busca aproximada (threshold: 0.35)
 * contra as listas existentes no IndexedDB antes de permitir criar uma nova.
 */
export function resolveListName(requestedName: string, existingLists: string[]): string {
  const cleanRaw = String(requestedName || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanRaw) {
    const geralExisting = existingLists.find((l) => stripAccents(l) === 'geral');
    return geralExisting || 'Geral';
  }

  const normalizedQuery = stripAccents(cleanRaw);
  const compactQuery = compactListKey(cleanRaw);

  const exact = existingLists.find(
    (l) => stripAccents(l) === normalizedQuery || (compactQuery && compactListKey(l) === compactQuery)
  );
  if (exact) return exact;

  if (existingLists.length > 0) {
    const indexed = existingLists.map((original) => ({
      original,
      normalized: stripAccents(original),
      compact: compactListKey(original),
    }));

    const fuse = new Fuse(indexed, {
      keys: ['normalized', 'compact'],
      threshold: 0.35,
      ignoreLocation: true,
      includeScore: true,
    });

    const results = fuse.search(compactQuery || normalizedQuery);
    if (results.length > 0 && (results[0].score ?? 1) <= 0.35) {
      return results[0].item.original;
    }
  }

  return titleCaseListName(cleanRaw);
}
