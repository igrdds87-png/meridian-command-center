import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Garante que o worker do PDF.js carregue corretamente no GitHub Pages (base /meridian-command-center/)
try {
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
} catch {
  // ambiente de testes Node/Vitest
}

export interface StoredPdfRecord {
  id: string;
  filename?: string;
  nome?: string;
  title?: string;
  titulo?: string;
  fileName?: string;
  extractedText?: string;
  textoExtraido?: string;
  content?: string;
  blob?: Blob;
  file?: Blob;
  data?: ArrayBuffer | Uint8Array | string;
  base64?: string;
  deletedAt?: number | null;
}

export async function findPdfPassages(record: StoredPdfRecord, terms: string[]): Promise<{page:number;text:string}[]> {
  const data=await toUint8Array(record);
  if(!data)return [];
  const task=pdfjsLib.getDocument({data});const pdf=await task.promise;
  const matches:{page:number;text:string}[]=[];
  try {
    for(let page=1;page<=pdf.numPages;page++){
      const content=await (await pdf.getPage(page)).getTextContent();
      const text=content.items.map(item=>'str' in item?item.str:'').join(' ').trim();
      if(!text)continue;
      const folded=normalizarTextoBusca(text);const index=terms.length?terms.map(t=>folded.indexOf(t)).filter(i=>i>=0).sort((a,b)=>a-b)[0]:0;
      if(index!==undefined)matches.push({page,text:text.slice(Math.max(0,index-100),index+700)});
      if(matches.length>=6)break;
    }
    return matches;
  }finally{await task.destroy();}
}

function normalizarTextoBusca(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

async function toUint8Array(record: StoredPdfRecord): Promise<Uint8Array | null> {
  if (record.blob instanceof Blob) {
    return new Uint8Array(await record.blob.arrayBuffer());
  }
  if (record.file instanceof Blob) {
    return new Uint8Array(await record.file.arrayBuffer());
  }
  if (record.data instanceof Uint8Array) return record.data.slice(0);
  if (record.data instanceof ArrayBuffer) return new Uint8Array(record.data.slice(0));

  const rawStr = typeof record.data === 'string' ? record.data : record.base64;
  if (rawStr) {
    const cleanBase64 = rawStr.includes(',') ? rawStr.split(',')[1] : rawStr;
    const binary = atob(cleanBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return null;
}

/**
 * Extrai todo o texto de um PDF página por página preservando quebras de linha.
 */
export async function extractTextFromPdfRecord(record: StoredPdfRecord): Promise<string> {
  const cached = record.extractedText || record.textoExtraido || record.content;
  if (cached && cached.trim().length > 20) {
    return cached.trim();
  }

  const bytes = await toUint8Array(record);
  if (!bytes) return '';

  try {
    const loadingTask = pdfjsLib.getDocument({ data: bytes });
    const pdf = await loadingTask.promise;
    const pages: string[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();

      let lastY: number | null = null;
      let pageLines = '';

      for (const item of textContent.items as Array<{ str?: string; transform?: number[] }>) {
        if (!item.str) continue;
        const currentY = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && currentY !== null && Math.abs(currentY - lastY) > 4) {
          pageLines += '\n';
        } else if (pageLines && !pageLines.endsWith(' ') && !pageLines.endsWith('\n')) {
          pageLines += ' ';
        }
        pageLines += item.str;
        lastY = currentY;
      }

      const cleaned = pageLines.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (cleaned) {
        pages.push(`[Página ${pageNum}]\n${cleaned}`);
      }
    }

    void pdf.cleanup();
    return pages.join('\n\n');
  } catch (err) {
    console.error('[Meridian PDF Extractor] Falha ao extrair texto do PDF:', record.id, err);
    return '';
  }
}

/**
 * Seleciona o texto relevante dos PDFs para a pergunta atual.
 * - Se o documento for curto (ex.: Calendário Acadêmico até 11.000 chars), injeta o documento inteiro.
 * - Se for grande (ex.: apostila/artigo), quebra em blocos e ranqueia por palavras-chave da pergunta.
 */
export function selectRelevantPdfContext(
  docs: Array<{ titulo: string; texto: string }>,
  userQuery: string,
  maxTotalChars = 11000
): string {
  const validDocs = docs.filter((d) => d.texto.trim().length > 0);
  if (validDocs.length === 0) return 'Nenhum PDF acadêmico com texto disponível.';

  const totalLength = validDocs.reduce((acc, d) => acc + d.texto.length, 0);
  if (totalLength <= maxTotalChars) {
    return validDocs.map((d) => `=== PDF: ${d.titulo} ===\n${d.texto}`).join('\n\n');
  }

  const stopWords = new Set([
    'qual', 'quais', 'quando', 'onde', 'como', 'sobre', 'para', 'com', 'sem',
    'que', 'dos', 'das', 'nos', 'nas', 'uma', 'uns', 'umas', 'isso', 'esta',
    'este', 'esse', 'essa', 'tem', 'estao', 'meridian', 'senhor', 'igor',
    'pdf', 'documento', 'arquivo', 'faculdade',
  ]);

  const queryTerms = normalizarTextoBusca(userQuery)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));

  interface ScoredChunk {
    docTitle: string;
    chunk: string;
    score: number;
  }

  const scored: ScoredChunk[] = [];

  for (const doc of validDocs) {
    const titleNorm = normalizarTextoBusca(doc.titulo);
    const titleBonus = queryTerms.some((t) => titleNorm.includes(t)) ? 3 : 0;

    const lines = doc.texto.split('\n');
    let buffer = '';
    const chunks: string[] = [];

    for (const line of lines) {
      if ((buffer + '\n' + line).length > 900 && buffer.length > 0) {
        chunks.push(buffer.trim());
        buffer = line;
      } else {
        buffer = buffer ? `${buffer}\n${line}` : line;
      }
    }
    if (buffer.trim()) chunks.push(buffer.trim());

    chunks.forEach((chunk, idx) => {
      const normChunk = normalizarTextoBusca(chunk);
      let score = titleBonus + (idx === 0 ? 1 : 0);

      for (const term of queryTerms) {
        if (normChunk.includes(term)) {
          score += 5;
        }
      }

      if (
        /calendario|prova|feriado|recesso|ferias|aula|semestre|matricula|entrega|data|dia|mes/.test(
          normalizarTextoBusca(userQuery)
        ) &&
        /\b\d{1,2}\/\d{1,2}\b|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro/.test(
          normChunk
        )
      ) {
        score += 3;
      }

      scored.push({ docTitle: doc.titulo, chunk, score });
    });
  }

  scored.sort((a, b) => b.score - a.score);

  let usedChars = 0;
  const selected: string[] = [];

  for (const item of scored) {
    const block = `[PDF: ${item.docTitle}]\n${item.chunk}`;
    if (usedChars + block.length > maxTotalChars) break;
    selected.push(block);
    usedChars += block.length + 2;
  }

  return selected.join('\n\n');
}
