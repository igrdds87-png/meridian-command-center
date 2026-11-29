interface MeridianLogoProps {
  size?: number;
  showWordmark?: boolean;
  stacked?: boolean;
}

/**
 * Logotipo oficial da Meridian em SVG geométrico minimalista (stroke 1.5px):
 * círculo atravessado por eixo vertical central (meridiano), linha diagonal inclinada
 * e ponto central, acompanhado da tipografia M E R I D I A N.
 */
export function MeridianLogo({
  size = 28,
  showWordmark = true,
  stacked = false,
}: MeridianLogoProps) {
  return (
    <span
      className={`meridian-logo ${stacked ? 'meridian-logo-stacked' : ''}`}
      style={{
        display: 'inline-flex',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: stacked ? 10 : 11,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 44 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <circle
          cx="22"
          cy="22"
          r="13"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <line
          x1="22"
          y1="4.5"
          x2="22"
          y2="39.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="8.5"
          y1="29.5"
          x2="35.5"
          y2="14.5"
          stroke="currentColor"
          strokeOpacity="0.65"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="22" cy="22" r="2.3" fill="currentColor" />
      </svg>

      {showWordmark && (
        <span
          style={{
            fontSize: stacked ? '0.95rem' : '0.96rem',
            fontWeight: 600,
            letterSpacing: '0.22em',
            textTransform: 'uppercase',
            color: 'var(--text-primary)',
            paddingLeft: '0.22em',
            lineHeight: 1,
          }}
        >
          MERIDIAN
        </span>
      )}
    </span>
  );
}
