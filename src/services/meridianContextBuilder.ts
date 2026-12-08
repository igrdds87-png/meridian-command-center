import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { loadAllData } from '../database/repositories';
import {
  calculateMonthSummary,
  formatCurrency,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../modules/finance/financeEngine';
import {
  formatBrDate,
  formatRecurrenceSummary,
  formatWeeklyRecurrenceLabel,
  getTodayStr,
  isDateOverdue,
} from '../utils/dates';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface MeridianBuiltContext {
  textContext: string;
}

async function extractPdfTextAllPages(buffer: ArrayBuffer): Promise<string> {
  try {
    const copy = new Uint8Array(buffer.slice(0));
    const doc = await pdfjsLib.getDocument({ data: copy }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) {
        pages.push(`[Página ${i}] ${text}`);
      }
    }
    void doc.cleanup();
    return pages.join('\n');
  } catch {
    return '';
  }
}

/**
 * Reúne em tempo real 100% dos dados internos da Meridian (IndexedDB + PDF acadêmico multimodal).
 */
export async function buildMeridianContext(): Promise<MeridianBuiltContext> {
  const snapshot = await loadAllData();
  const now = new Date();
  const today = getTodayStr();
  const currentMonth = getCurrentMonthKey();

  const weekdayRaw = now.toLocaleDateString('pt-BR', { weekday: 'long' });
  const weekday = weekdayRaw.charAt(0).toUpperCase() + weekdayRaw.slice(1);
  const fullDate = now.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const dateBr = formatBrDate(today);
  const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  // 1. Finanças — resumo do mês atual + lista completa de contas/parcelas
  const monthIncome = getIncomeForMonth(snapshot.finance.incomeConfig, currentMonth);
  const monthItems = getExpensesForMonth(
    snapshot.finance.expenses,
    currentMonth,
    snapshot.finance.statuses
  );
  const monthSummary = calculateMonthSummary(monthItems, monthIncome);

  const categoriasGastos: Record<string, number> = {};
  for (const it of monthItems) {
    const cat = it.categoria || 'Outros';
    categoriasGastos[cat] = Number(((categoriasGastos[cat] || 0) + it.valor).toFixed(2));
  }

  const parcelasFuturas = snapshot.finance.expenses
    .filter((e) => e.totalParcelas > 1)
    .map((e) => ({
      nome: e.nome,
      categoria: e.categoria,
      valorParcela: e.valor,
      totalParcelas: e.totalParcelas,
      mesInicio: e.mesInicio,
      responsavel: e.responsavel,
    }));

  const financeSummary = {
    mesAtual: currentMonth,
    entradasMesAtual: {
      salario: monthIncome.salario,
      extra: monthIncome.extra,
      totalEntradas: monthSummary.totalEntradas,
    },
    resumoMesAtual: {
      saldoPrevisto: formatCurrency(monthSummary.saldoPrevisto),
      faltaPagarIgor: formatCurrency(monthSummary.totalIgorPendente),
      totalPagoIgor: formatCurrency(monthSummary.totalIgorPago),
      contasPagas: monthSummary.igorPaidCount,
      contasTotais: monthSummary.igorTotalCount,
    },
    categoriasGastosMesAtual: categoriasGastos,
    parcelasFuturas,
    itensMesAtual: monthItems.map((it) => ({
      id: it.id,
      nome: it.nome,
      categoria: it.categoria,
      valor: it.valor,
      diaVencimento: it.diaVencimento,
      responsavel: it.responsavel,
      tipo: it.tipo,
      status: it.pago ? 'pago' : 'pendente',
      parcela: it.totalParcelas > 1 ? `${it.parcelaAtual}/${it.totalParcelas}` : 'Única',
    })),
    todasContasCadastradas: snapshot.finance.expenses.map((e) => ({
      id: e.id,
      nome: e.nome,
      categoria: e.categoria,
      valor: e.valor,
      diaVencimento: e.diaVencimento,
      responsavel: e.responsavel,
      tipo: e.tipo,
      recorrente: e.recorrente,
      totalParcelas: e.totalParcelas,
      mesInicio: e.mesInicio,
      mesFim: e.mesFim,
    })),
  };

  // 2. Agenda
  const agenda = snapshot.calendarEvents.map((ev) => ({
    id: ev.id,
    titulo: ev.title,
    data: ev.date,
    inicio: ev.allDay ? 'Dia inteiro' : ev.startTime,
    fim: ev.endTime,
    local: ev.location,
    categoria: ev.category,
    notas: ev.notes,
  }));

  // 3. Lembretes e Listas Disponíveis
  const listNameById = new Map(snapshot.reminderLists.map((l) => [l.id, l.name]));
  const listasDeLembretesDisponiveis = snapshot.reminderLists.map((l) => ({
    id: l.id,
    nome: l.name,
  }));

  const lembretes = snapshot.reminders.map((r) => ({
    id: r.id,
    titulo: r.title,
    lista: listNameById.get(r.listId) || 'Geral',
    descricao: r.description,
    data: r.date,
    hora: r.time,
    prioridade: r.priority,
    concluido: r.completed,
    atrasado: !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time)),
    recorrenteContinuo: Boolean(r.recorrenteContinuo),
    diaDoMes: r.diaDoMes ?? r.recurrenceConfig?.dayOfMonth ?? null,
    diasSemanaRecorrentes: r.diasSemanaRecorrentes || [],
    recorrenciaTexto:
      formatWeeklyRecurrenceLabel(r.diasSemanaRecorrentes) ||
      formatRecurrenceSummary(r.recurrence, r.recurrenceConfig),
  }));

  // 4. Faculdade + PDF Acadêmico
  const faculdade = {
    disciplinas: snapshot.academicSubjects.map((s) => ({
      id: s.id,
      nome: s.name,
      professor: s.professor,
      semestre: s.semester,
      horario: s.schedule,
    })),
    atividades: snapshot.academicActivities.map((a) => ({
      id: a.id,
      titulo: a.title,
      tipo: a.type,
      data: a.dueDate || a.date,
      hora: a.time,
      status: a.status,
      prioridade: a.priority,
      notas: a.notes,
    })),
  };

  let pdfText = '';
  if (snapshot.officialCalendarPdf?.data) {
    pdfText = await extractPdfTextAllPages(snapshot.officialCalendarPdf.data);
  }

  const sections = [
    `=== DATA E HORA ATUAL DO SISTEMA ===`,
    `Data/hora atual: ${weekday}, ${dateBr}, ${timeStr}`,
    `Data ISO: ${today} | Data completa: ${fullDate}`,
    ``,
    `=== FINANÇAS ===`,
    JSON.stringify(financeSummary),
    ``,
    `=== AGENDA ===`,
    JSON.stringify(agenda),
    ``,
    `=== LISTAS DE LEMBRETES DISPONÍVEIS ===`,
    `Listas de lembretes disponíveis: ${JSON.stringify(listasDeLembretesDisponiveis.map((l) => l.nome))}`,
    ``,
    `=== LEMBRETES ===`,
    JSON.stringify(lembretes),
    ``,
    `=== FACULDADE ===`,
    JSON.stringify(faculdade),
    ``,
    `=== VIAGEM / ROTEIRO ATIVO ===`,
    JSON.stringify(snapshot.trips || []),
  ];

  if (snapshot.officialCalendarPdf) {
    sections.push(
      ``,
      `=== TEXTO COMPLETO DO PDF DO CALENDÁRIO ACADÊMICO (${snapshot.officialCalendarPdf.filename}) ===`,
      pdfText || '(O PDF está salvo na Meridian, mas não contém camada de texto selecionável.)'
    );
  }

  return {
    textContext: sections.join('\n'),
  };
}
