import { useMemo, useState } from 'react';
import { Check, Minus, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import type { FinanceData, FinanceReceivable } from '../../database/types';
import { getTodayStr } from '../../utils/dates';
import { formatCurrency, formatInputNumber, parseCurrencyInput } from './financeEngine';

interface FinanceSaldoTabProps {
  finance: FinanceData;
  onCommit: (next: FinanceData, toastMsg?: string) => Promise<void>;
}

export function FinanceSaldoTab({ finance, onCommit }: FinanceSaldoTabProps) {
  const saldoEmConta = Number(finance.saldoEmConta) || 0;
  const receivables = finance.receivables || [];

  const [editingBalance, setEditingBalance] = useState(false);
  const [balanceDraft, setBalanceDraft] = useState('');
  const [quickMode, setQuickMode] = useState<'set' | 'in' | 'out'>('set');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FinanceReceivable | null>(null);
  const [formNome, setFormNome] = useState('');
  const [formValor, setFormValor] = useState('');
  const [formObs, setFormObs] = useState('');
  const [formData, setFormData] = useState(getTodayStr());

  const [abatingId, setAbatingId] = useState<string | null>(null);
  const [abateDraft, setAbateDraft] = useState('');

  const [undoBanner, setUndoBanner] = useState<{
    message: string;
    prevFinance: FinanceData;
  } | null>(null);

  const pendingReceivables = useMemo(
    () => receivables.filter((r) => r.status === 'pendente' && r.valorRestante > 0),
    [receivables]
  );
  const receivedReceivables = useMemo(
    () => receivables.filter((r) => r.status === 'recebido' || r.valorRestante <= 0),
    [receivables]
  );

  const totalAReceber = useMemo(
    () => Number(pendingReceivables.reduce((acc, r) => acc + r.valorRestante, 0).toFixed(2)),
    [pendingReceivables]
  );
  const totalProjetado = Number((saldoEmConta + totalAReceber).toFixed(2));

  const openBalanceEditor = (mode: 'set' | 'in' | 'out') => {
    setQuickMode(mode);
    setBalanceDraft(mode === 'set' ? formatInputNumber(saldoEmConta) : '');
    setEditingBalance(true);
  };

  const commitBalance = async () => {
    const val = parseCurrencyInput(balanceDraft);
    const nextSaldo =
      quickMode === 'set'
        ? val
        : quickMode === 'in'
          ? Number((saldoEmConta + val).toFixed(2))
          : Number((saldoEmConta - val).toFixed(2));
    await onCommit({ ...finance, saldoEmConta: nextSaldo }, 'Saldo em conta atualizado.');
    setEditingBalance(false);
  };

  const openNewReceivable = () => {
    setEditingItem(null);
    setFormNome('');
    setFormValor('');
    setFormObs('');
    setFormData(getTodayStr());
    setModalOpen(true);
  };

  const openEditReceivable = (item: FinanceReceivable) => {
    setEditingItem(item);
    setFormNome(item.nome);
    setFormValor(formatInputNumber(item.valorRestante));
    setFormObs(item.observacao || '');
    setFormData(item.data || getTodayStr());
    setModalOpen(true);
  };

  const handleSaveReceivable = async (e: React.FormEvent) => {
    e.preventDefault();
    const nome = formNome.trim();
    const valor = parseCurrencyInput(formValor);
    if (!nome || valor <= 0) return;

    const now = Date.now();
    let nextList: FinanceReceivable[];
    if (editingItem) {
      nextList = receivables.map((r) =>
        r.id === editingItem.id
          ? {
              ...r,
              nome,
              valorTotal: Math.max(r.valorTotal, valor),
              valorRestante: valor,
              observacao: formObs.trim(),
              data: formData || getTodayStr(),
              status: valor > 0 ? 'pendente' : 'recebido',
              updatedAt: now,
            }
          : r
      );
    } else {
      const novo: FinanceReceivable = {
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `rec_${crypto.randomUUID()}`
            : `rec_${now}`,
        nome,
        valorTotal: valor,
        valorRestante: valor,
        observacao: formObs.trim(),
        data: formData || getTodayStr(),
        status: 'pendente',
        updatedAt: now,
      };
      nextList = [novo, ...receivables];
    }

    await onCommit(
      { ...finance, receivables: nextList },
      editingItem ? 'Registro atualizado.' : 'Valor a receber adicionado.'
    );
    setModalOpen(false);
  };

  const handleDeleteReceivable = async (item: FinanceReceivable) => {
    const prev = structuredClone(finance);
    const nextList = receivables.filter((r) => r.id !== item.id);
    await onCommit({ ...finance, receivables: nextList });
    setUndoBanner({ message: `Removido "${item.nome}" de A Receber.`, prevFinance: prev });
  };

  const applyPayment = async (item: FinanceReceivable, amount: number) => {
    const effective = Number(Math.min(item.valorRestante, Math.max(0, amount)).toFixed(2));
    if (effective <= 0) return;

    const prev = structuredClone(finance);
    const remaining = Number((item.valorRestante - effective).toFixed(2));
    const nextList: FinanceReceivable[] = receivables.map((r) =>
      r.id === item.id
        ? {
            ...r,
            valorRestante: remaining,
            status: remaining <= 0 ? 'recebido' : 'pendente',
            updatedAt: Date.now(),
          }
        : r
    );
    const nextSaldo = Number((saldoEmConta + effective).toFixed(2));

    await onCommit({
      ...finance,
      saldoEmConta: nextSaldo,
      receivables: nextList,
    });
    setAbatingId(null);
    setAbateDraft('');
    setUndoBanner({
      message:
        remaining <= 0
          ? `Recebido ${formatCurrency(effective)} de ${item.nome} e somado Em Conta.`
          : `Abatido ${formatCurrency(effective)} de ${item.nome} (restam ${formatCurrency(remaining)}).`,
      prevFinance: prev,
    });
  };

  const handleUndo = async () => {
    if (!undoBanner) return;
    const prev = undoBanner.prevFinance;
    setUndoBanner(null);
    await onCommit(prev, 'Alteração desfeita.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Banner discreto com Desfazer */}
      {undoBanner && (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: '0.82rem', color: 'var(--text-primary)' }}>{undoBanner.message}</span>
          <div style={{ display: 'inline-flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 30, padding: '0 10px', fontSize: '0.76rem' }}
              onClick={() => void handleUndo()}
            >
              <RotateCcw size={12} />
              <span>Desfazer</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setUndoBanner(null)}
              aria-label="Fechar aviso"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {/* Cabeçalho KPI: Em Conta + A Receber = Total Projetado */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 14,
        }}
      >
        <section className="card fin-panel">
          <span className="fin-eyebrow">Em Conta</span>
          <div className="fin-hero-balance fin-num" style={{ fontSize: '1.65rem', marginTop: 6 }}>
            {formatCurrency(saldoEmConta)}
          </div>
        </section>
        <section className="card fin-panel">
          <span className="fin-eyebrow">A Receber (Pendentes)</span>
          <div className="fin-hero-balance fin-num" style={{ fontSize: '1.65rem', marginTop: 6 }}>
            {formatCurrency(totalAReceber)}
          </div>
        </section>
        <section className="card fin-panel">
          <span className="fin-eyebrow">Total Projetado</span>
          <div className="fin-hero-balance fin-num" style={{ fontSize: '1.65rem', marginTop: 6 }}>
            {formatCurrency(totalProjetado)}
          </div>
        </section>
      </div>

      {/* Card Em Conta com edição inline e ajuste rápido */}
      <section className="card fin-panel">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <span className="fin-eyebrow">Saldo disponível hoje</span>
            <div className="fin-num" style={{ fontSize: '1.35rem', fontWeight: 600, marginTop: 4 }}>
              {formatCurrency(saldoEmConta)}
            </div>
          </div>

          {!editingBalance && (
            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 34, padding: '0 10px', fontSize: '0.78rem' }}
                onClick={() => openBalanceEditor('in')}
              >
                <Plus size={13} />
                <span>Entrada</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 34, padding: '0 10px', fontSize: '0.78rem' }}
                onClick={() => openBalanceEditor('out')}
              >
                <Minus size={13} />
                <span>Saída</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ minHeight: 34, padding: '0 12px', fontSize: '0.78rem' }}
                onClick={() => openBalanceEditor('set')}
              >
                <Pencil size={13} />
                <span>Editar</span>
              </button>
            </div>
          )}
        </div>

        {editingBalance && (
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              inputMode="decimal"
              autoFocus
              className="input fin-num"
              style={{ flex: '1 1 160px' }}
              value={balanceDraft}
              onChange={(e) => setBalanceDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitBalance();
                if (e.key === 'Escape') setEditingBalance(false);
              }}
              placeholder={
                quickMode === 'set'
                  ? 'Novo saldo (ex: 850,00)'
                  : quickMode === 'in'
                    ? 'Valor a somar (ex: 150,00)'
                    : 'Valor a subtrair (ex: 50,00)'
              }
            />
            <button type="button" className="btn btn-primary" onClick={() => void commitBalance()}>
              <Check size={14} />
              <span>Confirmar</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditingBalance(false)}>
              Cancelar
            </button>
          </div>
        )}
      </section>

      {/* Seção A Receber */}
      <section className="card" style={{ overflow: 'hidden' }}>
        <div className="fin-list-header">
          <div>
            <span className="fin-eyebrow">A Receber</span>
            <span style={{ marginLeft: 8, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {pendingReceivables.length} pendente(s)
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: 34, padding: '0 12px', fontSize: '0.78rem' }}
            onClick={openNewReceivable}
          >
            <Plus size={14} />
            <span>Adicionar</span>
          </button>
        </div>

        {pendingReceivables.length === 0 && receivedReceivables.length === 0 ? (
          <div className="fin-empty-state">
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
              Nenhum valor a receber registrado.
            </p>
          </div>
        ) : (
          <div className="fin-items-list">
            {pendingReceivables.map((item) => (
              <div key={item.id} className="fin-item" style={{ flexWrap: 'wrap' }}>
                <div className="fin-item-main">
                  <div className="fin-item-title">{item.nome}</div>
                  <div className="fin-item-meta">
                    Restante: {formatCurrency(item.valorRestante)}
                    {item.valorTotal !== item.valorRestante
                      ? ` de ${formatCurrency(item.valorTotal)}`
                      : ''}
                    {item.observacao ? ` · ${item.observacao}` : ''}
                    {item.data ? ` · ${item.data}` : ''}
                  </div>
                </div>

                {abatingId === item.id ? (
                  <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoFocus
                      className="input fin-num"
                      style={{ width: 100, minHeight: 32, padding: '4px 8px' }}
                      value={abateDraft}
                      onChange={(e) => setAbateDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void applyPayment(item, parseCurrencyInput(abateDraft));
                        if (e.key === 'Escape') setAbatingId(null);
                      }}
                      placeholder="Valor"
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ minHeight: 32, padding: '0 10px', fontSize: '0.74rem' }}
                      onClick={() => void applyPayment(item, parseCurrencyInput(abateDraft))}
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 28, height: 28 }}
                      onClick={() => setAbatingId(null)}
                      aria-label="Cancelar"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="fin-item-right" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ minHeight: 30, padding: '0 9px', fontSize: '0.73rem' }}
                      onClick={() => {
                        setAbatingId(item.id);
                        setAbateDraft('');
                      }}
                    >
                      Abater
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ minHeight: 30, padding: '0 9px', fontSize: '0.73rem' }}
                      onClick={() => void applyPayment(item, item.valorRestante)}
                    >
                      Recebido
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 28, height: 28 }}
                      onClick={() => openEditReceivable(item)}
                      aria-label={`Editar ${item.nome}`}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 28, height: 28 }}
                      onClick={() => void handleDeleteReceivable(item)}
                      aria-label={`Excluir ${item.nome}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            ))}

            {receivedReceivables.map((item) => (
              <div key={item.id} className="fin-item" style={{ opacity: 0.62 }}>
                <div className="fin-item-main">
                  <div className="fin-item-title paid strike">{item.nome}</div>
                  <div className="fin-item-meta">
                    Recebido · {formatCurrency(item.valorTotal)}
                    {item.observacao ? ` · ${item.observacao}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  onClick={() => void handleDeleteReceivable(item)}
                  aria-label={`Excluir ${item.nome}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <Dialog
        open={modalOpen}
        title={editingItem ? 'Editar valor a receber' : 'Novo valor a receber'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSaveReceivable(e)} className="form-grid">
          <label className="field">
            <span className="field-label">Pessoa *</span>
            <input
              type="text"
              className="input"
              value={formNome}
              onChange={(e) => setFormNome(e.target.value)}
              placeholder="Ex.: Nara"
              autoFocus
            />
          </label>
          <div className="form-row-2">
            <label className="field">
              <span className="field-label">Valor (R$) *</span>
              <input
                type="text"
                inputMode="decimal"
                className="input fin-num"
                value={formValor}
                onChange={(e) => setFormValor(e.target.value)}
                placeholder="150,00"
              />
            </label>
            <label className="field">
              <span className="field-label">Data</span>
              <input
                type="date"
                className="input"
                value={formData}
                onChange={(e) => setFormData(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Observação (opcional)</span>
            <input
              type="text"
              className="input"
              value={formObs}
              onChange={(e) => setFormObs(e.target.value)}
              placeholder="Ex.: Empréstimo, racha do jantar..."
            />
          </label>
          <div className="form-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Salvar
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
