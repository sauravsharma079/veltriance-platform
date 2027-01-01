/**
 * The picture behind the greeting: a quiet harbour, drawn for Ocriwa. Goods come in by sea and go on by road, which is what the
 * platform is about. Its colours are the scene-* tokens in globals.css, and the sky follows the time of day.
 */
export function Scene({ className = "" }: { className?: string }) {
  const box = (x: number, y: number, c: string, w = 26) => <rect key={`${x}${y}`} x={x} y={y} width={w} height="11" rx="1" className={c} />;
  const tree = (x: number, y: number, k = 1) => <g key={`${x}${y}`} transform={`translate(${x} ${y}) scale(${k})`}><path d="M0 0V-14" className="stroke-scene-deep" strokeWidth="2" /><ellipse cy="-24" rx="9" ry="15" className="fill-scene-tree" /></g>;
  return (
    <svg viewBox="0 0 1440 460" preserveAspectRatio="xMaxYMax slice" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="scene-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--scene-high)" /><stop offset="0.72" stopColor="var(--scene-low)" /></linearGradient>
        <linearGradient id="scene-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--color-scene-sea)" stopOpacity="0.55" /><stop offset="1" stopColor="var(--color-scene-sea)" /></linearGradient>
        <radialGradient id="scene-sun"><stop offset="0" stopColor="var(--scene-sun)" /><stop offset="0.42" stopColor="var(--scene-sun)" stopOpacity="0.9" /><stop offset="0.45" stopColor="var(--scene-sun)" stopOpacity="0.28" /><stop offset="1" stopColor="var(--scene-sun)" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="1440" height="460" fill="url(#scene-sky)" />
      <circle cx="1130" cy="150" r="120" fill="url(#scene-sun)" />
      <g className="fill-white" opacity="0.75"><path d="M760 92c10-17 34-20 48-7 9-7 25-4 30 8 15-2 24 6 24 14H742c0-8 7-15 18-15Z" /><path d="M1230 62c8-13 26-15 37-5 7-5 19-3 23 6 11-1 18 5 18 11h-92c0-6 5-12 14-12Z" opacity="0.8" /><path d="M420 54c8-13 26-15 37-5 7-5 19-3 23 6 11-1 18 5 18 11h-92c0-6 5-12 14-12Z" opacity="0.6" /></g>
      <path d="M0 262C150 196 268 214 392 246S640 190 796 214s214 34 322 2 214-44 322-6V330H0Z" className="fill-scene-far" />
      <path d="M0 300c134-50 262-28 400-12s250-34 396-26 250 30 372 6 196-26 272-12v84H0Z" className="fill-scene-mid" />
      <rect y="304" width="1440" height="156" fill="url(#scene-sea)" />
      <g className="stroke-white" strokeWidth="2" strokeLinecap="round" opacity="0.5"><path d="M640 334h64M730 346h34M1210 330h52M1096 352h40M560 352h40M1310 350h58M900 372h46" /></g>
      {/* The ship */}
      <g>
        {[852, 880, 908, 936, 964, 992].map((x, i) => box(x, 309, ["fill-brand", "fill-scene-warm", "fill-asked", "fill-brand-light", "fill-scene-sand", "fill-brand"][i]))}
        {[880, 908, 936, 964].map((x, i) => box(x, 297, ["fill-asked", "fill-brand", "fill-scene-sand", "fill-scene-warm"][i]))}
        {[908, 936].map((x, i) => box(x, 285, ["fill-scene-warm", "fill-brand-light"][i]))}
        <path d="M1028 320v-36h22v36Z" className="fill-white" /><path d="M1032 290h14v5h-14zM1032 299h14v3h-14z" className="fill-scene-mid" /><path d="M1036 284v-13h7v13Z" className="fill-scene-warm" />
        <path d="M832 320h242l-15 24a10 10 0 0 1-8 4H860a12 12 0 0 1-10-6Z" className="fill-scene-deep" /><path d="M840 333h226" className="stroke-white" strokeWidth="2" opacity="0.55" />
      </g>
      {/* The quay, its crane and the road inland */}
      <path d="M1160 392c60-16 176-20 280-18v86H1100c12-32 22-56 60-68Z" className="fill-scene-near" />
      <g className="stroke-scene-deep" strokeWidth="4" fill="none" strokeLinejoin="round"><path d="M1216 384v-92h44v92M1216 336h44M1216 292l44 44M1150 292h172l-18-22h-62l-26 22M1242 270v-18" /><path d="M1176 292v34" strokeWidth="2" /></g>
      {box(1163, 326, "fill-scene-warm")}
      {[1288, 1316, 1344].map((x, i) => box(x, 368, ["fill-brand", "fill-scene-sand", "fill-asked"][i]))}{box(1302, 356, "fill-brand-light")}
      <path d="M0 398c150-46 320-34 470-6s270 46 420 34 220-30 320-22 160 12 230 6v50H0Z" className="fill-scene-near" />
      <path d="M0 430c180-34 340-10 520 6s330 14 480 2 270-22 440-10v32H0Z" className="fill-scene-front" />
      <path d="M1440 418c-90-12-180-10-262 2s-170 26-300 24-280-22-420-26S160 432 0 446" className="stroke-white" strokeWidth="7" fill="none" opacity="0.85" /><path d="M1440 418c-90-12-180-10-262 2s-170 26-300 24-280-22-420-26S160 432 0 446" className="stroke-scene-mid" strokeWidth="1.5" strokeDasharray="10 9" fill="none" />
      <g transform="translate(1034 407)"><rect width="38" height="19" rx="2" className="fill-white" /><rect x="4" y="4" width="30" height="11" rx="1" className="fill-brand" opacity="0.85" /><path d="M40 6h11l7 8v5H40Z" className="fill-scene-warm" /><circle cx="10" cy="21" r="4" className="fill-scene-deep" /><circle cx="28" cy="21" r="4" className="fill-scene-deep" /><circle cx="50" cy="21" r="4" className="fill-scene-deep" /></g>
      {[[60, 412, 1.1], [92, 418, 0.8], [318, 398, 0.9], [610, 420, 1], [640, 424, 0.75], [1390, 408, 1.1], [1418, 412, 0.8]].map(([x, y, k]) => tree(x, y, k))}
    </svg>
  );
}
