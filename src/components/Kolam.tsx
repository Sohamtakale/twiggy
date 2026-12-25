/** A kolam: one looping line drawn around a grid of dots, as on South Indian doorsteps. */
export function Kolam({ className = "" }: { className?: string }) {
  const dots = [-24, 0, 24].flatMap((x) => [-24, 0, 24].map((y) => [x, y] as const));
  return (
    <svg className={`kolam ${className}`} viewBox="-60 -60 120 120" aria-hidden="true">
      {[0, 90, 180, 270].map((r) => (
        <g key={r} transform={`rotate(${r})`}>
          <path pathLength={1} d="M0 -12C14 -12 14 -36 24 -36S36 -24 36 -24 26 -12 12 0" />
          <path pathLength={1} d="M-12 -24C-12 -44 0 -56 0 -56S12 -44 12 -24 0 -12 0 -12-12 -12 -12 -24" />
        </g>))}
      {dots.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="2" />)}
    </svg>
  );
}
