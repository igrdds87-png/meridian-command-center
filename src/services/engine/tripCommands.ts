import * as repo from '../../database/repositories';
import type { Trip, TripActivity, TripDay } from '../../database/types';
import type { Outcome } from './engineTypes';
import { fold, normalizeCommand as normalizePtBr } from './textNormalizer';
import { ask, confirm, context, dateValue, fail, field, money, ordinal, present, resolve, type Reference } from './naturalShared';

function references(trip: Trip): Reference[] {
  return trip.days.flatMap(day=>[...day.activities].sort((a,b)=>a.order-b.order).map(a=>({module:'trip' as const,id:a.id,parent:trip.id,day:day.id,label:a.title,detail:`Dia ${day.dayNumber}, ${day.date || 'sem data'}, ${a.timeRange || 'sem horário'}, ${a.title}, endereço ${a.address || 'não informado'}, custo ${a.estimatedCost || 'não informado'}, ${a.notes || ''}, ${a.completed?'concluído':'pendente'}`})));
}
function plan(original:Trip,next:Trip,summary:string):Outcome {
  return confirm(summary,async()=>{
    const current=(await repo.loadAllData({readOnly:true})).trips.find(t=>t.id===original.id);
    if(JSON.stringify(current)!==JSON.stringify(original))throw new Error('A viagem mudou. Consulte novamente.');
    await repo.saveTrip(next);const saved=(await repo.loadAllData({readOnly:true})).trips.find(t=>t.id===original.id);
    return {reply:'Roteiro salvo.',actionSummary:summary,undo:async()=>{const latest=(await repo.loadAllData({readOnly:true})).trips.find(t=>t.id===original.id);if(JSON.stringify(latest)!==JSON.stringify(saved))throw new Error('Roteiro mudou após esta ação.');await repo.saveTrip(original);}};
  });
}
export async function tripCommands(raw:string,now:Date):Promise<Outcome|null>{
  const n=normalizePtBr(raw);
  if(!/viagem|roteiro|passeio|bloco|museu|almoco|terceiro dia|segundo dia|primeiro dia/.test(n)&&context.module!=='trip')return null;
  const s=await repo.loadAllData({readOnly:true});
  if(!s.trips.length)return fail('Não há viagem cadastrada.');
  let trip=s.trips.find(t=>n.includes(fold(t.title)))||s.trips.find(t=>t.id===context.selected?.parent);
  if(!trip&&s.trips.length>1)return ask('Qual viagem? '+s.trips.map((t,i)=>`${i+1}. ${t.title}`).join('; '),answer=>{const index=ordinal(answer);const chosen=index?s.trips[index-1]:s.trips.find(t=>fold(t.title)===fold(answer));if(!chosen)return Promise.resolve(fail('Viagem não identificada.'));context.selected={module:'trip',id:chosen.id,parent:chosen.id,label:chosen.title,detail:chosen.title};return tripCommands(raw,now).then(r=>r!);});
  trip??=s.trips[0];const original=trip;const next=structuredClone(trip);context.module='trip';
  const dayMatch=n.match(/(?:dia|no dia) (\d+)/);const ordinalDay=n.match(/(?:no |o |do )?(primeiro|segundo|terceiro|quarto|quinto|sexto|setimo|oitavo|nono|decimo) dia/);
  const dayNumber=dayMatch?+dayMatch[1]:ordinalDay?ordinal(ordinalDay[1]):undefined;
  let day=next.days.find(d=>d.dayNumber===dayNumber)||next.days.find(d=>d.id===context.selected?.day);
  const requestedDate=dateValue(raw,now);if(requestedDate&&!dayNumber)day=next.days.find(d=>d.date===requestedDate);
  if(/notas? (?:rapidas|da viagem)|nas notas da viagem/.test(n)){
    if(/^(?:anote|adicione|acrescente|mude|troque)/.test(n)){
      const note=field(raw,'anote nas notas da viagem que|notas rapidas|notas da viagem|nota')||raw.replace(/^.*?\bque\s+/i,'');
      next.quickNotes=/mude|troque/.test(n)?note:[next.quickNotes,note].filter(Boolean).join('\n');return plan(original,next,'Notas da viagem: '+next.quickNotes);
    }
    return {reply:trip.quickNotes||'Sem notas rápidas.'};
  }
  if(/^(?:adicione|crie|cadastre) (?:um )?dia\b/.test(n)){
    const date=dateValue(raw,now);if(!date)return ask('Qual a data do novo dia?',answer=>tripCommands(raw+', '+answer,now).then(r=>r!));
    const newDay:TripDay={id:'day_'+crypto.randomUUID(),dayNumber:Math.max(0,...next.days.map(d=>d.dayNumber))+1,title:field(raw,'titulo|nome')||'Novo dia',date,subtitle:field(raw,'subtitulo')||'',activities:[]};next.days.push(newDay);
    return plan(original,next,'Adicionar dia '+newDay.dayNumber+', '+date+', '+newDay.title);
  }
  const creating=/^(?:adicione|crie|cadastre|inclua|coloque)\b/.test(n)&&!/antes|depois|ordem/.test(n);
  if(creating){
    if(!day)return ask('Em qual dia do roteiro?',answer=>tripCommands(raw+', dia '+normalizePtBr(answer).replace(/\D/g,''),now).then(r=>r!));
    const a:TripActivity={id:'tripact_'+crypto.randomUUID(),title:field(raw,'titulo|nome')||raw.replace(/^(?:adicione|crie|cadastre|inclua|coloque) (?:um |uma )?(?:bloco |passeio )?/i,'').split(/[,;]/)[0],address:field(raw,'endereco|local')||'',timeRange:field(raw,'horario|periodo')||'',estimatedCost:field(raw,'custo(?: estimado)?|valor')||'',notes:field(raw,'notas?|observacao')||'',completed:false,order:Math.max(-1,...day.activities.map(a=>a.order))+1};day.activities.push(a);
    return plan(original,next,'Adicionar '+a.title+' no dia '+day.dayNumber+', '+a.timeRange+', endereço '+a.address+', custo '+a.estimatedCost);
  }
  const refs=references(trip).filter(r=>(!dayNumber||trip!.days.find(d=>d.id===r.day)?.dayNumber===dayNumber)&&(!requestedDate||trip!.days.find(d=>d.id===r.day)?.date===requestedDate));
  const editing=/^(?:mude|troque|edite|altere|passe|mova|coloque|marque|conclua|exclua|apague|remova)/.test(n);
  if(editing||/maps|uber|endereco|custo|quanto.*estimado|detalhe/.test(n))return resolve(refs,raw.split(/ antes | depois /i)[0],async selected=>{
    context.selected=selected;day=next.days.find(d=>d.id===selected.day);const a=day?.activities.find(a=>a.id===selected.id);if(!a||!day)return fail('Bloco não encontrado.');
    if(/maps|uber/.test(n)){
      if(!a.address)return fail('Esse bloco não tem endereço.');
      if(!/abr[ae]|abrir|acesse|ir para/.test(n))return {reply:a.address};
      const url=/uber/.test(n)?'https://m.uber.com/ul/?action=setPickup&dropoff[formatted_address]='+encodeURIComponent(a.address):'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(a.address);
      return {reply:'Abra o link para '+a.address+'. Isso não solicita nem paga uma corrida.',externalUrl:url};
    }
    if(!editing)return {reply:selected.detail};
    if(/exclua|apague|remova/.test(n))day.activities=day.activities.filter(item=>item.id!==a.id);
    else {
      const address=field(raw,'endereco|local');if(address)a.address=address;
      const cost=field(raw,'custo(?: estimado)?|valor');if(cost)a.estimatedCost=cost;
      const notes=field(raw,'nota|notas|observacao');if(notes)a.notes=notes;
      const name=field(raw,'titulo|nome');if(name)a.title=name;
      const time=field(raw,'horario|periodo');if(time)a.timeRange=time;
      if(/conclu/.test(n))a.completed=true;if(/pendente/.test(n))a.completed=false;
      if(/dia seguinte|para o dia \d/.test(n)){
        const destNumber=/dia seguinte/.test(n)?day.dayNumber+1:+n.match(/para o dia (\d+)/)![1];const dest=next.days.find(d=>d.dayNumber===destNumber);if(!dest)return fail('Dia de destino não existe; adicione-o primeiro.');day.activities=day.activities.filter(item=>item.id!==a.id);a.order=dest.activities.length;dest.activities.push(a);
      }
      if(/antes|depois/.test(n)){
        const targetName=n.split(/ antes (?:do|da|de)| depois (?:do|da|de)/)[1]?.trim();const matches=day.activities.filter(item=>item.id!==a.id&&targetName&&fold(item.title).includes(targetName));
        if(matches.length!==1)return ask('Antes ou depois de qual bloco? Diga o título completo.',answer=>tripCommands(raw.split(/ antes | depois /)[0]+(/antes/.test(n)?' antes de ':' depois de ')+answer,now).then(r=>r!));
        const list=[...day.activities].filter(item=>item.id!==a.id).sort((x,y)=>x.order-y.order);const index=list.findIndex(item=>item.id===matches[0].id);list.splice(index+(/depois/.test(n)?1:0),0,a);list.forEach((item,i)=>item.order=i);day.activities=list;
      }
    }
    return plan(original,next,'Alterar bloco '+selected.label+' no roteiro. '+references(next).find(r=>r.id===selected.id)?.detail);
  });
  if(/quanto|some.*custo|custo total/.test(n)){
    const costs=refs.map(r=>trip!.days.flatMap(d=>d.activities).find(a=>a.id===r.id)!.estimatedCost);
    const numeric=costs.filter(v=>/^(?:R\$\s*)?\d+(?:[.,]\d+)?(?:\s*reais)?$/i.test(v.trim()));
    const total=numeric.reduce((a,v)=>a+(money(v)||0),0);
    return {reply:`Soma dos custos explicitamente numéricos em reais: ${total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}. ${costs.length-numeric.length} valores desconhecidos, por pessoa, por grupo ou em outras moedas não foram somados.`};
  }
  if(/faltam|falta|comeca|data da viagem/.test(n)){const start=[...trip.days].map(d=>d.date).filter(Boolean).sort()[0];return {reply:start?'Início do roteiro em '+start+'.':'A viagem não tem data informada.'};}
  return present(refs,'Roteiro '+trip.title+(dayNumber?', dia '+dayNumber:''));
}
