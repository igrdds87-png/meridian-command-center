import { Check } from 'lucide-react';
import { FinanceCategoryIcon } from './FinanceCategoryIcon';
import { formatCurrency, type ProjectedFinanceExpense } from './financeEngine';

interface FinanceExpenseItemProps {
  item: ProjectedFinanceExpense;
  onTogglePaid: (expenseId: string, isPaid: boolean) => void;
  onEdit: (item: ProjectedFinanceExpense) => void;
  pixMode?: boolean;
  pixSelected?: boolean;
  onTogglePixSelect?: (item: ProjectedFinanceExpense) => void;
}

export function FinanceExpenseItem({
  item,
  onTogglePaid,
  onEdit,
  pixMode = false,
  pixSelected = false,
  onTogglePixSelect,
}: FinanceExpenseItemProps) {
  const dayLabel =
    item.diaVencimento != null
      ? `Dia ${String(item.diaVencimento).padStart(2, '0')}`
      : null;

  let cycleLabel: string;
  if (item.recorrente) {
    cycleLabel = 'Fixo mensal';
  } else if (Number(item.totalParcelas) === 1) {
    cycleLabel = 'À vista';
  } else {
    const cur = String(item.parcelaAtual || 1).padStart(2, '0');
    const tot = String(item.totalParcelas || 1).padStart(2, '0');
    cycleLabel = `Parcela ${cur}/${tot}`;
  }

  const metaParts = [dayLabel, cycleLabel].filter(Boolean);

  if (pixMode) {
    return (
      <button
        type="button"
        onClick={() => onTogglePixSelect?.(item)}
        aria-pressed={pixSelected}
        className={`fin-item fin-item-selectable ${pixSelected ? 'selected' : ''}`}
      >
        <span className={`fin-pix-check ${pixSelected ? 'checked' : ''}`} aria-hidden="true">
          <Check size={12} strokeWidth={2.7} />
        </span>

        <FinanceCategoryIcon categoria={item.categoria} size={17} muted={item.pago} />

        <div className="fin-item-main">
          <div className={`fin-item-title ${item.pago ? 'paid' : ''}`}>{item.nome}</div>
          <div className="fin-item-meta">{metaParts.join(' · ')}</div>
        </div>

        <div className="fin-item-right">
          <span className="fin-item-value">{formatCurrency(item.valor)}</span>
          <span className={`fin-status-chip ${item.pago ? 'paid' : 'pending'}`}>
            {item.pago ? 'Pago' : 'Pendente'}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className="fin-item">
      <FinanceCategoryIcon categoria={item.categoria} size={17} muted={item.pago} />

      <button
        type="button"
        className="fin-item-main fin-item-edit-btn"
        onClick={() => onEdit(item)}
      >
        <div className={`fin-item-title ${item.pago ? 'paid strike' : ''}`}>{item.nome}</div>
        <div className="fin-item-meta">{metaParts.join(' · ')}</div>
      </button>

      <div className="fin-item-right">
        <span className={`fin-item-value ${item.pago ? 'paid' : ''}`}>
          {formatCurrency(item.valor)}
        </span>

        <button
          type="button"
          onClick={() => onTogglePaid(item.id, !item.pago)}
          aria-pressed={item.pago}
          aria-label={
            item.pago ? `Marcar ${item.nome} como pendente` : `Marcar ${item.nome} como pago`
          }
          className={`fin-status-btn ${item.pago ? 'paid' : 'pending'}`}
        >
          {item.pago ? (
            <Check size={12} strokeWidth={2.4} />
          ) : (
            <span className="fin-status-dot" aria-hidden="true" />
          )}
          <span>{item.pago ? 'Pago' : 'Pendente'}</span>
        </button>
      </div>
    </div>
  );
}
