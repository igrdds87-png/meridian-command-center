export type PriorityLevel = 'Baixa' | 'Normal' | 'Alta';

/**
 * Recorrência flexível compatível com versões anteriores:
 * - Legado string ('Nenhuma' | 'Diária' | 'Dias úteis' | 'Semanal' | 'Mensal')
 * - Nova estrutura RecurrenceConfig para Diariamente, Semanalmente (múltiplos dias),
 *   Mensalmente, Anualmente e Personalizada (a cada X dias ou semanas).
 */
export type RecurrenceRule =
  | 'Nenhuma'
  | 'Diária'
  | 'Dias úteis'
  | 'Semanal'
  | 'Quinzenal'
  | 'Mensal'
  | 'Anual'
  | 'Personalizada';

export type RecurrenceFrequency =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'yearly'
  | 'custom';

export type RecurrenceUnit = 'days' | 'weeks' | 'months' | 'years';

export interface RecurrenceConfig {
  frequency: RecurrenceFrequency;
  weekdays?: number[]; // 0=Dom .. 6=Sáb (para 'weekly', 'biweekly' ou 'custom' com unit === 'weeks')
  dayOfMonth?: number; // 1..31 (para 'monthly' ou 'custom' com unit === 'months')
  interval?: number; // >= 1 (ex.: 2 para quinzenal / a cada 2 semanas / a cada 3 meses)
  unit?: RecurrenceUnit; // para frequency === 'custom'
  anchor?: 'calendar' | 'completion';
  startDate?: string;
  endDate?: string;
  exceptions?: string[];
}

export type ListAccentColor = 'graphite' | 'slate' | 'sage' | 'amber' | 'rose' | 'plum';

export interface ReminderList {
  id: string;
  name: string;
  color?: ListAccentColor;
  isDefault?: boolean;
  updatedAt?: number;
  deletedAt?: number | null;
}

export interface Reminder {
  id: string;
  title: string;
  description: string;
  date: string; // '' ou YYYY-MM-DD
  time: string; // '' ou HH:mm
  priority: PriorityLevel;
  listId: string;
  recurrence: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig;
  diaDoMes?: number;
  diasSemanaRecorrentes?: number[];
  recorrenteContinuo?: boolean;
  completed: boolean;
  completedAt: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  seriesId?: string;
  occurrenceKey?: string;
}

export type AcademicActivityType =
  | 'Prova'
  | 'Trabalho'
  | 'Entrega'
  | 'Seminário'
  | 'Apresentação'
  | 'Leitura'
  | 'Atividade'
  | 'Aula'
  | 'Evento acadêmico'
  | 'Outro';

export type AcademicActivityStatus =
  | 'Não iniciado'
  | 'Em andamento'
  | 'Concluído'
  | 'Entregue'
  | 'Cancelado';

export interface AcademicSubject {
  id: string;
  name: string;
  professor: string;
  classGroup: string;
  schedule: string;
  semester: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface AcademicActivity {
  id: string;
  subjectId: string; // '' se sem disciplina vinculada
  title: string;
  type: AcademicActivityType;
  description: string;
  date: string; // YYYY-MM-DD
  time: string; // '' ou HH:mm
  dueDate: string; // '' ou YYYY-MM-DD
  priority: PriorityLevel;
  status: AcademicActivityStatus;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredPdfDocument {
  id: string; // 'official-academic-calendar'
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  data: ArrayBuffer;
  uploadedAt: number;
  extractedText?: string;
}

export interface SerializedPdfDocument {
  id: string; // 'official-academic-calendar'
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  dataBase64: string;
  uploadedAt: number;
  extractedText?: string;
}

export type CalendarEventCategory =
  | 'Pessoal'
  | 'Audiência'
  | 'Reunião'
  | 'Consulta'
  | 'Evento'
  | 'Outro';

export interface CalendarEvent {
  id: string;
  title: string;
  description: string;
  date: string; // YYYY-MM-DD
  startTime: string; // '' se allDay, senão HH:mm
  endTime: string; // '' ou HH:mm
  allDay: boolean;
  location: string;
  category: CalendarEventCategory;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppLink {
  id: string;
  label: string;
  url: string; // '' se configuração pendente ou https://...
  order: number;
  visible: boolean;
  isSystem?: boolean;
}

export interface KeyValueRecord<T = unknown> {
  key: string;
  value: T;
}

export interface PinConfig {
  enabled: boolean;
  salt: string;
  hash: string;
  inactivityMinutes: number; // 0 = imediato ao reabrir, 1, 5, 10 (padrão), 30
  biometricEnabled?: boolean;
  biometricCredentialId?: string;
}

export interface UserPreferences {
  assistantUrl: string;
  academicPortalUrl: string;
  privacyModeDefault: boolean;
  pinConfig: PinConfig;
  groqApiKey?: string;
  geminiApiKey?: string;
  ttsExtraApiKey?: string;
  ttsAzureRegion?: string;
}

export interface NotificationSettings {
  enabled: boolean;
  leadMinutes: number; // mantido para compatibilidade
  alertAtTime: boolean; // No horário agendado
  alertOneHourBefore: boolean; // 1 hora antes
  alertOneDayBefore: boolean; // 1 dia antes
  notifyAgenda: boolean;
  notifyReminders: boolean;
  notifyAcademic: boolean;
}

export interface FinanceExpense {
  id: string;
  nome: string;
  categoria: string;
  valor: number;
  diaVencimento: number | null;
  responsavel: 'Igor' | 'Mãe';
  tipo: 'fixo' | 'cartao';
  recorrente: boolean;
  parcelaInicial: number;
  totalParcelas: number;
  mesInicio: string; // YYYY-MM
  mesesExcluidos: string[];
  mesFim: string | null;
}

export interface FinanceIncomeValues {
  salario: number;
  extra: number;
}

export interface FinanceIncomeConfig {
  defaults: FinanceIncomeValues;
  overrides: Record<string, Partial<FinanceIncomeValues>>;
}

export type FinanceStatusMap = Record<string, 'pago' | 'pendente'>;

export interface FinanceReceivable {
  id: string;
  nome: string;
  valorTotal: number;
  valorRestante: number;
  observacao?: string;
  data: string; // YYYY-MM-DD
  status: 'pendente' | 'recebido';
  updatedAt?: number;
}

export interface FinanceData {
  expenses: FinanceExpense[];
  incomeConfig: FinanceIncomeConfig;
  statuses: FinanceStatusMap;
  saldoEmConta?: number;
  receivables?: FinanceReceivable[];
}

export interface TripActivity {
  id: string;
  timeRange: string;
  title: string;
  address: string;
  estimatedCost: string;
  notes: string;
  completed: boolean;
  order: number;
}

export interface TripDay {
  id: string;
  dayNumber: number;
  title: string;
  date: string;
  subtitle: string;
  activities: TripActivity[];
}

export interface Trip {
  id: string;
  title: string;
  dateRange: string;
  quickNotes: string;
  days: TripDay[];
  updatedAt: number;
}

export interface MeridianBackupPayload {
  app: 'MERIDIAN_COMMAND_CENTER';
  version: 1;
  exportedAt: string;
  data: {
    reminders: Reminder[];
    reminderLists: ReminderList[];
    academicSubjects: AcademicSubject[];
    academicActivities: AcademicActivity[];
    calendarEvents: CalendarEvent[];
    appLinks: AppLink[];
    userPreferences: UserPreferences;
    notificationSettings: NotificationSettings;
    finance: FinanceData;
    officialCalendarPdf?: SerializedPdfDocument | null;
    trips?: Trip[];
  };
}
