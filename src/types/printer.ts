export type ConnectionMode = 'wifi' | 'usb' | 'simulation';

export type SimulationScenario = 'nominal' | 'warning' | 'locked';

export type InkColorCode = 'BK' | 'C' | 'M' | 'Y';

export interface InkTankStatus {
  code: InkColorCode;
  label: string;
  percentage: number;
  status: 'normale' | 'basso' | 'critico';
  source: string;
}

export interface WastePadCounter {
  id: 'main' | 'platen';
  label: string;
  percentage: number;
  currentPoints: number;
  maxPoints: number;
  eepromAddressHex: string;
  status: 'normale' | 'attenzione' | 'blocco';
}

export interface PrinterDiagnostics {
  model: string;
  detectedModelString: string;
  modelVerified: boolean;
  serialNumber: string;
  firmwareVersion: string;
  connectionMode: ConnectionMode;
  endpointLabel: string;
  printerState: 'pronta' | 'stampa' | 'avviso_tampone' | 'blocco_servizio' | 'non_raggiungibile';
  printerStateLabel: string;
  totalPagesPrinted: number | null;
  mainPad: WastePadCounter;
  platenPad: WastePadCounter;
  inkTanks: InkTankStatus[];
  eepromSnapshotHex: Record<string, string>;
  lastReadAt: string;
  isSimulated: boolean;
  protocolTrace: string[];
}

export interface SafetyInterlockState {
  modelVerified: boolean;
  backupDownloaded: boolean;
  physicalPadConfirmed: boolean;
  confirmationText: string;
}

export interface EepromBackupFile {
  schemaVersion: string;
  generatedAt: string;
  model: string;
  serialNumber: string;
  firmwareVersion: string;
  connectionMode: ConnectionMode;
  endpointLabel: string;
  preResetCounters: {
    mainPadPercentage: number;
    mainPadPoints: number;
    mainPadMaxPoints: number;
    platenPadPercentage: number;
    platenPadPoints: number;
    platenPadMaxPoints: number;
  };
  eepromRegisters: Record<string, string>;
  sha256Integrity: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  mode: ConnectionMode;
  action: 'Lettura' | 'Backup EEPROM' | 'Reset Protetto' | 'Verifica Sicurezza';
  outcome: 'riuscita' | 'bloccata' | 'errore';
  detail: string;
}

export interface WifiReadResponse {
  ok: boolean;
  diagnostics?: PrinterDiagnostics;
  errorCode?: string;
  errorMessage?: string;
  technicalNote?: string;
}

export interface WifiResetResponse {
  ok: boolean;
  diagnostics?: PrinterDiagnostics;
  backup?: EepromBackupFile;
  errorCode?: string;
  errorMessage?: string;
}

export const ET2821_MAIN_PAD_MAX_POINTS = 6346;
export const ET2821_PLATEN_PAD_MAX_POINTS = 2665;
export const EXPECTED_RESET_PHRASE = 'RESET ET-2821';
