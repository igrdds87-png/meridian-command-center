import type { Trip } from './types';

export const DEFAULT_INITIAL_TRIP: Trip = {
  id: 'trip-recife-jp-2027',
  title: 'Recife & João Pessoa',
  dateRange: '05 a 14 de Janeiro de 2027',
  quickNotes:
    '• Barco Wi-Fi / Vem Passear em Jampa (Picãozinho): R$ 69/pessoa (sinal 30% via Pix)\n' +
    '• Plano B Picãozinho: Maresia Turismo (~R$ 50/pessoa)\n' +
    '• Levar para Picãozinho: mochila com toalha, sacola para roupa molhada e muda de roupa seca\n' +
    '• Apartamento João Pessoa: Rua Manoel Paulino Júnior (Tambauzinho, próx. Espaço Cultural e Moriah Shopping)',
  updatedAt: 1796600000000,
  days: [
    {
      id: 'day-1',
      dayNumber: 1,
      title: 'Dia 1 — Quarta-feira, 06/01/2027',
      date: '2027-01-06',
      subtitle: 'Chegada e Ambientação',
      activities: [
        {
          id: 'd1-a1',
          timeRange: '08h00',
          title: 'Saída de Recife → TIP → Ônibus para João Pessoa',
          address: 'Terminal Integrado de Passageiros do Recife (TIP), Recife - PE',
          estimatedCost: 'R$ 45 a R$ 65/pessoa',
          notes:
            'Saída do apartamento em Recife (Rua Onze de Agosto) → café da manhã na padaria → deslocamento para o TIP → ônibus interestadual para João Pessoa.',
          completed: false,
          order: 0,
        },
        {
          id: 'd1-a2',
          timeRange: '12h00–14h00',
          title: 'Chegada em João Pessoa · Almoço no Manaíra Shopping',
          address: 'Av. Gov. Flávio Ribeiro Coutinho, 805 - Manaíra, João Pessoa - PB',
          estimatedCost: 'Almoço no shopping',
          notes: 'Chegada na Rodoviária de João Pessoa → almoço e passeio no Manaíra Shopping.',
          completed: false,
          order: 1,
        },
        {
          id: 'd1-a3',
          timeRange: '14h00',
          title: 'Check-in no apartamento + Supermercado',
          address: 'Rua Manoel Paulino Júnior - Tambauzinho, João Pessoa - PB',
          estimatedCost: 'Compras de mercado',
          notes:
            'Check-in no apê (entre Lauro Torres e Maria Caetano Fernandes de Lima — próx. Espaço Cultural José Lins do Rêgo e Moriah Shopping) → ida ao supermercado na Av. Epitácio Pessoa (Assaí Atacadista ou Pão de Açúcar) para abastecer água, café da manhã e lanches.',
          completed: false,
          order: 2,
        },
        {
          id: 'd1-a4',
          timeRange: 'Noite',
          title: 'Feirinha de Tambaú → Letreiro "Eu Amo Jampa" → Pizza Mestre',
          address: 'Rua Maria Loureiro Franca, 45 - Cabo Branco, João Pessoa - PB',
          estimatedCost: 'Pizza P a partir de R$ 45 / G a partir de R$ 75',
          notes:
            'Passeio a pé pela Feirinha de Artesanato de Tambaú (Av. Almirante Tamandaré) + caminhada pelo calçadão até o Letreiro João Pessoa ("Eu Amo Jampa") → jantar na Pizza Mestre (a 4 min a pé do letreiro).',
          completed: false,
          order: 3,
        },
      ],
    },
    {
      id: 'day-2',
      dayNumber: 2,
      title: 'Dia 2 — Quinta-feira, 07/01/2027',
      date: '2027-01-07',
      subtitle: 'Picãozinho & Vila Gastronômica',
      activities: [
        {
          id: 'd2-a1',
          timeRange: '08h30–12h00',
          title: 'Catamarã para as Piscinas Naturais de Picãozinho',
          address: 'Praia de Tambaú, Av. Almirante Tamandaré - Tambaú, João Pessoa - PB',
          estimatedCost: 'R$ 69/pessoa (Plano B: ~R$ 50/pessoa)',
          notes:
            'Embarque às ~09h00 (maré baixa às 10h15, 0,3 m). Opção principal: Barco Wi-Fi / Vem Passear em Jampa (R$ 69/pessoa, sinal 30% no Pix). Plano B: Maresia Turismo (~R$ 50/pessoa). Levar mochila com toalha, sacola para roupa molhada e muda de roupa seca.',
          completed: false,
          order: 0,
        },
        {
          id: 'd2-a2',
          timeRange: '12h15',
          title: 'Almoço (A definir)',
          address: 'Tambaú / Cabo Branco, João Pessoa - PB',
          estimatedCost: 'A definir',
          notes: 'A definir — pós-mar na região de Tambaú/Cabo Branco. Clique em Editar para definir o restaurante.',
          completed: false,
          order: 1,
        },
        {
          id: 'd2-a3',
          timeRange: '14h00–18h30',
          title: 'Descanso no apartamento + Café da tarde em casa',
          address: 'Rua Manoel Paulino Júnior - Tambauzinho, João Pessoa - PB',
          estimatedCost: 'R$ 0 (em casa)',
          notes: 'Retorno para o apartamento para banho, descanso/soneca e café da tarde feito em casa para economizar.',
          completed: false,
          order: 2,
        },
        {
          id: 'd2-a4',
          timeRange: 'A partir das 19h00',
          title: 'Passeio e jantar na Rua / Vila Gastronômica',
          address: 'Rua Joaquim Avundano, 76 - Miramar, João Pessoa - PB',
          estimatedCost: 'Jantar + ~5 min de Uber',
          notes:
            'Polo gastronômico a céu aberto com bares, espetinhos, massas e lanches (~5 min de Uber do apartamento).',
          completed: false,
          order: 3,
        },
      ],
    },
  ],
};
