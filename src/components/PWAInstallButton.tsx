import { CheckCircle2, Download, ExternalLink, Laptop, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  buildLocalNodeAppSource,
  buildWindowsLauncherCmdSource,
} from '../shared/localInstallers';

function triggerTextDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, inIframe, install } = usePWAInstall();
  const [showDialog, setShowDialog] = useState(false);

  const standaloneUrl =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' || window.location.protocol === 'http:')
      ? window.location.href
      : null;

  const handleOpenMenu = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) return;
    }
    setShowDialog(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpenMenu}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 active:bg-slate-950 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{isInstalled ? 'Scarica Programma PC' : 'Scarica / Installa'}</span>
      </button>

      {showDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 id="pwa-install-title" className="text-base font-semibold text-slate-900">
                Scarica o Installa Epson ET-2821 Service
              </h2>
              <button
                type="button"
                onClick={() => setShowDialog(false)}
                aria-label="Chiudi finestra installazione"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
              {/* Opzione 1: Download diretto offline/istantaneo tramite Blob */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-start gap-3">
                  <Laptop className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      Programma Locale per PC (Consigliato per Wi-Fi su rete casa/ufficio)
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      Scarica direttamente il file sul tuo computer: si avvia in locale su{' '}
                      <span className="font-mono">http://127.0.0.1:3821</span> e comunica
                      direttamente con la stampante Epson ET-2821 sulla tua rete Wi-Fi.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pl-8">
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        buildWindowsLauncherCmdSource(),
                        'Epson-ET2821-Service.cmd',
                        'application/octet-stream',
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Scarica per Windows (.cmd)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        buildLocalNodeAppSource(),
                        'epson-et2821-service.mjs',
                        'text/javascript;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Scarica Mac / Linux / Node (.mjs)</span>
                  </button>
                </div>
              </div>

              {/* Opzione 2: Installazione App Web (PWA) */}
              <div className="space-y-2.5">
                <div className="font-semibold text-slate-900 text-sm">
                  Oppure installa questa Console Web come App (PWA)
                </div>

                {isInstalled ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>App web già installata in modalità autonoma.</span>
                  </div>
                ) : isInstallable ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await install();
                      if (ok) setShowDialog(false);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Installa Ora nel Browser</span>
                  </button>
                ) : inIframe && standaloneUrl ? (
                  <div className="space-y-2 text-xs text-slate-600">
                    <p>
                      Dall’anteprima incorporata il browser non avvia l’installazione PWA né USB:
                      apri prima la scheda autonoma per abilitare l’installazione diretta.
                    </p>
                    <a
                      href={standaloneUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold hover:bg-slate-50 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Apri in Nuova Scheda</span>
                    </a>
                  </div>
                ) : isIOS ? (
                  <p className="text-xs text-slate-600">
                    Su iPhone/iPad tocca <strong>Condividi</strong> in Safari e poi{' '}
                    <strong>Aggiungi alla schermata Home</strong>.
                  </p>
                ) : (
                  <p className="text-xs text-slate-600">
                    Se usi già Chrome/Edge su scheda autonoma, puoi anche installare la scorciatoia
                    dal menu del browser (<strong>⋮ → Salva e condividi → Installa app</strong>).
                  </p>
                )}
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowDialog(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
