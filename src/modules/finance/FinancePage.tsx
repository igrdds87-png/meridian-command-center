import { useEffect, useMemo, useRef, useState } from 'react';
import { context as assistantContext } from '../../services/engine/naturalShared';
import {
  ArrowDownRight,
  Calculator,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  Pencil,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { Dialog } from '../../components/Dialog';
import { importLegacyFinanceJsonFile } from '../../database/backupService';
import { saveFinanceData } from '../../database/repositories';
import type { FinanceData, FinanceExpense } from '../../database/types';
import { migrateLegacyFinanceFromCloud } from '../../services/cloudSync';
import { FinanceExpenseItem } from './FinanceExpenseItem';
import { FinanceExpenseModal } from './FinanceExpenseModal';
import { FinancePixHud } from './FinancePixHud';
import { FinanceSaldoTab } from './FinanceSaldoTab';
import {
  addMonths,
  buildStatusKey,
  calculateMonthSummary,
  formatCurrency,
  formatInputNumber,
  formatMonthLabel,
  formatShortMonthLabel,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
  parseCurrencyInput,
  splitCurrencyParts,
  type ProjectedFinanceExpense,
} from './financeEngine';

type FinanceTab = 'saldo' | 'contas' | 'cartao-mae';
type BillFilter = 'todas' | 'pendentes' | 'pagas';

function EditableIncomeRow({
  label,
  value,
  isCustom,
  monthKey,
  onSaveMonth,
  onSaveDefault,
  onResetMonth,
}: {
  label: string;
  value: number;
  isCustom: boolean;
  monthKey: string;
  onSaveMonth: (v: number) => void;
  onSaveDefault: (v: number) => void;
  onResetMonth: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(formatInputNumber(value));

  const startEdit = () => {
    setDraft(formatInputNumber(value));
    setEditing(true);
  };

  const commit = (scope: 'month' | 'default') => {
    const parsed = parseCurrencyInput(draft);
    if (scope === 'month') onSaveMonth(parsed);
    else onSaveDefault(parsed);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="fin-income-edit">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <span className="fin-eyebrow">{label}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => setEditing(false)}
            aria-label="Cancelar edição"
          >
            <X size={14} />
          </button>
        </div>

        <input
          type="text"
          inputMode="decimal"
          autoFocus
          className="input fin-num"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit('month');
            if (e.key === 'Escape') setEditing(false);
          }}
          placeholder="0,00"
          style={{ marginBottom: 8 }}
        />

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1, minHeight: 36, fontSize: '0.78rem', padding: '0 10px' }}
            onClick={() => commit('month')}
          >
            <Check size={13} />
            <span>Só em {formatShortMonthLabel(monthKey)}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1, minHeight: 36, fontSize: '0.78rem', padding: '0 10px' }}
            onClick={() => commit('default')}
          >
            Definir padrão
          </button>
        </div>

        {isCustom && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%', minHeight: 30, fontSize: '0.74rem', marginTop: 4 }}
            onClick={() => {
              onResetMonth();
              setEditing(false);
            }}
          >
            Restaurar padrão neste mês
          </button>
        )}
      </div>
    );
  }

  return (
    <button type="button" className="fin-income-row" onClick={startEdit}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
          {label}
        </span>
        {isCustom && <span className="badge">Ajustado</span>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="fin-num" style={{ fontSize: '0.9rem', fontWeight: 600 }}>
          {formatCurrency(value)}
        </span>
        <Pencil size={12} color="var(--text-muted)" />
      </div>
    </button>
  );
}

export function FinancePage() {
  const { data, refreshData, showToast, quickCreateTarget, consumeQuickCreate, cloudMeta } = useApp();

  const todayMonth = useMemo(() => getCurrentMonthKey(), []);
  const [currentMonth, setCurrentMonth] = useState(() => window.location.hash.includes('assistant=pix') && assistantContext.pix.month ? assistantContext.pix.month : todayMonth);
  const [activeTab, setActiveTab] = useState<FinanceTab>('saldo');
  const [resumoExpanded, setResumoExpanded] = useState(false);
  const [billFilter, setBillFilter] = useState<BillFilter>('todas');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FinanceExpense | null>(null);

  // Migração direta do Financeiro Antigo dentro da aba Finanças
  const [migrateOpen, setMigrateOpen] = useState(false);
  const [migrateMode, setMigrateMode] = useState<'replace' | 'merge'>('replace');
  const [migrateToken, setMigrateToken] = useState('');
  const [migrating, setMigrating] = useState(false);
  const [migrateError, setMigrateError] = useState('');
  const legacyFileInputRef = useRef<HTMLInputElement | null>(null);

  const [pixMode, setPixMode] = useState(() => window.location.hash.includes('assistant=pix'));
  const [pixSelectedIds, setPixSelectedIds] = useState<Set<string>>(() => new Set(window.location.hash.includes('assistant=pix') ? assistantContext.pix.ids : []));
  const [pixManualDelta, setPixManualDelta] = useState(() => window.location.hash.includes('assistant=pix') ? assistantContext.pix.delta : 0);
  useEffect(() => { assistantContext.month=currentMonth;assistantContext.displayedMonth=currentMonth; },[currentMonth]);
  useEffect(() => { if(pixMode) assistantContext.pix={ids:[...pixSelectedIds],delta:pixManualDelta,month:currentMonth}; },[pixMode,pixSelectedIds,pixManualDelta,currentMonth]);
  useEffect(() => {
    const apply = (event: Event) => {
      const detail = (event as CustomEvent<{ ids: string[]; delta: number; month: string }>).detail;
      if (!detail || !Array.isArray(detail.ids) || !Number.isFinite(detail.delta)) return;
      setPixMode(true); setPixSelectedIds(new Set(detail.ids)); setPixManualDelta(detail.delta);
      if (/^\d{4}-\d{2}$/.test(detail.month)) setCurrentMonth(detail.month);
    };
    window.addEventListener('meridian:pix', apply);
    return () => window.removeEventListener('meridian:pix', apply);
  }, []);

  const finance = data.finance;

  useEffect(() => {
    if (quickCreateTarget === 'expense') {
      consumeQuickCreate();
      setEditingExpense(null);
      setModalOpen(true);
    }
  }, [quickCreateTarget, consumeQuickCreate]);

  const persistFinance = async (next: FinanceData) => {
    await saveFinanceData(next);
    await refreshData();
  };

  const incomeInfo = useMemo(
    () => getIncomeForMonth(finance.incomeConfig, currentMonth),
    [finance.incomeConfig, currentMonth]
  );

  const monthExpenses = useMemo(
    () => getExpensesForMonth(finance.expenses, currentMonth, finance.statuses),
    [finance.expenses, currentMonth, finance.statuses]
  );

  const summary = useMemo(
    () => calculateMonthSummary(monthExpenses, incomeInfo),
    [monthExpenses, incomeInfo]
  );

  const pixSelectedItems = useMemo(
    () => monthExpenses.filter((item) => pixSelectedIds.has(item.id)),
    [monthExpenses, pixSelectedIds]
  );

  const filteredIgorBills = useMemo(
    () =>
      summary.igorFixos.filter((item) => {
        if (billFilter === 'pendentes') return !item.pago;
        if (billFilter === 'pagas') return item.pago;
        return true;
      }),
    [summary.igorFixos, billFilter]
  );

  const filteredSubtotal = useMemo(
    () =>
      Math.round(
        filteredIgorBills.reduce((acc, item) => acc + (Number(item.valor) || 0), 0) * 100
      ) / 100,
    [filteredIgorBills]
  );

  const categoryBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    summary.igorFixos.forEach((item) => {
      const cat = item.categoria || 'Outros';
      totals.set(cat, (totals.get(cat) || 0) + (Number(item.valor) || 0));
    });
    const grand = summary.totalIgorFixos || 1;
    return Array.from(totals.entries())
      .map(([name, total]) => ({
        name,
        total: Math.round(total * 100) / 100,
        percent: Math.round((total / grand) * 100),
      }))
      .sort((a, b) => b.total - a.total);
  }, [summary.igorFixos, summary.totalIgorFixos]);

  const projection = useMemo(() => {
    if (summary.alivioProximoMes > 0) {
      return {
        isNextMonth: true,
        monthLabel: '',
        amount: summary.alivioProximoMes,
        names: summary.igorEncerrando.map((i) => i.nome),
      };
    }

    const withRemaining = summary.igorFixos
      .filter(
        (i) =>
          !i.recorrente &&
          i.totalParcelas > 0 &&
          i.parcelaAtual != null &&
          i.parcelaAtual <= i.totalParcelas
      )
      .map((i) => ({
        nome: i.nome,
        valor: Number(i.valor) || 0,
        monthsUntilEnd: i.totalParcelas - (i.parcelaAtual || 1),
      }));

    if (withRemaining.length === 0) return null;

    const minRemaining = Math.min(...withRemaining.map((i) => i.monthsUntilEnd));
    const endingThen = withRemaining.filter((i) => i.monthsUntilEnd === minRemaining);
    const reliefMonth = addMonths(currentMonth, minRemaining + 1);
    const reliefAmount =
      Math.round(endingThen.reduce((acc, item) => acc + item.valor, 0) * 100) / 100;

    return {
      isNextMonth: false,
      monthLabel: formatShortMonthLabel(reliefMonth),
      amount: reliefAmount,
      names: endingThen.map((i) => i.nome),
    };
  }, [summary.alivioProximoMes, summary.igorEncerrando, summary.igorFixos, currentMonth]);

  /* ==================== AÇÕES FINANCEIRAS ==================== */

  const handleTogglePaid = async (expenseId: string, isPaid: boolean) => {
    const key = buildStatusKey(expenseId, currentMonth);
    const next: FinanceData = {
      ...finance,
      statuses: {
        ...finance.statuses,
        [key]: isPaid ? 'pago' : 'pendente',
      },
    };
    await persistFinance(next);
  };

  const handleMarkListPaid = async (items: ProjectedFinanceExpense[], isPaid: boolean) => {
    const updates: Record<string, 'pago' | 'pendente'> = {};
    items.forEach((item) => {
      updates[buildStatusKey(item.id, currentMonth)] = isPaid ? 'pago' : 'pendente';
    });
    await persistFinance({
      ...finance,
      statuses: {
        ...finance.statuses,
        ...updates,
      },
    });
    showToast('Fatura marcada como paga.', 'success');
  };

  const handleUpdateIncome = async (
    field: 'salario' | 'extra',
    value: number | null,
    scope: 'default' | 'month' | 'reset'
  ) => {
    const nextConfig = {
      defaults: { ...finance.incomeConfig.defaults },
      overrides: { ...finance.incomeConfig.overrides },
    };

    if (scope === 'default' && value != null) {
      nextConfig.defaults[field] = value;
      if (nextConfig.overrides[currentMonth]) {
        const copy = { ...nextConfig.overrides[currentMonth] };
        delete copy[field];
        if (Object.keys(copy).length === 0) delete nextConfig.overrides[currentMonth];
        else nextConfig.overrides[currentMonth] = copy;
      }
      showToast('Valor padrão atualizado.', 'success');
    } else if (scope === 'month' && value != null) {
      nextConfig.overrides[currentMonth] = {
        ...(nextConfig.overrides[currentMonth] || {}),
        [field]: value,
      };
      showToast(`Ajustado para ${formatShortMonthLabel(currentMonth)}.`, 'success');
    } else if (scope === 'reset') {
      if (nextConfig.overrides[currentMonth]) {
        const copy = { ...nextConfig.overrides[currentMonth] };
        delete copy[field];
        if (Object.keys(copy).length === 0) delete nextConfig.overrides[currentMonth];
        else nextConfig.overrides[currentMonth] = copy;
      }
      showToast('Valor restaurado para o padrão.', 'info');
    }

    await persistFinance({
      ...finance,
      incomeConfig: nextConfig,
    });
  };

  const handleSaveExpense = async (expense: FinanceExpense, isEditing: boolean) => {
    const nextExpenses = isEditing
      ? finance.expenses.map((e) => (e.id === expense.id ? expense : e))
      : [...finance.expenses, expense];
    await persistFinance({
      ...finance,
      expenses: nextExpenses,
    });
    setModalOpen(false);
    setEditingExpense(null);
    showToast(isEditing ? 'Despesa atualizada.' : 'Despesa adicionada.', 'success');
  };

  const handleDeleteExpense = async (expenseId: string, mode: 'month' | 'from_here' | 'all') => {
    let nextExpenses: FinanceExpense[];
    if (mode === 'all') {
      nextExpenses = finance.expenses.filter((e) => e.id !== expenseId);
    } else if (mode === 'month') {
      nextExpenses = finance.expenses.map((e) => {
        if (e.id !== expenseId) return e;
        const excluded = new Set(e.mesesExcluidos || []);
        excluded.add(currentMonth);
        return { ...e, mesesExcluidos: Array.from(excluded) };
      });
    } else {
      const prevMonth = addMonths(currentMonth, -1);
      nextExpenses = finance.expenses.map((e) =>
        e.id === expenseId ? { ...e, mesFim: prevMonth } : e
      );
    }

    await persistFinance({
      ...finance,
      expenses: nextExpenses,
    });
    setModalOpen(false);
    setEditingExpense(null);
    if (mode === 'month') {
      showToast(`Removida apenas de ${formatShortMonthLabel(currentMonth)}.`, 'info');
    } else if (mode === 'from_here') {
      showToast(`Encerrada a partir de ${formatShortMonthLabel(currentMonth)}.`, 'info');
    } else {
      showToast('Despesa excluída.', 'info');
    }
  };

  const handleOpenEdit = (projected: ProjectedFinanceExpense) => {
    const raw = finance.expenses.find((e) => e.id === projected.id) || projected;
    setEditingExpense(raw);
    setModalOpen(true);
  };

  const handleTogglePixMode = () => {
    setPixMode((prev) => {
      const next = !prev;
      if (next && window.innerWidth < 960 && activeTab === 'saldo') {
        setActiveTab('contas');
      }
      if (!next) {
        setPixSelectedIds(new Set());
        setPixManualDelta(0);
      }
      return next;
    });
  };

  const handleTogglePixSelect = (item: ProjectedFinanceExpense) => {
    setPixSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  /* ==================== MIGRAÇÃO DO FINANCEIRO ANTIGO ==================== */
  const handleMigrateViaCloud = async (tokenOverride?: string) => {
    setMigrateError('');
    setMigrating(true);
    try {
      const res = await migrateLegacyFinanceFromCloud(tokenOverride, 'merge');
      setMigrateToken('');
      setMigrateOpen(false);
      await refreshData();
      showToast(
        `Migração concluída: ${res.expensesCount} lançamentos e ${res.statusesCount} status importados.`,
        'success'
      );
    } catch (err) {
      setMigrateError(err instanceof Error ? err.message : 'Erro ao importar dados antigos.');
    } finally {
      setMigrating(false);
    }
  };

  const handleMigrateViaJson = async (file: File | null) => {
    if (!file) return;
    setMigrateError('');
    setMigrating(true);
    try {
      const res = await importLegacyFinanceJsonFile(file, migrateMode);
      setMigrateOpen(false);
      await refreshData();
      if (res.referenceMonth) {
        setCurrentMonth(res.referenceMonth);
      }
      showToast(
        `Carga financeira concluída: ${res.expensesCount} lançamentos carregados${
          res.referenceMonth ? ` (${formatShortMonthLabel(res.referenceMonth)})` : ''
        }.`,
        'success'
      );
    } catch (err) {
      setMigrateError(err instanceof Error ? err.message : 'Erro ao ler o arquivo JSON.');
    } finally {
      setMigrating(false);
      if (legacyFileInputRef.current) legacyFileInputRef.current.value = '';
    }
  };

  /* ==================== CÁLCULOS VISUAIS ==================== */

  const isPositive = summary.saldoPrevisto >= 0;
  const saldoParts = splitCurrencyParts(summary.saldoPrevisto);
  const saldoLivre = Math.max(0, summary.saldoPrevisto);
  const flowBase = Math.max(summary.totalEntradas, summary.totalIgorFixos, 1);
  const paidPct = Math.min(100, (summary.totalIgorPago / flowBase) * 100);
  const pendingPct = Math.min(100 - paidPct, (summary.totalIgorPendente / flowBase) * 100);
  const pendingCount = summary.igorTotalCount - summary.igorPaidCount;
  const totalIgorParts = splitCurrencyParts(summary.totalIgorFixos);
  const combinedMomCardParts = splitCurrencyParts(summary.totalMaeFixos + summary.totalCartao);
  const allCardPaid =
    summary.cartaoItems.length > 0 && summary.cartaoItems.every((item) => item.pago);

  return (
    <div style={{ paddingBottom: pixMode ? 120 : 0 }}>
      {/* Cabeçalho nativo do módulo Finanças */}
      <div className="module-header">
        <div>
          <h1 className="module-title">Finanças</h1>
          <p className="module-subtitle">
            Orçamento mensal, parcelas, contas pessoais e acompanhamento de cartão
          </p>
        </div>

        <div className="module-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setMigrateError('');
              setMigrateOpen(true);
            }}
            title="Importar lançamentos do aplicativo financeiro antigo"
          >
            <Download size={15} />
            <span>Migrar dados</span>
          </button>

          <button
            type="button"
            className={`btn ${pixMode ? 'btn-primary' : 'btn-secondary'}`}
            onClick={handleTogglePixMode}
          >
            <Calculator size={15} />
            <span>Soma Pix</span>
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setEditingExpense(null);
              setModalOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Nova Despesa</span>
          </button>
        </div>
      </div>

      {/* Convite discreto quando ainda não há lançamentos financeiros */}
      {finance.expenses.length === 0 && finance.incomeConfig.defaults.salario === 0 && (
        <div
          className="card"
          style={{
            padding: '14px 18px',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Já utilizava o aplicativo financeiro antigo? Importe todos os seus lançamentos, parcelas e salários em 1 clique.
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ minHeight: 36, fontSize: '0.8rem', padding: '0 12px' }}
            onClick={() => {
              setMigrateError('');
              setMigrateOpen(true);
            }}
          >
            <Cloud size={14} color="var(--accent-bronze)" />
            <span>Importar do Financeiro Antigo</span>
          </button>
        </div>
      )}

      {/* Barra de Ciclo Mensal + Abas Internas */}
      <div className="fin-controls-bar">
        <div className="fin-month-stepper">
          <button
            type="button"
            className="icon-btn"
            aria-label="Mês anterior"
            onClick={() => setCurrentMonth((m) => addMonths(m, -1))}
          >
            <ChevronLeft size={17} />
          </button>

          <button
            type="button"
            className="fin-month-label"
            onClick={() => setCurrentMonth(todayMonth)}
            title="Voltar ao mês atual"
          >
            {formatMonthLabel(currentMonth)}
          </button>

          <button
            type="button"
            className="icon-btn"
            aria-label="Próximo mês"
            onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
          >
            <ChevronRight size={17} />
          </button>
        </div>

        <div className="fin-tabs" role="tablist" aria-label="Visões de Finanças">
          {(
            [
              { id: 'saldo', label: 'Saldo' },
              { id: 'contas', label: `Minhas Contas (${summary.igorTotalCount})` },
              { id: 'cartao-mae', label: 'Cartão & Mãe' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`fin-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================== ABA 1: SALDO ==================== */}
      {activeTab === 'saldo' && (
        <FinanceSaldoTab
          finance={finance}
          onCommit={async (next, msg) => {
            await persistFinance(next);
            if (msg) showToast(msg, 'success');
          }}
        />
      )}

      {/* ==================== PAINEL RECOLHÍVEL DE RESUMO NO TOPO DE MINHAS CONTAS ==================== */}
      {activeTab === 'contas' && (
        <div style={{ marginBottom: 16 }}>
          <button
            type="button"
            className="card"
            style={{
              width: '100%',
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              cursor: 'pointer',
              marginBottom: resumoExpanded ? 14 : 0,
              textAlign: 'left',
            }}
            onClick={() => setResumoExpanded((v) => !v)}
          >
            <div>
              <span className="fin-eyebrow">Resumo do mês</span>
              <span className="fin-num" style={{ marginLeft: 10, fontSize: '0.84rem', fontWeight: 600 }}>
                Saldo previsto {formatCurrency(summary.saldoPrevisto)} · Falta pagar {formatCurrency(summary.totalIgorPendente)}
              </span>
            </div>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              {resumoExpanded ? 'Recolher' : 'Expandir'}
            </span>
          </button>

          {resumoExpanded && (
            <div className="fin-summary-grid">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Card Principal de Orçamento */}
            <section className="card fin-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="fin-eyebrow">Orçamento do mês</span>
                <span className="fin-num" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {summary.igorPaidCount}/{summary.igorTotalCount} pagas
                </span>
              </div>

              <div className={`fin-hero-balance fin-num ${isPositive ? '' : 'negative'}`}>
                <span>{saldoParts.main}</span>
                {saldoParts.cents && <span className="fin-cents">{saldoParts.cents}</span>}
              </div>

              <p className="fin-num" style={{ margin: '6px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Entradas {formatCurrency(summary.totalEntradas)} − Minhas contas{' '}
                {formatCurrency(summary.totalIgorFixos)}
              </p>

              {/* Barra de Fluxo de 3 Segmentos */}
              <div style={{ marginTop: 18 }}>
                <div
                  className="fin-flow-track"
                  role="img"
                  aria-label="Fluxo mensal: já pago, falta pagar e saldo livre"
                >
                  {paidPct > 0 && (
                    <div className="fin-flow-paid" style={{ width: `${paidPct}%` }} />
                  )}
                  {pendingPct > 0 && (
                    <div className="fin-flow-pending" style={{ width: `${pendingPct}%` }} />
                  )}
                </div>

                <div className="fin-flow-legend">
                  <div>
                    <div className="fin-legend-label">
                      <span className="fin-dot paid" />
                      <span>Já pago</span>
                    </div>
                    <div className="fin-legend-val fin-num">{formatCurrency(summary.totalIgorPago)}</div>
                  </div>

                  <div>
                    <div className="fin-legend-label">
                      <span className="fin-dot pending" />
                      <span>Falta pagar</span>
                    </div>
                    <div className="fin-legend-val fin-num">{formatCurrency(summary.totalIgorPendente)}</div>
                  </div>

                  <div>
                    <div className="fin-legend-label">
                      <span className="fin-dot free" />
                      <span>Saldo livre</span>
                    </div>
                    <div className="fin-legend-val fin-num" style={{ color: 'var(--text-secondary)' }}>
                      {formatCurrency(saldoLivre)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Projeção de Queda de Parcelas */}
              {projection && (
                <div className="fin-projection-row">
                  <ArrowDownRight size={15} color="var(--accent-bronze-active)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <p style={{ margin: 0 }}>
                    {projection.isNextMonth ? (
                      <>
                        Próximo mês: parcelas caem{' '}
                        <strong className="fin-num">{formatCurrency(projection.amount)}</strong>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>({projection.names.join(', ')})</span>
                      </>
                    ) : (
                      <>
                        Próxima queda em{' '}
                        <strong className="fin-num">{projection.monthLabel}</strong>:{' '}
                        <strong className="fin-num">−{formatCurrency(projection.amount)}</strong>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>({projection.names.join(', ')})</span>
                      </>
                    )}
                  </p>
                </div>
              )}

              {/* Linhas de Renda Editáveis + Atalhos */}
              <div className="fin-divider-list">
                <EditableIncomeRow
                  label="Salário"
                  value={incomeInfo.salario}
                  isCustom={incomeInfo.isSalarioCustom}
                  monthKey={currentMonth}
                  onSaveMonth={(v) => void handleUpdateIncome('salario', v, 'month')}
                  onSaveDefault={(v) => void handleUpdateIncome('salario', v, 'default')}
                  onResetMonth={() => void handleUpdateIncome('salario', null, 'reset')}
                />

                <EditableIncomeRow
                  label="Grana extra"
                  value={incomeInfo.extra}
                  isCustom={incomeInfo.isExtraCustom}
                  monthKey={currentMonth}
                  onSaveMonth={(v) => void handleUpdateIncome('extra', v, 'month')}
                  onSaveDefault={(v) => void handleUpdateIncome('extra', v, 'default')}
                  onResetMonth={() => void handleUpdateIncome('extra', null, 'reset')}
                />

                <button
                  type="button"
                  className="fin-income-row fin-mobile-only-row"
                  onClick={() => setActiveTab('contas')}
                >
                  <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                    Minhas contas ({summary.igorTotalCount})
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <strong className="fin-num" style={{ fontSize: '0.9rem' }}>
                      {formatCurrency(summary.totalIgorFixos)}
                    </strong>
                    <ChevronRight size={14} color="var(--text-muted)" />
                  </span>
                </button>

                <button
                  type="button"
                  className="fin-income-row"
                  onClick={() => setActiveTab('cartao-mae')}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                      Cartão & Mãe
                    </div>
                    <div className="fin-num" style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 2 }}>
                      Fixos {formatCurrency(summary.totalMaeFixos)} · Cartão{' '}
                      {formatCurrency(summary.totalCartao)} · fora do saldo
                    </div>
                  </div>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <strong className="fin-num" style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      {formatCurrency(summary.totalMaeFixos + summary.totalCartao)}
                    </strong>
                    <ChevronRight size={14} color="var(--text-muted)" />
                  </span>
                </button>
              </div>
            </section>

            {/* Distribuição por Categoria */}
            {categoryBreakdown.length > 0 && (
              <section className="card fin-panel">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <span className="fin-eyebrow">Distribuição por categoria</span>
                  <span className="fin-num" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    {formatCurrency(summary.totalIgorFixos)}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {categoryBreakdown.map((cat) => (
                    <div key={cat.name}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: 5 }}>
                        <span style={{ fontWeight: 500 }}>{cat.name}</span>
                        <span style={{ display: 'inline-flex', gap: 10 }}>
                          <span className="fin-num" style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>
                            {String(cat.percent).padStart(2, '0')}%
                          </span>
                          <strong className="fin-num">{formatCurrency(cat.total)}</strong>
                        </span>
                      </div>
                      <div className="fin-cat-track">
                        <div className="fin-cat-fill" style={{ width: `${Math.max(3, cat.percent)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Coluna Direita (Desktop): Lista Completa de Minhas Contas */}
          <div className="fin-desktop-bills-col">
            <section className="card" style={{ overflow: 'hidden' }}>
              <div className="fin-list-header">
                <div>
                  <div className="fin-eyebrow">Minhas contas · Igor</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    {summary.igorPaidCount} de {summary.igorTotalCount} pagas neste ciclo
                  </div>
                </div>

                <div className="fin-segment" style={{ width: 'auto' }}>
                  {(
                    [
                      { id: 'todas', label: `Todas (${summary.igorTotalCount})` },
                      { id: 'pendentes', label: `Pendentes (${pendingCount})` },
                      { id: 'pagas', label: `Pagas (${summary.igorPaidCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`fin-segment-btn ${billFilter === f.id ? 'active' : ''}`}
                      style={{ padding: '5px 10px' }}
                      onClick={() => setBillFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredIgorBills.length === 0 ? (
                <div className="fin-empty-state">
                  {billFilter === 'pendentes' && summary.igorTotalCount > 0 ? (
                    <>
                      <CheckCircle2 size={22} color="var(--accent-bronze)" />
                      <p style={{ margin: '8px 0 0', fontWeight: 500 }}>Tudo pago neste ciclo</p>
                    </>
                  ) : (
                    <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                      Nenhuma conta cadastrada neste filtro.
                    </p>
                  )}
                </div>
              ) : (
                <div className="fin-items-list">
                  {filteredIgorBills.map((item) => (
                    <FinanceExpenseItem
                      key={item.id}
                      item={item}
                      onTogglePaid={(id, paid) => void handleTogglePaid(id, paid)}
                      onEdit={handleOpenEdit}
                      pixMode={pixMode}
                      pixSelected={pixSelectedIds.has(item.id)}
                      onTogglePixSelect={handleTogglePixSelect}
                    />
                  ))}
                </div>
              )}

              <div className="fin-list-footer">
                <span className="fin-num" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {filteredIgorBills.length}{' '}
                  {filteredIgorBills.length === 1 ? 'lançamento' : 'lançamentos'}
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Total</span>
                  <strong className="fin-num" style={{ fontSize: '0.9rem' }}>
                    {formatCurrency(filteredSubtotal)}
                  </strong>
                </div>
              </div>
            </section>
          </div>
        </div>
          )}
        </div>
      )}

      {/* ==================== ABA 2: MINHAS CONTAS ==================== */}
      {activeTab === 'contas' && (
        <div className="fin-bills-grid">
          <section className="card fin-panel">
            <div className="fin-eyebrow">Minhas contas · Igor</div>
            <div className="fin-hero-balance fin-num" style={{ fontSize: '2rem' }}>
              <span>{totalIgorParts.main}</span>
              {totalIgorParts.cents && <span className="fin-cents">{totalIgorParts.cents}</span>}
            </div>

            <div className="fin-flow-track" style={{ marginTop: 14 }}>
              <div className="fin-flow-paid" style={{ width: `${summary.igorProgress}%` }} />
              {summary.igorProgress < 100 && (
                <div className="fin-flow-pending" style={{ width: `${100 - summary.igorProgress}%` }} />
              )}
            </div>

            <div className="fin-divider-list" style={{ marginTop: 14 }}>
              <div className="fin-static-row">
                <span className="fin-legend-label">
                  <span className="fin-dot paid" />
                  <span>Já pago</span>
                </span>
                <strong className="fin-num">{formatCurrency(summary.totalIgorPago)}</strong>
              </div>
              <div className="fin-static-row">
                <span className="fin-legend-label">
                  <span className="fin-dot pending" />
                  <span>Falta pagar</span>
                </span>
                <strong className="fin-num">{formatCurrency(summary.totalIgorPendente)}</strong>
              </div>
            </div>

            <div className="fin-segment" style={{ marginTop: 14 }}>
              {(
                [
                  { id: 'todas', label: `Todas (${summary.igorTotalCount})` },
                  { id: 'pendentes', label: `Pendentes (${pendingCount})` },
                  { id: 'pagas', label: `Pagas (${summary.igorPaidCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`fin-segment-btn ${billFilter === f.id ? 'active' : ''}`}
                  onClick={() => setBillFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </section>

          <section className="card" style={{ overflow: 'hidden' }}>
            {filteredIgorBills.length === 0 ? (
              <div className="fin-empty-state">
                {billFilter === 'pendentes' && summary.igorTotalCount > 0 ? (
                  <>
                    <CheckCircle2 size={24} color="var(--accent-bronze)" />
                    <p style={{ margin: '8px 0 0', fontWeight: 500 }}>Tudo pago neste mês</p>
                  </>
                ) : (
                  <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                    Nenhuma conta neste filtro.
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="fin-items-list">
                  {filteredIgorBills.map((item) => (
                    <FinanceExpenseItem
                      key={item.id}
                      item={item}
                      onTogglePaid={(id, paid) => void handleTogglePaid(id, paid)}
                      onEdit={handleOpenEdit}
                      pixMode={pixMode}
                      pixSelected={pixSelectedIds.has(item.id)}
                      onTogglePixSelect={handleTogglePixSelect}
                    />
                  ))}
                </div>
                <div className="fin-list-footer">
                  <span className="fin-num" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    {filteredIgorBills.length}{' '}
                    {filteredIgorBills.length === 1 ? 'lançamento' : 'lançamentos'}
                  </span>
                  <strong className="fin-num" style={{ fontSize: '0.9rem' }}>
                    {formatCurrency(filteredSubtotal)}
                  </strong>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* ==================== ABA 3: CARTÃO & MÃE ==================== */}
      {activeTab === 'cartao-mae' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="card fin-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="fin-eyebrow">Cartão & Mãe</div>
              <div className="fin-hero-balance fin-num" style={{ fontSize: '2rem' }}>
                <span>{combinedMomCardParts.main}</span>
                {combinedMomCardParts.cents && (
                  <span className="fin-cents">{combinedMomCardParts.cents}</span>
                )}
              </div>
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Contas pagas pela mãe e fatura do cartão · fora do saldo do Igor
            </p>
          </section>

          <div className="fin-two-col">
            {/* Contas da Mãe */}
            <section className="card" style={{ overflow: 'hidden' }}>
              <div className="fin-list-header">
                <span className="fin-eyebrow">Contas da mãe ({summary.maeFixos.length})</span>
                <strong className="fin-num" style={{ fontSize: '0.88rem' }}>
                  {formatCurrency(summary.totalMaeFixos)}
                </strong>
              </div>

              {summary.maeFixos.length === 0 ? (
                <div className="fin-empty-state">
                  <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                    Nenhuma conta neste ciclo.
                  </p>
                </div>
              ) : (
                <div className="fin-items-list">
                  {summary.maeFixos.map((item) => (
                    <FinanceExpenseItem
                      key={item.id}
                      item={item}
                      onTogglePaid={(id, paid) => void handleTogglePaid(id, paid)}
                      onEdit={handleOpenEdit}
                      pixMode={pixMode}
                      pixSelected={pixSelectedIds.has(item.id)}
                      onTogglePixSelect={handleTogglePixSelect}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Cartão */}
            <section className="card" style={{ overflow: 'hidden' }}>
              <div className="fin-list-header">
                <span className="fin-eyebrow">Cartão ({summary.cartaoItems.length})</span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
                  {summary.cartaoItems.length > 0 && !allCardPaid && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: 28, padding: '0 6px', fontSize: '0.75rem', textDecoration: 'underline' }}
                      onClick={() => void handleMarkListPaid(summary.cartaoItems, true)}
                    >
                      Marcar tudo pago
                    </button>
                  )}
                  <strong className="fin-num" style={{ fontSize: '0.88rem' }}>
                    {formatCurrency(summary.totalCartao)}
                  </strong>
                </div>
              </div>

              {summary.cartaoItems.length === 0 ? (
                <div className="fin-empty-state">
                  <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                    Nenhum lançamento no cartão neste ciclo.
                  </p>
                </div>
              ) : (
                <div className="fin-items-list">
                  {summary.cartaoItems.map((item) => (
                    <FinanceExpenseItem
                      key={item.id}
                      item={item}
                      onTogglePaid={(id, paid) => void handleTogglePaid(id, paid)}
                      onEdit={handleOpenEdit}
                      pixMode={pixMode}
                      pixSelected={pixSelectedIds.has(item.id)}
                      onTogglePixSelect={handleTogglePixSelect}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* HUD Flutuante da Calculadora Soma Pix */}
      {pixMode && (
        <FinancePixHud
          selectedItems={pixSelectedItems}
          manualDelta={pixManualDelta}
          onAdjustManual={(delta) =>
            setPixManualDelta((prev) => Math.round((prev + delta) * 100) / 100)
          }
          onClearAll={() => {
            setPixSelectedIds(new Set());
            setPixManualDelta(0);
          }}
          onClose={() => {
            setPixMode(false);
            setPixSelectedIds(new Set());
            setPixManualDelta(0);
          }}
        />
      )}

      {/* Modal Nativo de Despesa */}
      <FinanceExpenseModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingExpense(null);
        }}
        onSave={(exp, isEdit) => void handleSaveExpense(exp, isEdit)}
        onDelete={(id, mode) => void handleDeleteExpense(id, mode)}
        initialExpense={editingExpense}
        currentMonth={currentMonth}
        defaultTab={activeTab === 'saldo' ? 'contas' : activeTab}
      />

      {/* Modal: Importar / Migrar Dados do Financeiro Antigo */}
      <Dialog
        open={migrateOpen}
        onClose={() => setMigrateOpen(false)}
        title="Importar do Financeiro Antigo"
      >
        <div className="form-grid">
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            Puxe todos os seus lançamentos, salários, parcelas, <strong>Minhas Contas</strong>,{' '}
            <strong>Cartão & Mãe</strong> e históricos de pagamento salvos no aplicativo anterior
            sem perder nenhum centavo.
          </p>

          {migrateError && <div className="form-error">{migrateError}</div>}

          {cloudMeta.connected && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={migrating}
              onClick={() => void handleMigrateViaCloud()}
            >
              <Cloud size={16} />
              <span>
                {migrating
                  ? 'Importando da nuvem...'
                  : `Importar em 1 clique (@${cloudMeta.username})`}
              </span>
            </button>
          )}

          <form
            className="form-grid"
            style={{
              borderTop: cloudMeta.connected ? '1px solid var(--border-subtle)' : undefined,
              paddingTop: cloudMeta.connected ? 12 : 0,
            }}
            onSubmit={(e) => {
              e.preventDefault();
              void handleMigrateViaCloud(migrateToken);
            }}
          >
            <label className="field">
              <span className="field-label">
                {cloudMeta.connected
                  ? 'Ou informe outra chave do GitHub (escopo gist)'
                  : 'Chave do GitHub utilizada no financeiro antigo (escopo gist)'}
              </span>
              <input
                type="password"
                className="input"
                value={migrateToken}
                onChange={(e) => setMigrateToken(e.target.value)}
                placeholder="ghp_... ou github_pat_..."
                autoComplete="off"
              />
            </label>
            <button
              type="submit"
              className={cloudMeta.connected ? 'btn btn-secondary' : 'btn btn-primary'}
              disabled={migrating || !migrateToken.trim()}
            >
              <Cloud size={15} />
              <span>{migrating ? 'Importando...' : 'Importar do Gist Antigo'}</span>
            </button>
          </form>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="fin-segment">
              <button
                type="button"
                className={`fin-segment-btn ${migrateMode === 'replace' ? 'active' : ''}`}
                onClick={() => setMigrateMode('replace')}
              >
                Substituir lançamentos atuais
              </button>
              <button
                type="button"
                className={`fin-segment-btn ${migrateMode === 'merge' ? 'active' : ''}`}
                onClick={() => setMigrateMode('merge')}
              >
                Mesclar com atuais
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%' }}
              disabled={migrating}
              onClick={() => legacyFileInputRef.current?.click()}
            >
              <Upload size={15} />
              <span>Importar arquivo .json de lançamentos</span>
            </button>
            <input
              ref={legacyFileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleMigrateViaJson(e.target.files?.[0] || null)}
            />
          </div>
        </div>
      </Dialog>
    </div>
  );
}
