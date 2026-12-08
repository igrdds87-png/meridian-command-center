import Fuse from 'fuse.js';
import { stripAccents, titleCaseListName } from './normalizer';

/**
 * Blindagem de listas com Fuse.js (fim das listas duplicadas):
 * Normaliza acentos/maiúsculas e faz busca aproximada (threshold: 0.35)
 * contra as listas existentes no IndexedDB antes de permitir criar uma nova.
 */
function compactListKey(text: string): string {
  return stripAccents(text)
    .split(/\s+/)
    .filter((w) => w && !['de', 'da', 'do', 'das', 'dos', 'a', 'e'].includes(w))
    .join(' ');
}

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

  // 1. Correspondência exata normalizada (com ou sem preposições)
  const exact = existingLists.find(
    (l) => stripAccents(l) === normalizedQuery || (compactQuery && compactListKey(l) === compactQuery)
  );
  if (exact) return exact;

  // 2. Correspondência aproximada via Fuse.js (ex.: "Compra de Higiene" -> "Compras de Higiene")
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

  // 3. Nenhuma lista parecida encontrada -> formata nome limpo para criação
  return titleCaseListName(cleanRaw);
}
