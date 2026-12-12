import * as repo from '../../database/repositories';
import { exportStandardJsonBackup } from '../../database/backupService';
import { formatLocalDate } from '../../utils/dates';
import { listPtBrVoices, saveVoiceName } from '../meridianVoice';
import type { Outcome, VoiceEngineResult } from './engineTypes';
import { parseWhen } from './dateTimeParser';
import { normalizePtBr, fold } from './textNormalizer';
import { speech } from './responseGenerator';
import { recordCommands, recordModule } from './recordCommands';
import { financeCommands } from './financeCommands';
import { tripCommands } from './tripCommands';
import { ask, confirm, context, dateRange, fail, ordinal, present, type Reference } from './naturalShared';

let busy = false;
let lastWrite = '';
let lastWriteAt = 0;
let proposalInput = '';
let executedInput = '';
let undo: (() => Promise<void>) | undefined;
let queuedCommands:string[]=[];
export function resetNaturalContext() {
  queuedCommands=[];
  context.pending = undefined; context.resume = undefined; context.revise = undefined; context.draft = undefined;
  context.selected = undefined; context.results = []; context.cursor = 0; context.module = undefined;
  context.listId = undefined; context.person = undefined; context.month = ''; context.expires = 0;
}
function result(raw: string, outcome: Outcome): VoiceEngineResult {
  if (outcome.undo) undo = outcome.undo;
  if(context.pending)proposalInput=normalizePtBr(raw);
  return { ...outcome, speechText: speech(outcome.reply), understoodText: raw, intent:'UNKNOWN', entities:parseWhen(raw,new Date()), confidence:outcome.isError?0:1, expectFollowUp:!!(context.resume || context.pending), needsConfirmation:!!context.pending };
}
export async function processNaturalCommand(raw: string, advancing=false): Promise<VoiceEngineResult | null> {
  if(busy)return result(raw,fail('Aguarde a conclusão do pedido anterior.'));
  busy=true;
  try {
    const now=new Date();
    const parts=raw.split(/\s+e depois\s+(?=(?:cadastre|crie|registre|adicione|marque|mude|exclua|abra|liste|mostre)\b)|;\s*depois\s+(?=(?:cadastre|crie|registre|adicione|marque|mude|exclua|abra|liste|mostre)\b)/i);
    const n=normalizePtBr(parts[0].trim());
    if(!n||n.length>2000)return result(raw,fail('O comando deve ter entre 1 e 2000 caracteres.'));
    if(Date.now()>context.expires)resetNaturalContext();
    if(!advancing&&!/^(?:sim|confirmo|sim confirmo|confirmar|pode confirmar|pode executar|pode salvar|salve)$/.test(n))queuedCommands=[];
    if(parts.length>1){if(parts.length>10)return result(raw,fail('Divida o pedido em até dez operações.'));queuedCommands.push(...parts.slice(1));raw=parts[0];}
    context.expires=Date.now()+300000;
    if(!context.month)context.month=context.displayedMonth||formatLocalDate(now).slice(0,7);
    if(/^(?:cancelar|cancela|esquece|esqueca|nao|deixa pra la)$/.test(n)) { queuedCommands=[];context.pending=undefined;context.resume=undefined;context.revise=undefined;return result(raw,{reply:'Pedido cancelado.'}); }
    if(n===executedInput&&Date.now()-lastWriteAt<5000)return result(raw,{reply:'Esse pedido já foi salvo. Aguarde antes de repetir ou formule um novo pedido.'});
    if(/^(?:sim|confirmo|sim confirmo|confirmar|pode confirmar|pode executar|pode salvar|salve)$/.test(n)&&context.pending){
      const pending=context.pending;context.pending=undefined;
      const outcome=await pending.execute();lastWrite=pending.summary;lastWriteAt=Date.now();executedInput=proposalInput;
      if(outcome.undo)undo=outcome.undo;
      if(queuedCommands.length){const next=queuedCommands.shift()!;busy=false;const following=await processNaturalCommand(next,true);if(following)return {...following,reply:outcome.reply+' Próximo pedido: '+following.reply,speechText:speech(outcome.reply+' Próximo pedido: '+following.reply),actionSummary:outcome.actionSummary,undo:outcome.undo};}
      return result(raw,outcome);
    }
    if(/^(?:desfazer|desfaz|desfaca|volta atras)(?: a ultima acao)?$/.test(n)&&undo){const action=undo;return result(raw,confirm('Desfazer a última alteração realizada pelo assistente',async()=>{await action();undo=undefined;return {reply:'Alteração desfeita.',actionSummary:'Desfazer'};}));}
    if(/^(?:o resto|os restantes|restantes|continue|continuar|leia o resto|leia os restantes|mais resultados)$/.test(n)&&context.results.length)return result(raw,present(context.results,'Resultados restantes',true));
    const position=ordinal(n);
    if(!context.resume&&position&&context.results[position-1]){context.selected=context.results[position-1];context.module=context.selected.module;return result(raw,{reply:'Selecionado: '+context.selected.detail});}
    if(context.resume){const follow=context.resume;context.resume=undefined;if(!/^(?:cadastre|crie|registre|abra|abrir|mostre|liste|qual |quanto |que horas)/.test(n))return result(raw,await follow(raw));}
    if(/^(?:que horas|qual (?:e )?a hora|hora certa|que dia|qual (?:e )?a data|dia da semana)/.test(n))return null;
    if(context.pending && /^(?:nao[, ]|corrija|corrigir|quis dizer|sao |essa |esse |estou na|mude |muda |altere |comecando|prioridade|responsavel|categoria|valor|horario|local|endereco|prazo|descricao|observacao|titulo|nome|status|semestre|turma|professor|o semestre|a turma|o professor|no |na )/.test(n)) {
      // A change request replaces the concrete proposal; it is never treated as approval.
      context.pending=undefined;
      if(context.revise)return result(raw,await context.revise(raw.replace(/^não,? quis dizer /i,'')));
    } else if(context.pending)context.pending=undefined;
    if(/^(?:ajuda|comandos|o que voce sabe fazer|o que posso perguntar|quais comandos|como te usar)$/.test(n))return result(raw,{reply:'Consulte ou cadastre despesas, saldo e recebíveis, disciplinas e atividades, compromissos, listas e lembretes, incluindo repetição; consulte e altere blocos do roteiro. Diga os campos: nome, valor, categoria, responsável, data, horário, descrição ou observação. Após uma lista, selecione pelo número; diga “os restantes”, “cancelar” ou “desfazer”. Escritas são apresentadas para confirmação. Também posso abrir módulos, ajustar tema e voz e abrir a importação ou exportar backup.'});
    if(/^(?:anote|anota)\b/.test(n)&&!recordModule(raw)&&!context.module&&!/notas.*viagem/.test(n))return result(raw,ask('Deseja criar lembrete, compromisso ou atividade acadêmica?',async answer=>{const kind=/lembrete/.test(fold(answer))?'reminder':/compromisso|evento/.test(fold(answer))?'event':/atividade|faculdade/.test(fold(answer))?'academic':undefined;if(!kind)return fail('Escolha lembrete, compromisso ou atividade acadêmica.');const temporal=parseWhen(raw,now);const command='crie '+(kind==='reminder'?'lembrete':kind==='event'?'compromisso':'atividade')+', data '+(temporal.date||'');return (await recordCommands(command,now,kind))!;}));
    if(/\b(?:pin|senha|chave api|credencial|token)\b/.test(n))return result(raw,{reply:'Use o fluxo de segurança nas configurações. Não diga senhas ou credenciais por voz.',route:'/configuracoes'});
    if(/tema (?:escuro|claro|do sistema)|modo (?:escuro|claro)/.test(n))return result(raw,{reply:'Tema atualizado.',uiAction:{type:'theme',value:/escuro/.test(n)?'dark':/claro/.test(n)?'light':'system'}});
    if(/^(?:silencie|silenciar|sem voz|mudo|ative a fala|ativar fala|volte a falar|ative a voz)$/.test(n))return result(raw,{reply:'Preferência de fala atualizada.',uiAction:{type:'mute',value:/ative|ativar|volte/.test(n)?'false':'true'}});
    if(/escolher voz|troque a voz|mude a voz|vozes disponiveis/.test(n)){
      const voices:{name:string;voiceURI:string}[]=listPtBrVoices();if(localStorage.getItem('meridian_piper_ready_v1')==='1')voices.push({name:'Faber',voiceURI:'piper:pt_BR-faber-medium'});const requested=voices.filter(v=>fold(raw).includes(fold(v.name)));
      if(requested.length===1){saveVoiceName(requested[0].voiceURI);return result(raw,{reply:'Voz selecionada: '+requested[0].name,uiAction:{type:'voice',value:requested[0].voiceURI}});}
      return result(raw,ask('Qual voz? '+voices.map((v,i)=>`${i+1}. ${v.name}`).join('; '),async answer=>{const index=ordinal(answer);const voice=index?voices[index-1]:voices.find(v=>fold(v.name)===fold(answer));if(!voice)return fail('Voz local não identificada. Use as configurações para baixar outra voz.');saveVoiceName(voice.voiceURI);return {reply:'Voz selecionada: '+voice.name,uiAction:{type:'voice',value:voice.voiceURI}};}));
    }
    if(/exportar|exporte|faca backup|salve backup/.test(n))return result(raw,confirm('Exportar backup JSON dos dados existentes',async()=>{await exportStandardJsonBackup();return {reply:'Download do backup iniciado.'};}));
    if(/importar|importe|abrir.*pdf|abra.*pdf|importacao.*pdf/.test(n))return result(raw,{reply:'Abrindo a área de importação. Escolha o arquivo e revise antes de aplicar.',route:/pdf/.test(n)?'/faculdade?assistant=pdf':'/configuracoes?assistant=import'});
    if(/\bpdf\b/.test(n)){
      const pdf=(await repo.loadAllData({readOnly:true})).officialCalendarPdf;
      if(!pdf)return result(raw,{reply:'Não há PDF acadêmico importado. Abra Faculdade para importar um PDF com camada de texto; OCR não está disponível.'});
      const words=fold(raw).split(/\W+/).filter(w=>w.length>3&&!['consultar','consulte','calendario','academico','sobre','quero','diga'].includes(w));
      const passages=await (await import('./pdfTextExtractor')).findPdfPassages(pdf,words);
      if(passages.length)return result(raw,{reply:pdf.filename+': '+passages.map(p=>'página '+p.page+': '+p.text).join('. ')+'. Nenhum evento foi salvo.'});
      if(!pdf.extractedText?.trim())return result(raw,{reply:'Não há texto utilizável no PDF. OCR não está disponível; nenhum evento foi criado.'});
      const lines=pdf.extractedText.split(/\n+/).filter(line=>!words.length||words.some(w=>fold(line).includes(w))).slice(0,8);
      return result(raw,{reply:lines.length?`${pdf.filename}: ${lines.join('. ')}. Não foi possível determinar a página por esse texto extraído; nada foi salvo como evento.`:'Não encontrei esses termos no texto extraído do PDF.'});
    }
    if(/^(?:abra|abrir|acesse|abr[ae] o atalho)\b/.test(n)){
      const links=(await repo.loadAllData({readOnly:true})).appLinks.filter(link=>link.visible&&n.includes(fold(link.label)));
      if(links.length===1&&/^https:\/\//.test(links[0].url))return result(raw,{reply:'Abra o atalho '+links[0].label+'.',externalUrl:links[0].url});
    }
    const explicitRecord=recordModule(raw);
    const financial=/\b(?:despesas?|contas?|cartao|saldo|dinheiro|recebivel|recebiveis|a receber|me deve|me devendo|me pagou|parcelas?|vencimento|financas|financeiro|pix)\b/.test(n)||/^(?:entrou|entraram|saiu|sairam|comprei|gastei|recebi|saquei|depositei|some |somar )/.test(n)||(/^(?:cadastre|registre|adicione|crie|lance)/.test(n)&&/reais|fixa mensal|fixo mensal/.test(n));
    const travel=/\b(?:viagem|roteiro|passeio|bloco|museu|almoco)\b/.test(n)||/\b(?:primeiro|segundo|terceiro|quarto|quinto|sexto|setimo|oitavo|nono|decimo) dia\b/.test(n);
    let outcome:Outcome|null=null;
    if(explicitRecord&&!financial&&!travel)outcome=await recordCommands(raw,now);
    else if(financial)outcome=await financeCommands(raw,now);
    else if(travel)outcome=await tripCommands(raw,now);
    else if(context.module&&/^(?:e |so |os |as |quanto |qual |mude|muda|altere|edite|troque|passe|mova|essa|esse|ele |ela |sao |estou na|comecando|o semestre|a turma|o professor|prioridade|responsavel|categoria|valor|horario|local|endereco|prazo|descricao|observacao|titulo|nome|status|semestre|turma|professor|no |na |anote|acrescente|reserve|conclua|comecei|ja entreguei|cancele|exclua|apague)/.test(n)){
      if(context.module==='expense'||context.module==='receivable')outcome=await financeCommands(raw,now);
      else if(context.module==='trip')outcome=await tripCommands(raw,now);
      else outcome=await recordCommands(raw,now,context.module);
    }
    if(!outcome && /resumo|o que tenho|minha semana|meu dia|pendencias|tarefas|proxim[oa]|livre|disponibilidade|conflito/.test(n))outcome=await integratedQuery(raw,now);
    if(!outcome){queuedCommands=[];return null;}
    if(queuedCommands.length&&!context.pending&&!context.resume&&!outcome.isError){const next=queuedCommands.shift()!;busy=false;const following=await processNaturalCommand(next,true);if(following)return {...following,reply:outcome.reply+' '+following.reply,speechText:speech(outcome.reply+' '+following.reply)};}
    if(outcome.actionSummary){if(outcome.actionSummary===lastWrite&&Date.now()-lastWriteAt<3000)return result(raw,{reply:'Essa alteração já foi registrada.'});lastWrite=outcome.actionSummary;lastWriteAt=Date.now();}
    return result(raw,outcome);
  }catch(error){context.pending=undefined;return result(raw,fail(error instanceof Error?error.message:'Não foi possível concluir a operação.'));}
  finally{busy=false;}
}
async function integratedQuery(raw:string,now:Date):Promise<Outcome>{
  const n=normalizePtBr(raw);const s=await repo.loadAllData({readOnly:true});const e=parseWhen(raw,now);const requested=dateRange(raw,now);if(requested.start){e.date=requested.start;e.end=requested.end;}const today=formatLocalDate(now);
  const items:Reference[]=s.reminders.filter(r=>!r.completed).map(r=>({module:'reminder',id:r.id,label:r.title,detail:`Lembrete ${r.title}, ${r.date||'sem data'}, ${r.time||'sem horário'}`}));
  items.push(...s.calendarEvents.map(r=>({module:'event' as const,id:r.id,label:r.title,detail:`Compromisso ${r.title}, ${r.date}, ${r.allDay?'dia inteiro':r.startTime+(r.endTime?' até '+r.endTime:'; término não informado')}, local ${r.location||'não informado'}`})));
  items.push(...s.academicActivities.filter(r=>!['Concluído','Entregue','Cancelado'].includes(r.status)).map(r=>({module:'academic' as const,id:r.id,label:r.title,detail:`${r.type} ${r.title}, ${r.date}, ${r.time||'sem horário'}, prazo ${r.dueDate||'não informado'}, ${r.status}`})));
  const date=(r:Reference)=>r.module==='event'?s.calendarEvents.find(x=>x.id===r.id)!.date:r.module==='academic'?s.academicActivities.find(x=>x.id===r.id)!.dueDate||s.academicActivities.find(x=>x.id===r.id)!.date:s.reminders.find(x=>x.id===r.id)!.date;
  if(/livre|disponibilidade|conflito/.test(n)){
    const day=e.date||today;const events=s.calendarEvents.filter(c=>c.date===day);
    const start=e.time;const hours=[...normalizePtBr(raw).matchAll(/\b(?:das?|as?|ate) (\d{1,2})(?::(\d{2}))?/g)].map(m=>m[1].padStart(2,'0')+':'+(m[2]||'00'));
    const end=hours.length>1?hours[1]:'';
    const occupied=events.map(c=>({title:c.title,start:c.startTime,end:c.endTime,allDay:c.allDay}));
    occupied.push(...s.academicActivities.filter(a=>a.date===day&&!['Cancelado','Concluído','Entregue'].includes(a.status)).map(a=>({title:a.title,start:a.time,end:'',allDay:false})),...s.reminders.filter(r=>r.date===day&&!r.completed).map(r=>({title:r.title,start:r.time,end:'',allDay:false})));
    const overlapping=occupied.filter(c=>c.allDay||!start||!c.start||!c.end||!end||(c.start<end&&c.end>start));
    const unknown=occupied.some(c=>!c.allDay&&(!c.start||!c.end));
    const conflicts:string[]=[];
    for(let i=0;i<occupied.length;i++)for(let j=i+1;j<occupied.length;j++){const a=occupied[i],b=occupied[j];if(a.allDay||b.allDay||(a.start&&a.end&&b.start&&b.end&&a.start<b.end&&a.end>b.start))conflicts.push(a.title+' e '+b.title);}
    const response=present(items.filter(r=>r.module==='academic'?s.academicActivities.find(a=>a.id===r.id)?.date===day:date(r)===day),'Agenda de '+day);
    return {reply:response.reply+` ${overlapping.length?overlapping.length+' registros podem ocupar o período.':'Não há compromissos conhecidos no período.'}${conflicts.length?' Sobreposições: '+conflicts.join('; ')+'.':''}${unknown?' Há atividades sem início ou término; não posso garantir disponibilidade nem ausência de conflito.':''}${s.academicSubjects.some(a=>a.schedule)?' Os horários de disciplinas são anotações e não garantem ausência de aula.':''}`};
  }
  let selected=items.filter(r=>{if(!e.date)return true;if(r.module==='academic'){const a=s.academicActivities.find(a=>a.id===r.id)!;return [a.date,a.dueDate].some(d=>d&&d>=e.date&&d<=(e.end||e.date));}return date(r)>=e.date&&date(r)<=(e.end||e.date);});
  if(/amanha|hoje|semana/.test(n)&&!e.date)selected=selected.filter(r=>date(r)===today);
  if(/proxim/.test(n))selected=selected.filter(r=>date(r)>=today);
  if(/proximo compromisso/.test(n))selected=selected.filter(r=>r.module==='event');
  if(/proxima tarefa/.test(n))selected=selected.filter(r=>r.module!=='event');
  if(/atrasad|vencid/.test(n))selected=selected.filter(r=>!!date(r)&&date(r)<today);
  selected.sort((a,b)=>(date(a)||'9999').localeCompare(date(b)||'9999'));
  return present(/proxim/.test(n)?selected.slice(0,1):selected,'Registros '+(e.date?e.date+(e.end?' a '+e.end:''):'sem restrição de data'));
}
