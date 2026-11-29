import { ArrowLeft } from 'lucide-react';

interface BackButtonProps {
  label?: string;
  onClick: () => void;
}

export function BackButton({ label = 'Voltar', onClick }: BackButtonProps) {
  return (
    <button
      type="button"
      className="back-nav-btn"
      onClick={onClick}
      aria-label={label}
    >
      <ArrowLeft size={16} strokeWidth={1.85} />
      <span>{label}</span>
    </button>
  );
}
