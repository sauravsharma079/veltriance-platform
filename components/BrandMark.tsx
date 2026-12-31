import { useId } from "react";

// The Ocriwa logo, redrawn from the owner's artwork so it stays sharp at any size. app/icon.svg and app/apple-icon.png are the
// same drawing, so change all three together. These blues belong to the logo alone; everything else uses the tokens in globals.css.
const TOP = "M492 692A358 335.5 0 0 1 410 484A358 335.5 0 0 1 768 149A353 332 0 0 1 1048 290L925 376A201 193 0 0 0 770 297A203 193 0 0 0 567 490A203 193 0 0 0 610 602Z";
const FOLD = "M413 527C432 390 560 270 770 297A203 193 0 0 0 567 490A203 193 0 0 0 610 602L492 692A358 335.5 0 0 1 413 527Z";
const BAR = "M428 794Q750 544 1079 309H1244L1087 419Q1040 458 990 493L625 766L582 794Z";
const LOW = "M629 794L784 680A219 205 0 0 0 967 567H1115A358 335.5 0 0 1 629 794Z";
type Gradient = { at: [number, number, number, number]; stops: [number, string, number?][] };
const GRADIENTS: Record<string, Gradient> = {
  a: { at: [425, 0, 930, 0], stops: [[0, "#031d9a"], [0.23, "#0228ab"], [0.39, "#0145ca"], [0.55, "#016fee"], [0.69, "#03a4fe"], [0.84, "#06d2fe"], [1, "#09ebff"]] },
  b: { at: [925, 240, 985, 335], stops: [[0, "#027de8", 0], [1, "#027de8", 1]] },
  c: { at: [430, 540, 720, 300], stops: [[0, "#010d56"], [0.55, "#011270"], [1, "#011f9b"]] },
  d: { at: [470, 785, 1190, 325], stops: [[0, "#000a52"], [0.2, "#010e67"], [0.35, "#01219d"], [0.5, "#0149d7"], [0.63, "#0173f9"], [0.77, "#04abfe"], [0.88, "#08d7fe"], [1, "#0df6ff"]] },
  e: { at: [660, 790, 1090, 640], stops: [[0, "#011286"], [0.22, "#0118a0"], [0.45, "#0045d5"], [0.68, "#0273ea"], [0.86, "#03a8f8"], [1, "#05c4f8"]] },
  f: { at: [985, 570, 1015, 650], stops: [[0, "#0158bd", 0.75], [1, "#0158bd", 0]] },
};
const LAYERS: [string, string][] = [["a", TOP], ["b", TOP], ["c", FOLD], ["d", BAR], ["e", LOW], ["f", LOW]];

/** On a white tile, because its darkest blues would disappear into the dark menu. */
export function BrandMark({ className = "size-7" }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="340 -2.5 974 974" className={`shrink-0 ${className}`} aria-hidden="true">
      <defs>
        {Object.entries(GRADIENTS).map(([k, { at: [x1, y1, x2, y2], stops }]) => (
          <linearGradient key={k} id={`${id}${k}`} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>{stops.map(([o, c, a]) => <stop key={o} offset={o} stopColor={c} stopOpacity={a} />)}</linearGradient>
        ))}
      </defs>
      <rect x="340" y="-2.5" width="974" height="974" rx="214" fill="#fff" />
      {LAYERS.map(([k, d]) => <path key={k} fill={`url(#${id}${k})`} d={d} />)}
    </svg>
  );
}

/** Its outline in one colour, for a large shape behind other things. */
export function BrandShape({ className = "" }: { className?: string }) {
  return <svg viewBox="410 149 834 671" aria-hidden="true" fill="currentColor" className={className}><path d={`${TOP}${BAR}${LOW}`} /></svg>;
}
