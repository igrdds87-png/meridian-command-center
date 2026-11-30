import { useState } from 'react';
import { Check, Copy, Keyboard, Minus, Plus, RotateCcw, X } from 'lucide-react';
import {
  formatCurrency,
  parseCurrencyInput,
  splitCurrencyParts,
  type ProjectedFinanceExpense,
} from './financeEngine';

interface FinancePixHudProps {
  selectedItems: ProjectedFinanceExpense[];
  manualDelta: number;
  onAdjustManual: (delta: number) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function FinancePixHud({
  selectedItems,
  manualDelta,
  onAdjustManual,
  onClearAll,
  onClose,
}: FinancePixHudProps) {
  const [copied, setCopied] = useState(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const itemsSum =
    Math.round(
      selectedItems.reduce((acc, item) => acc + (Number(item.valor) || 0), 0) * 100
    ) / 100;
  const total = Math.max(0, Math.round((itemsSum + manualDelta) * 100) / 100);
  const parts = splitCurrencyParts(total);

  const handleCopy = () => {
    const pixValue = total.toFixed(2).replace('.', ',');
    if (navigator.clipboard) {
      navigator.clipboard.writeText(pixValue).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const applyDraft = (sign: 1 | -1) => {
    const val = parseCurrencyInput(draft);
    if (val <= 0) return;
    onAdjustManual(sign * val);
    setDraft('');
  };

  const appendKey = (k: string) => {
    if (k === ',' && draft.includes(',')) return;
    if (draft.includes(',') && draft.split(',')[1].length >= 2) return;
    setDraft((prev) => prev + k);
  };

  return (
    <div className="fin-pix-hud-wrap" role="region" aria-label="Calculadora Soma Pix">
      {keypadOpen && (
        <div className="fin-pix-keypad">
          <div className="fin-pix-keypad-header">
            <span className="section-label" style={{ margin: 0 }}>
              Ajuste avulso
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {manualDelta !== 0 && (
                <span className="fin-num" style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  Avulso: {manualDelta > 0 ? '+' : ''}
                  {formatCurrency(manualDelta)}
                </span>
              )}
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={() => setKeypadOpen(false)}
                aria-label="Ocultar teclado"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <div className="fin-pix-display fin-num">R$ {draft || '0,00'}</div>
            <button
              type="button"
              className="btn btn-danger"
              style={{ minHeight: 38, width: 38, padding: 0 }}
              onClick={() => applyDraft(-1)}
              title="Subtrair valor"
              aria-label="Subtrair valor"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ minHeight: 38, width: 38, padding: 0 }}
              onClick={() => applyDraft(1)}
              title="Somar valor"
              aria-label="Somar valor"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="fin-pix-grid">
            {['7', '8', '9', 'C', '4', '5', '6', ',', '1', '2', '3', '0'].map((key) => (
              <button
                key={key}
                type="button"
                className="fin-pix-key fin-num"
                onClick={() => {
                  if (key === 'C') setDraft('');
                  else appendKey(key);
                }}
              >
                {key}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="fin-pix-bar">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="fin-eyebrow">Soma Pix</span>
            <span className="fin-num" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {selectedItems.length} {selectedItems.length === 1 ? 'item' : 'itens'}
              {manualDelta !== 0 ? ' + avulso' : ''}
            </span>
            {(selectedItems.length > 0 || manualDelta !== 0) && (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={onClearAll}
                title="Zerar seleção"
                aria-label="Zerar seleção"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>
          <div className="fin-num" style={{ fontSize: '1.18rem', fontWeight: 600, lineHeight: 1.2 }}>
            <span>{parts.main}</span>
            {parts.cents && <span style={{ fontSize: '0.68em', opacity: 0.6 }}>{parts.cents}</span>}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className={`btn ${copied ? 'btn-secondary' : 'btn-primary'}`}
            style={{ minHeight: 34, padding: '0 12px', fontSize: '0.78rem', borderRadius: 999 }}
            onClick={handleCopy}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>

          <button
            type="button"
            className={`icon-btn fin-pix-tool-btn ${keypadOpen ? 'active' : ''}`}
            onClick={() => setKeypadOpen((v) => !v)}
            aria-pressed={keypadOpen}
            aria-label="Abrir teclado numérico"
            title="Teclado para valor avulso"
          >
            <Keyboard size={15} />
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar Soma Pix"
            title="Fechar Soma Pix"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
