import {
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  Printer,
  ShieldCheck,
  Usb,
  Wifi,
} from 'lucide-react';
import { useState } from 'react';
import { InkTanksPanel } from './components/InkTanksPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SafetyResetModal } from './components/SafetyResetModal';
import { WastePadPanel } from './components/WastePadPanel';
import { readSimulatedEt2821, resetSimulatedEt2821 } from './services/simulationEpson';
import {
  getPairedEpsonUsbDevice,
  isEmbeddedInIframe,
  isWebUsbAllowedByPolicy,
  isWebUsbSupported,
  readPrinterViaWebUsb,
  requestEpsonUsbDevice,
  resetPrinterViaWebUsb,
  type UsbDeviceLike,
} from './services/webUsbEpson';
import {
  buildLocalNodeAppSource,
  buildWindowsLauncherCmdSource,
} from './shared/localInstallers';
import type {
  AuditLogEntry,
  ConnectionMode,
  EepromBackupFile,
  PrinterDiagnostics,
  SimulationScenario,
  WifiReadResponse,
  WifiResetResponse,
} from './types/printer';

const PRINTER_IMAGE_URL = '/src/assets/images/epson_et2821_printer_1796245577532.jpg';

function downloadTextFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadJsonFile(data: unknown, filename: string) {
  downloadTextFile(JSON.stringify(data, null, 2), filename, 'application/json');
}

async function parseJsonSafely<T>(res: Response): Promise<{ ok: boolean; data?: T; htmlFallback?: boolean }> {
  const rawText = await res.text();
  const trimmed = rawText.trim().toLowerCase();
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
    return { ok: false, htmlFallback: true };
  }
  try {
    return { ok: true, data: JSON.parse(rawText) as T };
  } catch {
    return { ok: false };
  }
}

async function createClientSideBackup(diagnostics: PrinterDiagnostics): Promise<EepromBackupFile> {
  const base = {
    schemaVersion: 'ET2821-SAFE-BACKUP-1.0',
    generatedAt: new Date().toISOString(),
    model: diagnostics.model,
    serialNumber: diagnostics.serialNumber,
    firmwareVersion: diagnostics.firmwareVersion,
    connectionMode: diagnostics.connectionMode,
    endpointLabel: diagnostics.endpointLabel,
    preResetCounters: {
      mainPadPercentage: diagnostics.mainPad.percentage,
      mainPadPoints: diagnostics.mainPad.currentPoints,
      mainPadMaxPoints: diagnostics.mainPad.maxPoints,
      platenPadPercentage: diagnostics.platenPad.percentage,
      platenPadPoints: diagnostics.platenPad.currentPoints,
      platenPadMaxPoints: diagnostics.platenPad.maxPoints,
    },
    eepromRegisters: diagnostics.eepromSnapshotHex,
  };
  let sha256Integrity = 'local-browser-snapshot';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(JSON.stringify(base));
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    sha256Integrity = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return { ...base, sha256Integrity };
}

export default function App() {
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('wifi');
  const [wifiIp, setWifiIp] = useState('192.168.1.50');
  const [usbDevice, setUsbDevice] = useState<UsbDeviceLike | null>(null);
  const [simScenario, setSimScenario] = useState<SimulationScenario>('warning');

  const [diagnostics, setDiagnostics] = useState<PrinterDiagnostics | null>(null);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [bannerError, setBannerError] = useState<{ title: string; detail: string } | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);

  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);

  const webUsbAvailable = isWebUsbSupported();
  const webUsbPolicyAllowed = isWebUsbAllowedByPolicy();
  const inIframe = isEmbeddedInIframe();
  const standaloneUrl =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' || window.location.protocol === 'http:')
      ? window.location.href
      : null;

  const appendLog = (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => {
    setAuditLog((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString('it-IT'),
      },
      ...prev.slice(0, 19),
    ]);
  };

  const handleSelectMode = (mode: ConnectionMode) => {
    setConnectionMode(mode);
    setBannerError(null);
    setBannerSuccess(null);
    setBackupDownloaded(false);
  };

  const handleConnectUsb = async () => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const device = await requestEpsonUsbDevice();
      setUsbDevice(device);
      setBannerSuccess(
        `Dispositivo USB selezionato: ${device.productName || 'Epson USB'} (VID 0x${device.vendorId.toString(16).toUpperCase()}). Premi "Leggi Percentuale" per verificare il modello.`,
      );
      appendLog({
        mode: 'usb',
        action: 'Verifica Sicurezza',
        outcome: 'riuscita',
        detail: `Dispositivo USB abbinato: ${device.productName || 'Epson'} (PID 0x${device.productId.toString(16).toUpperCase()})`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Selezione dispositivo USB annullata o non riuscita.';
      setBannerError({
        title: 'Connessione USB non completata',
        detail: message,
      });
      appendLog({
        mode: 'usb',
        action: 'Verifica Sicurezza',
        outcome: 'errore',
        detail: message,
      });
    }
  };

  const handleReadCounters = async (): Promise<PrinterDiagnostics | null> => {
    setBannerError(null);
    setBannerSuccess(null);
    setIsReading(true);

    try {
      if (connectionMode === 'simulation') {
        const simData = readSimulatedEt2821(simScenario);
        setDiagnostics(simData);
        setBackupDownloaded(false);
        setBannerSuccess(
          `Lettura completata (Banco di Prova): Tampone Principale al ${simData.mainPad.percentage.toFixed(1)}%.`,
        );
        appendLog({
          mode: 'simulation',
          action: 'Lettura',
          outcome: 'riuscita',
          detail: `Tampone Principale ${simData.mainPad.percentage.toFixed(1)}% · Platen ${simData.platenPad.percentage.toFixed(1)}%`,
        });
        return simData;
      }

      if (connectionMode === 'usb') {
        let activeUsb = usbDevice ?? (await getPairedEpsonUsbDevice());
        if (!activeUsb) {
          activeUsb = await requestEpsonUsbDevice();
        }
        setUsbDevice(activeUsb);
        const usbData = await readPrinterViaWebUsb(activeUsb);
        setDiagnostics(usbData);
        setBackupDownloaded(false);
        setBannerSuccess(
          `Lettura USB completata: ${usbData.model} (${usbData.mainPad.percentage.toFixed(1)}%).`,
        );
        appendLog({
          mode: 'usb',
          action: 'Lettura',
          outcome: 'riuscita',
          detail: `${usbData.detectedModelString} · Tampone ${usbData.mainPad.percentage.toFixed(1)}%`,
        });
        return usbData;
      }

      // Modalità Wi-Fi tramite backend Express
      const res = await fetch('/api/printer/wifi/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: wifiIp.trim() }),
      });
      const parsed = await parseJsonSafely<WifiReadResponse>(res);

      if (!parsed.ok || !parsed.data) {
        const msg = parsed.htmlFallback
          ? 'Il bridge Wi-Fi locale non è attivo su questo indirizzo cloud (la risposta è una pagina HTML anziché il servizio locale). Per leggere via Wi-Fi la tua ET-2821 su rete domestica, scarica e avvia il programma locale per Windows/Mac oppure prova subito il Banco di Prova.'
          : 'Risposta non valida dal servizio locale Wi-Fi.';
        setBannerError({
          title: 'Servizio Wi-Fi locale non disponibile in questo ambiente',
          detail: msg,
        });
        appendLog({
          mode: 'wifi',
          action: 'Lettura',
          outcome: 'errore',
          detail: `${wifiIp.trim()} · Servizio locale non raggiungibile da anteprima cloud`,
        });
        return null;
      }

      const payload = parsed.data;
      if (!res.ok || !payload.ok || !payload.diagnostics) {
        const msg = payload.errorMessage || 'Impossibile leggere la stampante via Wi-Fi.';
        const note = payload.technicalNote ? ` ${payload.technicalNote}` : '';
        setBannerError({
          title: 'Stampante non raggiungibile via Wi-Fi',
          detail: `${msg}${note}`,
        });
        appendLog({
          mode: 'wifi',
          action: 'Lettura',
          outcome: 'errore',
          detail: `${wifiIp.trim()} · ${msg}`,
        });
        return null;
      }

      setDiagnostics(payload.diagnostics);
      setBackupDownloaded(false);
      setBannerSuccess(
        `Lettura Wi-Fi completata su ${wifiIp.trim()}: ${payload.diagnostics.model}.`,
      );
      appendLog({
        mode: 'wifi',
        action: 'Lettura',
        outcome: 'riuscita',
        detail: `${wifiIp.trim()} · ${payload.diagnostics.detectedModelString}`,
      });
      return payload.diagnostics;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Errore durante la lettura diagnostica.';
      setBannerError({
        title: 'Errore durante la lettura',
        detail: message,
      });
      appendLog({
        mode: connectionMode,
        action: 'Lettura',
        outcome: 'errore',
        detail: message,
      });
      return null;
    } finally {
      setIsReading(false);
    }
  };

  const handleOpenResetWithPrecheck = async () => {
    if (diagnostics && diagnostics.connectionMode === connectionMode) {
      setIsResetModalOpen(true);
      return;
    }
    const readResult = await handleReadCounters();
    if (readResult) {
      setIsResetModalOpen(true);
    }
  };

  const handleStartSimulationCheck = () => {
    setConnectionMode('simulation');
    setBannerError(null);
    const simData = readSimulatedEt2821(simScenario);
    setDiagnostics(simData);
    setBackupDownloaded(false);
    setBannerSuccess(
      `Banco di Prova avviato: Tampone Principale al ${simData.mainPad.percentage.toFixed(1)}%. Ora puoi provare anche "Resetta Contatore".`,
    );
    appendLog({
      mode: 'simulation',
      action: 'Lettura',
      outcome: 'riuscita',
      detail: `Test rapido avviato · Tampone Principale ${simData.mainPad.percentage.toFixed(1)}%`,
    });
  };

  const handleDownloadBackup = async () => {
    if (!diagnostics) return;
    setBannerError(null);

    try {
      let backup: EepromBackupFile | undefined;
      try {
        const res = await fetch('/api/printer/backup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diagnostics }),
        });
        const parsed = await parseJsonSafely<{ ok: boolean; backup?: EepromBackupFile }>(res);
        if (res.ok && parsed.ok && parsed.data?.ok && parsed.data.backup) {
          backup = parsed.data.backup;
        }
      } catch {
        // Fallback locale automatico
      }

      if (!backup) {
        backup = await createClientSideBackup(diagnostics);
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      downloadJsonFile(backup, `backup-eeprom-et2821-${stamp}.json`);
      setBackupDownloaded(true);
      appendLog({
        mode: diagnostics.connectionMode,
        action: 'Backup EEPROM',
        outcome: 'riuscita',
        detail: `Snapshot salvato (SHA-256: ${backup.sha256Integrity.slice(0, 12)}...)`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Impossibile scaricare il backup.';
      setBannerError({ title: 'Backup non riuscito', detail: message });
    }
  };

  const handleConfirmReset = async (params: {
    confirmedPhysicalPad: boolean;
    backupDownloaded: boolean;
    confirmationText: string;
  }) => {
    if (!diagnostics) return;
    setBannerError(null);
    setBannerSuccess(null);
    setIsResetting(true);

    try {
      if (diagnostics.connectionMode === 'simulation') {
        const updated = resetSimulatedEt2821(diagnostics);
        setDiagnostics(updated);
        setIsResetModalOpen(false);
        setBannerSuccess(
          'Reset protetto completato nel Banco di Prova: Tampone Principale e Platen riportati allo 0.0%.',
        );
        appendLog({
          mode: 'simulation',
          action: 'Reset Protetto',
          outcome: 'riuscita',
          detail: 'Registri 0x0030–0x0033 azzerati allo 0.0% dopo verifica sicurezza.',
        });
        return;
      }

      if (diagnostics.connectionMode === 'usb') {
        if (!usbDevice) {
          throw new Error('Dispositivo USB scollegato.');
        }
        const updated = await resetPrinterViaWebUsb(usbDevice);
        setDiagnostics(updated);
        setIsResetModalOpen(false);
        setBannerSuccess(
          'Reset protetto completato via USB. Riavvia la stampante ET-2821 per applicare il nuovo contatore.',
        );
        appendLog({
          mode: 'usb',
          action: 'Reset Protetto',
          outcome: 'riuscita',
          detail: 'Scrittura selettiva completata via WebUSB e uscita remota eseguita.',
        });
        return;
      }

      const res = await fetch('/api/printer/wifi/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: wifiIp.trim(),
          confirmedPhysicalPad: params.confirmedPhysicalPad,
          backupDownloaded: params.backupDownloaded,
          confirmationText: params.confirmationText,
        }),
      });
      const parsedReset = await parseJsonSafely<WifiResetResponse>(res);

      if (!parsedReset.ok || !parsedReset.data) {
        const msg = parsedReset.htmlFallback
          ? 'Il servizio Wi-Fi locale non è attivo in questo ambiente web. Scarica e avvia il programma locale Windows/Mac per eseguire il reset Wi-Fi sulla tua rete domestica.'
          : 'Risposta non valida dal server durante il reset protetto.';
        setBannerError({
          title: 'Reset non disponibile in questo ambiente',
          detail: msg,
        });
        appendLog({
          mode: 'wifi',
          action: 'Reset Protetto',
          outcome: 'bloccata',
          detail: msg,
        });
        return;
      }

      const payload = parsedReset.data;
      if (!res.ok || !payload.ok || !payload.diagnostics) {
        const msg = payload.errorMessage || 'Reset protetto annullato per sicurezza.';
        setBannerError({
          title: 'Reset bloccato o non riuscito',
          detail: msg,
        });
        appendLog({
          mode: 'wifi',
          action: 'Reset Protetto',
          outcome: 'bloccata',
          detail: msg,
        });
        return;
      }

      setDiagnostics(payload.diagnostics);
      setIsResetModalOpen(false);
      setBannerSuccess(
        'Reset protetto completato via Wi-Fi. Spegni e riaccendi la Epson ET-2821 per confermare la fine del blocco.',
      );
      appendLog({
        mode: 'wifi',
        action: 'Reset Protetto',
        outcome: 'riuscita',
        detail: `${wifiIp.trim()} · Registri tampone azzerati allo 0.0%`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Errore durante il reset protetto.';
      setBannerError({
        title: 'Operazione interrotta in sicurezza',
        detail: message,
      });
      appendLog({
        mode: diagnostics.connectionMode,
        action: 'Reset Protetto',
        outcome: 'errore',
        detail: message,
      });
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-slate-900">
      {/* Top Bar Contract: 1 riga, 3 zone separate da gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#connessione"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Epson ET-2821 Service
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#connessione"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Connessione
            </a>
            <a
              href="#diagnostica"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Diagnostica
            </a>
            <a
              href="#sicurezza"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Sicurezza
            </a>
            <a
              href="#registro"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Registro
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <PWAInstallButton />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-8 space-y-8">
        {/* Avvisi di stato chiari (non basati solo sul colore) */}
        {bannerError && (
          <div
            role="alert"
            className="bg-white border border-red-300 rounded-xl p-4 space-y-3 text-sm"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-red-900">{bannerError.title}</div>
                <p className="text-red-800 mt-0.5 leading-relaxed">{bannerError.detail}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 pl-8">
              <button
                type="button"
                onClick={handleStartSimulationCheck}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Prova subito nel Banco di Prova
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    buildWindowsLauncherCmdSource(),
                    'Epson-ET2821-Service.cmd',
                    'application/octet-stream',
                  )
                }
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Scarica per Windows (.cmd)
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    buildLocalNodeAppSource(),
                    'epson-et2821-service.mjs',
                    'text/javascript;charset=utf-8',
                  )
                }
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Scarica Mac / Linux (.mjs)
              </button>
            </div>
          </div>
        )}

        {bannerSuccess && (
          <div
            role="status"
            className="bg-white border border-emerald-300 rounded-xl p-4 flex items-start gap-3 text-sm"
          >
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="font-medium text-emerald-900 leading-relaxed">{bannerSuccess}</div>
          </div>
        )}

        {/* Sezione Connessione e Identificazione Hardware */}
        <section
          id="connessione"
          className="bg-white border border-slate-200 rounded-xl p-6 lg:p-7"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-8 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-2">
                  <span>Manutenzione Epson EcoTank ET-2821</span>
                  <span aria-hidden="true">·</span>
                  <span>Protocollo IEEE 1284.4 / ESC/P-R</span>
                  <span aria-hidden="true">·</span>
                  <span>Scrittura Selettiva Protetta</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                  Console di Lettura e Reset Sicuro Contatore Inchiostro
                </h1>
                <p className="text-sm sm:text-base text-slate-600 mt-2 max-w-2xl leading-relaxed">
                  Collega la stampante tramite Wi-Fi locale o cavo USB diretto per leggere la
                  percentuale del tampone inchiostro di scarto e dei serbatoi CMYK, ed eseguire
                  l’azzeramento protetto senza rischi per il firmware.
                </p>
              </div>

              {/* Selettore canale di connessione */}
              <div className="space-y-4">
                <div
                  className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                  role="tablist"
                  aria-label="Modalità di connessione stampante"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={connectionMode === 'wifi'}
                    onClick={() => handleSelectMode('wifi')}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      connectionMode === 'wifi'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    <span>Wi-Fi (Rete Locale)</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={connectionMode === 'usb'}
                    onClick={() => handleSelectMode('usb')}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      connectionMode === 'usb'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>USB (WebUSB Diretto)</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={connectionMode === 'simulation'}
                    onClick={() => handleSelectMode('simulation')}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      connectionMode === 'simulation'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    <span>Banco di Prova (Simulazione)</span>
                  </button>
                </div>

                {connectionMode === 'wifi' && (
                  <div className="pt-2 flex flex-col sm:flex-row sm:items-end gap-3">
                    <div className="flex-1 max-w-xs">
                      <label
                        htmlFor="printer-ip-input"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Indirizzo IPv4 Stampante (LAN)
                      </label>
                      <input
                        id="printer-ip-input"
                        type="text"
                        value={wifiIp}
                        onChange={(e) => setWifiIp(e.target.value)}
                        placeholder="192.168.1.50"
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 bg-white focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-700/15"
                      />
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed max-w-md">
                      Interroga la porta 80, SNMP (161) e ESC/P (9100). Richiede che il server
                      dell’app giri nella stessa rete Wi-Fi della stampante.
                    </p>
                  </div>
                )}

                {connectionMode === 'usb' && (
                  <div className="pt-2 space-y-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <button
                        type="button"
                        onClick={handleConnectUsb}
                        disabled={!webUsbAvailable || !webUsbPolicyAllowed}
                        className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Usb className="w-4 h-4" />
                        <span>{usbDevice ? 'Cambia Stampante USB' : 'Collega Stampante USB'}</span>
                      </button>
                      <div className="text-xs text-slate-600 leading-relaxed">
                        {!webUsbAvailable
                          ? 'WebUSB richiede Google Chrome o Microsoft Edge su desktop.'
                          : !webUsbPolicyAllowed
                            ? 'L’accesso USB diretto è bloccato dentro il riquadro di anteprima (Permissions Policy).'
                            : usbDevice
                              ? `Collegata: ${usbDevice.productName || 'Epson USB'} (VID:04B8 PID:${usbDevice.productId.toString(16).toUpperCase()})`
                              : 'Collega il cavo USB alla Epson ET-2821 e seleziona il dispositivo Seiko Epson (VID 0x04B8).'}
                      </div>
                    </div>

                    {(!webUsbPolicyAllowed || inIframe) && standaloneUrl && (
                      <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="leading-relaxed">
                          <strong>Riquadro anteprima rilevato:</strong> i browser bloccano WebUSB
                          all’interno di iframe incorporati. Apri l’app in una scheda autonoma di
                          Chrome/Edge oppure scarica il programma locale per Windows.
                        </div>
                        <a
                          href={standaloneUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          Apri in Nuova Scheda
                        </a>
                      </div>
                    )}

                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="leading-relaxed">
                        <strong>Stampante collegata ma non visibile su Windows?</strong> Il driver
                        standard Epson (<span className="font-mono">usbprint.sys</span>) blocca
                        spesso l’accesso WebUSB dal browser. Il programma locale Windows rileva la
                        ET-2821 collegata via <strong>USB o Wi-Fi</strong> usando le porte native di
                        Windows.
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadTextFile(
                            buildWindowsLauncherCmdSource(),
                            'Epson-ET2821-Service.cmd',
                            'application/octet-stream',
                          )
                        }
                        className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Scarica per Windows (.cmd)
                      </button>
                    </div>
                  </div>
                )}

                {connectionMode === 'simulation' && (
                  <div className="pt-2 flex flex-wrap items-center gap-4">
                    <div>
                      <label
                        htmlFor="sim-scenario-select"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Scenario di Test Sicuro
                      </label>
                      <select
                        id="sim-scenario-select"
                        value={simScenario}
                        onChange={(e) => setSimScenario(e.target.value as SimulationScenario)}
                        className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-blue-700"
                      >
                        <option value="nominal">Uso Normale (42.3%)</option>
                        <option value="warning">Soglia Avviso (87.4%)</option>
                        <option value="locked">Blocco Servizio E-11 (100.0%)</option>
                      </select>
                    </div>
                    <p className="text-xs text-slate-500 max-w-md leading-relaxed pt-4">
                      Modalità di prova locale senza invio di pacchetti alla stampante fisica: utile
                      per verificare flusso di lettura, backup SHA-256 e interblocco prima di collegare
                      la ET-2821 reale.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Pannello Hardware & Foto Studio */}
            <div className="lg:col-span-4 flex flex-col justify-between bg-[#F4F6F9] border border-slate-200 rounded-xl p-4">
              <div className="aspect-[4/3] w-full rounded-lg overflow-hidden bg-slate-200/70 flex items-center justify-center">
                {!imageError ? (
                  <img
                    src={PRINTER_IMAGE_URL}
                    alt="Stampante multifunzione Epson EcoTank serie ET-2821 con serbatoi frontali CMYK"
                    referrerPolicy="no-referrer"
                    onError={() => setImageError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-500 p-4 text-center">
                    <Printer className="w-10 h-10 mb-2" />
                    <span className="text-xs font-medium">Epson EcoTank ET-2821</span>
                  </div>
                )}
              </div>

              <div className="pt-3.5 space-y-1 text-xs text-slate-600">
                <div className="font-semibold text-slate-900 text-sm">
                  {diagnostics ? diagnostics.model : 'Epson EcoTank ET-2821'}
                </div>
                <div className="font-mono tabular-nums">
                  Seriale: {diagnostics ? diagnostics.serialNumber : 'In attesa lettura'} · FW:{' '}
                  {diagnostics ? diagnostics.firmwareVersion : '--'}
                </div>
                <div>
                  Canale:{' '}
                  {diagnostics
                    ? diagnostics.endpointLabel
                    : connectionMode === 'wifi'
                      ? `Wi-Fi ${wifiIp}`
                      : connectionMode === 'usb'
                        ? 'USB WebUSB'
                        : 'Banco di Prova'}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Sezione Principale: Diagnostica Tampone + Livelli CMYK */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7">
            <WastePadPanel
              diagnostics={diagnostics}
              isReading={isReading}
              isResetting={isResetting}
              onRead={handleReadCounters}
              onOpenReset={handleOpenResetWithPrecheck}
              onDownloadBackup={handleDownloadBackup}
            />
          </div>
          <div className="lg:col-span-5">
            <InkTanksPanel tanks={diagnostics?.inkTanks ?? null} />
          </div>
        </div>

        {/* Sezione Protocollo di Sicurezza per la Stampante */}
        <section
          id="sicurezza"
          className="bg-white border border-slate-200 rounded-xl p-6 lg:p-7"
        >
          <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">
                03. Salvaguardie Hardware e Firmware
              </p>
              <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
                Perché Questa Procedura È Sicura per la Tua Epson ET-2821
              </h2>
            </div>
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-1" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 pt-6">
            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-slate-900">
                1. Blocco Verifica Modello
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Prima di scrivere qualsiasi byte, il sistema verifica l’ID modello restituito dalla
                stampante. Se non è ET-2821 / ET-2820, il reset viene annullato automaticamente.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-slate-900">
                2. Backup EEPROM Obbligatorio
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                L’interblocco richiede il salvataggio preventivo dello snapshot esadecimale dei
                registri contatore con impronta di integrità SHA-256 prima di abilitare il reset.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-slate-900">
                3. Scrittura Selettiva Confinata
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Non è consentito scrivere su indirizzi arbitrari: vengono toccati solo i registri
                contatore tampone (<span className="font-mono">0x0030–0x0033</span>), preservando
                Seriale, MAC e Head ID.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-slate-900">
                4. Uscita Remota Garantita
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Ogni sessione invia il comando di chiusura <span className="font-mono">ESC \0\0\0</span>{' '}
                anche in caso di interruzione di rete o USB, evitando che la stampante resti in
                stato di servizio.
              </p>
            </div>
          </div>
        </section>

        {/* Sezione Registro Operazioni e Traccia Protocollo */}
        <section
          id="registro"
          className="bg-white border border-slate-200 rounded-xl p-6 lg:p-7"
        >
          <div className="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">
                04. Cronologia Verificabile
              </p>
              <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
                Registro Operazioni e Traccia Protocollo
              </h2>
            </div>
            {auditLog.length > 0 && (
              <button
                type="button"
                onClick={() => setAuditLog([])}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
              >
                Svuota registro
              </button>
            )}
          </div>

          {diagnostics && diagnostics.protocolTrace.length > 0 && (
            <div className="mt-5 p-4 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs text-slate-700 space-y-1">
              {diagnostics.protocolTrace.map((line, idx) => (
                <div key={`${idx}-${line}`} className="leading-relaxed">
                  {line}
                </div>
              ))}
            </div>
          )}

          {auditLog.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              Nessuna operazione registrata in questa sessione. Premi{' '}
              <strong className="font-semibold text-slate-700">Leggi Percentuale</strong> per
              iniziare.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <th className="py-2.5 pr-4">Ora</th>
                    <th className="py-2.5 pr-4">Canale</th>
                    <th className="py-2.5 pr-4">Operazione</th>
                    <th className="py-2.5 pr-4">Esito</th>
                    <th className="py-2.5">Dettaglio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditLog.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {entry.timestamp}
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-medium text-slate-700 uppercase whitespace-nowrap">
                        {entry.mode}
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {entry.action}
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-semibold whitespace-nowrap">
                        {entry.outcome === 'riuscita' ? (
                          <span className="text-emerald-700">Riuscita</span>
                        ) : entry.outcome === 'bloccata' ? (
                          <span className="text-amber-700">Bloccata</span>
                        ) : (
                          <span className="text-red-700">Errore</span>
                        )}
                      </td>
                      <td className="py-2.5 text-xs text-slate-600">{entry.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-10">
        <div className="max-w-[1280px] mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>Epson ET-2821 Service · Strumento di manutenzione e lettura contatori</span>
          <span>Verifica sempre lo stato fisico del tampone assorbente prima di resettare</span>
        </div>
      </footer>

      {diagnostics && isResetModalOpen && (
        <SafetyResetModal
          isOpen={isResetModalOpen}
          diagnostics={diagnostics}
          backupDownloaded={backupDownloaded}
          isResetting={isResetting}
          onDownloadBackup={handleDownloadBackup}
          onClose={() => setIsResetModalOpen(false)}
          onConfirmReset={handleConfirmReset}
        />
      )}
    </div>
  );
}
