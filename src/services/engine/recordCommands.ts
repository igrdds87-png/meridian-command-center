import * as repo from '../../database/repositories';
import type { AcademicActivity, AcademicSubject, CalendarEvent, Reminder, ReminderList, RecurrenceConfig } from '../../database/types';
import { computeNextRecurrenceDate, formatLocalDate, isValidDateStr, isValidTimeStr } from '../../utils/dates';
import type { Outcome } from './engineTypes';
import { fold, normalizeCommand as normalizePtBr } from './textNormalizer';
import { ask, confirm, context, dateValue, fail, field, present, resolve, title, type Module, type Reference } from './naturalShared';
import { nextWeekday, recurrenceFields, recurrenceSummary } from './recurrenceCommands';
import { parseWhen } from './dateTimeParser';

type Row = Record<string, unknown> & { id: string };
type Snapshot = Awaited<ReturnType<typeof repo.loadAllData>>;
const text = (r: Row, key: string) => String(r[key] ?? '');
const colors = { grafite: 'graphite', cinza: 'slate', verde: 'sage', amarelo: 'amber', rosa: 'rose', roxo: 'plum', graphite: 'graphite', slate: 'slate', sage: 'sage', amber: 'amber', rose: 'rose', plum: 'plum' } as const;
const activityTypes = ['Prova', 'Trabalho', 'Entrega', 'Seminário', 'Apresentação', 'Leitura', 'Atividade', 'Aula', 'Evento acadêmico', 'Outro'];
const statuses = ['Não iniciado', 'Em andamento', 'Concluído', 'Entregue', 'Cancelado'];
const categories = ['Pessoal', 'Audiência', 'Reunião', 'Consulta', 'Evento', 'Outro'];
const nouns: Record<string, string> = { subject: 'disciplina|materia', academic: 'atividade academica|atividade', event: 'compromisso|evento', reminder: 'lembrete', list: 'lista' };
const create = /^(?:cadastre|cadastra|cadastrar|registre|registrar|crie|cria|criar|adicione|adiciona|adicionar|inclua|anote|marque|marca|agende|coloque|me lembre|me lembra|lembre-me)\b/;
const change = /^(?:mude|muda|altere|edite|corrija|troque|passe|remarque|adie|transfira|renomeie|mova|acrescente|anote que|(?:(?:o|a) )?(?:semestre|turma|professor|prioridade|observacao|descricao|categoria|horario|prazo|endereco|local|titulo|nome|status|tipo|cor)\b|no escritorio|na |no |reserve)/;
const remove = /^(?:exclua|excluir|apague|remova|delete)/;
const finish = /^(?:conclua|concluir|terminei|finalize|complete|comecei|ja entreguei|entreguei|cancele|cancela|marque .*concluid|marque .*entregue|marque .*andamento|volte .*iniciado)/;

function rows(s: Snapshot, kind: Module): Row[] {
  const all = kind === 'subject' ? s.academicSubjects : kind === 'academic' ? s.academicActivities : kind === 'event' ? s.calendarEvents : kind === 'list' ? s.reminderLists : s.reminders;
  return all.filter(r => !('deletedAt' in r) || !r.deletedAt) as unknown as Row[];
}
function reference(r: Row, kind: Module, s: Snapshot): Reference {
  const label = text(r, 'title') || text(r, 'name');
  const fields = kind === 'subject' ? ['professor','semester','classGroup','schedule','notes'] : kind === 'list' ? ['color'] : kind === 'event' ? ['date','startTime','endTime','location','category','description','notes'] : kind === 'academic' ? ['type','date','time','dueDate','status','priority','description','notes'] : ['date','time','priority','description'];
  const detail = label + ', ' + fields.filter(key => text(r,key)).map(key => `${({ dueDate: 'prazo de entrega', date: 'data', time: 'horário', startTime: 'início', endTime: 'fim', professor: 'professor', semester: 'semestre', classGroup: 'turma', schedule: 'horário anotado', notes: 'observações', description: 'descrição', color: 'cor' } as Record<string,string>)[key] || key}: ${text(r,key)}`).join(', ');
  return { module: kind, id: r.id, label, detail: detail + (kind === 'reminder' ? ', ' + (r.completed ? 'concluído' : 'pendente') + ', lista ' + (s.reminderLists.find(l => l.id === r.listId)?.name || 'Sem lista') + recurrenceSummary(r.recurrenceConfig as RecurrenceConfig) : '') };
}
async function save(kind: Module, row: Row): Promise<void> {
  if (kind === 'subject') await repo.saveAcademicSubject(row as unknown as AcademicSubject);
  else if (kind === 'academic') await repo.saveAcademicActivity(row as unknown as AcademicActivity);
  else if (kind === 'event') await repo.saveCalendarEvent(row as unknown as CalendarEvent);
  else if (kind === 'list') await repo.saveReminderList(text(row,'name'), row.color as ReminderList['color'], row.id);
  else await repo.saveReminder(row as unknown as Reminder);
}
async function erase(kind: Module, row: Row): Promise<void> {
  if (kind === 'subject') await repo.deleteAcademicSubject(row.id, 'keep_activities');
  else if (kind === 'academic') await repo.deleteAcademicActivity(row.id);
  else if (kind === 'event') await repo.deleteCalendarEvent(row.id);
  else if (kind === 'list') await repo.deleteReminderList(row.id);
  else await repo.deleteReminder(row.id);
}
function detect(raw: string): Module | undefined {
  const n = fold(raw);
  if(context.module==='subject'&&/^(?:anote que a aula|a aula e|as aulas sao|horario da disciplina)/.test(n))return 'subject';
  if (/\b(?:disciplinas?|materias?|professor|semestre|turma)\b/.test(n)) return 'subject';
  if (/\b(?:atividades?(?: academicas?)?|provas?|trabalhos?|entregas?|seminarios?|apresentac(?:ao|oes)|leituras?|aulas?|eventos? academicos?)\b/.test(n) || /^ja entreguei|^comecei|em andamento/.test(n)) return 'academic';
  if (/\blista\b/.test(n) && !/\blembrete\b|coloque|coloca|comprar|prioridade|mova|mover|acrescente/.test(n)) return 'list';
  if (/\b(?:lembretes?|lembre|lembra|lembre-me)\b|coloque .*nela|coloque .*lista/.test(n)) return 'reminder';
  if (/\b(?:compromissos?|eventos?|reuniao|reunioes|consultas?|audiencias?|agenda)\b/.test(n) && !/academico/.test(n)) return 'event';
  return undefined;
}
function namedField(raw: string, kind: Module): string {
  const explicit = field(raw, kind === 'subject' || kind === 'list' ? 'nome' : 'titulo|nome');
  if (explicit) return explicit;
  return title(raw, nouns[kind] || '');
}
function missing(row: Row, kind: Module): [string,string] | undefined {
  if (!(text(row,'title') || text(row,'name'))) return [kind === 'subject' || kind === 'list' ? 'nome' : 'titulo', 'Qual é o nome ou título?'];
  if (kind === 'event' || kind === 'academic') {
    if (!isValidDateStr(row.date)) return ['data', 'Em qual data?'];
    if (kind === 'event' && !row.allDay && !row.startTime) return ['horario', 'Qual horário inicial? Ou diga dia inteiro.'];
  }
  return undefined;
}
function defaults(kind: Module): Row {
  const base = { id: kind + '_' + crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() };
  if (kind === 'subject') return { ...base, name:'', professor:'', semester:'', classGroup:'', schedule:'', notes:'' };
  if (kind === 'academic') return { ...base, title:'', subjectId:'', type:'Atividade', description:'', date:'', time:'', dueDate:'', priority:'Normal', status:'Não iniciado', notes:'' };
  if (kind === 'event') return { ...base, title:'', description:'', date:'', startTime:'', endTime:'', allDay:false, location:'', category:'Pessoal', notes:'' };
  if (kind === 'list') return { ...base, name:'', color:'graphite', isDefault:false };
  return { ...base, title:'', description:'', date:'', time:'', priority:'Normal', listId:context.listId || '', recurrence:'Nenhuma', completed:false, completedAt:null };
}
function patchRow(row: Row, kind: Module, raw: string, now: Date): Row {
  const r = { ...row }; const n = normalizePtBr(raw);
  const name = field(raw, 'titulo|nome'); if (name) r[kind === 'list' || kind === 'subject' ? 'name' : 'title'] = name;
  const description = field(raw, '(?:acrescente na )?descricao'); if (description !== undefined) r.description = /acrescente/.test(n) ? [r.description, description].filter(Boolean).join('\n') : description;
  const notes = field(raw, 'observacao|observacoes|anotacao|nota'); if (notes !== undefined) r.notes = notes;
  const priority = n.match(/prioridade (alta|baixa|normal)/); if (priority) r.priority = priority[1] === 'alta' ? 'Alta' : priority[1] === 'baixa' ? 'Baixa' : 'Normal';
  if (kind === 'subject') {
    const professor = field(raw, 'professor(?:a)?'); if (professor) r.professor = professor;
    const semester = n.match(/(?:semestre(?: e)?\s*)?(20\d{2}[./][12])\b/); if (semester) r.semester = semester[1].replace('/','.');
    const group = field(raw, 'turma'); if (group) r.classGroup = group;
    const schedule = field(raw, 'horario|a aula e|aulas? (?:sao|e)|anote que a aula e'); if (schedule) r.schedule = schedule;
    return r;
  }
  if (kind === 'list') { for (const [name,color] of Object.entries(colors)) if (new RegExp('\\b' + name + '\\b').test(n)) r.color = color; return r; }
  const due = field(raw, 'prazo final|prazo|entrega(?: (?:no|para))?(?= dia| amanha| hoje| :|:)|entrega dia');
  const withoutDue = raw.replace(/[,;]?\s*(?:prazo final|prazo|entrega)\s+(?:dia\s+)?[^,;]+/i, '');
  const dateField=field(raw,'data|inicio|a partir de');
  const e = parseWhen(withoutDue, now);
  if (e.date && !e.invalid) r.date = e.date;
  if(dateField){const date=dateValue(dateField,now);if(date)r.date=date;}
  const explicitDate=withoutDue.match(/\b20\d{2}-\d{2}-\d{2}\b/);if(explicitDate)r.date=explicitDate[0];
  if (due) { const value = dateValue(due.startsWith('dia') ? due : 'dia ' + due, now) || dateValue(due,now); if (value) r.dueDate = value; }
  if (kind === 'academic') {
    const type = activityTypes.find(t => new RegExp('\\b' + fold(t) + '\\b').test(n)); if (type) r.type = type;
    const status = statuses.find(t => n.includes(fold(t))); if (status) r.status = status;
    if (/comecei|inicie|iniciado agora/.test(n)) r.status = 'Em andamento';
    if (/entreguei|ja entregue/.test(n)) r.status = 'Entregue';
    if (/cancele|cancelar/.test(n)) r.status = 'Cancelado';
    if (/conclua|conclui|terminei|finalize/.test(n)) r.status = 'Concluído';
  }
  if (kind === 'event') {
    const location = field(raw, 'local|endereco|no escritorio|na clinica');
    if (location !== undefined) r.location = location;
    else if (/no escritorio/.test(n)) r.location = 'Escritório';
    const category = categories.find(t => new RegExp('\\b' + fold(t) + '\\b').test(n)); if (category) r.category = category;
    const range = n.match(/(?:das?|de) (\d{1,2}(?::\d{2}|h\d{0,2})?) (?:as?|ate) (\d{1,2}(?::\d{2}|h\d{0,2})?)/);
    const clock = (v: string) => v.includes(':') ? v.split(':').map(x=>x.padStart(2,'0')).join(':') : v.replace(/h/,':').replace(/:$/,':00').padStart(2,'0') + (!v.includes('h') ? ':00' : '');
    if (range) { r.startTime = clock(range[1]); r.endTime = clock(range[2]); }
    else if (e.time) r.startTime = e.time;
    const end = field(raw, 'fim|termina as|ate as'); if (end) r.endTime = parseWhen('às ' + end,now).time;
    if (/dia inteiro|dia todo/.test(n)) { r.allDay = true; r.startTime = ''; r.endTime = ''; }
    else if (r.startTime) r.allDay = false;
  } else if (e.time) r.time = e.time;
  if (kind === 'reminder') {
    const recurrence = recurrenceFields(raw, now, text(r,'date')); if (recurrence) Object.assign(r, recurrence);
    if (/sem horario/.test(n)) r.time = '';
    if (/sem data/.test(n)) r.date = '';
    if (/sem lista/.test(n)) r.listId = '';
    if((r.recurrenceConfig as RecurrenceConfig)?.frequency!=='none' && r.recurrence!=='Nenhuma' && !r.date)r.date=formatLocalDate(now);
    if(/marque .*pendente|reabra/.test(n)){r.completed=false;r.completedAt=null;}
  }
  return r;
}
export async function recordCommands(raw: string, now: Date, forced?: Module, existingDraft?: Row): Promise<Outcome | null> {
  const n = normalizePtBr(raw); let kind = forced || detect(raw);
  if (!kind && (change.test(n) || finish.test(n) || remove.test(n) || /^qual .*professor|^o semestre|^a segunda|^esse|^essa|prioridade/.test(n))) kind = context.module;
  if (!kind || !['subject','academic','event','reminder','list'].includes(kind)) return null;
  const module = kind; const s = await repo.loadAllData({ readOnly: true });
  context.module = module;
  const editing = change.test(n) || finish.test(n) || remove.test(n);
  const creating = !!existingDraft || (create.test(n) && !editing);
  if (/^anota amanha$|^anote amanha$/.test(n)) return ask('É um lembrete, compromisso ou atividade acadêmica?', answer => recordCommands(raw + ', ' + answer, now).then(r=>r!));
  const proceed = async (selected?: Reference): Promise<Outcome> => {
    const old = selected || existingDraft ? rows(s,module).find(r => r.id === (selected?.id || existingDraft?.id)) : undefined;
    if (selected && !old) return fail('O item selecionado não está mais disponível.');
    if (selected) { context.selected = selected; if (module === 'list') context.listId = selected.id; }
    if (remove.test(n)) {
      if (old?.isDefault) return fail('A lista padrão deve ser mantida.');
      if (module === 'reminder' && (old?.seriesId || (old?.recurrenceConfig as RecurrenceConfig)?.frequency !== 'none' && old?.recurrence !== 'Nenhuma') && !/so ess|apenas ess|ocorrencia|futur|serie inteira|toda a serie/.test(n))
        return ask('Excluir só esta ocorrência, as futuras ou toda a série?', answer => recordCommands(raw + ', ' + answer, now, module).then(r=>r!));
      const series = module === 'reminder' && /futur|serie inteira|toda a serie/.test(n) ? rows(s,module).filter(r => (r.seriesId || r.id) === (old!.seriesId || old!.id) && (!/futur/.test(n) || text(r,'date') >= text(old!,'date'))) : [old!];
      const children = module === 'list' ? s.reminders.filter(r => r.listId === old!.id) : [];
      return confirm(`Excluir ${selected!.label}${children.length ? ' e ' + children.length + ' lembretes contidos' : ''}${series.length > 1 ? ', ' + series.length + ' ocorrências' : ''}`, async () => {
        for (const row of series) await guard(module,row);
        const skipped: string[] = [];
        if (module==='reminder' && /so ess|apenas ess|ocorrencia/.test(n) && old!.recurrence!=='Nenhuma') {
          const r=old as unknown as Reminder;const cfg=r.recurrenceConfig;
          const date=computeNextRecurrenceDate(r.date,r.recurrence,cfg);
          if(date && (!cfg?.endDate || date<=cfg.endDate)){
            const next={...r,id:'reminder_'+crypto.randomUUID(),date,completed:false,completedAt:null,seriesId:r.seriesId||r.id,occurrenceKey:(r.seriesId||r.id)+':'+date+':'+r.time};
            await repo.saveReminder(next);skipped.push(next.id);
          }
        }
        for (const row of series) await erase(module,row);
        return { reply: 'Exclusão salva.', actionSummary: 'Excluir ' + selected!.label, undo: async () => { for (const id of skipped)await repo.deleteReminder(id);for (const row of series) await save(module,{ ...row, deletedAt:null }); for (const child of children) await repo.saveReminder({ ...child, deletedAt:null }); } };
      });
    }
    const base = existingDraft || old || defaults(module); let row = patchRow(base,module,raw,now);
    if(old && /(?:mude|muda|troque|altere).*horario/.test(n) && !parseWhen(raw,now).time)
      return ask('Qual é o novo horário?',answer=>recordCommands(raw+', às '+answer,now,module).then(r=>r!));
    const requestedPriority=field(raw,'prioridade');if(requestedPriority&&!['alta','baixa','normal'].includes(fold(requestedPriority)))return fail('Prioridade deve ser Alta, Normal ou Baixa.');
    const requestedCategory=field(raw,'categoria');if(module==='event'&&requestedCategory&&!categories.some(c=>fold(c)===fold(requestedCategory)))return ask('Qual categoria: '+categories.join(', ')+'?',answer=>recordCommands(raw+', categoria '+answer,now,module,row).then(r=>r!));
    if (creating && !existingDraft) row[module === 'subject' || module === 'list' ? 'name' : 'title'] = namedField(raw,module).replace(/\s+nela$/i,'');
    if (module === 'subject' && creating && /^(?:direito|processo|teoria|pratica)\b/.test(fold(text(row,'name')))) row.name = title(raw,'disciplina|materia');
    if (/renomeie|renomear/.test(n)) { const value = raw.split(/ para | pra /i).slice(1).join(' para ').trim(); if (value) row[module === 'list' || module === 'subject' ? 'name':'title'] = value; }
    if (module === 'academic') {
      const matches = s.academicSubjects.filter(sub => fold(raw).includes(fold(sub.name)) || fold(sub.name).split(' ').some(w => w.length > 3 && new RegExp('\\b' + w + '\\b').test(fold(raw))));
      if (matches.length > 1) return resolve(matches.map(r=>reference(r as unknown as Row,'subject',s)),raw, async chosen => { row.subjectId = chosen.id; return recordCommands(raw.replace(new RegExp(matches.map(m=>m.name).join('|'),'gi'), ''),now,module,row).then(r=>r!); });
      if (matches.length === 1) row.subjectId = matches[0].id;
    }
    if (module === 'reminder') {
      const listName = field(raw, '(?:na|para a|pra) lista|mova (?:esse|essa|este|esta)? ?para');
      const listMatches = listName ? s.reminderLists.filter(l => fold(l.name) === fold(listName)) : [];
      if (listName && listMatches.length !== 1) return ask('Qual lista existente? ' + s.reminderLists.map(l=>l.name).join(', ') + ', ou Sem lista.', answer => {
        const selectedList = s.reminderLists.find(l=>fold(l.name)===fold(answer));
        if (!selectedList && !/sem lista/.test(fold(answer))) return Promise.resolve(fail('Lista não encontrada.'));
        row.listId = selectedList?.id || ''; return recordCommands('',now,module,row).then(r=>r!);
      });
      if (listMatches.length) row.listId = listMatches[0].id;
      if (/\bnela\b/.test(n) && context.listId) row.listId = context.listId;
      const destination = raw.match(/^(?:mova|passe) .+? para (.+)$/i)?.[1]; if (destination) { const list = s.reminderLists.filter(l=>fold(l.name)===fold(destination)); if (list.length !== 1 && fold(destination)!=='sem lista') return fail('Lista de destino não identificada.'); row.listId = list[0]?.id || ''; }
    }
    if (module === 'list' && creating) {
      const duplicate = s.reminderLists.find(l=>fold(l.name)===fold(text(row,'name')));
      if (duplicate) { context.listId = duplicate.id; context.selected = reference(duplicate as unknown as Row,module,s); return { reply:'Essa lista já existe. Vou usar ' + duplicate.name + '.' }; }
    }
    const missingField = missing(row,module);
    if (missingField) return ask(missingField[1], answer => {
      const value = missingField[0] === 'horario' ? /dia inteiro/.test(fold(answer)) ? 'dia inteiro' : 'às ' + answer : `${missingField[0]} ${answer}`;
      if (missingField[0] === 'data') row.date = dateValue(answer,now);
      return recordCommands(raw+', '+value,now,module,row).then(r=>r!);
    });
    if (row.date && !isValidDateStr(row.date)) return fail('Data inválida.');
    if (row.dueDate && !isValidDateStr(row.dueDate)) return fail('Prazo inválido.');
    for (const key of ['time','startTime','endTime']) if (row[key] && !isValidTimeStr(row[key])) return fail('Horário inválido. Use hora e minutos.');
    if (row.startTime && row.endTime && text(row,'endTime') <= text(row,'startTime')) return fail('O horário final deve ser posterior ao inicial no mesmo dia.');
    if (module === 'reminder' && /conclua|concluir|terminei|finalize|complete|marque .*concluid/.test(n)) {
      return confirm('Concluir ' + selected!.label + recurrenceSummary(row.recurrenceConfig as RecurrenceConfig), async () => {
        await guard(module,old!); const saved = await repo.toggleReminderCompleted(old as unknown as Reminder);
        return { reply:'Lembrete concluído' + (saved.spawned ? ', próxima ocorrência em ' + saved.spawned.date : '') + '.', actionSummary:'Concluir lembrete', undo: async () => { await guard(module,saved.updated as unknown as Row);if(saved.spawned)await guard(module,saved.spawned as unknown as Row);await repo.saveReminder(old as unknown as Reminder); if(saved.spawned) await repo.deleteReminder(saved.spawned.id); } };
      });
    }
    const cfg = row.recurrenceConfig as RecurrenceConfig | undefined;
    if (cfg?.endDate && cfg.startDate && cfg.endDate < cfg.startDate) return fail('O término da recorrência deve ser posterior ao início.');
    const batch: Row[] = [row];
    if(module==='reminder' && old && old.recurrence!=='Nenhuma' && !/so ess|apenas ess|ocorrencia|futur|serie inteira|toda a serie/.test(n))
      return ask('Alterar só esta ocorrência, as futuras ou toda a série?',answer=>recordCommands(raw+', '+answer,now,module).then(r=>r!));
    if(module==='reminder' && old && /futur|serie inteira|toda a serie/.test(n)) {
      const delta=Object.fromEntries(Object.entries(row).filter(([key,value])=>!['id','createdAt','updatedAt'].includes(key)&&JSON.stringify(value)!==JSON.stringify(old[key])));
      const related=rows(s,module).filter(r=>(r.seriesId||r.id)===(old.seriesId||old.id)&&(!/futur/.test(n)||text(r,'date')>=text(old,'date')));
      batch.splice(0,1,...related.map(r=>({...r,...delta})));
    }
    // Explicit separators preserve compound titles joined by “e”.
    if (module === 'reminder' && creating && /itens separados|varios lembretes|seguintes lembretes/.test(n)) {
      const items = raw.split(/[:;]/).slice(1).map(x=>x.trim()).filter(Boolean);
      if (!items.length) return ask('Separe cada título por ponto e vírgula para preservar títulos compostos.', answer => recordCommands('crie vários lembretes: ' + answer,now,module).then(r=>r!));
      batch.splice(0,1,...items.map((t,i)=>({ ...row,id:i ? 'reminder_' + crypto.randomUUID():row.id,title:t })));
    }
    if (module === 'reminder' && creating && /(?:segunda|terca|quarta|quinta|sexta|sabado|domingo).*(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)/.test(n)) {
      const parts = [...n.matchAll(/(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?(?: e)?\s+(?:as? )?(\d{1,2}(?::\d{2})?)(?=\s|,|;|$)/g)];
      if (parts.length > 1) {
        const seriesId = row.seriesId || 'series_' + crypto.randomUUID();
        batch.splice(0,1,...parts.map((part,i)=>{ const weekday = 'domingo segunda terca quarta quinta sexta sabado'.split(' ').indexOf(part[1]); return { ...row,id:i?'reminder_'+crypto.randomUUID():row.id,seriesId, time:part[2].includes(':')?part[2].padStart(5,'0'):part[2].padStart(2,'0')+':00',date:nextWeekday(text(row,'date') || formatLocalDate(now),weekday),recurrence:'Semanal', recurrenceConfig:{...cfg,frequency:'weekly',weekdays:[weekday]} }; }));
      }
    }
    const refs = batch.map(r=>reference(r,module,s));
    context.revise = answer => recordCommands(answer,now,module,row).then(r=>r!);
    return confirm(`${old ? 'Atualizar' : 'Cadastrar'} ${refs.map(r=>r.detail).join('; ')}`, async () => {
      if (old) await guard(module,old);
      for(const item of batch){const original=rows(s,module).find(r=>r.id===item.id);if(original&&original!==old)await guard(module,original);}
      const saved: Row[] = [];
      try { for (const item of batch) { await save(module,item); saved.push(item); } }
      catch (error) { for (const item of saved) { if(old && item.id===old.id) await save(module,old); else await erase(module,item); } throw error; }
      context.selected = refs[0]; if (module==='list') context.listId = row.id;
      const after=rows(await repo.loadAllData({readOnly:true}),module).filter(r=>batch.some(item=>item.id===r.id));
      return { reply:'Registro salvo.' + (module==='subject' && row.schedule ? ' O horário é uma anotação; não foram criados eventos de aula.' : ''), actionSummary:'Salvar ' + refs[0].label, undo:async()=>{ for(const saved of after)await guard(module,saved);for(const item of batch){const original=rows(s,module).find(r=>r.id===item.id);if(original)await save(module,original);else await erase(module,item);} } };
    });
  };
  if (creating) return proceed();
  if (editing) return resolve(rows(s,module).map(r=>reference(r,module,s)),/^(?:mova|passe) .* para /.test(n)?raw.split(/ para /i)[0]:raw,proceed);
  let collection = rows(s,module);
  const e = parseWhen(raw,now);
  if (e.date && !e.invalid) collection = collection.filter(r=>text(r,'date')>=e.date && text(r,'date')<=(e.end || e.date));
  if (module==='academic') {
    const status=statuses.find(t=>n.includes(fold(t))); if(status) collection=collection.filter(r=>r.status===status);
    const type=activityTypes.find(t=>new RegExp('\\b'+fold(t)+'s?\\b').test(n)); if(type) collection=collection.filter(r=>r.type===type);
    if (/primeir|proxim|vence/.test(n)) collection=collection.filter(r=>!['Entregue','Concluído','Cancelado'].includes(text(r,'status'))).sort((a,b)=>(text(a,'dueDate')||text(a,'date')).localeCompare(text(b,'dueDate')||text(b,'date')));
  }
  if(module==='reminder') {
    if(/pendente/.test(n)) collection=collection.filter(r=>!r.completed);
    if(/concluid/.test(n)) collection=collection.filter(r=>r.completed);
    const priority=n.match(/prioridade (alta|normal|baixa)/);if(priority) collection=collection.filter(r=>fold(text(r,'priority'))===priority[1]);
    const list=s.reminderLists.find(l=>n.includes(fold(l.name)));if(list&&!/todas as listas/.test(n))collection=collection.filter(r=>r.listId===list.id);
    if(/sem lista/.test(n))collection=collection.filter(r=>!r.listId);
  }
  const named=collection.filter(r=>n.includes(fold(text(r,'title')||text(r,'name'))));
  if(named.length)collection=named;
  if(/qual.*professor|onde|detalh|descricao|observacao/.test(n)) return resolve(collection.map(r=>reference(r,module,s)),raw,async selected=>{context.selected=selected;return {reply:selected.detail};});
  return present(collection.map(r=>reference(r,module,s)), module==='subject'?'Disciplinas':module==='list'?'Listas':'Registros');
}
async function guard(kind: Module, original: Row): Promise<void> {
  const latest = rows(await repo.loadAllData({ readOnly:true }),kind).find(r=>r.id===original.id);
  if(JSON.stringify(latest)!==JSON.stringify(original))throw new Error('O registro mudou. Consulte novamente antes de confirmar.');
}
export function recordModule(raw:string) { return detect(raw); }
