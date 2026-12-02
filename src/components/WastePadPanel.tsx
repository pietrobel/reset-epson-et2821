import { AlertTriangle, CheckCircle2, Download, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import type { PrinterDiagnostics, WastePadCounter } from '../types/printer';

interface WastePadPanelProps {
  diagnostics: PrinterDiagnostics | null;
  isReading: boolean;
  isResetting: boolean;
  onRead: () => void;
  onOpenReset: () => void;
  onDownloadBackup?: () => void;
}

function getPadBarColor(status: WastePadCounter['status']): string {
  if (status === 'blocco') return 'bg-red-700';
  if (status === 'attenzione') return 'bg-amber-600';
  return 'bg-blue-700';
}

function getPadStatusLabel(status: WastePadCounter['status']): {
  text: string;
  className: string;
} {
  if (status === 'blocco') {
    return {
      text: 'Blocco servizio (>= 99%)',
      className: 'text-red-700 font-semibold',
    };
  }
  if (status === 'attenzione') {
    return {
      text: 'Soglia attenzione (>= 80%)',
      className: 'text-amber-700 font-semibold',
    };
  }
  return {
    text: 'Stato nominale',
    className: 'text-emerald-700 font-semibold',
  };
}

function CounterMeter({ counter }: { counter: WastePadCounter }) {
  const statusInfo = getPadStatusLabel(counter.status);
  return (
    <div className="py-5 border-b border-slate-200 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{counter.label}</h3>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
            Indirizzo EEPROM: {counter.eepromAddressHex} · Valore: {counter.currentPoints.toLocaleString('it-IT')} /{' '}
            {counter.maxPoints.toLocaleString('it-IT')} pt
          </p>
        </div>
        <div className="text-right">
          <div className="text-3xl font-mono font-bold text-slate-900 tabular-nums leading-none">
            {counter.percentage.toFixed(1)}
            <span className="text-base font-medium text-slate-500 ml-1">%</span>
          </div>
          <div className={`text-xs mt-1 ${statusInfo.className}`}>{statusInfo.text}</div>
        </div>
      </div>

      <div
        className="w-full h-3 bg-slate-100 rounded-sm overflow-hidden border border-slate-200"
        role="progressbar"
        aria-valuenow={counter.percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={counter.label}
      >
        <div
          className={`h-full transition-all duration-200 ${getPadBarColor(counter.status)}`}
          style={{ width: `${Math.min(100, Math.max(0, counter.percentage))}%` }}
        />
      </div>
    </div>
  );
}

export function WastePadPanel({
  diagnostics,
  isReading,
  isResetting,
  onRead,
  onOpenReset,
  onDownloadBackup,
}: WastePadPanelProps) {
  return (
    <section
      id="diagnostica"
      className="bg-white border border-slate-200 rounded-xl p-6 lg:p-7"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            01. Contatore Tampone Inchiostro di Scarto
          </p>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            Lettura Percentuale e Reset Protetto
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Leggi in sola lettura i registri del tampone assorbente prima di qualsiasi intervento.
            Il reset è protetto da verifica modello ET-2821 e backup EEPROM preventivo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onRead}
            disabled={isReading || isResetting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 active:bg-blue-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isReading ? 'animate-spin' : ''}`} />
            <span>{isReading ? 'Lettura in corso...' : 'Leggi Percentuale'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenReset}
            disabled={isReading || isResetting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm font-semibold hover:bg-red-100 active:bg-red-200 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Resetta Contatore</span>
          </button>
        </div>
      </div>

      {!diagnostics ? (
        <div className="py-12 text-center">
          <ShieldCheck className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900">
            Nessuna lettura diagnostica eseguita
          </h3>
          <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
            Seleziona il canale di connessione (Wi-Fi, USB o Banco di Prova) e premi{' '}
            <strong className="font-semibold text-slate-900">Leggi Percentuale</strong> per
            interrogare la stampante Epson ET-2821 in sola lettura.
          </p>
        </div>
      ) : (
        <div className="mt-2">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-b border-slate-200 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              {diagnostics.printerState === 'blocco_servizio' ||
              diagnostics.printerState === 'avviso_tampone' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              )}
              <span className="font-medium text-slate-800">{diagnostics.printerStateLabel}</span>
            </div>
            <div className="font-mono tabular-nums text-slate-500">
              Ultima lettura: {new Date(diagnostics.lastReadAt).toLocaleTimeString('it-IT')}
            </div>
          </div>

          <CounterMeter counter={diagnostics.mainPad} />
          <CounterMeter counter={diagnostics.platenPad} />

          <div className="pt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
            <div className="font-mono tabular-nums">
              Snapshot registri tampone:{' '}
              {Object.entries(diagnostics.eepromSnapshotHex)
                .map(([addr, val]) => `${addr}=${val}`)
                .join(' · ')}
            </div>
            <div className="flex items-center gap-4">
              {diagnostics.modelVerified ? (
                <span className="text-emerald-700 font-medium">
                  Modello ET-2821 verificato per reset protetto
                </span>
              ) : (
                <span className="text-red-700 font-medium">
                  Modello non verificato — scrittura bloccata per sicurezza
                </span>
              )}
              {onDownloadBackup && (
                <button
                  type="button"
                  onClick={onDownloadBackup}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Esporta Backup</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
