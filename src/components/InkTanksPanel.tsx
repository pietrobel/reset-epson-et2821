import { Droplets } from 'lucide-react';
import type { InkColorCode, InkTankStatus } from '../types/printer';

interface InkTanksPanelProps {
  tanks: InkTankStatus[] | null;
}

const TANK_STYLES: Record<
  InkColorCode,
  { fill: string; border: string; labelShort: string }
> = {
  BK: { fill: 'bg-slate-900', border: 'border-slate-300', labelShort: 'BK' },
  C: { fill: 'bg-cyan-600', border: 'border-cyan-200', labelShort: 'C' },
  M: { fill: 'bg-pink-600', border: 'border-pink-200', labelShort: 'M' },
  Y: { fill: 'bg-amber-400', border: 'border-amber-200', labelShort: 'Y' },
};

const DEFAULT_TANKS: InkTankStatus[] = [
  { code: 'BK', label: 'Nero (BK)', percentage: 0, status: 'normale', source: 'In attesa di lettura' },
  { code: 'C', label: 'Ciano (C)', percentage: 0, status: 'normale', source: 'In attesa di lettura' },
  { code: 'M', label: 'Magenta (M)', percentage: 0, status: 'normale', source: 'In attesa di lettura' },
  { code: 'Y', label: 'Giallo (Y)', percentage: 0, status: 'normale', source: 'In attesa di lettura' },
];

export function InkTanksPanel({ tanks }: InkTanksPanelProps) {
  const items = tanks ?? DEFAULT_TANKS;
  const hasData = tanks !== null;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 lg:p-7">
      <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            02. Telemetria Serbatoi EcoTank
          </p>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            Livelli Inchiostro CMYK
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Stima firmware dei quattro serbatoi frontali EcoTank (serie 104).
          </p>
        </div>
        <Droplets className="w-5 h-5 text-slate-400 shrink-0 mt-1" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6">
        {items.map((tank) => {
          const style = TANK_STYLES[tank.code];
          return (
            <div
              key={tank.code}
              className="flex flex-col items-center p-4 rounded-lg border border-slate-200 bg-slate-50/50"
            >
              <span className="text-xs font-mono font-semibold text-slate-700 mb-3">
                {style.labelShort}
              </span>

              <div
                className={`relative w-12 h-28 rounded-md border ${style.border} bg-white overflow-hidden flex items-end`}
                aria-label={`${tank.label}: ${hasData ? `${tank.percentage}%` : 'Non letto'}`}
              >
                <div
                  className={`w-full transition-all duration-200 ${style.fill}`}
                  style={{ height: `${hasData ? tank.percentage : 0}%` }}
                />
                <div className="absolute inset-x-0 top-1/4 border-t border-dashed border-slate-300/70" />
                <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-300/70" />
                <div className="absolute inset-x-0 top-3/4 border-t border-dashed border-slate-300/70" />
              </div>

              <div className="mt-3 text-center">
                <div className="text-lg font-mono font-bold text-slate-900 tabular-nums">
                  {hasData ? `${tank.percentage}%` : '--%'}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">{tank.label}</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {!hasData
                    ? 'Non letto'
                    : tank.status === 'critico'
                      ? 'Ricarica urgente'
                      : tank.status === 'basso'
                        ? 'Livello basso'
                        : 'Livello OK'}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
