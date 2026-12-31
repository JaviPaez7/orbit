import { STATUS_COLORS } from '../ui/Icons';

/** A made-up cycle, drawn like the real board and tilted with the panel's cut. */
const COLUMNS = [
  {
    status: 'in_progress',
    label: 'In Progress',
    cards: [
      { id: 'OLX-142', lines: ['Retry failed', 'invoice charges'], who: 'J', color: '#6c7df6' },
      { id: 'OLX-137', lines: ['Dark mode for', 'email digests'], who: 'N', color: '#d9659b' },
      { id: 'OLX-149', lines: ['Rate limit the', 'public API'], who: 'C', color: '#2f9e8f' },
    ],
  },
  {
    status: 'in_review',
    label: 'In Review',
    cards: [
      { id: 'OLX-151', lines: ['Offline queue', 'drops writes'], who: 'M', color: '#d98032' },
      { id: 'OLX-133', lines: ['Keyboard moves', 'on the board'], who: 'J', color: '#6c7df6' },
    ],
  },
  {
    status: 'done',
    label: 'Done',
    cards: [
      { id: 'OLX-128', lines: ['Cohort retention', 'view'], who: 'C', color: '#2f9e8f' },
      { id: 'OLX-126', lines: ['Import issues', 'from CSV'], who: 'N', color: '#d9659b' },
      { id: 'OLX-119', lines: ['Role-based', 'access'], who: 'M', color: '#d98032' },
    ],
  },
];

const COLUMN_W = 236;
const CARD_H = 138;

/** Stacked rects instead of an SVG blur filter, which is very slow to paint at this size. */
function Shadow({
  width,
  height,
  radius,
  opacity = 0.028,
}: {
  width: number;
  height: number;
  radius: number;
  opacity?: number;
}) {
  return (
    <>
      {Array.from({ length: 14 }, (_, i) => 3 * (14 - i)).map((spread) => (
        <rect
          key={spread}
          x={-spread}
          y={18 - spread}
          width={width + 2 * spread}
          height={height + 2 * spread}
          rx={radius + spread}
          fill="#0b0d2b"
          opacity={opacity}
        />
      ))}
    </>
  );
}

export function AuthArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 800 800"
      preserveAspectRatio="xMinYMid slice"
      aria-hidden="true"
      className={className}
    >
      <g transform="rotate(-8 400 400)">
        <g transform="translate(104 96)">
          <Shadow width={820} height={612} radius={28} />
          <rect width="820" height="612" rx="28" fill="rgb(var(--bg-app))" />
          <text x="32" y="56" fontSize="26" fontWeight="600" fill="rgb(var(--fg-default))">
            Cycle 14
          </text>
          <circle cx="150" cy="47" r="5" fill="rgb(var(--success))" />
          <text x="164" y="54" fontSize="17" fill="rgb(var(--fg-muted))">
            Live
          </text>

          {COLUMNS.map((column, i) => (
            <g key={column.status} transform={`translate(${32 + i * (COLUMN_W + 18)} 92)`}>
              <circle cx="8" cy="8" r="7" fill={STATUS_COLORS[column.status]} />
              <text x="26" y="14" fontSize="17" fontWeight="600" fill="rgb(var(--fg-default))">
                {column.label}
              </text>
              <text
                x={COLUMN_W - 4}
                y="14"
                textAnchor="end"
                fontSize="16"
                fill="rgb(var(--fg-subtle))"
              >
                {column.cards.length}
              </text>
              {column.cards.map((card, row) => (
                <g key={card.id} transform={`translate(0 ${36 + row * (CARD_H + 14)})`}>
                  <rect
                    width={COLUMN_W}
                    height={CARD_H}
                    rx="16"
                    fill="rgb(var(--bg-surface))"
                    stroke="rgb(var(--border-default))"
                    strokeWidth="1.5"
                  />
                  <text
                    x="18"
                    y="32"
                    fontSize="14"
                    fontFamily="ui-monospace, Consolas, monospace"
                    fill="rgb(var(--fg-subtle))"
                  >
                    {card.id}
                  </text>
                  {card.lines.map((line, n) => (
                    <text
                      key={line}
                      x="18"
                      y={60 + n * 24}
                      fontSize="18"
                      fontWeight="500"
                      fill="rgb(var(--fg-default))"
                    >
                      {line}
                    </text>
                  ))}
                  <rect
                    x="18"
                    y="104"
                    width="84"
                    height="16"
                    rx="8"
                    fill={STATUS_COLORS[column.status]}
                    opacity="0.25"
                  />
                  <circle cx={COLUMN_W - 30} cy="110" r="14" fill={card.color} />
                  <text
                    x={COLUMN_W - 30}
                    y="115"
                    textAnchor="middle"
                    fontSize="14"
                    fontWeight="600"
                    fill="#fff"
                  >
                    {card.who}
                  </text>
                </g>
              ))}
            </g>
          ))}
        </g>

        {/* A teammate's drag, caught halfway: the board is realtime. */}
        <g transform="translate(330 556)">
          <g transform="rotate(5)">
            <Shadow width={COLUMN_W} height={104} radius={16} opacity={0.012} />
            <rect
              width={COLUMN_W}
              height="104"
              rx="16"
              fill="rgb(var(--bg-surface))"
              stroke="rgb(var(--accent))"
              strokeWidth="3"
            />
            <text
              x="18"
              y="32"
              fontSize="14"
              fontFamily="ui-monospace, Consolas, monospace"
              fill="rgb(var(--fg-subtle))"
            >
              OLX-155
            </text>
            <text x="18" y="60" fontSize="18" fontWeight="500" fill="rgb(var(--fg-default))">
              Email me when
            </text>
            <text x="18" y="84" fontSize="18" fontWeight="500" fill="rgb(var(--fg-default))">
              a cycle ends
            </text>
          </g>
          <g transform="translate(196 92)">
            <path
              d="M0 0l9 30 7-12 14-4Z"
              fill="#d98032"
              stroke="#fff"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <rect x="24" y="24" width="72" height="30" rx="9" fill="#d98032" />
            <text x="60" y="45" textAnchor="middle" fontSize="16" fontWeight="600" fill="#fff">
              Maria
            </text>
          </g>
        </g>
      </g>
    </svg>
  );
}
