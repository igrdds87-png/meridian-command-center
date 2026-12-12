import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  Edit3,
  ExternalLink,
  FileText,
  GraduationCap,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BackButton } from '../../components/BackButton';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { AVA_CEAP_URL } from '../../database/db';
import {
  deleteAcademicActivity,
  deleteAcademicSubject,
  deleteOfficialCalendarPdf,
  saveAcademicActivity,
  saveAcademicSubject,
  saveOfficialCalendarPdf,
} from '../../database/repositories';
import type {
  AcademicActivity,
  AcademicActivityStatus,
  AcademicActivityType,
  AcademicSubject,
  PriorityLevel,
} from '../../database/types';
import { isSafeHttpsUrl } from '../../services/urlValidation';
import {
  formatShortDatePtBr,
  getTodayStr,
  isDateOverdue,
  isValidDateStr,
} from '../../utils/dates';

const ACTIVITY_TYPES: AcademicActivityType[] = [
  'Prova',
  'Trabalho',
  'Entrega',
  'Seminário',
  'Apresentação',
  'Leitura',
  'Atividade',
  'Aula',
  'Evento acadêmico',
  'Outro',
];

const ACTIVITY_STATUSES: AcademicActivityStatus[] = [
  'Não iniciado',
  'Em andamento',
  'Concluído',
  'Entregue',
  'Cancelado',
];

const PRIORITIES: PriorityLevel[] = ['Baixa', 'Normal', 'Alta'];

function getTypeMarkerColor(type: AcademicActivityType): string {
  if (type === 'Prova') return 'var(--status-danger)';
  if (type === 'Trabalho' || type === 'Entrega') return 'var(--text-primary)';
  if (type === 'Seminário' || type === 'Apresentação') return 'var(--status-warning)';
  if (type === 'Aula' || type === 'Evento acadêmico') return 'var(--status-success)';
  return 'var(--text-secondary)';
}

function isCompletedStatus(status: AcademicActivityStatus): boolean {
  return status === 'Concluído' || status === 'Entregue' || status === 'Cancelado';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FacultyPage() {
  const { data, refreshData, showToast, quickCreateTarget, quickCreateDate, consumeQuickCreate } = useApp();

  // Exclusivamente 3 abas limpas e diretas
  const [tab, setTab] = useState<'overview' | 'subjects' | 'pdf'>(() => window.location.hash.includes('assistant=pdf') ? 'pdf' : 'overview');
  useEffect(() => {
    const open = () => { if(window.location.hash.includes('assistant=pdf')) setTab('pdf'); };
    window.addEventListener('hashchange',open);
    return () => window.removeEventListener('hashchange',open);
  }, []);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  // PDF Embutido (ObjectURL gerenciado com cleanup)
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [confirmRemovePdf, setConfirmRemovePdf] = useState(false);

  useEffect(() => {
    const doc = data.officialCalendarPdf;
    if (!doc?.data) {
      setPdfBlobUrl(null);
      return;
    }
    const blob = new Blob([doc.data], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    setPdfBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [data.officialCalendarPdf]);

  // Modal Atividade
  const [actOpen, setActOpen] = useState(false);
  const [editingAct, setEditingAct] = useState<AcademicActivity | null>(null);
  const [actForm, setActForm] = useState({
    title: '',
    subjectId: '',
    type: 'Prova' as AcademicActivityType,
    description: '',
    date: getTodayStr(),
    time: '',
    dueDate: getTodayStr(),
    priority: 'Normal' as PriorityLevel,
    status: 'Não iniciado' as AcademicActivityStatus,
    notes: '',
  });
  const [actError, setActError] = useState('');
  const [confirmDeleteAct, setConfirmDeleteAct] = useState<AcademicActivity | null>(null);

  // Modal Disciplina
  const [subjOpen, setSubjOpen] = useState(false);
  const [editingSubj, setEditingSubj] = useState<AcademicSubject | null>(null);
  const [subjForm, setSubjForm] = useState({
    name: '',
    professor: '',
    classGroup: '',
    schedule: '',
    semester: '',
    notes: '',
  });
  const [subjError, setSubjError] = useState('');
  const [confirmDeleteSubj, setConfirmDeleteSubj] = useState<AcademicSubject | null>(null);

  const today = getTodayStr();
  const portalUrl = isSafeHttpsUrl(data.userPreferences.academicPortalUrl)
    ? data.userPreferences.academicPortalUrl
    : AVA_CEAP_URL;

  const subjectMap = useMemo(() => {
    const map = new Map<string, AcademicSubject>();
    for (const s of data.academicSubjects) map.set(s.id, s);
    return map;
  }, [data.academicSubjects]);

  const sortedActivities = useMemo(() => {
    return [...data.academicActivities].sort((a, b) => {
      const da = a.dueDate || a.date;
      const db = b.dueDate || b.date;
      if (da !== db) return da < db ? -1 : 1;
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    });
  }, [data.academicActivities]);

  const pendingActivities = useMemo(
    () => sortedActivities.filter((a) => !isCompletedStatus(a.status)),
    [sortedActivities]
  );

  const nextUpcomingHighlight = useMemo(() => {
    return pendingActivities.find((a) => (a.dueDate || a.date) >= today) || pendingActivities[0] || null;
  }, [pendingActivities, today]);

  const visibleOverviewActivities = useMemo(() => {
    return showCompleted ? sortedActivities : pendingActivities;
  }, [showCompleted, sortedActivities, pendingActivities]);

  const selectedSubject = selectedSubjectId ? subjectMap.get(selectedSubjectId) || null : null;

  const subjectActivities = useMemo(() => {
    if (!selectedSubject) return [];
    return sortedActivities.filter((a) => a.subjectId === selectedSubject.id);
  }, [sortedActivities, selectedSubject]);

  const openNewActivity = (prefillDate?: string, prefillSubjectId?: string) => {
    const dt = prefillDate || getTodayStr();
    setEditingAct(null);
    setActForm({
      title: '',
      subjectId: prefillSubjectId ?? selectedSubjectId ?? data.academicSubjects[0]?.id ?? '',
      type: 'Prova',
      description: '',
      date: dt,
      time: '',
      dueDate: dt,
      priority: 'Normal',
      status: 'Não iniciado',
      notes: '',
    });
    setActError('');
    setActOpen(true);
  };

  useEffect(() => {
    if (quickCreateTarget === 'activity') {
      const targetDate = quickCreateDate;
      consumeQuickCreate();
      openNewActivity(targetDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreateTarget]);

  const openEditActivity = (act: AcademicActivity) => {
    setEditingAct(act);
    setActForm({
      title: act.title,
      subjectId: act.subjectId,
      type: act.type,
      description: act.description,
      date: act.date,
      time: act.time,
      dueDate: act.dueDate || act.date,
      priority: act.priority,
      status: act.status,
      notes: act.notes,
    });
    setActError('');
    setActOpen(true);
  };

  const handleSaveActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actForm.title.trim()) {
      setActError('Informe o título da atividade.');
      return;
    }
    if (!isValidDateStr(actForm.date)) {
      setActError('Informe uma data válida.');
      return;
    }
    const due = actForm.dueDate && isValidDateStr(actForm.dueDate) ? actForm.dueDate : actForm.date;

    await saveAcademicActivity({
      id: editingAct?.id,
      createdAt: editingAct?.createdAt,
      title: actForm.title.trim(),
      subjectId: actForm.subjectId,
      type: actForm.type,
      description: actForm.description.trim(),
      date: actForm.date,
      time: actForm.time.trim(),
      dueDate: due,
      priority: actForm.priority,
      status: actForm.status,
      notes: actForm.notes.trim(),
    });
    await refreshData();
    setActOpen(false);
    showToast(editingAct ? 'Atividade atualizada.' : 'Atividade acadêmica registrada.', 'success');
  };

  const openNewSubject = () => {
    setEditingSubj(null);
    setSubjForm({
      name: '',
      professor: '',
      classGroup: '',
      schedule: '',
      semester: '',
      notes: '',
    });
    setSubjError('');
    setSubjOpen(true);
  };

  const openEditSubject = (subj: AcademicSubject) => {
    setEditingSubj(subj);
    setSubjForm({
      name: subj.name,
      professor: subj.professor,
      classGroup: subj.classGroup,
      schedule: subj.schedule,
      semester: subj.semester,
      notes: subj.notes,
    });
    setSubjError('');
    setSubjOpen(true);
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjForm.name.trim()) {
      setSubjError('Informe o nome da disciplina.');
      return;
    }
    await saveAcademicSubject({
      id: editingSubj?.id,
      createdAt: editingSubj?.createdAt,
      name: subjForm.name.trim(),
      professor: subjForm.professor.trim(),
      classGroup: subjForm.classGroup.trim(),
      schedule: subjForm.schedule.trim(),
      semester: subjForm.semester.trim(),
      notes: subjForm.notes.trim(),
    });
    await refreshData();
    setSubjOpen(false);
    showToast(editingSubj ? 'Disciplina atualizada.' : 'Disciplina adicionada.', 'success');
  };

  const handlePdfUpload = async (file: File | null) => {
    if (!file) return;
    try {
      await saveOfficialCalendarPdf(file);
      await refreshData();
      showToast('Calendário Acadêmico em PDF salvo e enviado para a nuvem.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível importar o PDF.', 'danger');
    } finally {
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  };

  const linkedCountForConfirmSubj = useMemo(() => {
    if (!confirmDeleteSubj) return 0;
    return data.academicActivities.filter((a) => a.subjectId === confirmDeleteSubj.id).length;
  }, [confirmDeleteSubj, data.academicActivities]);

  const renderActivityCard = (act: AcademicActivity, showSubjectBadge = true) => {
    const refDate = act.dueDate || act.date;
    const overdue = !isCompletedStatus(act.status) && isDateOverdue(refDate, act.time);
    const subject = act.subjectId ? subjectMap.get(act.subjectId) : null;

    return (
      <div
        key={act.id}
        className={`card-interactive ${overdue ? 'item-overdue' : ''}`}
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
        onClick={() => openEditActivity(act)}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                backgroundColor: getTypeMarkerColor(act.type),
                flexShrink: 0,
              }}
            />
            <strong
              className="sensitive-text"
              style={{
                fontSize: '0.94rem',
                textDecoration: isCompletedStatus(act.status) ? 'line-through' : 'none',
                color: isCompletedStatus(act.status) ? 'var(--text-muted)' : 'var(--text-primary)',
              }}
            >
              {act.title}
            </strong>
            <span className="badge">{act.type}</span>
            {showSubjectBadge && subject && <span className="badge badge-accent">{subject.name}</span>}
            {isCompletedStatus(act.status) && <span className="badge badge-success">{act.status}</span>}
            {overdue && <span className="badge badge-danger">Vencida</span>}
          </div>

          <div
            style={{
              marginTop: 6,
              fontSize: '0.8rem',
              color: overdue ? 'var(--status-danger)' : 'var(--text-secondary)',
              display: 'flex',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span>
              Data: {formatShortDatePtBr(act.date)}
              {act.time ? ` às ${act.time}` : ''}
            </span>
            {act.dueDate && act.dueDate !== act.date && (
              <span>Prazo final: {formatShortDatePtBr(act.dueDate)}</span>
            )}
            <span style={{ color: 'var(--text-secondary)' }}>Prioridade: {act.priority}</span>
            <span style={{ color: 'var(--text-secondary)' }}>Status: {act.status}</span>
          </div>

          {act.notes && (
            <p
              className="sensitive-text"
              style={{ margin: '6px 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}
            >
              {act.notes}
            </p>
          )}
        </div>
      </div>
    );
  };

  function renderModals() {
    return (
      <>
        <Dialog
          open={actOpen}
          title={editingAct ? 'Editar Atividade Acadêmica' : 'Nova Atividade Acadêmica'}
          onClose={() => setActOpen(false)}
        >
          <form className="form-grid" onSubmit={(e) => void handleSaveActivity(e)}>
            {actError && <div className="form-error">{actError}</div>}

            <label className="field">
              <span className="field-label">Título *</span>
              <input
                className="input"
                value={actForm.title}
                onChange={(e) => setActForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Ex.: Prova P1, Entrega do Artigo"
                required
              />
            </label>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Disciplina</span>
                <select
                  className="select"
                  value={actForm.subjectId}
                  onChange={(e) => setActForm((f) => ({ ...f, subjectId: e.target.value }))}
                >
                  <option value="">Sem disciplina vinculada</option>
                  {data.academicSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Tipo</span>
                <select
                  className="select"
                  value={actForm.type}
                  onChange={(e) => setActForm((f) => ({ ...f, type: e.target.value as AcademicActivityType }))}
                >
                  {ACTIVITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Data *</span>
                <input
                  type="date"
                  className="input"
                  value={actForm.date}
                  onChange={(e) =>
                    setActForm((f) => ({
                      ...f,
                      date: e.target.value,
                      dueDate: f.dueDate || e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">Horário (opcional)</span>
                <input
                  type="time"
                  className="input"
                  value={actForm.time}
                  onChange={(e) => setActForm((f) => ({ ...f, time: e.target.value }))}
                />
              </label>
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Prazo final</span>
                <input
                  type="date"
                  className="input"
                  value={actForm.dueDate}
                  onChange={(e) => setActForm((f) => ({ ...f, dueDate: e.target.value }))}
                />
              </label>

              <label className="field">
                <span className="field-label">Prioridade</span>
                <select
                  className="select"
                  value={actForm.priority}
                  onChange={(e) => setActForm((f) => ({ ...f, priority: e.target.value as PriorityLevel }))}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="field">
              <span className="field-label">Status</span>
              <select
                className="select"
                value={actForm.status}
                onChange={(e) => setActForm((f) => ({ ...f, status: e.target.value as AcademicActivityStatus }))}
              >
                {ACTIVITY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Descrição</span>
              <textarea
                className="textarea"
                value={actForm.description}
                onChange={(e) => setActForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Conteúdo da prova, requisitos do trabalho..."
              />
            </label>

            <label className="field">
              <span className="field-label">Observações</span>
              <input
                className="input"
                value={actForm.notes}
                onChange={(e) => setActForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Sala, peso na nota, referências..."
              />
            </label>

            <div className="form-actions" style={{ justifyContent: editingAct ? 'space-between' : 'flex-end' }}>
              {editingAct && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setActOpen(false);
                    setConfirmDeleteAct(editingAct);
                  }}
                >
                  <Trash2 size={15} />
                  <span>Excluir</span>
                </button>
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setActOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary">
                  Salvar
                </button>
              </div>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={subjOpen}
          title={editingSubj ? 'Editar Disciplina' : 'Nova Disciplina'}
          onClose={() => setSubjOpen(false)}
        >
          <form className="form-grid" onSubmit={(e) => void handleSaveSubject(e)}>
            {subjError && <div className="form-error">{subjError}</div>}

            <label className="field">
              <span className="field-label">Nome da Disciplina *</span>
              <input
                className="input"
                value={subjForm.name}
                onChange={(e) => setSubjForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ex.: Direito Processual Civil"
                required
              />
            </label>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Semestre</span>
                <input
                  className="input"
                  value={subjForm.semester}
                  onChange={(e) => setSubjForm((f) => ({ ...f, semester: e.target.value }))}
                  placeholder="Ex.: 2026.2"
                />
              </label>
              <label className="field">
                <span className="field-label">Turma (opcional)</span>
                <input
                  className="input"
                  value={subjForm.classGroup}
                  onChange={(e) => setSubjForm((f) => ({ ...f, classGroup: e.target.value }))}
                  placeholder="Ex.: Turma A"
                />
              </label>
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Professor (opcional)</span>
                <input
                  className="input"
                  value={subjForm.professor}
                  onChange={(e) => setSubjForm((f) => ({ ...f, professor: e.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">Dia / Horário (opcional)</span>
                <input
                  className="input"
                  value={subjForm.schedule}
                  onChange={(e) => setSubjForm((f) => ({ ...f, schedule: e.target.value }))}
                  placeholder="Ex.: Seg e Qua · 19h"
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Observações</span>
              <textarea
                className="textarea"
                value={subjForm.notes}
                onChange={(e) => setSubjForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </label>

            <div className="form-actions" style={{ justifyContent: editingSubj ? 'space-between' : 'flex-end' }}>
              {editingSubj && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setSubjOpen(false);
                    setConfirmDeleteSubj(editingSubj);
                  }}
                >
                  <Trash2 size={15} />
                  <span>Excluir</span>
                </button>
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setSubjOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary">
                  Salvar
                </button>
              </div>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={Boolean(confirmDeleteAct)}
          title="Excluir atividade acadêmica"
          message={`Deseja excluir definitivamente "${confirmDeleteAct?.title || ''}"? Esta ação não pode ser desfeita.`}
          confirmLabel="Excluir atividade"
          onCancel={() => setConfirmDeleteAct(null)}
          onConfirm={async () => {
            if (!confirmDeleteAct) return;
            await deleteAcademicActivity(confirmDeleteAct.id);
            await refreshData();
            setConfirmDeleteAct(null);
            showToast('Atividade excluída.', 'info');
          }}
        />

        <ConfirmDialog
          open={Boolean(confirmDeleteSubj)}
          title="Excluir disciplina"
          message={
            linkedCountForConfirmSubj > 0
              ? `A disciplina "${confirmDeleteSubj?.name || ''}" possui ${linkedCountForConfirmSubj} ${
                  linkedCountForConfirmSubj === 1 ? 'atividade vinculada' : 'atividades vinculadas'
                }. Deseja manter as atividades (desvinculadas) ou excluir todas juntas?`
              : `Deseja excluir a disciplina "${confirmDeleteSubj?.name || ''}"?`
          }
          confirmLabel={
            linkedCountForConfirmSubj > 0 ? 'Excluir disciplina e atividades' : 'Excluir disciplina'
          }
          extraAction={
            linkedCountForConfirmSubj > 0
              ? {
                  label: 'Excluir e manter atividades',
                  onClick: async () => {
                    if (!confirmDeleteSubj) return;
                    await deleteAcademicSubject(confirmDeleteSubj.id, 'keep_activities');
                    if (selectedSubjectId === confirmDeleteSubj.id) setSelectedSubjectId(null);
                    await refreshData();
                    setConfirmDeleteSubj(null);
                    showToast('Disciplina excluída; atividades preservadas.', 'info');
                  },
                }
              : undefined
          }
          onCancel={() => setConfirmDeleteSubj(null)}
          onConfirm={async () => {
            if (!confirmDeleteSubj) return;
            await deleteAcademicSubject(confirmDeleteSubj.id, 'delete_activities');
            if (selectedSubjectId === confirmDeleteSubj.id) setSelectedSubjectId(null);
            await refreshData();
            setConfirmDeleteSubj(null);
            showToast('Disciplina excluída.', 'info');
          }}
        />

        <ConfirmDialog
          open={confirmRemovePdf}
          title="Remover PDF do Calendário Acadêmico"
          message="Deseja remover o arquivo PDF do Calendário Acadêmico deste dispositivo e da nuvem?"
          confirmLabel="Remover PDF"
          onCancel={() => setConfirmRemovePdf(false)}
          onConfirm={async () => {
            await deleteOfficialCalendarPdf();
            await refreshData();
            setConfirmRemovePdf(false);
            showToast('PDF do Calendário Acadêmico removido.', 'info');
          }}
        />
      </>
    );
  }

  /* ==================== SUB-TELA DEDICADA: DETALHES DA DISCIPLINA ==================== */
  if (selectedSubject) {
    return (
      <div>
        <div className="back-nav-row">
          <BackButton label="Voltar para Disciplinas" onClick={() => setSelectedSubjectId(null)} />
        </div>

        <div className="module-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="module-title sensitive-text">{selectedSubject.name}</h1>
              {selectedSubject.semester && (
                <span className="badge badge-accent">{selectedSubject.semester}</span>
              )}
            </div>
            <p className="module-subtitle sensitive-text">
              {[
                selectedSubject.professor ? `Prof. ${selectedSubject.professor}` : '',
                selectedSubject.classGroup,
                selectedSubject.schedule,
              ]
                .filter(Boolean)
                .join(' · ') || 'Detalhes e atividades exclusivas desta disciplina'}
            </p>
          </div>

          <div className="module-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => openEditSubject(selectedSubject)}
            >
              <Edit3 size={15} />
              <span>Editar Disciplina</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openNewActivity(undefined, selectedSubject.id)}
            >
              <Plus size={16} />
              <span>Nova Atividade</span>
            </button>
          </div>
        </div>

        {selectedSubject.notes && (
          <div className="card" style={{ padding: 16, marginBottom: 18 }}>
            <p className="section-label" style={{ marginBottom: 6 }}>
              Observações da Disciplina
            </p>
            <p className="sensitive-text" style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
              {selectedSubject.notes}
            </p>
          </div>
        )}

        <p className="section-label">
          Atividades, Provas e Trabalhos ({subjectActivities.length})
        </p>

        {subjectActivities.length === 0 ? (
          <EmptyState
            icon={<GraduationCap size={20} />}
            title="Nenhuma atividade nesta disciplina"
            description="Adicione provas, entregas, seminários ou leituras vinculados diretamente a esta matéria."
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => openNewActivity(undefined, selectedSubject.id)}
              >
                <Plus size={15} />
                <span>Nova Atividade em {selectedSubject.name}</span>
              </button>
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {subjectActivities.map((act) => renderActivityCard(act, false))}
          </div>
        )}

        {renderModals()}
      </div>
    );
  }

  return (
    <div>
      <div className="module-header">
        <div>
          <h1 className="module-title">Faculdade</h1>
          <p className="module-subtitle">Visão geral, disciplinas e calendário acadêmico oficial em PDF</p>
        </div>

        <div className="module-actions">
          <a
            href={portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary"
          >
            <span>Portal AVA CEAP</span>
            <ExternalLink size={15} />
          </a>

          {tab === 'subjects' ? (
            <button type="button" className="btn btn-primary" onClick={openNewSubject}>
              <Plus size={16} />
              <span>Nova Disciplina</span>
            </button>
          ) : tab === 'overview' ? (
            <button type="button" className="btn btn-primary" onClick={() => openNewActivity()}>
              <Plus size={16} />
              <span>Nova Atividade</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Exclusivamente 3 Abas Limpas e Diretas */}
      <div style={{ marginBottom: 22 }}>
        <div className="tabs-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'overview'}
            className={`tab-btn ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => setTab('overview')}
          >
            Visão Geral
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'subjects'}
            className={`tab-btn ${tab === 'subjects' ? 'active' : ''}`}
            onClick={() => setTab('subjects')}
          >
            Disciplinas ({data.academicSubjects.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pdf'}
            className={`tab-btn ${tab === 'pdf' ? 'active' : ''}`}
            onClick={() => setTab('pdf')}
          >
            <FileText size={14} />
            <span>PDF do Calendário Acadêmico</span>
          </button>
        </div>
      </div>

      {/* ABA 1: VISÃO GERAL */}
      {tab === 'overview' && (
        <div>
          <div className="card" style={{ padding: 18, marginBottom: 22 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="editorial-summary-eyebrow">Próxima avaliação ou entrega</div>
                {nextUpcomingHighlight ? (
                  <>
                    <div
                      className="sensitive-text"
                      style={{ fontSize: '1.05rem', fontWeight: 600, marginTop: 4 }}
                    >
                      {nextUpcomingHighlight.title}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                      {nextUpcomingHighlight.type} ·{' '}
                      {formatShortDatePtBr(nextUpcomingHighlight.dueDate || nextUpcomingHighlight.date)}
                      {nextUpcomingHighlight.time ? ` às ${nextUpcomingHighlight.time}` : ''}
                      {nextUpcomingHighlight.subjectId && subjectMap.get(nextUpcomingHighlight.subjectId)
                        ? ` · ${subjectMap.get(nextUpcomingHighlight.subjectId)?.name}`
                        : ''}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.95rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                    Nenhuma avaliação ou entrega pendente no momento.
                  </div>
                )}
              </div>

              <span className="badge badge-accent">
                {pendingActivities.length}{' '}
                {pendingActivities.length === 1 ? 'pendente' : 'pendentes'}
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 12,
              gap: 10,
            }}
          >
            <p className="section-label" style={{ margin: 0 }}>
              Próximas Atividades
            </p>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ minHeight: 32, fontSize: '0.78rem', padding: '0 10px' }}
              onClick={() => setShowCompleted((s) => !s)}
            >
              {showCompleted ? 'Ocultar concluídas' : 'Mostrar concluídas'}
            </button>
          </div>

          {visibleOverviewActivities.length === 0 ? (
            <EmptyState
              icon={<GraduationCap size={20} />}
              title="Nenhuma atividade acadêmica pendente"
              description="Cadastre provas, entregas, seminários ou leituras para acompanhar tudo em ordem cronológica."
              action={
                <button type="button" className="btn btn-secondary" onClick={() => openNewActivity()}>
                  <Plus size={15} />
                  <span>Nova Atividade</span>
                </button>
              }
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {visibleOverviewActivities.map((act) => renderActivityCard(act, true))}
            </div>
          )}
        </div>
      )}

      {/* ABA 2: DISCIPLINAS (DRILL-DOWN) */}
      {tab === 'subjects' && (
        <div>
          {data.academicSubjects.length === 0 ? (
            <EmptyState
              icon={<BookOpen size={20} />}
              title="Nenhuma disciplina cadastrada"
              description="Cadastre suas disciplinas do semestre e clique em qualquer uma para abrir o que há para fazer especificamente nela."
              action={
                <button type="button" className="btn btn-primary" onClick={openNewSubject}>
                  <Plus size={15} />
                  <span>Cadastrar Disciplina</span>
                </button>
              }
            />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: 12,
              }}
            >
              {data.academicSubjects.map((subj) => {
                const subjItems = data.academicActivities.filter((a) => a.subjectId === subj.id);
                const pendingCount = subjItems.filter((a) => !isCompletedStatus(a.status)).length;
                return (
                  <button
                    key={subj.id}
                    type="button"
                    className="card-interactive"
                    style={{
                      padding: 18,
                      textAlign: 'left',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                    onClick={() => setSelectedSubjectId(subj.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                      <strong className="sensitive-text" style={{ fontSize: '0.98rem' }}>
                        {subj.name}
                      </strong>
                      {subj.semester && <span className="badge badge-accent">{subj.semester}</span>}
                    </div>
                    {subj.professor && (
                      <div className="sensitive-text" style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        Prof. {subj.professor}
                      </div>
                    )}
                    {(subj.classGroup || subj.schedule) && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                        {[subj.classGroup, subj.schedule].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    <div
                      style={{
                        marginTop: 6,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        fontSize: '0.78rem',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <span>
                        {pendingCount} {pendingCount === 1 ? 'pendente' : 'pendentes'} · {subjItems.length}{' '}
                        total
                      </span>
                      <ChevronRight size={16} color="var(--text-muted)" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ABA 3: PDF DO CALENDÁRIO ACADÊMICO OFICIAL (EMBUTIDO VIA INDEXEDDB) */}
      {tab === 'pdf' && (
        <div>
          <input
            ref={pdfInputRef}
            id="meridian-pdf-import"
            type="file"
            accept="application/pdf,.pdf"
            style={{ display: 'none' }}
            onChange={(e) => void handlePdfUpload(e.target.files?.[0] || null)}
          />

          {data.officialCalendarPdf && pdfBlobUrl ? (
            <div className="card" style={{ padding: 18 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  marginBottom: 14,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FileText size={16} />
                    <strong style={{ fontSize: '0.94rem' }}>{data.officialCalendarPdf.filename}</strong>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    Sincronizado na nuvem criptografada ({formatBytes(data.officialCalendarPdf.sizeBytes)}) ·
                    PC ↔ Celular
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a
                    href={pdfBlobUrl}
                    download={data.officialCalendarPdf.filename}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-secondary"
                  >
                    <span>Baixar / Abrir PDF</span>
                    <ExternalLink size={14} />
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => pdfInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span>Substituir PDF</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => setConfirmRemovePdf(true)}
                  >
                    <Trash2 size={14} />
                    <span>Remover</span>
                  </button>
                </div>
              </div>

              <PdfCanvasViewer
                data={data.officialCalendarPdf.data}
                filename={data.officialCalendarPdf.filename}
              />
            </div>
          ) : (
            <EmptyState
              icon={<FileText size={22} />}
              title="Nenhum PDF do Calendário Acadêmico importado"
              description="Importe o calendário oficial da faculdade em .pdf (até 8 MB). Ele é criptografado e sincronizado na sua nuvem privada para abrir tanto no computador quanto no celular."
              action={
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => pdfInputRef.current?.click()}
                >
                  <Upload size={15} />
                  <span>Importar PDF do Calendário</span>
                </button>
              }
            />
          )}
        </div>
      )}

      {renderModals()}
    </div>
  );
}
