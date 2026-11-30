interface MeridianLogoProps {
  size?: number;
  showWordmark?: boolean;
  showSubtitle?: boolean;
  stacked?: boolean;
  color?: string;
}

/**
 * Brasão oficial da Meridian (Macapá / Amapá):
 * Fortaleza geométrica (estrela/bússola) atravessada pelo eixo vertical do Marco Zero
 * com abertura circular superior e setas leste-oeste do meridiano.
 */
export function MeridianEmblem({
  size = 40,
  color = 'var(--accent-bronze)',
}: {
  size?: number;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      {/* Contorno geométrico da Fortaleza / Bússola (asas esquerda e direita simétricas) */}
      <path
        d="M52 24 L27 16 L33 41 L12 60 L33 79 L27 104 L52 96"
        stroke={color}
        strokeWidth="4.6"
        strokeLinejoin="miter"
        strokeMiterlimit="3"
      />
      <path
        d="M68 24 L93 16 L87 41 L108 60 L87 79 L93 104 L68 96"
        stroke={color}
        strokeWidth="4.6"
        strokeLinejoin="miter"
        strokeMiterlimit="3"
      />

      {/* Recortes internos angulares das muralhas */}
      <path
        d="M48 35 L39 39 L39 51 L48 55"
        stroke={color}
        strokeWidth="3.6"
        strokeLinejoin="miter"
      />
      <path
        d="M48 85 L39 81 L39 69 L48 65"
        stroke={color}
        strokeWidth="3.6"
        strokeLinejoin="miter"
      />
      <path
        d="M72 35 L81 39 L81 51 L72 55"
        stroke={color}
        strokeWidth="3.6"
        strokeLinejoin="miter"
      />
      <path
        d="M72 85 L81 81 L81 69 L72 65"
        stroke={color}
        strokeWidth="3.6"
        strokeLinejoin="miter"
      />

      {/* Obelisco central do Marco Zero + ponta inferior em losango */}
      <path
        d="M54 10 H66 L69 89 L60 112 L51 89 Z"
        fill={color}
      />

      {/* Círculo superior vazado do monumento */}
      <circle cx="60" cy="21" r="4.6" fill="var(--emblem-cutout, var(--bg-canvas))" />

      {/* Eixo vertical interno do meridiano */}
      <line
        x1="60"
        y1="30"
        x2="60"
        y2="100"
        stroke="var(--emblem-cutout, var(--bg-canvas))"
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Linha equatorial horizontal + pontas de seta Leste-Oeste */}
      <line
        x1="21"
        y1="60"
        x2="99"
        y2="60"
        stroke={color}
        strokeWidth="3.2"
      />
      <line
        x1="50"
        y1="60"
        x2="70"
        y2="60"
        stroke="var(--emblem-cutout, var(--bg-canvas))"
        strokeWidth="2.4"
      />
      <polygon points="15,60 28,53 28,67" fill={color} />
      <polygon points="105,60 92,53 92,67" fill={color} />
    </svg>
  );
}

export function MeridianLogo({
  size = 42,
  showWordmark = true,
  showSubtitle = false,
  stacked = false,
  color = 'var(--accent-bronze)',
}: MeridianLogoProps) {
  return (
    <span
      style={{
        display: 'inline-flex',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: stacked ? 8 : 11,
      }}
    >
      <MeridianEmblem size={size} color={color} />

      {showWordmark && (
        <span
          style={{
            display: 'inline-flex',
            flexDirection: 'column',
            alignItems: stacked ? 'center' : 'flex-start',
            gap: 3,
          }}
        >
          <span
            style={{
              fontFamily: "Georgia, 'Palatino Linotype', 'Book Antiqua', 'Times New Roman', serif",
              fontSize: stacked ? '1.32rem' : '1.08rem',
              fontWeight: 500,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: 'var(--text-primary)',
              paddingLeft: stacked ? '0.18em' : 0,
              lineHeight: 1.05,
            }}
          >
            MERIDIAN
          </span>

          {showSubtitle && (
            <span
              style={{
                fontFamily: 'var(--font-sans)',
                fontSize: '0.62rem',
                fontWeight: 500,
                letterSpacing: '0.24em',
                textTransform: 'uppercase',
                color: 'var(--text-secondary)',
                paddingLeft: stacked ? '0.24em' : 0,
                lineHeight: 1.1,
              }}
            >
              IA • AMAPÁ • BRASIL
            </span>
          )}
        </span>
      )}
    </span>
  );
}
