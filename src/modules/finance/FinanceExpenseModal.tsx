import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import type { FinanceExpense } from '../../database/types';
import {
  FINANCE_CATEGORIES,
  formatInputNumber,
  formatShortMonthLabel,
  parseCurrencyInput,
} from './financeEngine';

interface FinanceExpenseModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (expense: FinanceExpense, isEditing: boolean) => void;
  onDelete: (expenseId: string, mode: 'month' | 'from_here' | 'all') => void;
  initialExpense: FinanceExpense | null;
  currentMonth: string;
  defaultTab: 'resumo' | 'contas' | 'cartao-mae';
}

export function FinanceExpenseModal({
  open,
  onClose,
  onSave,
  onDelete,
  initialExpense,
  currentMonth,
  defaultTab,
}: FinanceExpenseModalProps) {
  const isEditing = Boolean(initialExpense);
  const [confirmDeleteMode, setConfirmDeleteMode] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [nome, setNome] = useState('');
  const [valor, setValor] = useState('');
  const [categoria, setCategoria] = useState('Outros');
  const [diaVencimento, setDiaVencimento] = useState('1');

  const [tipo, setTipo] = useState<'fixo' | 'cartao'>('fixo');
  const [responsavel, setResponsavel] = useState<'Igor' | 'Mãe'>('Igor');
  const [modalidade, setModalidade] = useState<'avista' | 'parcelada' | 'recorrente'>('avista');
  const [parcelaInicial, setParcelaInicial] = useState('1');
  const [totalParcelas, setTotalParcelas] = useState('1');
  const [mesInicio, setMesInicio] = useState(currentMonth);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setConfirmDeleteMode(false);
    setError('');

    if (initialExpense) {
      setNome(initialExpense.nome || '');
      setValor(formatInputNumber(initialExpense.valor));
      setCategoria(initialExpense.categoria || 'Outros');
      setDiaVencimento(
        initialExpense.diaVencimento != null ? String(initialExpense.diaVencimento) : ''
      );
      setTipo(initialExpense.tipo || 'fixo');
      setResponsavel(initialExpense.responsavel || 'Igor');
      if (initialExpense.recorrente) {
        setModalidade('recorrente');
        setParcelaInicial('1');
        setTotalParcelas('12');
      } else if (Number(initialExpense.totalParcelas) === 1) {
        setModalidade('avista');
        setParcelaInicial('1');
        setTotalParcelas('1');
      } else {
        setModalidade('parcelada');
        setParcelaInicial(String(initialExpense.parcelaInicial || 1));
        setTotalParcelas(String(initialExpense.totalParcelas || 2));
      }
      setMesInicio(initialExpense.mesInicio || currentMonth);
      setShowAdvanced(true);
    } else {
      const fromMomTab = defaultTab === 'cartao-mae';
      setNome('');
      setValor('');
      setCategoria('Outros');
      setDiaVencimento('1');
      setTipo(fromMomTab ? 'cartao' : 'fixo');
      setResponsavel(fromMomTab ? 'Mãe' : 'Igor');
      setModalidade('avista');
      setParcelaInicial('1');
      setTotalParcelas('1');
      setMesInicio(currentMonth);
      setShowAdvanced(false);
    }
  }, [open, initialExpense, currentMonth, defaultTab]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nome.trim();
    const parsedValor = parseCurrencyInput(valor);

    if (!trimmedName) {
      setError('Informe o nome da despesa.');
      return;
    }
    if (parsedValor <= 0) {
      setError('Informe um valor válido maior que zero.');
      return;
    }

    const isRecorrente = modalidade === 'recorrente';
    const isAvista = modalidade === 'avista';
    const pInicial =
      isRecorrente || isAvista ? 1 : Math.max(1, parseInt(parcelaInicial, 10) || 1);
    const tParcelas = isRecorrente
      ? 0
      : isAvista
        ? 1
        : Math.max(pInicial, parseInt(totalParcelas, 10) || pInicial);

    const parsedDay = diaVencimento.trim()
      ? Math.min(31, Math.max(1, parseInt(diaVencimento, 10) || 1))
      : null;

    const payload: FinanceExpense = {
      id: initialExpense?.id || `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      nome: trimmedName,
      categoria,
      valor: parsedValor,
      diaVencimento: parsedDay,
      responsavel,
      tipo,
      recorrente: isRecorrente,
      parcelaInicial: pInicial,
      totalParcelas: tParcelas,
      mesInicio: mesInicio || currentMonth,
      mesesExcluidos: initialExpense?.mesesExcluidos || [],
      mesFim: initialExpense?.mesFim || null,
    };

    onSave(payload, isEditing);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isEditing ? 'Editar despesa' : 'Nova despesa'}
    >
      {confirmDeleteMode && initialExpense ? (
        <div className="form-grid">
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Como deseja excluir <strong>{initialExpense.nome}</strong>?
          </p>

          <button
            type="button"
            className="card-interactive"
            style={{ padding: '12px 14px', textAlign: 'left' }}
            onClick={() => onDelete(initialExpense.id, 'month')}
          >
            <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>
              Só em {formatShortMonthLabel(currentMonth)}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              Mantém a despesa nos demais meses.
            </div>
          </button>

          <button
            type="button"
            className="card-interactive"
            style={{ padding: '12px 14px', textAlign: 'left' }}
            onClick={() => onDelete(initialExpense.id, 'from_here')}
          >
            <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>
              De {formatShortMonthLabel(currentMonth)} em diante
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              Preserva o histórico dos meses anteriores.
            </div>
          </button>

          <button
            type="button"
            className="btn btn-danger"
            style={{ justifyContent: 'flex-start', padding: '12px 14px', height: 'auto', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
            onClick={() => onDelete(initialExpense.id, 'all')}
          >
            <span style={{ fontWeight: 600 }}>Excluir de todos os meses</span>
            <span style={{ fontSize: '0.75rem', opacity: 0.85 }}>Remove definitivamente do banco local.</span>
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setConfirmDeleteMode(false)}
          >
            Cancelar
          </button>
        </div>
      ) : (
        <form className="form-grid" onSubmit={handleSubmit}>
          {error && <div className="form-error">{error}</div>}

          <label className="field">
            <span className="field-label">Despesa</span>
            <input
              type="text"
              className="input"
              autoFocus={!isEditing}
              placeholder="Ex.: Internet, Carro, Mercado..."
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
            <label className="field">
              <span className="field-label">Valor (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                className="input fin-num"
                placeholder="0,00"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
              />
            </label>

            <label className="field">
              <span className="field-label">Dia</span>
              <input
                type="number"
                min={1}
                max={31}
                className="input fin-num"
                placeholder="01"
                value={diaVencimento}
                onChange={(e) => setDiaVencimento(e.target.value)}
              />
            </label>
          </div>

          <div className="field">
            <span className="field-label">Categoria</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {FINANCE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`weekday-pill ${categoria === cat ? 'active' : ''}`}
                  style={{ height: 34, fontSize: '0.76rem' }}
                  onClick={() => setCategoria(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: '100%', justifyContent: 'space-between', padding: '0 4px', minHeight: 34 }}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span style={{ fontSize: '0.82rem' }}>Opções (parcelas, cartão, mãe)</span>
              {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showAdvanced && (
              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="form-row-2">
                  <div className="field">
                    <span className="field-label">Onde vai</span>
                    <div className="fin-segment">
                      {(
                        [
                          { id: 'fixo', label: 'Fixo' },
                          { id: 'cartao', label: 'Cartão' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`fin-segment-btn ${tipo === opt.id ? 'active' : ''}`}
                          onClick={() => {
                            setTipo(opt.id);
                            if (!isEditing && opt.id === 'cartao') setResponsavel('Mãe');
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field">
                    <span className="field-label">Responsável</span>
                    <div className="fin-segment">
                      {(['Igor', 'Mãe'] as const).map((resp) => (
                        <button
                          key={resp}
                          type="button"
                          className={`fin-segment-btn ${responsavel === resp ? 'active' : ''}`}
                          onClick={() => setResponsavel(resp)}
                        >
                          {resp}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="field">
                  <span className="field-label">Repetição</span>
                  <div className="fin-segment">
                    {(
                      [
                        { id: 'avista', label: 'Única' },
                        { id: 'parcelada', label: 'Parcelada' },
                        { id: 'recorrente', label: 'Fixa mensal' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`fin-segment-btn ${modalidade === opt.id ? 'active' : ''}`}
                        onClick={() => {
                          setModalidade(opt.id);
                          if (opt.id === 'parcelada' && Number(totalParcelas) <= 1) {
                            setTotalParcelas('12');
                          }
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: modalidade === 'parcelada' ? '1fr 1fr 1.3fr' : '1fr',
                    gap: 8,
                  }}
                >
                  {modalidade === 'parcelada' && (
                    <>
                      <label className="field">
                        <span className="field-label">Parc. atual</span>
                        <input
                          type="number"
                          min={1}
                          className="input fin-num"
                          value={parcelaInicial}
                          onChange={(e) => setParcelaInicial(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Total parc.</span>
                        <input
                          type="number"
                          min={1}
                          className="input fin-num"
                          value={totalParcelas}
                          onChange={(e) => setTotalParcelas(e.target.value)}
                        />
                      </label>
                    </>
                  )}

                  <label className="field">
                    <span className="field-label">Mês inicial</span>
                    <input
                      type="month"
                      className="input"
                      value={mesInicio}
                      onChange={(e) => setMesInicio(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 4 }}>
            {isEditing && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ width: 44, padding: 0 }}
                aria-label="Excluir despesa"
                onClick={() => setConfirmDeleteMode(true)}
              >
                <Trash2 size={17} />
              </button>
            )}
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
              {isEditing ? 'Salvar alterações' : 'Adicionar despesa'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
