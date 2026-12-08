import { formatBrDate, formatWeeklyRecurrenceLabel } from '../../utils/dates';
import { formatCurrency } from '../../modules/finance/financeEngine';
import type { ParsedReminderData } from './entityExtractor';

/**
 * Formata todas as respostas do motor offline da Meridian em português natural,
 * culto, direto e sem asteriscos Markdown crus ou mensagens de erro de API.
 */

export function sanitizeReplyText(text: string): string {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

export function formatReminderCreatedReply(
  extracted: ParsedReminderData,
  resolvedListName: string,
  weekdayNums?: number[]
): string {
  const { titulo, valor, dataInicio, horario, recorrencia, diaDoMes } = extracted;
  const valorPart = valor != null && valor > 0 ? ` (${formatCurrency(valor)})` : '';
  const timePart = horario ? ` às ${horario}` : '';
  const dateBr = dataInicio ? formatBrDate(dataInicio) : '';

  if (recorrencia === 'mensal') {
    const day = diaDoMes || (dataInicio ? Number(dataInicio.split('-')[2]) : 1);
    return sanitizeReplyText(
      `Adicionei "${titulo}"${valorPart} na lista ${resolvedListName}, com repetição mensal todo dia ${day}${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
    );
  }

  if (recorrencia === 'semanal') {
    const recLabel = formatWeeklyRecurrenceLabel(weekdayNums) || 'toda semana';
    return sanitizeReplyText(
      `Adicionei "${titulo}"${valorPart} na lista ${resolvedListName}, com repetição semanal (${recLabel})${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
    );
  }

  if (recorrencia === 'diaria') {
    return sanitizeReplyText(
      `Adicionei "${titulo}"${valorPart} na lista ${resolvedListName}, com repetição diária${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
    );
  }

  if (recorrencia === 'anual') {
    return sanitizeReplyText(
      `Adicionei "${titulo}"${valorPart} na lista ${resolvedListName}, com repetição anual${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
    );
  }

  return sanitizeReplyText(
    `Adicionei "${titulo}"${valorPart} na lista ${resolvedListName}${dateBr ? ` para ${dateBr}` : ''}${timePart}, Senhor Igor.`
  );
}

export function formatExpenseCreatedReply(
  descricao: string,
  valorTotal: number,
  totalParcelas: number,
  categoria: string,
  tipo: 'fixo' | 'cartao'
): string {
  const destino = tipo === 'cartao' ? 'Cartão' : 'Minhas Contas';
  if (totalParcelas > 1) {
    const valorParcela = Number((valorTotal / totalParcelas).toFixed(2));
    return sanitizeReplyText(
      `Registrei "${descricao}" em ${totalParcelas}x de ${formatCurrency(valorParcela)} (total ${formatCurrency(valorTotal)}) na categoria ${categoria}, em ${destino}, Senhor Igor.`
    );
  }
  return sanitizeReplyText(
    `Registrei a despesa "${descricao}" de ${formatCurrency(valorTotal)} na categoria ${categoria}, Senhor Igor.`
  );
}

export function formatIncomeCreatedReply(
  descricao: string,
  valor: number,
  tipoReceita: 'salario' | 'extra',
  mes: string
): string {
  const label = tipoReceita === 'salario' ? 'Salário' : 'Renda extra';
  return sanitizeReplyText(
    `Registrei ${formatCurrency(valor)} como ${label} (${descricao}) no orçamento de ${mes}, Senhor Igor.`
  );
}

export function formatAgendaCreatedReply(
  titulo: string,
  data: string,
  horaInicio: string,
  local?: string
): string {
  const dateBr = formatBrDate(data);
  const horaPart = horaInicio ? ` às ${horaInicio}` : ' (dia inteiro)';
  const localPart = local ? `, em ${local}` : '';
  return sanitizeReplyText(
    `Compromisso "${titulo}" agendado para ${dateBr}${horaPart}${localPart}, Senhor Igor.`
  );
}

export function formatFallbackGuidance(): string {
  return sanitizeReplyText(
    'Não identifiquei uma ação específica nesse comando, Senhor Igor. Posso registrar lembretes com recorrência em qualquer lista, lançar despesas ou receitas, agendar compromissos, consultar seu saldo, revisar a faculdade e os PDFs ou abrir o roteiro da viagem.'
  );
}
