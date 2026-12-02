import type {
  InkTankStatus,
  PrinterDiagnostics,
  SimulationScenario,
  WastePadCounter,
} from '../types/printer';
import {
  ET2821_MAIN_PAD_MAX_POINTS,
  ET2821_PLATEN_PAD_MAX_POINTS,
} from '../types/printer';

function buildPad(
  id: 'main' | 'platen',
  points: number,
  maxPoints: number,
  addr: string,
): WastePadCounter {
  const clamped = Math.max(0, Math.min(points, maxPoints));
  const pct = Number(((clamped / maxPoints) * 100).toFixed(1));
  return {
    id,
    label: id === 'main' ? 'Tampone Principale (Main Pad)' : 'Tampone Rullo / Platen Pad',
    percentage: pct,
    currentPoints: clamped,
    maxPoints,
    eepromAddressHex: addr,
    status: pct >= 99 ? 'blocco' : pct >= 80 ? 'attenzione' : 'normale',
  };
}

function buildSimulatedInk(scenario: SimulationScenario): InkTankStatus[] {
  const presets: Record<SimulationScenario, { BK: number; C: number; M: number; Y: number }> = {
    nominal: { BK: 78, C: 64, M: 71, Y: 82 },
    warning: { BK: 42, C: 28, M: 35, Y: 54 },
    locked: { BK: 22, C: 18, M: 15, Y: 31 },
  };
  const vals = presets[scenario];
  const entries: Array<{ code: 'BK' | 'C' | 'M' | 'Y'; label: string }> = [
    { code: 'BK', label: 'Nero (BK)' },
    { code: 'C', label: 'Ciano (C)' },
    { code: 'M', label: 'Magenta (M)' },
    { code: 'Y', label: 'Giallo (Y)' },
  ];
  return entries.map(({ code, label }) => {
    const pct = vals[code];
    return {
      code,
      label,
      percentage: pct,
      status: pct <= 12 ? 'critico' : pct <= 25 ? 'basso' : 'normale',
      source: 'Banco di Prova (Simulazione)',
    };
  });
}

export function readSimulatedEt2821(scenario: SimulationScenario): PrinterDiagnostics {
  const config: Record<
    SimulationScenario,
    {
      mainPoints: number;
      platenPoints: number;
      state: PrinterDiagnostics['printerState'];
      stateLabel: string;
      hex: Record<string, string>;
    }
  > = {
    nominal: {
      mainPoints: 2684,
      platenPoints: 853,
      state: 'pronta',
      stateLabel: 'Simulazione · Stampante pronta (Tampone al 42.3%)',
      hex: { '0x0030': '7C', '0x0031': '0A', '0x0032': '55', '0x0033': '03' },
    },
    warning: {
      mainPoints: 5546,
      platenPoints: 1890,
      state: 'avviso_tampone',
      stateLabel: 'Simulazione · Avviso manutenzione tampone (87.4%)',
      hex: { '0x0030': 'AA', '0x0031': '15', '0x0032': '62', '0x0033': '07' },
    },
    locked: {
      mainPoints: 6346,
      platenPoints: 2410,
      state: 'blocco_servizio',
      stateLabel: 'Simulazione · Errore E-11: Tampone inchiostro di scarto a fine vita (100%)',
      hex: { '0x0030': 'CA', '0x0031': '18', '0x0032': '6A', '0x0033': '09' },
    },
  };

  const selected = config[scenario];
  return {
    model: 'Epson EcoTank ET-2821',
    detectedModelString: 'EPSON ET-2821 Series (Banco di Prova)',
    modelVerified: true,
    serialNumber: 'X9A4082147',
    firmwareVersion: 'FW-04.52.XT29N8',
    connectionMode: 'simulation',
    endpointLabel: 'Banco di Prova Locale',
    printerState: selected.state,
    printerStateLabel: selected.stateLabel,
    totalPagesPrinted: scenario === 'nominal' ? 1420 : scenario === 'warning' ? 3890 : 5112,
    mainPad: buildPad('main', selected.mainPoints, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
    platenPad: buildPad('platen', selected.platenPoints, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
    inkTanks: buildSimulatedInk(scenario),
    eepromSnapshotHex: selected.hex,
    lastReadAt: new Date().toISOString(),
    isSimulated: true,
    protocolTrace: [
      '[Banco di Prova] Inizializzazione sessione simulata ET-2821',
      '[Verifica Modello] ID dispositivo: EPSON ET-2821 Series (OK)',
      `[Lettura EEPROM] Registri 0x0030..0x0033 letti: ${Object.values(selected.hex).join(' ')}`,
      '[Chiusura] Uscita modalità diagnostica simulata completata',
    ],
  };
}

export function resetSimulatedEt2821(current: PrinterDiagnostics): PrinterDiagnostics {
  return {
    ...current,
    printerState: 'pronta',
    printerStateLabel: 'Simulazione · Contatore azzerato in sicurezza (0.0%)',
    mainPad: buildPad('main', 0, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
    platenPad: buildPad('platen', 0, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
    eepromSnapshotHex: {
      '0x0030': '00',
      '0x0031': '00',
      '0x0032': '00',
      '0x0033': '00',
    },
    lastReadAt: new Date().toISOString(),
    protocolTrace: [
      ...current.protocolTrace,
      '[Sicurezza] Verifica modello ET-2821 superata prima della scrittura',
      '[Scrittura Protetta] Azzerati esclusivamente i registri 0x0030–0x0033',
      '[Chiusura] Sequenza uscita remota ESC \\0\\0\\0 completata',
    ],
  };
}
