// Scrip's own small signs, drawn on a grid of 20 with square ends like stamps and forms.

const SHAPES = {
  tick: "M3.5 10.5l4.5 4.5L16.5 5",
  cross: "M5 5l10 10M15 5L5 15",
  copies: "M7.5 7.5h9v9h-9zM4.5 12.5h-1v-9h9v1",
  out: "M8 4.5H4.5v11h11V12M11 3.5h5.5V9M16 4l-7 7",
  sealed: "M2.5 5h15v10.5h-15zM2.5 5l7.5 6 7.5-6",
  glass: "M8.5 13.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 12l5 5",
  bell: "M4 14h12l-1.5-2.5V8a4.5 4.5 0 0 0-9 0v3.5zM8 17h4",
  hold: "M7 4.5v11M13 4.5v11",
  go: "M6.5 4.5v11l9-5.5z",
  fold: "M5 7.5l5 5 5-5",
} as const;

export const Sign = ({ of, size = 16 }: { of: keyof typeof SHAPES; size?: number }) => (
  <svg className="sign" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true"><path d={SHAPES[of]} /></svg>
);

/** The mark: a slip of paper half inside its envelope. */
export const Logo = () => (
  <span className="logo">
    <svg viewBox="0 0 26 24" aria-hidden="true">
      <path className="logo-slip" d="M6 1h14v13H6z" />
      <path className="logo-cover" d="M1 9l12 7 12-7v14H1z" />
    </svg>
    scrip
  </span>
);
