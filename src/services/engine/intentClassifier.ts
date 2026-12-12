import { levenshteinDistance } from './textNormalizer';

const writes = [
  ['DELETE_REMINDER', /^(?:apague|apaga|exclua|excluir|remova|delete)\s/],
  ['EDIT_REMINDER', /^(?:passe|passa|altere|edite|mude|remarque|adie|transfira|renomeie)\s/],
  ['COMPLETE_REMINDER', /^(?:(?:marque|marca|marcar) .*concluid[oa]|conclua |finalize |complete )/],
  [
    'CREATE_REMINDER',
    /^(?:(?:me )?(?:lembre|lembra|avise|avisa|recorde)(?:-me)?|(?:crie|criar|cria|faca|novo|anote) (?:um )?lembrete|adicion[ae]|coloca na lista|inclua|lembrete)\b/,
  ],
  ['UNDO', /^(?:desfaz|desfazer|volta atras|cancela ultima|reverter)(?: a ultima acao)?$/],
  ['MARCAR_PAGO', /^(?:(?:marque|marca|marcar) .*pag[oa]|paguei |dar baixa )/],
  [
    'RECEBER_DIVIDA',
    /^(?:[a-z ]+ (?:me )?pagou\b|recebi .* (?:da|do|de) |(?:quita|quitar|abate|abater) )/,
  ],
  [
    'CRIAR_A_RECEBER',
    /^(?:[a-z ]+ (?:me deve|(?:ta |esta )?me devendo)\b|emprestei |anota divida |a receber )/,
  ],
  ['MOVIMENTAR_SALDO', /^(?:entrou|saiu|recebi|tirei|saquei|depositei|retirei|gastei .* do saldo)\b/],
  [
    'ATUALIZAR_SALDO',
    /^(?:tenho .* na conta|saldo atual |meu saldo e |coloca .* em conta|(?:defin[ae]|atualiz[ae]) (?:o )?(?:meu )?saldo)/,
  ],
  ['LANCAR_CONTA_OU_CARTAO', /^(?:gastei|comprei|lanca|lancar|lance|nova despesa)\b/],
] as const;

const reads = [
  [
    'GET_DAYS_UNTIL',
    /\b(?:quanto tempo falta|quanto falta|quantos dias faltam?|faltam? quantos dias)\b(?! pagar)/,
  ],
  ['GET_WEEKDAY', /dia da semana|qual o dia semanal/],
  [
    'GET_TIME',
    /\b(?:que horas?|qual (?:e )?a hora|horario atual|horas agora|agora sao que horas|que hrs|me (?:diz|diga|fala|fale) (?:a hora|as horas)|hora certa)\b/,
  ],
  ['GET_TOMORROW_DATE', /(?:que dia|qual .*data|data de).*amanha|amanha .*que dia/],
  [
    'GET_DATE',
    /\b(?:que dia|qual (?:e )?o dia|data (?:de hoje|atual)|qual (?:e )?a data|dia de hoje)\b/,
  ],
  ['GET_TRIP', /\b(?:viagem|roteiro|primeiro dia|segundo dia|terceiro dia)\b/],
  [
    'GET_ACADEMIC',
    /\b(?:provas?|avaliac(?:ao|oes)|aulas?|atividades?|trabalhos? (?:para |pra )?entregar|trabalhos?|entregas?)\b/,
  ],
  [
    'CONSULTAR_FINANCAS',
    /\b(?:saldo|quanto (?:eu )?(?:tenho|gastei|falta pagar|paguei|posso gastar)|quem (?:ta |esta )?me dev(?:e|endo)|total projetado|resumo financeiro|contas?|vencimentos?|despesas?|a receber|dinheiro disponivel)\b/,
  ],
  ['LIST_REMINDERS', /\blembretes?\b/],
  ['CHECK_AVAILABILITY', /\b(?:livre|ocupad[oa]|disponibilidade|horario vago)\b/],
  ['GET_OVERDUE_TASKS', /\b(?:atrasad[oa]s?|vencid[oa]s?|em atraso)\b/],
  ['GET_NEXT_TASK', /proxima (?:tarefa|obrigacao)|tarefa seguinte/],
  ['GET_NEXT_EVENT', /proxim[oa] (?:compromisso|evento|reuniao)|compromisso seguinte/],
  ['GET_PENDING_TASKS', /\b(?:pendentes?|pendencias|tarefas?)\b/],
  ['GET_WEEK_SUMMARY', /\bsemana\b/],
  ['GET_TOMORROW_SUMMARY', /\bamanha\b/],
  ['GET_TODAY_SUMMARY', /\b(?:hoje|meu dia|minha rotina)\b/],
  [
    'GET_EVENTS_BY_DATE',
    /\b(?:agenda|compromissos?|eventos?|programacao|tenho algo|tenho alguma coisa)\b/,
  ],
] as const;

export const routes = {
  financas: '/financeiro',
  financeiro: '/financeiro',
  agenda: '/agenda',
  lembretes: '/lembretes',
  faculdade: '/faculdade',
  viagem: '/viagem',
  inicio: '/',
  configuracoes: '/configuracoes',
};
export type Intent = (typeof reads | typeof writes)[number][0] | 'NAVIGATE' | 'UNKNOWN';
export function classify(n: string): { intent: Intent; confidence: number; route?: string } {
  n = n.replace(/^(?:por favor[, ]*|voce pode |pode |eu quero que voce |eu quero |quero |preciso que voce )/, '').replace(/\s+por favor$/, '').trim();
  const conversational: [RegExp, Intent][] = [
    [/^(?:me atualiza|me atualize|como esta meu dia|o que tem pra hoje|o que tem para hoje|resum[ae] (?:o )?(?:meu )?dia)$/, 'GET_TODAY_SUMMARY'],
    [/^(?:o que vem depois|qual a proxima coisa|o que faco agora|o que tenho para fazer agora)$/, 'GET_NEXT_TASK'],
    [/^(?:o que ficou faltando|o que falta fazer|o que falta terminar|o que esta em aberto)$/, 'GET_PENDING_TASKS'],
    [/^(?:estou livre|to livre|tenho horario livre|tem horario livre)\b/, 'CHECK_AVAILABILITY'],
    [/^(?:como estao minhas financas|como esta meu dinheiro|quanto dinheiro tenho|quanto tem na conta)$/, 'CONSULTAR_FINANCAS'],
    [/^(?:o que tenho na faculdade|como esta a faculdade|o que preciso entregar)$/, 'GET_ACADEMIC'],
  ];
  const colloquial = conversational.find(([pattern]) => pattern.test(n));
  if (colloquial) return { intent: colloquial[1], confidence: 0.96 };
  const unknown = { intent: 'UNKNOWN', confidence: 0 } as const;

  if (!n || /^(?:nao|nunca|se |talvez|quem sabe)\b/.test(n)) return unknown;
  const nav = n.match(
    /^(?:abr[ae]|abrir|va|ir|mostr[ae]|volte|volta|acesse) (?:(?:para|ao|a|o|as|os|minhas?|meus?) )*(\w+)$/,
  );
  if (nav && Object.hasOwn(routes, nav[1]))
    return { intent: 'NAVIGATE', route: routes[nav[1] as keyof typeof routes], confidence: 1 };
  if (
    /^(?:me lembra|me lembre|crie um lembrete|adicione)\b/.test(n) &&
    /\b(?:quem|quanto|qual|quais)\b/.test(n)
  )
    return { intent: 'CREATE_REMINDER', confidence: 1 };
  const question = /^(?:quem|quanto|qual|quais|quando|como|que |o que|tenho contas)/;
  if (/\b(?:previsao do tempo|clima|temperatura|vai chover)\b/.test(n) && !/^me lembr/.test(n))
    return unknown;
  if (/\b(?:quem|quanto|qual|quais)\b/.test(n) && /\b(?:me deve|devendo|saldo|tenho na conta)\b/.test(n))
    return { intent: 'CONSULTAR_FINANCAS', confidence: 0.96 };
  const write = writes.find(([, re]) => re.test(n));
  if (write && !question.test(n)) return { intent: write[0], confidence: 1 };
  if (/^(?:apag|exclu|delet|remov|alter|mud|transfer|destru|cancel|format|cri[ae]|adicion)/.test(n))
    return unknown;
  const routine =
    /^(?:e |hoje|amanha|depois|ontem|o que (?:eu )?(?:tenho|ha|tem|esta marcado|vou fazer)|que (?:tenho|compromisso)|qual (?:e )?(?:minha|meu)|como (?:vai|esta|ta|sera)|quais (?:os|as|meus|minhas)|tenho|eu tenho|meu |minha |agenda|compromissos?|eventos?|resumo|mostr|lista|me (?:diga|fala)|(?:na |no )?proxim)/;
  const find = (s: string) =>
    reads.find(([id, re]) => re.test(s) && (!id.endsWith('SUMMARY') || routine.test(s)))?.[0];
  if (
    /^(?:o que (?:eu )?tenho|tenho (?:algo|alguma coisa)|(?:que|quais) compromissos?)\b/.test(n) &&
    !find(n)
  )
    return { intent: 'GET_EVENTS_BY_DATE', confidence: 0.9 };
  const exact = find(n);
  if (exact && !exact.endsWith('SUMMARY')) return { intent: exact, confidence: 0.96 };
  const dictionary = [
    'horas',
    'lembretes',
    'compromisso',
    'agenda',
    'proxima',
    'proximo',
    'tarefas',
    'avaliacao',
    'pendentes',
    'saldo',
    'financeiro',
  ];
  const fixed = n.replace(
    /[a-z]{5,}/g,
    (w) => dictionary.find((x) => levenshteinDistance(w, x) === 1) ?? w,
  );
  const similar = fixed !== n && find(fixed);
  return similar && similar !== exact
    ? { intent: similar, confidence: 0.8 }
    : exact
      ? { intent: exact, confidence: 0.96 }
      : unknown;
}
