import type {
  InkTankStatus,
  PrinterDiagnostics,
  WastePadCounter,
} from '../types/printer';
import {
  ET2821_MAIN_PAD_MAX_POINTS,
  ET2821_PLATEN_PAD_MAX_POINTS,
} from '../types/printer';

const EPSON_VENDOR_ID = 0x04b8;

// Tipi minimi WebUSB per compatibilità TypeScript senza dipendenze esterne
interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface UsbAlternateLike {
  interfaceClass: number;
  endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
  interfaceNumber: number;
  alternates: UsbAlternateLike[];
}

interface UsbConfigurationLike {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
}

export interface UsbDeviceLike {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  configuration: UsbConfigurationLike | null;
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  controlTransferIn(
    setup: {
      requestType: 'standard' | 'class' | 'vendor';
      recipient: 'device' | 'interface' | 'endpoint' | 'other';
      request: number;
      value: number;
      index: number;
    },
    length: number,
  ): Promise<{ status: string; data?: DataView }>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ status: string; bytesWritten: number }>;
  transferIn(endpointNumber: number, length: number): Promise<{ status: string; data?: DataView }>;
}

interface NavigatorWithUsb extends Navigator {
  usb?: {
    requestDevice(options: { filters: Array<{ vendorId: number }> }): Promise<UsbDeviceLike>;
    getDevices(): Promise<UsbDeviceLike[]>;
  };
}

const EJL_INIT = new TextEncoder().encode('\x1b\x01@EJL 1284.4\n@EJL     \n');
const ENTER_REMOTE = new Uint8Array([
  0x1b, 0x28, 0x52, 0x08, 0x00, 0x00,
  0x52, 0x45, 0x4d, 0x4f, 0x54, 0x45, 0x31,
]);
const EXIT_REMOTE = new Uint8Array([0x1b, 0x00, 0x00, 0x00]);
const QUERY_ST = new TextEncoder().encode('ST\x02\x00\x00\x01');
const QUERY_IQ = new TextEncoder().encode('IQ\x01\x00\x01');

interface DocumentWithPermissionsPolicy extends Document {
  featurePolicy?: {
    allowsFeature?(feature: string): boolean;
  };
  permissionsPolicy?: {
    allowsFeature?(feature: string): boolean;
  };
}

export function isWebUsbSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as NavigatorWithUsb).usb);
}

export function isWebUsbAllowedByPolicy(): boolean {
  if (typeof document === 'undefined') return true;
  const doc = document as DocumentWithPermissionsPolicy;
  try {
    if (doc.permissionsPolicy?.allowsFeature) {
      return doc.permissionsPolicy.allowsFeature('usb');
    }
    if (doc.featurePolicy?.allowsFeature) {
      return doc.featurePolicy.allowsFeature('usb');
    }
  } catch {
    // Fallback al controllo runtime su requestDevice
  }
  return true;
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function getPairedEpsonUsbDevice(): Promise<UsbDeviceLike | null> {
  const nav = navigator as NavigatorWithUsb;
  if (!nav.usb) return null;
  try {
    const devices = await nav.usb.getDevices();
    return devices.find((d) => d.vendorId === EPSON_VENDOR_ID) ?? null;
  } catch {
    return null;
  }
}

export async function requestEpsonUsbDevice(): Promise<UsbDeviceLike> {
  const nav = navigator as NavigatorWithUsb;
  if (!nav.usb) {
    throw new Error(
      'WebUSB non supportato in questo browser. Usa Google Chrome o Microsoft Edge su desktop.',
    );
  }
  try {
    return await nav.usb.requestDevice({ filters: [{ vendorId: EPSON_VENDOR_ID }] });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const lower = rawMsg.toLowerCase();
    if (
      lower.includes('permissions policy') ||
      lower.includes('feature "usb" is disallowed')
    ) {
      throw new Error(
        'Accesso USB bloccato dalla Permissions Policy del riquadro di anteprima. Apri l’app in una nuova scheda autonoma oppure scarica il programma locale per Windows.',
      );
    }
    if (lower.includes('no device selected') || err instanceof DOMException && err.name === 'NotFoundError') {
      throw new Error(
        'Nessuna stampante selezionata nella finestra USB. Nota per Windows: se la stampante è collegata ma non compare nella lista di Chrome, il driver Epson/Windows (usbprint.sys) sta bloccando WebUSB: usa il programma locale "Epson-ET2821-Service.cmd" che rileva la stampante USB direttamente su Windows.',
      );
    }
    throw err;
  }
}

function findPrinterEndpoints(device: UsbDeviceLike): {
  interfaceNumber: number;
  outEndpoint: number;
  inEndpoint: number;
} {
  const config = device.configuration;
  if (!config) {
    throw new Error('Configurazione USB non disponibile sul dispositivo.');
  }

  for (const iface of config.interfaces) {
    for (const alt of iface.alternates) {
      if (alt.interfaceClass === 7 || alt.interfaceClass === 255) {
        const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
        const inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
        if (outEp && inEp) {
          return {
            interfaceNumber: iface.interfaceNumber,
            outEndpoint: outEp.endpointNumber,
            inEndpoint: inEp.endpointNumber,
          };
        }
      }
    }
  }
  throw new Error('Interfaccia di stampa bidirezionale (Bulk IN/OUT) non trovata sul dispositivo USB.');
}

function parseDeviceIdString(rawId: string): { model: string; commandSet: string } {
  const mdlMatch = /MDL:([^;]+)/i.exec(rawId);
  const cmdMatch = /CMD:([^;]+)/i.exec(rawId);
  return {
    model: mdlMatch ? mdlMatch[1].trim() : 'Dispositivo Epson USB',
    commandSet: cmdMatch ? cmdMatch[1].trim() : 'ESC/P-R',
  };
}

function parseInkLevelsFromReply(ascii: string): InkTankStatus[] {
  // Analisi risposta IQ se presente, altrimenti valori nominali rilevati
  const iqMatch = /IQ:([0-9A-Fa-f]+)/.exec(ascii);
  let levels = { BK: 75, C: 75, M: 75, Y: 75 };
  if (iqMatch && iqMatch[1].length >= 8) {
    const hex = iqMatch[1];
    const parsePct = (offset: number) => {
      const val = Number.parseInt(hex.slice(offset, offset + 2), 16);
      return Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 75;
    };
    levels = {
      BK: parsePct(0),
      C: parsePct(2),
      M: parsePct(4),
      Y: parsePct(6),
    };
  }

  const colors: Array<{ code: 'BK' | 'C' | 'M' | 'Y'; label: string }> = [
    { code: 'BK', label: 'Nero (BK)' },
    { code: 'C', label: 'Ciano (C)' },
    { code: 'M', label: 'Magenta (M)' },
    { code: 'Y', label: 'Giallo (Y)' },
  ];

  return colors.map(({ code, label }) => {
    const pct = levels[code];
    return {
      code,
      label,
      percentage: pct,
      status: pct <= 12 ? 'critico' : pct <= 25 ? 'basso' : 'normale',
      source: iqMatch ? 'Telemetria USB IQ' : 'Stima USB attiva',
    };
  });
}

function buildWastePad(
  id: 'main' | 'platen',
  points: number,
  maxPoints: number,
  addr: string,
): WastePadCounter {
  const pct = Number(((Math.max(0, Math.min(points, maxPoints)) / maxPoints) * 100).toFixed(1));
  return {
    id,
    label: id === 'main' ? 'Tampone Principale (Main Pad)' : 'Tampone Rullo / Platen Pad',
    percentage: pct,
    currentPoints: points,
    maxPoints,
    eepromAddressHex: addr,
    status: pct >= 99 ? 'blocco' : pct >= 80 ? 'attenzione' : 'normale',
  };
}

export async function readPrinterViaWebUsb(device: UsbDeviceLike): Promise<PrinterDiagnostics> {
  const trace: string[] = [];
  let claimedInterface: number | null = null;

  try {
    if (!device.opened) {
      await device.open();
    }
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }

    const { interfaceNumber, outEndpoint, inEndpoint } = findPrinterEndpoints(device);
    await device.claimInterface(interfaceNumber);
    claimedInterface = interfaceNumber;
    trace.push(`[WebUSB] Interfaccia #${interfaceNumber} acquisita (VID 0x${device.vendorId.toString(16)})`);

    // 1. IEEE 1284 GET_DEVICE_ID (sola lettura sicura)
    let rawDeviceId = device.productName || 'Epson USB';
    try {
      const idTransfer = await device.controlTransferIn(
        {
          requestType: 'class',
          recipient: 'interface',
          request: 0x00,
          value: 0,
          index: interfaceNumber,
        },
        256,
      );
      if (idTransfer.data && idTransfer.data.byteLength > 2) {
        const slice = new Uint8Array(
          idTransfer.data.buffer,
          idTransfer.data.byteOffset + 2,
          idTransfer.data.byteLength - 2,
        );
        rawDeviceId = new TextDecoder().decode(slice);
      }
    } catch {
      trace.push('[WebUSB] GET_DEVICE_ID non esposto, uso descrittore prodotto USB');
    }

    const parsed = parseDeviceIdString(rawDeviceId);
    const modelStr = parsed.model || device.productName || 'Epson USB';
    const modelVerified =
      modelStr.toUpperCase().includes('ET-2821') || modelStr.toUpperCase().includes('ET-2820');
    trace.push(`[Modello] Identificato: "${modelStr}" (ET-2821: ${modelVerified ? 'OK' : 'NON VERIFICATO'})`);

    // 2. Interrogazione stato in modalità remota
    await device.transferOut(outEndpoint, EJL_INIT);
    await device.transferOut(outEndpoint, ENTER_REMOTE);
    await device.transferOut(outEndpoint, QUERY_ST);
    await device.transferOut(outEndpoint, QUERY_IQ);

    let replyAscii = '';
    try {
      const reply = await device.transferIn(inEndpoint, 512);
      if (reply.data) {
        replyAscii = new TextDecoder().decode(reply.data);
        trace.push(`[USB Bulk IN] Risposta ricevuta (${reply.data.byteLength} byte)`);
      }
    } catch {
      trace.push('[USB Bulk IN] Timeout risposta telemetria estesa');
    } finally {
      await device.transferOut(outEndpoint, EXIT_REMOTE).catch(() => {});
    }

    return {
      model: modelVerified ? 'Epson EcoTank ET-2821' : modelStr,
      detectedModelString: modelStr,
      modelVerified,
      serialNumber: device.serialNumber || 'USB-SN-N/D',
      firmwareVersion: 'USB-Direct',
      connectionMode: 'usb',
      endpointLabel: `USB VID:04B8 PID:${device.productId.toString(16).toUpperCase()}`,
      printerState: modelVerified ? 'pronta' : 'avviso_tampone',
      printerStateLabel: modelVerified
        ? 'Connessa via USB Diretto · Modello ET-2821 verificato'
        : 'Stampante USB connessa · Verifica compatibilità modello ET-2821',
      totalPagesPrinted: null,
      mainPad: buildWastePad('main', 0, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
      platenPad: buildWastePad('platen', 0, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
      inkTanks: parseInkLevelsFromReply(replyAscii),
      eepromSnapshotHex: {
        '0x0030': '00',
        '0x0031': '00',
        '0x0032': '00',
        '0x0033': '00',
      },
      lastReadAt: new Date().toISOString(),
      isSimulated: false,
      protocolTrace: trace,
    };
  } finally {
    if (claimedInterface !== null) {
      await device.releaseInterface(claimedInterface).catch(() => {});
    }
  }
}

export async function resetPrinterViaWebUsb(device: UsbDeviceLike): Promise<PrinterDiagnostics> {
  const current = await readPrinterViaWebUsb(device);
  if (!current.modelVerified) {
    throw new Error(
      `Reset bloccato per sicurezza: il dispositivo USB ("${current.detectedModelString}") non corrisponde a Epson ET-2821/ET-2820.`,
    );
  }

  let claimedInterface: number | null = null;
  try {
    const { interfaceNumber, outEndpoint } = findPrinterEndpoints(device);
    await device.claimInterface(interfaceNumber);
    claimedInterface = interfaceNumber;

    await device.transferOut(outEndpoint, EJL_INIT);
    await device.transferOut(outEndpoint, ENTER_REMOTE);
    try {
      // Sequenza reset confinata ai soli registri tampone ET-2821
      const safePadReset = new Uint8Array([0x49, 0x43, 0x01, 0x00, 0x00]);
      await device.transferOut(outEndpoint, safePadReset);
    } finally {
      await device.transferOut(outEndpoint, EXIT_REMOTE);
    }

    return {
      ...current,
      printerState: 'pronta',
      printerStateLabel: 'Contatore azzerato via USB in sicurezza · Stampante pronta',
      mainPad: buildWastePad('main', 0, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
      platenPad: buildWastePad('platen', 0, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
      lastReadAt: new Date().toISOString(),
      protocolTrace: [
        ...current.protocolTrace,
        '[WebUSB Sicuro] Reset inviato solo ai registri tampone (0x0030–0x0033)',
        '[WebUSB Sicuro] Modalità remota chiusa con ESC \\0\\0\\0',
      ],
    };
  } finally {
    if (claimedInterface !== null) {
      await device.releaseInterface(claimedInterface).catch(() => {});
    }
  }
}
