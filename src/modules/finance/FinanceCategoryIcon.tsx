import {
  Car,
  Cpu,
  Heart,
  HeartPulse,
  Home,
  Sparkles,
  Tag,
  Tv,
  Utensils,
} from 'lucide-react';

const ICON_MAP = {
  Carro: Car,
  Tecnologia: Cpu,
  Namorada: Heart,
  Entretenimento: Tv,
  Higiene: Sparkles,
  Alimentação: Utensils,
  Moradia: Home,
  Saúde: HeartPulse,
  Outros: Tag,
} as const;

export function FinanceCategoryIcon({
  categoria,
  size = 17,
  muted = false,
}: {
  categoria: string;
  size?: number;
  muted?: boolean;
}) {
  const Icon = ICON_MAP[categoria as keyof typeof ICON_MAP] || Tag;
  return (
    <Icon
      size={size}
      strokeWidth={1.65}
      color={muted ? 'var(--text-muted)' : 'var(--accent-bronze-active)'}
      style={{ flexShrink: 0, opacity: muted ? 0.55 : 0.92 }}
      aria-hidden="true"
    />
  );
}
