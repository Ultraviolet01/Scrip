// The ship on the landing page. Drawn for Keel (web/src/Landing.tsx, MIT, same author) and reworked:
// here the containers close up grey, because the chain sees that something sailed but not what is inside.

const COLORS = ["#0f5d5a", "#5b6870", "#c4922e", "#0f5d5a", "#d9e2e5", "#174a54", "#a9c6d0"];
/** Container stacks on deck: x position and how many boxes high. */
const STACKS = [[440, 2], [486, 3], [532, 3], [578, 4], [624, 3], [670, 4], [716, 3], [762, 4], [808, 3], [854, 4], [900, 3], [946, 3], [992, 2], [1038, 2]] as const;
const BOXES = STACKS.flatMap(([x, high], i) => Array.from({ length: high }, (_, j) => ({ x, y: 352 - ((x - 228) * 30) / 940 - 24 * (j + 1), color: COLORS[(i * 3 + j * 5) % COLORS.length]! })));
const SERIF = "Fraunces Variable, Georgia, serif", SANS = "Hanken Grotesk Variable, sans-serif";

function Ship() {
  return (
    <g className="bob">
      <path d="M268 506 H1150 Q1170 506 1166 530 L1160 560 Q1155 572 1135 572 H300 Q275 572 270 548 Z" fill="#8fb0b9" />
      <rect x="282" y="208" width="96" height="146" fill="#e7eded" />
      <rect x="270" y="196" width="122" height="12" fill="#d5dfe0" />
      <rect x="322" y="150" width="30" height="46" fill="#0f5d5a" />
      <rect x="322" y="160" width="30" height="7" fill="#c4922e" />
      <path d="M398 118 V200 M386 132 H410" stroke="var(--hull)" strokeWidth="3" />
      {[0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4, 5].map((c) => <rect key={`${r}-${c}`} x={294 + c * 13} y={226 + r * 26} width="8" height="7" fill={r === 0 ? "#12313b" : "#5b6870"} />))}
      <g>{BOXES.map((b, i) => <rect key={i} x={b.x} y={b.y} width="44" height="22" fill={b.color} />)}</g>
      <g className="sealed">
        {BOXES.map((b, i) => <g key={i}><rect x={b.x} y={b.y} width="44" height="22" fill="#9db0b5" /><path d={`M${b.x + 8} ${b.y + 4}v14M${b.x + 15} ${b.y + 4}v14M${b.x + 29} ${b.y + 4}v14M${b.x + 36} ${b.y + 4}v14`} stroke="#82989e" /></g>)}
      </g>
      <path d="M250 356 L1192 324 L1150 504 L264 506 Z" fill="var(--hull)" />
      <path d="M262 380 L1180 352" stroke="#25454f" strokeWidth="1.5" />
      <rect x="264" y="492" width="886" height="12" fill="#0b5c55" />
      <text x="1052" y="398" fill="#fff" fontFamily={SERIF} fontWeight="600" fontSize="24" letterSpacing="3">SCRIP</text>
      <path d="M690 466 H750" stroke="#c4922e" strokeWidth="2.5" />
      <circle cx="720" cy="466" r="12" fill="none" stroke="#c4922e" strokeWidth="2.5" />
      <text x="766" y="471" fill="#fff" fontFamily={SERIF} fontWeight="600" fontSize="16">Your limit</text>
      <text x="850" y="471" fill="#c9d6d9" fontFamily={SANS} fontSize="13">above it, Scrip asks you</text>
    </g>
  );
}

const Waves = ({ y, offset = 0, speed }: { y: number; offset?: number; speed: string }) => (
  <g className={`waves ${speed}`} stroke="#fff" strokeWidth="1.5" opacity="0.8" fill="none">
    {Array.from({ length: 24 }, (_, i) => <path key={i} d={`M${offset - 70 + i * 70} ${y} q16 -5 32 0`} />)}
  </g>
);

const Compass = () => (
  <g className="compass" transform="translate(1290 150)">
    <text y="-52" textAnchor="middle" fill="var(--muted)" stroke="none" fontFamily={SERIF} fontWeight="600" fontSize="15">N</text>
    <circle r="40" /><circle r="32" />
    {Array.from({ length: 24 }, (_, i) => <path key={i} d="M0 -32V-40" transform={`rotate(${i * 15})`} />)}
    <path d="M-46 0H46M0 -46V46" />
    <path d="M0 -34 6 0 0 6-6 0Z" fill="#c4922e" stroke="none" /><path d="M0 34 6 0 0-6-6 0Z" fill="#8fa7ad" stroke="none" />
  </g>
);

const Sea = () => (
  <>
    <g stroke="var(--sky-line)">{[120, 330, 540, 750, 960, 1170, 1380].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="430" />)}<path d="M0 150H1440M0 300H1440" /></g>
    <Compass />
    <rect y="430" width="1440" height="210" fill="var(--far-sea)" />
    <path d="M0 430H1440" stroke="var(--sea-edge)" strokeWidth="2" />
    <Waves y={452} offset={20} speed="fast" />
    <Ship />
    <rect y="500" width="1440" height="154" fill="var(--sea)" opacity="0.92" />
    <Waves y={506} speed="mid" />
    <Waves y={560} offset={35} speed="back" />
    <Waves y={620} speed="slow" />
  </>
);

export function Scene() {
  return (
    <div className="scene">
      <div className="captions">
        <div className="cap yours"><small>What you see</small><b className="serif">Paying Ana Silva, 320 USDC</b><span>Inside your limit, so Scrip pays it alone</span></div>
        <div className="cap theirs"><small>What BNB Chain shows</small><b className="serif">A private transfer</b><span>No name and no amount</span></div>
      </div>
      <svg viewBox="0 0 1440 640" preserveAspectRatio="xMidYMax slice" role="img" aria-label="A cargo ship. Its coloured containers turn grey and closed: everyone can see it sail, nobody can see what is inside."><Sea /></svg>
    </div>
  );
}
