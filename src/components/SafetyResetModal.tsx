import { AlertTriangle, CheckCircle2, Download, Lock, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import type { PrinterDiagnostics } from '../types/printer';
import { EXPECTED_RESET_PHRASE } from '../types/printer';

interface SafetyResetModalProps {
  isOpen: boolean;
  diagnostics: PrinterDiagnostics;
  backupDownloaded: boolean;
  isResetting: boolean;
  onDownloadBackup: () => void;
  onClose: () => void;
  onConfirmReset: (params: {
    confirmedPhysicalPad: boolean;
    backupDownloaded: boolean;
    confirmationText: string;
  }) => void;
}

export function SafetyResetModal({
  isOpen,
  diagnostics,
  backupDownloaded,
  isResetting,
  onDownloadBackup,
  onClose,
  onConfirmReset,
}: SafetyResetModalProps) {
  const [confirmedPhysicalPad, setConfirmedPhysicalPad] = useState(false);
  const [confirmationText, setConfirmationText] = useState('');

  if (!isOpen) return null;

  const phraseMatches = confirmationText.trim().toUpperCase() === EXPECTED_RESET_PHRASE;
  const canExecute =
    diagnostics.modelVerified &&
    backupDownloaded &&
    confirmedPhysicalPad &&
    phraseMatches &&
    !isResetting;

  const missingSteps: string[] = [];
  if (!diagnostics.modelVerified) missingSteps.push('modello ET-2821 non verificato');
  if (!backupDownloaded) missingSteps.push('scaricare il backup (passo 2)');
  if (!confirmedPhysicalPad) missingSteps.push('spuntare la conferma tampone (passo 3)');
  if (!phraseMatches) missingSteps.push(`digitare "${EXPECTED_RESET_PHRASE}" (passo 4)`);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="safety-reset-title"
    >
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-700 shrink-0" />
            <h2 id="safety-reset-title" className="text-base font-semibold text-slate-900">
              Interblocco di Sicurezza Prima del Reset — ET-2821
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isResetting}
            aria-label="Chiudi finestra di sicurezza"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 leading-relaxed">
            <strong>Protezione hardware attiva:</strong> questa procedura scrive esclusivamente sui
            registri contatore del tampone (<span className="font-mono">0x0030–0x0033</span>) dopo
            aver verificato il modello ET-2821. Non altera mai Serial Number, MAC Wi-Fi o Head ID.
          </div>

          <div className="space-y-3">
            {/* Step 1: Verifica modello */}
            <div className="flex items-start justify-between gap-3 py-3 border-b border-slate-200">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  1. Verifica identità modello stampante
                </div>
                <div className="text-xs text-slate-600 mt-0.5 font-mono">
                  Rilevato: {diagnostics.detectedModelString}
                </div>
              </div>
              {diagnostics.modelVerified ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                  Verificato
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                  Bloccato
                </span>
              )}
            </div>

            {/* Step 2: Backup EEPROM */}
            <div className="flex items-start justify-between gap-3 py-3 border-b border-slate-200">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  2. Backup preventivo registri EEPROM
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Salva localmente i valori attuali ({diagnostics.mainPad.percentage.toFixed(1)}% /{' '}
                  {diagnostics.platenPad.percentage.toFixed(1)}%) con impronta SHA-256.
                </div>
              </div>
              <button
                type="button"
                onClick={onDownloadBackup}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  backupDownloaded
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-blue-700 text-white hover:bg-blue-800'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{backupDownloaded ? 'Backup Salvato' : 'Scarica Backup'}</span>
              </button>
            </div>

            {/* Step 3: Conferma fisica tampone */}
            <label className="flex items-start gap-3 py-3 border-b border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmedPhysicalPad}
                onChange={(e) => setConfirmedPhysicalPad(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="block text-sm font-semibold text-slate-900 mb-0.5">
                  3. Conferma manutenzione fisica del tampone assorbente
                </strong>
                Confermo di aver sostituito/pulito le spugnette di scarto o collegato un serbatoio
                esterno di raccolta inchiostro per evitare fuoriuscite interne nella stampante.
              </span>
            </label>

            {/* Step 4: Frase di conferma */}
            <div className="pt-1">
              <label
                htmlFor="confirm-reset-phrase"
                className="block text-sm font-semibold text-slate-900 mb-1"
              >
                4. Conferma esplicita di scrittura
              </label>
              <p className="text-xs text-slate-600 mb-2">
                Digita esattamente <span className="font-mono font-semibold">{EXPECTED_RESET_PHRASE}</span>{' '}
                per sbloccare il pulsante di reset.
              </p>
              <input
                id="confirm-reset-phrase"
                type="text"
                value={confirmationText}
                onChange={(e) => setConfirmationText(e.target.value)}
                placeholder={EXPECTED_RESET_PHRASE}
                autoComplete="off"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-700/15"
              />
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 space-y-3">
          {missingSteps.length > 0 && (
            <div className="text-xs text-slate-600">
              Per abilitare il reset manca ancora: <span className="font-medium text-slate-900">{missingSteps.join(' · ')}</span>.
            </div>
          )}
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isResetting}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="button"
              disabled={!canExecute}
              onClick={() =>
                onConfirmReset({
                  confirmedPhysicalPad,
                  backupDownloaded,
                  confirmationText,
                })
              }
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>{isResetting ? 'Reset protetto in corso...' : 'Esegui Reset Sicuro'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
