import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import type { Chart } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { plain } from "../text/inert.ts";
import { drawing, isAlone, rowsToDraw, wayThrough, type Drawing } from "../ui/table.ts";
import { sayNumber, sayTicks } from "../ui/words.ts";

/** By their order, so a color stays with its column. What was before is always the pale one. */
const FILL = ["fill-chart-1", "fill-chart-2", "fill-chart-3"];
const LINE = ["stroke-chart-1", "stroke-chart-2", "stroke-chart-3"];
const KEY = ["bg-chart-1", "bg-chart-2", "bg-chart-3"];
const LOOKS = ({ series }: Drawing) => {
  let n = 0;
  return series.map(({ before }) => (before ? { fill: "fill-chart-before", line: "stroke-chart-before", key: "bg-chart-before" } : { fill: FILL[n]!, line: LINE[n]!, key: KEY[n++]! }));
};

const [TOP, BOTTOM, SIGN] = [16, 22, 8];
/** So many bars can each have their number above them. A bar of zero would otherwise look like a missing one. */
const FEW = 12;

/** A bar from zero to its value, round only at the end that says something. */
function bar(x: number, width: number, zero: number, end: number): string {
  const round = Math.min(4, width / 2, Math.abs(end - zero));
  const to = end < zero ? round : -round;
  return `M${x} ${zero}V${end + to}Q${x} ${end} ${x + round} ${end}H${x + width - round}Q${x + width} ${end} ${x + width} ${end + to}V${zero}Z`;
}

/** Where everything stands in a chart of this size. */
function layOut({ names, series, places, ticks }: Drawing, { kind }: Chart, width: number, height: number) {
  const said = sayTicks(ticks);
  const left = Math.ceil(Math.max(...said.map((one) => one.length)) * SIGN) + 8;
  const [inner, high] = [Math.max(1, width - left - 4), Math.max(1, height - TOP - BOTTOM)];
  const [low, top] = [ticks[0]!, ticks.at(-1)!];
  const x = (n: number) => left + places[n]! * inner;
  const y = (value: number) => TOP + (1 - (value - low) / (top - low)) * high;
  const band = inner / names.length;
  const gap = band / series.length > 4 ? 2 : 0;
  const wide = Math.max(0.5, Math.min(24, (band * 0.72 - gap * (series.length - 1)) / series.length));
  const group = wide * series.length + gap * (series.length - 1);
  const leftOf = (n: number, s: number) => x(n) - group / 2 + s * (wide + gap);
  const longest = Math.min(14, names.reduce((most, name) => Math.max(most, name.length), 0)) * SIGN + 10;
  const named: number[] = [];
  names.forEach((_, n) => { if (!named.length || x(n) - x(named.at(-1)!) >= longest) named.push(n); });
  const drawn = series.map(({ values }, s) => {
    const rows = rowsToDraw(kind, values, x, y);
    return kind === "bar"
      ? { d: rows.map((n) => bar(leftOf(n, s), wide, y(0), y(values[n]!))).join(""), alone: [] }
      : { d: wayThrough(rows, values, x, y), alone: rows.filter((n) => isAlone(values, n)) };
  });
  return { said, left, high, x, y, band, wide, leftOf, longest, named, drawn };
}

/** Drawn here from the worker's table. The number of rows and the text in it are the worker's, so nothing of it is more than text. */
export function ProofChart({ rows, chart, className }: { rows: string[][]; chart: Chart; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [at, look] = useState<number>();
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    return () => size.disconnect();
  }, []);
  const drawn = useMemo(() => drawing(rows, chart), [rows, chart]);
  // Once for each size, and not whenever the pointer moves.
  const laid = useMemo(() => drawn && layOut(drawn, chart, width, height), [drawn, chart, width, height]);
  if (!drawn || !laid) return <div ref={box} className={className}><p>The chart does not fit its table.</p></div>;
  const { names, series, places, ticks } = drawn;
  const { said, left, high, x, y, band, wide, leftOf, longest, named } = laid;
  const looks = LOOKS(drawn);
  const nearest = (px: number) => places.reduce((best, _, n) => (Math.abs(x(n) - px) < Math.abs(x(best) - px) ? n : best), 0);
  const point = ({ clientX, currentTarget }: { clientX: number; currentTarget: Element }) => look(nearest(clientX - currentTarget.getBoundingClientRect().left));
  return (
    <div className={cn("grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-1.5", className)}>
      <div ref={box} className="min-h-0">
        {width > 0 && (
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={plain(`${series.map(({ name }) => name).join(", ")} by ${chart.x}`)}
            className="block font-sans text-xs" onPointerMove={point} onPointerDown={point} onPointerLeave={() => look(undefined)}>
            {ticks.map((tick, i) => (
              <g key={tick}>
                <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} className="stroke-border" />
                <text x={left - 8} y={y(tick) + 4} textAnchor="end" className="fill-muted-foreground">{said[i]}</text>
              </g>
            ))}
            {at !== undefined && (chart.kind === "bar"
              ? <rect x={x(at) - band / 2} width={band} y={TOP} height={high} className="fill-hover" />
              : <line x1={x(at)} x2={x(at)} y1={TOP} y2={TOP + high} className="stroke-input" />)}
            {named.map((n) => (
              <text key={n} x={x(n)} y={height - 5} textAnchor={chart.kind === "bar" ? "middle" : n === 0 ? "start" : x(n) + longest / 2 > width ? "end" : "middle"} className="fill-muted-foreground">
                {plain(names[n]!.length > 14 ? `${names[n]!.slice(0, 13)}…` : names[n]!)}
              </text>
            ))}
            {series.map(({ values }, s) => (chart.kind === "bar"
              ? (
                <g key={s}>
                  <path className={looks[s]!.fill} d={laid.drawn[s]!.d} />
                  {names.length * series.length <= FEW && wide >= 20 && values.map((value, n) => value !== undefined && (
                    <text key={n} x={leftOf(n, s) + wide / 2} y={y(Math.max(0, value)) - 4} textAnchor="middle" className="fill-foreground font-semibold">{sayNumber(value)}</text>
                  ))}
                </g>
              )
              : (
                <g key={s}>
                  <path className={cn("fill-none stroke-2", looks[s]!.line)} strokeLinejoin="round" strokeLinecap="round"
                    d={laid.drawn[s]!.d} />
                  {[...new Set([...laid.drawn[s]!.alone, ...(at !== undefined && values[at] !== undefined ? [at] : [])])]
                    .map((n) => <circle key={n} cx={x(n)} cy={y(values[n]!)} r="4" className={cn("stroke-background stroke-2", looks[s]!.fill)} />)}
                </g>
              )))}
          </svg>
        )}
      </div>
      {/* What the pointer is on stands here, so nothing lies over the chart. */}
      <p className="flex h-5 gap-x-3 overflow-hidden text-sm whitespace-nowrap text-muted-foreground">
        {series.map(({ name, values }, s) => (
          <span key={name} className="flex min-w-0 items-center gap-1.5">
            {series.length > 1 && <i className={cn("size-2.5 shrink-0 rounded-[2px]", looks[s]!.key)} />}
            <span className="min-w-0 truncate"><Inert text={name} /></span>
            {at !== undefined && <b className="font-semibold text-foreground">{values[at] === undefined ? "–" : sayNumber(values[at])}</b>}
          </span>
        ))}
        <span className="ml-auto min-w-0 truncate"><Inert text={at === undefined ? chart.x : `${chart.x} ${names[at]}`} /></span>
      </p>
    </div>
  );
}
