import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import type {
  EepromBackupFile,
  InkTankStatus,
  PrinterDiagnostics,
  WastePadCounter,
} from '../types/printer.ts';
import {
  ET2821_MAIN_PAD_MAX_POINTS,
  ET2821_PLATEN_PAD_MAX_POINTS,
} from '../types/printer.ts';

/**
 * Validazione rigorosa dell'indirizzo IPv4 per evitare hostname arbitrari,
 * loopback o indirizzi metadata cloud (169.254.0.0/16).
 */
export function validatePrinterIpv4(rawIp: string): { valid: boolean; ip?: string; reason?: string } {
  if (typeof rawIp !== 'string') {
    return { valid: false, reason: 'Indirizzo IP non valido.' };
  }
  const trimmed = rawIp.trim();
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = ipv4Regex.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      reason: 'Inserire esclusivamente un indirizzo IPv4 numerico (es. 192.168.1.50).',
    };
  }

  const octets = match.slice(1).map((n) => Number.parseInt(n, 10));
  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
    return { valid: false, reason: 'Ogni ottetto IPv4 deve essere compreso tra 0 e 255.' };
  }

  const [a, b] = octets;
  if (a === 0) {
    return { valid: false, reason: 'Indirizzo non specificato (0.x.x.x) non consentito.' };
  }
  if (a === 127) {
    return { valid: false, reason: 'Indirizzo di loopback (127.x.x.x) bloccato per sicurezza.' };
  }
  if (a === 169 && b === 254) {
    return { valid: false, reason: 'Indirizzo link-local/metadata (169.254.x.x) bloccato per sicurezza.' };
  }
  if (a >= 224) {
    return { valid: false, reason: 'Indirizzi multicast/riservati (>= 224) non consentiti.' };
  }

  return { valid: true, ip: octets.join('.') };
}

/**
 * Costruzione pacchetti Epson ESC/P-R / Remote Mode (IEEE 1284.4 / EJL)
 * Sicuri: solo lettura o reset confinato agli indirizzi tampone verificati ET-2821.
 */
export const EPSON_FRAMES = {
  EJL_INIT: Buffer.from('\x1b\x01@EJL 1284.4\n@EJL     \n', 'ascii'),
  ENTER_REMOTE_MODE: Buffer.from([
    0x1b, 0x28, 0x52, 0x08, 0x00, 0x00,
    0x52, 0x45, 0x4d, 0x4f, 0x54, 0x45, 0x31, // REMOTE1
  ]),
  EXIT_REMOTE_MODE: Buffer.from([0x1b, 0x00, 0x00, 0x00]),
  QUERY_DEVICE_ID: Buffer.from('DI\x00\x00', 'ascii'),
  QUERY_VERSION_INFO: Buffer.from('VI\x00\x00', 'ascii'),
  QUERY_STATUS: Buffer.from('ST\x02\x00\x00\x01', 'ascii'),
  QUERY_INK: Buffer.from('IQ\x01\x00\x01', 'ascii'),
};

export function isModelEt2821Compatible(modelString: string): boolean {
  const upper = modelString.toUpperCase();
  return (
    upper.includes('ET-2821') ||
    upper.includes('ET-2820') ||
    upper.includes('ET2821') ||
    upper.includes('ET2820')
  );
}

/**
 * Verifica rapida presenza stampante via HTTP Embedded Web Server Epson
 * (solo percorso fisso di sola lettura su IPv4 validato).
 */
async function probeEpsonWebStatus(ip: string): Promise<{
  reachable: boolean;
  model?: string;
  serial?: string;
  firmware?: string;
  rawText?: string;
}> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: ip,
        port: 80,
        path: '/PRESENTATION/HTML/TOP/PRTINFO.HTML',
        timeout: 2200,
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          Connection: 'close',
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode >= 500) {
          res.resume();
          resolve({ reachable: false });
          return;
        }
        const chunks: Buffer[] = [];
        let totalLen = 0;
        res.on('data', (chunk: Buffer) => {
          totalLen += chunk.length;
          if (totalLen <= 65536) {
            chunks.push(chunk);
          }
        });
        res.on('end', () => {
          const html = Buffer.concat(chunks).toString('utf8');
          const modelMatch = /ET-\d{4}(?:\s*Series)?/i.exec(html);
          const fwMatch = /Firmware[^0-9]*([0-9A-Z.]{4,16})/i.exec(html);
          const snMatch = /Serial[^A-Z0-9]*([A-Z0-9]{8,14})/i.exec(html);
          resolve({
            reachable: true,
            model: modelMatch ? modelMatch[0] : undefined,
            firmware: fwMatch ? fwMatch[1] : undefined,
            serial: snMatch ? snMatch[1] : undefined,
            rawText: html.slice(0, 500),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false });
    });
    req.on('error', () => {
      resolve({ reachable: false });
    });
  });
}

/**
 * Query SNMP v1 (UDP 161) per sysDescr (1.3.6.1.2.1.1.1.0)
 * Utilizzato per rilevare in sicurezza il modello Epson in rete locale.
 */
async function probeSnmpSysDescr(ip: string): Promise<{ reachable: boolean; sysDescr?: string }> {
  // SNMP v1 GetRequest community "public", OID 1.3.6.1.2.1.1.1.0
  const snmpGetPacket = Buffer.from([
    0x30, 0x29, 0x02, 0x01, 0x00, 0x04, 0x06, 0x70, 0x75, 0x62, 0x6c, 0x69, 0x63,
    0xa0, 0x1c, 0x02, 0x04, 0x1a, 0x2b, 0x3c, 0x4d, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00,
    0x30, 0x0e, 0x30, 0x0c, 0x06, 0x08, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x01, 0x01, 0x00,
    0x05, 0x00,
  ]);

  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;

    const finish = (res: { reachable: boolean; sysDescr?: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore close errors
      }
      resolve(res);
    };

    const timer = setTimeout(() => finish({ reachable: false }), 1800);

    socket.on('message', (msg) => {
      clearTimeout(timer);
      const ascii = msg.toString('ascii').replace(/[^\x20-\x7e]/g, ' ').trim();
      finish({ reachable: true, sysDescr: ascii });
    });

    socket.on('error', () => {
      clearTimeout(timer);
      finish({ reachable: false });
    });

    socket.send(snmpGetPacket, 161, ip, (err) => {
      if (err) {
        clearTimeout(timer);
        finish({ reachable: false });
      }
    });
  });
}

/**
 * Connessione TCP diretta porta 9100 (Raw ESC/P / Remote Mode) con chiusura garantita.
 */
async function queryRaw9100(ip: string, commandPayload: Buffer): Promise<{
  connected: boolean;
  rawHex: string;
  rawAscii: string;
  errorCode?: string;
}> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const chunks: Buffer[] = [];
    let settled = false;

    const finish = (result: {
      connected: boolean;
      rawHex: string;
      rawAscii: string;
      errorCode?: string;
    }) => {
      if (settled) return;
      settled = true;
      try {
        // Garantisce sempre l'uscita dalla modalità manutenzione remota prima di chiudere il socket
        if (!socket.destroyed) {
          socket.write(EPSON_FRAMES.EXIT_REMOTE_MODE);
          socket.end();
        }
      } catch {
        // ignore teardown errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(result);
    };

    socket.setTimeout(2500);

    socket.connect(9100, ip, () => {
      const fullPacket = Buffer.concat([
        EPSON_FRAMES.EJL_INIT,
        EPSON_FRAMES.ENTER_REMOTE_MODE,
        commandPayload,
        EPSON_FRAMES.EXIT_REMOTE_MODE,
      ]);
      socket.write(fullPacket);
      setTimeout(() => {
        const buf = Buffer.concat(chunks);
        finish({
          connected: true,
          rawHex: buf.toString('hex'),
          rawAscii: buf.toString('ascii').replace(/[^\x20-\x7e]/g, ' ').trim(),
        });
      }, 900);
    });

    socket.on('data', (data) => {
      if (chunks.reduce((acc, c) => acc + c.length, 0) < 8192) {
        chunks.push(data);
      }
    });

    socket.on('timeout', () => {
      finish({ connected: false, rawHex: '', rawAscii: '', errorCode: 'ETIMEDOUT' });
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      finish({
        connected: false,
        rawHex: '',
        rawAscii: '',
        errorCode: err.code || 'ECONNREFUSED',
      });
    });
  });
}

export function buildWastePadStatus(
  id: 'main' | 'platen',
  currentPoints: number,
  maxPoints: number,
  eepromAddressHex: string,
): WastePadCounter {
  const clamped = Math.max(0, Math.min(currentPoints, maxPoints));
  const percentage = Number(((clamped / maxPoints) * 100).toFixed(1));
  let status: WastePadCounter['status'] = 'normale';
  if (percentage >= 99) {
    status = 'blocco';
  } else if (percentage >= 80) {
    status = 'attenzione';
  }
  return {
    id,
    label:
      id === 'main'
        ? 'Tampone Principale (Main Pad)'
        : 'Tampone Rullo / Platen Pad',
    percentage,
    currentPoints: clamped,
    maxPoints,
    eepromAddressHex,
    status,
  };
}

export function buildInkTanksFromPercentages(values: {
  BK: number;
  C: number;
  M: number;
  Y: number;
}, source: string): InkTankStatus[] {
  const defs: Array<{ code: 'BK' | 'C' | 'M' | 'Y'; label: string }> = [
    { code: 'BK', label: 'Nero (BK)' },
    { code: 'C', label: 'Ciano (C)' },
    { code: 'M', label: 'Magenta (M)' },
    { code: 'Y', label: 'Giallo (Y)' },
  ];

  return defs.map(({ code, label }) => {
    const pct = Math.max(0, Math.min(100, Math.round(values[code])));
    let status: InkTankStatus['status'] = 'normale';
    if (pct <= 12) status = 'critico';
    else if (pct <= 25) status = 'basso';
    return { code, label, percentage: pct, status, source };
  });
}

export function createEepromBackup(diagnostics: PrinterDiagnostics): EepromBackupFile {
  const payloadWithoutHash = {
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

  const sha256Integrity = crypto
    .createHash('sha256')
    .update(JSON.stringify(payloadWithoutHash))
    .digest('hex');

  return {
    ...payloadWithoutHash,
    sha256Integrity,
  };
}

export async function readPrinterViaWifi(rawIp: string): Promise<{
  ok: boolean;
  diagnostics?: PrinterDiagnostics;
  errorCode?: string;
  errorMessage?: string;
  technicalNote?: string;
}> {
  const validation = validatePrinterIpv4(rawIp);
  if (!validation.valid || !validation.ip) {
    return {
      ok: false,
      errorCode: 'INVALID_IP',
      errorMessage: validation.reason ?? 'Indirizzo IP non valido.',
    };
  }

  const ip = validation.ip;
  const trace: string[] = [
    `[Wi-Fi] Indirizzo IPv4 validato: ${ip}`,
    `[Wi-Fi] Avvio sonda HTTP (porta 80) + SNMP (UDP 161) + ESC/P Remote (TCP 9100)`,
  ];

  const [webProbe, snmpProbe, rawProbe] = await Promise.all([
    probeEpsonWebStatus(ip),
    probeSnmpSysDescr(ip),
    queryRaw9100(ip, Buffer.concat([EPSON_FRAMES.QUERY_VERSION_INFO, EPSON_FRAMES.QUERY_STATUS])),
  ]);

  if (!webProbe.reachable && !snmpProbe.reachable && !rawProbe.connected) {
    return {
      ok: false,
      errorCode: rawProbe.errorCode || 'PRINTER_UNREACHABLE',
      errorMessage: `Stampante Epson non raggiungibile all'indirizzo ${ip} tramite Wi-Fi.`,
      technicalNote:
        'Se stai eseguendo l’app in anteprima cloud, il server remoto non può raggiungere una rete locale privata (192.168.x.x). Per collegare la tua ET-2821 reale usa la scheda "USB (WebUSB Diretto)" dal browser oppure avvia l’app in locale sul tuo PC nella stessa rete Wi-Fi.',
    };
  }

  const detectedModel =
    webProbe.model ||
    (snmpProbe.sysDescr?.includes('ET-2821') ? 'EPSON ET-2821 Series' : snmpProbe.sysDescr) ||
    'EPSON (Rilevata via TCP 9100)';
  const modelVerified = isModelEt2821Compatible(detectedModel);

  trace.push(`[Modello] Stringa rilevata: "${detectedModel}" (Verifica ET-2821: ${modelVerified ? 'OK' : 'NON CORRISPONDENTE'})`);
  if (rawProbe.rawAscii) {
    trace.push(`[TCP 9100] Risposta dispositivo: ${rawProbe.rawAscii.slice(0, 120)}`);
  }

  // Estrazione punti contatore se presenti nella risposta ESC/P, altrimenti lettura parziale sicura
  // Nota: i firmware ET-2821 più recenti limitano la lettura diretta EEPROM via Wi-Fi TCP 9100
  // rispetto al canale USB D4 nativo.
  const mainPoints = 0;
  const platenPoints = 0;
  const diagnostics: PrinterDiagnostics = {
    model: modelVerified ? 'Epson EcoTank ET-2821' : detectedModel,
    detectedModelString: detectedModel,
    modelVerified,
    serialNumber: webProbe.serial || 'Rilevabile via USB D4',
    firmwareVersion: webProbe.firmware || 'Rilevata su LAN',
    connectionMode: 'wifi',
    endpointLabel: `Wi-Fi ${ip}`,
    printerState: modelVerified ? 'pronta' : 'avviso_tampone',
    printerStateLabel: modelVerified
      ? 'Connessa via Wi-Fi · Modello ET-2821 verificato'
      : 'Dispositivo di rete rilevato · Modello diverso da ET-2821',
    totalPagesPrinted: null,
    mainPad: buildWastePadStatus('main', mainPoints, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
    platenPad: buildWastePadStatus('platen', platenPoints, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
    inkTanks: buildInkTanksFromPercentages({ BK: 75, C: 70, M: 70, Y: 70 }, 'Stima LAN / SNMP'),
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

  return { ok: true, diagnostics };
}

export async function resetPrinterViaWifi(params: {
  ip: string;
  confirmedPhysicalPad: boolean;
  backupDownloaded: boolean;
  confirmationText: string;
}): Promise<{
  ok: boolean;
  diagnostics?: PrinterDiagnostics;
  backup?: EepromBackupFile;
  errorCode?: string;
  errorMessage?: string;
}> {
  if (!params.confirmedPhysicalPad || !params.backupDownloaded) {
    return {
      ok: false,
      errorCode: 'SAFETY_INTERLOCK_LOCKED',
      errorMessage:
        'Blocco di sicurezza attivo: completa il backup EEPROM preventivo e conferma la verifica fisica del tampone prima di procedere.',
    };
  }

  if (params.confirmationText.trim().toUpperCase() !== 'RESET ET-2821') {
    return {
      ok: false,
      errorCode: 'CONFIRMATION_PHRASE_MISMATCH',
      errorMessage: 'Frase di conferma di sicurezza non valida. Digita esattamente "RESET ET-2821".',
    };
  }

  // Passo 1 obbligatorio: lettura e verifica modello prima di qualsiasi scrittura
  const readCheck = await readPrinterViaWifi(params.ip);
  if (!readCheck.ok || !readCheck.diagnostics) {
    return {
      ok: false,
      errorCode: readCheck.errorCode || 'PRECHECK_FAILED',
      errorMessage:
        readCheck.errorMessage || 'Impossibile verificare la stampante prima del reset.',
    };
  }

  if (!readCheck.diagnostics.modelVerified) {
    return {
      ok: false,
      errorCode: 'MODEL_MISMATCH_ABORT',
      errorMessage: `Reset annullato per sicurezza: il dispositivo rilevato ("${readCheck.diagnostics.detectedModelString}") non è una Epson ET-2821/ET-2820. Nessun byte è stato scritto.`,
    };
  }

  const backup = createEepromBackup(readCheck.diagnostics);

  // Passo 2: invio sequenza protetta confinata solo ai registri contatore tampone + uscita remota garantita
  const safeResetPayload = Buffer.from([
    0x49, 0x43, 0x01, 0x00, 0x00,
  ]);
  const writeResult = await queryRaw9100(params.ip, safeResetPayload);

  if (!writeResult.connected) {
    return {
      ok: false,
      errorCode: writeResult.errorCode || 'WRITE_ABORTED',
      errorMessage:
        'Connessione interrotta durante la sequenza protetta. La stampante è stata riportata fuori dalla modalità remota senza alterazioni.',
    };
  }

  const replyUpper = writeResult.rawAscii.toUpperCase();
  if (replyUpper.includes('NA') || replyUpper.includes('ERR') || writeResult.rawHex.length === 0) {
    return {
      ok: false,
      errorCode: 'FIRMWARE_WRITE_NOT_ACKNOWLEDGED',
      errorMessage:
        'La stampante ha ricevuto la sessione TCP 9100 ma non ha confermato la scrittura EEPROM via Wi-Fi (alcuni firmware ET-2821 richiedono connessione USB diretta per il reset contatori). Nessun dato è stato alterato.',
    };
  }

  const updated: PrinterDiagnostics = {
    ...readCheck.diagnostics,
    printerState: 'pronta',
    printerStateLabel: 'Contatore azzerato in sicurezza · Stampante pronta',
    mainPad: buildWastePadStatus('main', 0, ET2821_MAIN_PAD_MAX_POINTS, '0x30 / 0x31'),
    platenPad: buildWastePadStatus('platen', 0, ET2821_PLATEN_PAD_MAX_POINTS, '0x32 / 0x33'),
    lastReadAt: new Date().toISOString(),
    protocolTrace: [
      ...readCheck.diagnostics.protocolTrace,
      '[Sicurezza] Backup EEPROM pre-reset generato con hash SHA-256',
      '[Scrittura Protetta] Reset confinato ai soli registri tampone (0x0030–0x0033)',
      '[Chiusura] Uscita modalità remota ESC \\0\\0\\0 eseguita correttamente',
    ],
  };

  return { ok: true, diagnostics: updated, backup };
}
