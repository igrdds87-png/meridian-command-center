import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Car,
  Check,
  Edit3,
  MapPin,
  Plane,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { saveTrip } from '../../database/repositories';
import { DEFAULT_INITIAL_TRIP } from '../../database/travelSeed';
import type { Trip, TripActivity, TripDay } from '../../database/types';

export function TravelPage() {
  const { data, refreshData, showToast } = useApp();
  const activeTrip: Trip = data.trips[0] || DEFAULT_INITIAL_TRIP;

  const [selectedDayId, setSelectedDayId] = useState<string>(activeTrip.days[0]?.id || 'day-1');
  const [editingActId, setEditingActId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<TripActivity>>({});
  const [addingBlock, setAddingBlock] = useState(false);
  const [newBlock, setNewBlock] = useState({
    timeRange: '',
    title: '',
    address: '',
    estimatedCost: '',
    notes: '',
  });
  const [quickNotes, setQuickNotes] = useState(activeTrip.quickNotes || '');

  useEffect(() => {
    setQuickNotes(activeTrip.quickNotes || '');
  }, [activeTrip.id, activeTrip.quickNotes]);

  useEffect(() => {
    if (!activeTrip.days.some((d) => d.id === selectedDayId) && activeTrip.days[0]) {
      setSelectedDayId(activeTrip.days[0].id);
    }
  }, [activeTrip.days, selectedDayId]);

  const currentDay: TripDay | undefined = useMemo(
    () => activeTrip.days.find((d) => d.id === selectedDayId) || activeTrip.days[0],
    [activeTrip.days, selectedDayId]
  );

  const sortedActivities = useMemo(
    () => [...(currentDay?.activities || [])].sort((a, b) => a.order - b.order),
    [currentDay]
  );

  const totalStats = useMemo(() => {
    let total = 0;
    let done = 0;
    for (const d of activeTrip.days) {
      for (const a of d.activities) {
        total += 1;
        if (a.completed) done += 1;
      }
    }
    return { total, done };
  }, [activeTrip.days]);

  const persistTrip = async (next: Trip, toastMsg?: string) => {
    await saveTrip(next);
    await refreshData();
    if (toastMsg) showToast(toastMsg, 'success');
  };

  const updateDayActivities = async (dayId: string, updater: (acts: TripActivity[]) => TripActivity[], toastMsg?: string) => {
    const nextTrip: Trip = {
      ...activeTrip,
      days: activeTrip.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              activities: updater([...d.activities]).map((a, idx) => ({ ...a, order: idx })),
            }
          : d
      ),
    };
    await persistTrip(nextTrip, toastMsg);
  };

  const handleToggleCompleted = async (actId: string) => {
    if (!currentDay) return;
    await updateDayActivities(currentDay.id, (acts) =>
      acts.map((a) => (a.id === actId ? { ...a, completed: !a.completed } : a))
    );
  };

  const handleStartEdit = (act: TripActivity) => {
    setEditingActId(act.id);
    setDraft({
      timeRange: act.timeRange,
      title: act.title,
      address: act.address,
      estimatedCost: act.estimatedCost,
      notes: act.notes,
    });
  };

  const handleSaveEdit = async () => {
    if (!currentDay || !editingActId) return;
    await updateDayActivities(
      currentDay.id,
      (acts) =>
        acts.map((a) =>
          a.id === editingActId
            ? {
                ...a,
                timeRange: (draft.timeRange || '').trim(),
                title: (draft.title || a.title).trim(),
                address: (draft.address || '').trim(),
                estimatedCost: (draft.estimatedCost || '').trim(),
                notes: (draft.notes || '').trim(),
              }
            : a
        ),
      'Bloco atualizado e sincronizado.'
    );
    setEditingActId(null);
    setDraft({});
  };

  const handleMove = async (actId: string, dir: -1 | 1) => {
    if (!currentDay) return;
    await updateDayActivities(currentDay.id, (acts) => {
      const ordered = [...acts].sort((a, b) => a.order - b.order);
      const idx = ordered.findIndex((a) => a.id === actId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= ordered.length) return ordered;
      [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
      return ordered;
    });
  };

  const handleDeleteActivity = async (actId: string) => {
    if (!currentDay) return;
    await updateDayActivities(
      currentDay.id,
      (acts) => acts.filter((a) => a.id !== actId),
      'Bloco removido.'
    );
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentDay || !newBlock.title.trim()) return;
    const item: TripActivity = {
      id: `act-${Date.now()}`,
      timeRange: newBlock.timeRange.trim() || 'Horário livre',
      title: newBlock.title.trim(),
      address: newBlock.address.trim(),
      estimatedCost: newBlock.estimatedCost.trim(),
      notes: newBlock.notes.trim(),
      completed: false,
      order: currentDay.activities.length,
    };
    await updateDayActivities(currentDay.id, (acts) => [...acts, item], 'Novo bloco adicionado.');
    setNewBlock({ timeRange: '', title: '', address: '', estimatedCost: '', notes: '' });
    setAddingBlock(false);
  };

  const handleAddDay = async () => {
    const nextNum = activeTrip.days.length + 1;
    const newDay: TripDay = {
      id: `day-${Date.now()}`,
      dayNumber: nextNum,
      title: `Dia ${nextNum}`,
      date: '',
      subtitle: 'Novo dia de roteiro',
      activities: [],
    };
    await persistTrip(
      { ...activeTrip, days: [...activeTrip.days, newDay] },
      `Dia ${nextNum} adicionado ao roteiro.`
    );
    setSelectedDayId(newDay.id);
  };

  const handleSaveNotes = async () => {
    await persistTrip({ ...activeTrip, quickNotes }, 'Notas rápidas da viagem salvas.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Cabeçalho da Viagem */}
      <div className="module-header" style={{ marginBottom: 0 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Plane size={18} color="var(--accent-bronze)" />
            <h1 className="module-title" style={{ margin: 0 }}>
              {activeTrip.title}
            </h1>
          </div>
          <p className="module-subtitle">
            {activeTrip.dateRange} · {totalStats.done}/{totalStats.total} etapas concluídas
          </p>
        </div>

        <button type="button" className="btn btn-secondary" onClick={() => void handleAddDay()}>
          <Plus size={14} />
          <span>Adicionar Dia {activeTrip.days.length + 1}</span>
        </button>
      </div>

      {/* Seletor de Dias */}
      <div className="travel-days-bar" role="tablist" aria-label="Dias do roteiro">
        {activeTrip.days.map((d) => (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={currentDay?.id === d.id}
            className={`tab-btn ${currentDay?.id === d.id ? 'active' : ''}`}
            onClick={() => {
              setSelectedDayId(d.id);
              setEditingActId(null);
              setAddingBlock(false);
            }}
          >
            <span>Dia {d.dayNumber}</span>
          </button>
        ))}
      </div>

      {/* Conteúdo do Dia Selecionado */}
      {currentDay && (
        <section className="card" style={{ padding: 20 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 16,
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>{currentDay.title}</h2>
              {currentDay.subtitle && (
                <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--accent-bronze)' }}>
                  {currentDay.subtitle}
                </p>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAddingBlock((v) => !v)}
            >
              <Plus size={14} />
              <span>Novo bloco</span>
            </button>
          </div>

          {/* Formulário de Novo Bloco */}
          {addingBlock && (
            <form
              onSubmit={(e) => void handleAddBlock(e)}
              className="travel-inline-form"
              style={{ marginBottom: 16 }}
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Horário (ex.: 12h15)"
                  value={newBlock.timeRange}
                  onChange={(e) => setNewBlock((p) => ({ ...p, timeRange: e.target.value }))}
                  style={{ flex: '0 1 150px' }}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Título da atividade *"
                  required
                  value={newBlock.title}
                  onChange={(e) => setNewBlock((p) => ({ ...p, title: e.target.value }))}
                  style={{ flex: '1 1 220px' }}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Endereço completo (para Maps e Uber)"
                  value={newBlock.address}
                  onChange={(e) => setNewBlock((p) => ({ ...p, address: e.target.value }))}
                  style={{ flex: '2 1 240px' }}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Custo estimado (ex.: R$ 69/pessoa)"
                  value={newBlock.estimatedCost}
                  onChange={(e) => setNewBlock((p) => ({ ...p, estimatedCost: e.target.value }))}
                  style={{ flex: '1 1 160px' }}
                />
              </div>
              <textarea
                className="input"
                rows={2}
                placeholder="Observações, dicas ou reservas..."
                value={newBlock.notes}
                onChange={(e) => setNewBlock((p) => ({ ...p, notes: e.target.value }))}
                style={{ padding: '8px 12px', resize: 'vertical' }}
              />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => setAddingBlock(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary">
                  Salvar bloco
                </button>
              </div>
            </form>
          )}

          {/* Lista de Blocos de Horário */}
          {sortedActivities.length === 0 ? (
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', padding: '16px 0' }}>
              Nenhum bloco planejado para este dia ainda. Clique em "Novo bloco" para começar.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {sortedActivities.map((act, index) => {
                const isEditing = editingActId === act.id;
                const mapsUrl = act.address
                  ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(act.address)}`
                  : '';
                const uberUrl = act.address
                  ? `https://m.uber.com/ul/?action=setPickup&dropoff[formatted_address]=${encodeURIComponent(act.address)}`
                  : '';

                return (
                  <div
                    key={act.id}
                    className={`travel-block-card ${act.completed ? 'completed' : ''}`}
                  >
                    {isEditing ? (
                      <div className="travel-inline-form">
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <input
                            type="text"
                            className="input"
                            value={draft.timeRange || ''}
                            onChange={(e) => setDraft((p) => ({ ...p, timeRange: e.target.value }))}
                            placeholder="Horário"
                            style={{ flex: '0 1 140px' }}
                          />
                          <input
                            type="text"
                            className="input"
                            value={draft.title || ''}
                            onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                            placeholder="Título"
                            style={{ flex: '1 1 220px' }}
                          />
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <input
                            type="text"
                            className="input"
                            value={draft.address || ''}
                            onChange={(e) => setDraft((p) => ({ ...p, address: e.target.value }))}
                            placeholder="Endereço"
                            style={{ flex: '2 1 240px' }}
                          />
                          <input
                            type="text"
                            className="input"
                            value={draft.estimatedCost || ''}
                            onChange={(e) => setDraft((p) => ({ ...p, estimatedCost: e.target.value }))}
                            placeholder="Custo estimado"
                            style={{ flex: '1 1 150px' }}
                          />
                        </div>
                        <textarea
                          className="input"
                          rows={2}
                          value={draft.notes || ''}
                          onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                          placeholder="Observações"
                          style={{ padding: '8px 12px', resize: 'vertical' }}
                        />
                        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setEditingActId(null)}
                          >
                            <X size={14} />
                            <span>Cancelar</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => void handleSaveEdit()}
                          >
                            <Save size={14} />
                            <span>Salvar</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                          <button
                            type="button"
                            className={`travel-check-btn ${act.completed ? 'checked' : ''}`}
                            onClick={() => void handleToggleCompleted(act.id)}
                            aria-label={act.completed ? 'Desmarcar etapa' : 'Marcar etapa como concluída'}
                          >
                            {act.completed && <Check size={13} strokeWidth={2.5} />}
                          </button>

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                                marginBottom: 4,
                              }}
                            >
                              <span className="travel-time-badge">{act.timeRange}</span>
                              {act.estimatedCost && (
                                <span className="travel-cost-badge">{act.estimatedCost}</span>
                              )}
                            </div>

                            <div className="travel-block-title">{act.title}</div>

                            {act.notes && <p className="travel-block-notes">{act.notes}</p>}

                            {act.address && (
                              <div className="travel-address-row">
                                <span className="travel-address-text">
                                  <MapPin size={13} style={{ flexShrink: 0 }} />
                                  <span>{act.address}</span>
                                </span>

                                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                  <a
                                    href={mapsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="travel-ext-pill"
                                  >
                                    <MapPin size={12} />
                                    <span>Google Maps</span>
                                  </a>
                                  <a
                                    href={uberUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="travel-ext-pill"
                                  >
                                    <Car size={12} />
                                    <span>Uber</span>
                                  </a>
                                </div>
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 28, height: 28 }}
                              disabled={index === 0}
                              onClick={() => void handleMove(act.id, -1)}
                              title="Subir"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 28, height: 28 }}
                              disabled={index === sortedActivities.length - 1}
                              onClick={() => void handleMove(act.id, 1)}
                              title="Descer"
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 28, height: 28 }}
                              onClick={() => handleStartEdit(act)}
                              title="Editar bloco"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 28, height: 28, color: '#ef4444' }}
                              onClick={() => void handleDeleteActivity(act.id)}
                              title="Remover bloco"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Notas Rápidas da Viagem */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 10,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 600 }}>
              Notas Rápidas da Viagem
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              Links de reservas, contatos, sinais no Pix e checklist
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void handleSaveNotes()}>
            <Save size={13} />
            <span>Salvar notas</span>
          </button>
        </div>

        <textarea
          className="input"
          rows={4}
          value={quickNotes}
          onChange={(e) => setQuickNotes(e.target.value)}
          placeholder="Adicione contatos, reservas, checklist ou links úteis..."
          style={{ width: '100%', padding: '10px 12px', resize: 'vertical', lineHeight: 1.5 }}
        />
      </section>
    </div>
  );
}
