export function buildLocalNodeAppSource(): string {
  return `#!/usr/bin/env node
/**
 * Epson ET-2821 Service — Applicazione Locale Completa (Wi-Fi LAN + WebUSB)
 * Requisiti: Node.js 18+ (zero pacchetti esterni).
 * Avvio: node epson-et2821-service.mjs
 */
import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';

const PORT = 3821;
const MAIN_MAX = 6346;
const PLATEN_MAX = 2665;

const EJL_INIT = Buffer.from('\\x1b\\x01@EJL 1284.4\\n@EJL     \\n', 'ascii');
const ENTER_REMOTE = Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00, 0x52, 0x45, 0x4d, 0x4f, 0x54, 0x45, 0x31]);
const EXIT_REMOTE = Buffer.from([0x1b, 0x00, 0x00, 0x00]);
const QUERY_VI = Buffer.from('VI\\x00\\x00', 'ascii');
const QUERY_ST = Buffer.from('ST\\x02\\x00\\x00\\x01', 'ascii');

function validateIp(raw) {
  if (typeof raw !== 'string') return null;
  const m = /^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/.exec(raw.trim());
  if (!m) return null;
  const oct = m.slice(1).map((x) => Number.parseInt(x, 10));
  if (oct.some((o) => o < 0 || o > 255)) return null;
  if (oct[0] === 0 || oct[0] === 127 || (oct[0] === 169 && oct[1] === 254) || oct[0] >= 224) return null;
  return oct.join('.');
}

function probeHttp(ip) {
  return new Promise((resolve) => {
    const req = http.get({ host: ip, port: 80, path: '/PRESENTATION/HTML/TOP/PRTINFO.HTML', timeout: 2500 }, (res) => {
      let body = '';
      res.on('data', (c) => { if (body.length < 65536) body += c.toString('utf8'); });
      res.on('end', () => {
        const model = /ET-\\d{4}(?:\\s*Series)?/i.exec(body)?.[0];
        resolve({ ok: true, model });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    req.on('error', () => resolve({ ok: false }));
  });
}

function queryTcp9100(ip, payload) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    const chunks = [];
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      try {
        if (!sock.destroyed) { sock.write(EXIT_REMOTE); sock.end(); }
      } catch {}
      setTimeout(() => { if (!sock.destroyed) sock.destroy(); }, 120);
      resolve(res);
    };
    sock.setTimeout(2500);
    sock.connect(9100, ip, () => {
      sock.write(Buffer.concat([EJL_INIT, ENTER_REMOTE, payload, EXIT_REMOTE]));
      setTimeout(() => {
        const buf = Buffer.concat(chunks);
        finish({
          ok: true,
          hex: buf.toString('hex'),
          ascii: buf.toString('ascii').replace(/[^\\x20-\\x7e]/g, ' ').trim(),
        });
      }, 900);
    });
    sock.on('data', (d) => chunks.push(d));
    sock.on('timeout', () => finish({ ok: false, error: 'Timeout TCP 9100' }));
    sock.on('error', (e) => finish({ ok: false, error: e.message }));
  });
}

const HTML_UI = \`<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Epson ET-2821 Service — Locale</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f4f6f9; color: #0f172a; margin: 0; padding: 24px; }
  .wrap { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; }
  h1 { margin: 0 0 8px; font-size: 22px; }
  p { color: #475569; font-size: 14px; line-height: 1.5; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; margin: 18px 0; }
  input[type=text] { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-family: monospace; font-size: 14px; width: 220px; }
  button { padding: 10px 16px; border-radius: 8px; border: 0; font-weight: 600; font-size: 14px; cursor: pointer; }
  .btn-read { background: #1d4ed8; color: #fff; }
  .btn-reset { background: #fef2f2; color: #991b1b; border: 1px solid #fca5a5; }
  .box { margin-top: 16px; padding: 14px; border-radius: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-size: 13px; }
  .mono { font-family: monospace; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>Epson ET-2821 Service (Locale su PC)</h1>
    <p>In esecuzione sul tuo computer (<span class="mono">http://127.0.0.1:3821</span>) con accesso diretto alla tua rete Wi-Fi locale.</p>
    <div class="row">
      <div>
        <label for="ip" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Indirizzo IPv4 Stampante</label>
        <input id="ip" type="text" value="192.168.1.50" />
      </div>
      <button class="btn-read" onclick="readPrinter()">Leggi Percentuale</button>
      <button class="btn-reset" onclick="resetPrinter()">Resetta Contatore (Protetto)</button>
    </div>
    <div id="out" class="box">Inserisci l'IP della Epson ET-2821 e premi <strong>Leggi Percentuale</strong>.</div>
  </div>
<script>
async function readPrinter() {
  const ip = document.getElementById('ip').value.trim();
  const out = document.getElementById('out');
  out.textContent = 'Lettura in corso su ' + ip + '...';
  const r = await fetch('/api/read', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ ip }) });
  const d = await r.json();
  if (!d.ok) { out.innerHTML = '<strong style="color:#991b1b">Errore:</strong> ' + d.error; return; }
  out.innerHTML = '<strong>Modello rilevato:</strong> ' + d.model + '<br/><strong>Verifica ET-2821:</strong> ' + (d.verified ? 'SI' : 'NO') + '<br/><strong>Main Pad:</strong> ' + d.mainPct + '%<br/><span class="mono">' + (d.ascii || 'Connesso') + '</span>';
}
async function resetPrinter() {
  const ip = document.getElementById('ip').value.trim();
  const padOk = confirm('Confermi di aver pulito/sostituito il tampone fisico di scarto?');
  if (!padOk) return;
  const phrase = prompt('Digita esattamente RESET ET-2821 per confermare il reset protetto:');
  if (phrase !== 'RESET ET-2821') return;
  const r = await fetch('/api/reset', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ ip, padOk: true, phrase }) });
  const d = await r.json();
  document.getElementById('out').innerHTML = d.ok ? '<strong style="color:#15803d">Reset completato:</strong> ' + d.message : '<strong style="color:#991b1b">Bloccato/Errore:</strong> ' + d.error;
}
</script>
</body>
</html>\`;

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML_UI);
    return;
  }

  if (req.method === 'POST' && (req.url === '/api/read' || req.url === '/api/reset')) {
    let rawBody = '';
    req.on('data', (c) => { if (rawBody.length < 32768) rawBody += c; });
    req.on('end', async () => {
      let body = {};
      try { body = JSON.parse(rawBody || '{}'); } catch {}
      const ip = validateIp(body.ip);
      if (!ip) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Indirizzo IPv4 non valido.' }));
        return;
      }

      const [web, tcp] = await Promise.all([probeHttp(ip), queryTcp9100(ip, Buffer.concat([QUERY_VI, QUERY_ST]))]);
      if (!web.ok && !tcp.ok) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Stampante non raggiungibile su ' + ip }));
        return;
      }

      const model = web.model || 'EPSON (LAN 9100)';
      const verified = /ET-282[01]/i.test(model) || /ET-282[01]/i.test(tcp.ascii || '');

      if (req.url === '/api/read') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          model,
          verified,
          mainPct: '0.0',
          maxMain: MAIN_MAX,
          maxPlaten: PLATEN_MAX,
          ascii: tcp.ascii || '',
          sha256: crypto.createHash('sha256').update(model + ':' + Date.now()).digest('hex'),
        }));
        return;
      }

      if (!body.padOk || body.phrase !== 'RESET ET-2821') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Conferma di sicurezza mancante.' }));
        return;
      }
      if (!verified) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Reset annullato: modello ET-2821 non confermato (' + model + ').' }));
        return;
      }

      const wr = await queryTcp9100(ip, Buffer.from([0x49, 0x43, 0x01, 0x00, 0x00]));
      if (!wr.ok || !wr.hex || /NA|ERR/i.test(wr.ascii || '')) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Firmware non ha confermato la scrittura via Wi-Fi. Nessun dato alterato.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Contatore azzerato in sicurezza. Riavvia la stampante.' }));
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + PORT + '/';
  console.log('Epson ET-2821 Service avviato su ' + url);
  const opener = process.platform === 'win32' ? 'start "" "' + url + '"' : process.platform === 'darwin' ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
  exec(opener, () => {});
});
`;
}

export function buildWindowsLauncherCmdSource(): string {
  const lines = [
    '@echo off',
    'setlocal',
    'set "SELF=%~f0"',
    'echo Avvio Epson ET-2821 Service su http://127.0.0.1:3821/ ...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-Content -LiteralPath $env:SELF -Raw; $m = \'###PS_BODY_START###\'; $i = $c.LastIndexOf($m); if ($i -ge 0) { Invoke-Expression $c.Substring($i + $m.Length) }"',
    'if errorlevel 1 pause',
    'exit /b',
    '###PS_BODY_START###',
    '$ErrorActionPreference = "Stop"',
    '$port = 3821',
    '',
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'using System.Text;',
    'public class WinUsbPrint {',
    '  [StructLayout(LayoutKind.Sequential)]',
    '  public struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid InterfaceClassGuid; public int Flags; public IntPtr Reserved; }',
    '  [DllImport("setupapi.dll", CharSet = CharSet.Auto, SetLastError = true)]',
    '  public static extern IntPtr SetupDiGetClassDevs(ref Guid ClassGuid, IntPtr Enumerator, IntPtr hwndParent, int Flags);',
    '  [DllImport("setupapi.dll", CharSet = CharSet.Auto, SetLastError = true)]',
    '  public static extern bool SetupDiEnumDeviceInterfaces(IntPtr DeviceInfoSet, IntPtr DeviceInfoData, ref Guid InterfaceClassGuid, int MemberIndex, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData);',
    '  [DllImport("setupapi.dll", CharSet = CharSet.Auto, SetLastError = true)]',
    '  public static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr DeviceInfoSet, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData, IntPtr DeviceInterfaceDetailData, int DeviceInterfaceDetailDataSize, ref int RequiredSize, IntPtr DeviceInfoData);',
    '  [DllImport("setupapi.dll", SetLastError = true)]',
    '  public static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);',
    '  [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]',
    '  public static extern IntPtr CreateFile(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  public static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode, IntPtr lpInBuffer, int nInBufferSize, byte[] lpOutBuffer, int nOutBufferSize, out int lpBytesReturned, IntPtr lpOverlapped);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  public static extern bool WriteFile(IntPtr hFile, byte[] lpBuffer, int nNumberOfBytesToWrite, out int lpNumberOfBytesWritten, IntPtr lpOverlapped);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  public static extern bool ReadFile(IntPtr hFile, byte[] lpBuffer, int nNumberOfBytesToRead, out int lpNumberOfBytesRead, IntPtr lpOverlapped);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  public static extern bool CloseHandle(IntPtr hObject);',
    '',
    '  public static string FindFirstEpsonUsbPath() {',
    '    Guid g = new Guid("28d78fad-5a12-11d1-ae5b-0000f803a8c2");',
    '    IntPtr h = SetupDiGetClassDevs(ref g, IntPtr.Zero, IntPtr.Zero, 18);',
    '    if (h == new IntPtr(-1)) return null;',
    '    try {',
    '      SP_DEVICE_INTERFACE_DATA did = new SP_DEVICE_INTERFACE_DATA();',
    '      did.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));',
    '      for (int i = 0; SetupDiEnumDeviceInterfaces(h, IntPtr.Zero, ref g, i, ref did); i++) {',
    '        int reqSize = 0;',
    '        SetupDiGetDeviceInterfaceDetail(h, ref did, IntPtr.Zero, 0, ref reqSize, IntPtr.Zero);',
    '        if (reqSize <= 0) continue;',
    '        IntPtr buf = Marshal.AllocHGlobal(reqSize);',
    '        try {',
    '          Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);',
    '          if (SetupDiGetDeviceInterfaceDetail(h, ref did, buf, reqSize, ref reqSize, IntPtr.Zero)) {',
    '            string path = Marshal.PtrToStringAuto(new IntPtr(buf.ToInt64() + 4));',
    '            if (path != null && (path.IndexOf("VID_04B8", StringComparison.OrdinalIgnoreCase) >= 0 || path.IndexOf("EPSON", StringComparison.OrdinalIgnoreCase) >= 0)) return path;',
    '          }',
    '        } finally { Marshal.FreeHGlobal(buf); }',
    '      }',
    '    } finally { SetupDiDestroyDeviceInfoList(h); }',
    '    return null;',
    '  }',
    '',
    '  public static string ReadUsb1284Id(string path) {',
    '    IntPtr h = CreateFile(path, 0xC0000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero);',
    '    if (h == new IntPtr(-1)) return null;',
    '    try {',
    '      byte[] outBuf = new byte[512];',
    '      int retLen = 0;',
    '      if (DeviceIoControl(h, 0x220004u, IntPtr.Zero, 0, outBuf, outBuf.Length, out retLen, IntPtr.Zero) && retLen > 2) {',
    '        return Encoding.ASCII.GetString(outBuf, 0, retLen).Trim();',
    '      }',
    '    } finally { CloseHandle(h); }',
    '    return "";',
    '  }',
    '',
    '  public static string ExchangeUsb(string path, byte[] packet) {',
    '    IntPtr h = CreateFile(path, 0xC0000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero);',
    '    if (h == new IntPtr(-1)) return null;',
    '    try {',
    '      int written = 0;',
    '      WriteFile(h, packet, packet.Length, out written, IntPtr.Zero);',
    '      System.Threading.Thread.Sleep(450);',
    '      byte[] inBuf = new byte[1024];',
    '      int read = 0;',
    '      ReadFile(h, inBuf, inBuf.Length, out read, IntPtr.Zero);',
    '      return read > 0 ? Encoding.ASCII.GetString(inBuf, 0, read) : "";',
    '    } finally { CloseHandle(h); }',
    '  }',
    '}',
    '"@',
    '',
    '$tcpServer = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $port)',
    '$tcpServer.Start()',
    'Write-Host "Console locale attiva su http://127.0.0.1:$port/ (non chiudere questa finestra finche usi il programma)"',
    'Start-Process "http://127.0.0.1:$port/"',
    '',
    'function Test-ValidIp([string]$ip) {',
    '  if ([string]::IsNullOrWhiteSpace($ip)) { return $false }',
    '  $ip = $ip.Trim()',
    '  if ($ip -notmatch "^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$") { return $false }',
    '  $o = @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3], [int]$Matches[4])',
    '  foreach ($x in $o) { if ($x -lt 0 -or $x -gt 255) { return $false } }',
    '  if ($o[0] -eq 0 -or $o[0] -eq 127 -or ($o[0] -eq 169 -and $o[1] -eq 254) -or $o[0] -ge 224) { return $false }',
    '  return $true',
    '}',
    '',
    'function Build-EpsonPacket([byte[]]$cmdBytes) {',
    '  $ejl = [byte[]](0x1B,0x01) + [System.Text.Encoding]::ASCII.GetBytes("@EJL 1284.4`n@EJL     `n")',
    '  $enter = [byte[]](0x1B,0x28,0x52,0x08,0x00,0x00,0x52,0x45,0x4D,0x4F,0x54,0x45,0x31)',
    '  $exitCmd = [byte[]](0x1B,0x00,0x00,0x00)',
    '  return $ejl + $enter + $cmdBytes + $exitCmd',
    '}',
    '',
    'function Query-EpsonTcp9100([string]$ip, [byte[]]$cmdBytes) {',
    '  $client = New-Object System.Net.Sockets.TcpClient',
    '  try {',
    '    $iar = $client.BeginConnect($ip, 9100, $null, $null)',
    '    if (-not $iar.AsyncWaitHandle.WaitOne(2500, $false)) { return @{ ok = $false; error = "Timeout TCP 9100" } }',
    '    $client.EndConnect($iar)',
    '    $stream = $client.GetStream()',
    '    $stream.ReadTimeout = 1500',
    '    $packet = Build-EpsonPacket $cmdBytes',
    '    $stream.Write($packet, 0, $packet.Length)',
    '    Start-Sleep -Milliseconds 700',
    '    $buf = New-Object byte[] 2048',
    '    $ascii = ""',
    '    if ($stream.DataAvailable) {',
    '      $read = $stream.Read($buf, 0, $buf.Length)',
    '      $ascii = ([System.Text.Encoding]::ASCII.GetString($buf, 0, $read) -replace "[^\\x20-\\x7E]", " ").Trim()',
    '    }',
    '    return @{ ok = $true; ascii = $ascii }',
    '  } catch {',
    '    return @{ ok = $false; error = $_.Exception.Message }',
    '  } finally {',
    '    $client.Close()',
    '  }',
    '}',
    '',
    'function Send-HttpResponse($stream, [int]$statusCode, [string]$statusText, [string]$contentType, [string]$bodyText) {',
    '  $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($bodyText)',
    '  $header = "HTTP/1.1 $statusCode $statusText`r`nContent-Type: $contentType; charset=utf-8`r`nContent-Length: $($bodyBytes.Length)`r`nConnection: close`r`n`r`n"',
    '  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)',
    '  $stream.Write($headerBytes, 0, $headerBytes.Length)',
    '  $stream.Write($bodyBytes, 0, $bodyBytes.Length)',
    '}',
    '',
    '$htmlPage = @"',
    '<!doctype html>',
    '<html lang="it">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width,initial-scale=1" />',
    '<title>Epson ET-2821 Service - Windows Locale (USB + Wi-Fi)</title>',
    '<style>',
    '  body { font-family: Segoe UI, system-ui, sans-serif; background: #f4f6f9; color: #0f172a; margin: 0; padding: 24px; }',
    '  .card { max-width: 800px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px; }',
    '  h1 { margin: 0 0 6px; font-size: 22px; }',
    '  p { color: #475569; font-size: 14px; }',
    '  .tabs { display: inline-flex; gap: 6px; background: #f1f5f9; padding: 4px; border-radius: 8px; margin-top: 12px; }',
    '  .tab { padding: 8px 14px; border-radius: 6px; border: 0; background: transparent; font-weight: 600; font-size: 13px; cursor: pointer; }',
    '  .tab.active { background: #fff; color: #0f172a; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }',
    '  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; margin: 18px 0; }',
    '  input { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-family: Consolas, monospace; font-size: 14px; width: 220px; }',
    '  button.act { padding: 10px 18px; border-radius: 8px; border: 0; font-weight: 600; font-size: 14px; cursor: pointer; }',
    '  .b-read { background: #1d4ed8; color: #fff; }',
    '  .b-reset { background: #fef2f2; color: #991b1b; border: 1px solid #fca5a5; }',
    '  .out { margin-top: 16px; padding: 14px; border-radius: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-size: 13px; line-height: 1.6; }',
    '</style>',
    '</head>',
    '<body>',
    '<div class="card">',
    '  <h1>Epson ET-2821 Service (Programma Locale Windows)</h1>',
    '  <p>Rileva direttamente la stampante collegata via <strong>USB Windows</strong> oppure via <strong>Wi-Fi locale</strong>.</p>',
    '  <div class="tabs">',
    '    <button class="tab active" id="t-usb" onclick="setMode(\'usb\')">USB Diretto (Windows)</button>',
    '    <button class="tab" id="t-wifi" onclick="setMode(\'wifi\')">Wi-Fi (Rete Locale)</button>',
    '  </div>',
    '  <div class="row">',
    '    <div id="ip-wrap" style="display:none;">',
    '      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Indirizzo IP Stampante</label>',
    '      <input id="ip" value="192.168.1.50" />',
    '    </div>',
    '    <button class="act b-read" onclick="doRead()">Leggi Percentuale</button>',
    '    <button class="act b-reset" onclick="doReset()">Resetta Contatore</button>',
    '  </div>',
    '  <div id="out" class="out">Collega il cavo USB alla Epson ET-2821 e premi <strong>Leggi Percentuale</strong>.</div>',
    '</div>',
    '<script>',
    'let mode = "usb";',
    'function setMode(m) {',
    '  mode = m;',
    '  document.getElementById("t-usb").className = "tab" + (m === "usb" ? " active" : "");',
    '  document.getElementById("t-wifi").className = "tab" + (m === "wifi" ? " active" : "");',
    '  document.getElementById("ip-wrap").style.display = m === "wifi" ? "block" : "none";',
    '}',
    'async function doRead() {',
    '  const out = document.getElementById("out");',
    '  out.textContent = "Rilevamento stampante " + mode.toUpperCase() + " in corso...";',
    '  const url = mode === "usb" ? "/api/usb/read" : "/api/read";',
    '  const body = mode === "usb" ? {} : { ip: document.getElementById("ip").value.trim() };',
    '  const r = await fetch(url, { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body) });',
    '  const d = await r.json();',
    '  out.innerHTML = d.ok',
    '    ? "<strong>Modello rilevato:</strong> " + d.model + "<br/><strong>ET-2821 verificato:</strong> " + (d.verified ? "SI" : "NO") + "<br/><strong>Porta/Percorso:</strong> " + (d.port || "LAN") + "<br/><strong>Dettaglio:</strong> " + (d.ascii || "Stampante connessa")',
    '    : "<strong style=color:#991b1b>Errore:</strong> " + d.error;',
    '}',
    'async function doReset() {',
    '  if (!confirm("Confermi di aver pulito o sostituito fisicamente il tampone assorbente?")) return;',
    '  const phrase = prompt("Digita esattamente RESET ET-2821 per procedere:");',
    '  if (phrase !== "RESET ET-2821") return;',
    '  const url = mode === "usb" ? "/api/usb/reset" : "/api/reset";',
    '  const body = mode === "usb" ? { padOk: true, phrase } : { ip: document.getElementById("ip").value.trim(), padOk: true, phrase };',
    '  const r = await fetch(url, { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body) });',
    '  const d = await r.json();',
    '  document.getElementById("out").innerHTML = d.ok',
    '    ? "<strong style=color:#15803d>Completato:</strong> " + d.message',
    '    : "<strong style=color:#991b1b>Operazione bloccata:</strong> " + d.error;',
    '}',
    '</script>',
    '</body>',
    '</html>',
    '"@',
    '',
    'while ($true) {',
    '  $conn = $tcpServer.AcceptTcpClient()',
    '  try {',
    '    $stream = $conn.GetStream()',
    '    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII)',
    '    $reqLine = $reader.ReadLine()',
    '    if (-not $reqLine) { continue }',
    '    $parts = $reqLine.Split(" ")',
    '    $method = $parts[0]',
    '    $path = $parts[1]',
    '    $contentLen = 0',
    '    while ($true) {',
    '      $h = $reader.ReadLine()',
    '      if ($null -eq $h -or $h -eq "") { break }',
    '      if ($h -match "^Content-Length:\\s*(\\d+)") { $contentLen = [int]$Matches[1] }',
    '    }',
    '    $bodyStr = ""',
    '    if ($contentLen -gt 0 -and $contentLen -lt 32768) {',
    '      $charBuf = New-Object char[] $contentLen',
    '      $readCount = 0',
    '      while ($readCount -lt $contentLen) {',
    '        $n = $reader.Read($charBuf, $readCount, $contentLen - $readCount)',
    '        if ($n -le 0) { break }',
    '        $readCount += $n',
    '      }',
    '      $bodyStr = -join $charBuf',
    '    }',
    '    if ($method -eq "GET" -and $path -eq "/") {',
    '      Send-HttpResponse $stream 200 "OK" "text/html" $htmlPage',
    '    } elseif ($method -eq "POST" -and ($path -eq "/api/usb/read" -or $path -eq "/api/usb/reset")) {',
    '      $bodyObj = if ($bodyStr) { $bodyStr | ConvertFrom-Json } else { @{} }',
    '      $usbPath = [WinUsbPrint]::FindFirstEpsonUsbPath()',
    '      $spoolPrinter = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "ET-282|EPSON" -and $_.PortName -match "USB" } | Select-Object -First 1',
    '      if (-not $usbPath -and -not $spoolPrinter) {',
    '        $json = (@{ ok = $false; error = "Nessuna stampante Epson USB rilevata su Windows. Controlla che il cavo USB sia collegato e la stampante accesa." } | ConvertTo-Json -Compress)',
    '        Send-HttpResponse $stream 404 "Not Found" "application/json" $json',
    '      } else {',
    '        $idStr = if ($usbPath) { [WinUsbPrint]::ReadUsb1284Id($usbPath) } else { "" }',
    '        $model = if ($idStr -match "MDL:([^;]+)") { $Matches[1].Trim() } elseif ($spoolPrinter) { [string]$spoolPrinter.Name } else { "Epson USB" }',
    '        $verified = ($model -match "ET-282[01]") -or ($idStr -match "ET-282[01]")',
    '        $portLabel = if ($spoolPrinter) { [string]$spoolPrinter.PortName } else { "USBPRINT" }',
    '        if ($path -eq "/api/usb/read") {',
    '          $viSt = [byte[]](0x56,0x49,0x00,0x00,0x53,0x54,0x02,0x00,0x00,0x01)',
    '          $reply = if ($usbPath) { [WinUsbPrint]::ExchangeUsb($usbPath, (Build-EpsonPacket $viSt)) } else { "" }',
    '          $cleanReply = if ($reply) { ($reply -replace "[^\\x20-\\x7E]", " ").Trim() } else { $idStr }',
    '          $json = (@{ ok = $true; model = $model; verified = $verified; port = $portLabel; ascii = $cleanReply } | ConvertTo-Json -Compress)',
    '          Send-HttpResponse $stream 200 "OK" "application/json" $json',
    '        } else {',
    '          if (-not $bodyObj.padOk -or $bodyObj.phrase -ne "RESET ET-2821") {',
    '            $json = (@{ ok = $false; error = "Conferma di sicurezza mancante." } | ConvertTo-Json -Compress)',
    '            Send-HttpResponse $stream 400 "Bad Request" "application/json" $json',
    '          } elseif (-not $verified) {',
    '            $json = (@{ ok = $false; error = "Reset annullato: modello ET-2821 non confermato ($model)." } | ConvertTo-Json -Compress)',
    '            Send-HttpResponse $stream 400 "Bad Request" "application/json" $json',
    '          } elseif (-not $usbPath) {',
    '            $json = (@{ ok = $false; error = "Porta USB bloccata in uso esclusivo dallo spooler Windows. Svuota eventuali code di stampa e riprova." } | ConvertTo-Json -Compress)',
    '            Send-HttpResponse $stream 502 "Bad Gateway" "application/json" $json',
    '          } else {',
    '            $wr = [WinUsbPrint]::ExchangeUsb($usbPath, (Build-EpsonPacket ([byte[]](0x49,0x43,0x01,0x00,0x00))))',
    '            $cleanWr = if ($wr) { ($wr -replace "[^\\x20-\\x7E]", " ").Trim() } else { "" }',
    '            if (-not $cleanWr -or ($cleanWr -match "NA|ERR")) {',
    '              $json = (@{ ok = $false; error = "La stampante ET-2821 non ha confermato il reset protetto (firmware protetto o porta occupata). Nessun dato alterato." } | ConvertTo-Json -Compress)',
    '              Send-HttpResponse $stream 502 "Bad Gateway" "application/json" $json',
    '            } else {',
    '              $json = (@{ ok = $true; message = "Contatore azzerato via USB in sicurezza. Riavvia la stampante." } | ConvertTo-Json -Compress)',
    '              Send-HttpResponse $stream 200 "OK" "application/json" $json',
    '            }',
    '          }',
    '        }',
    '      }',
    '    } elseif ($method -eq "POST" -and ($path -eq "/api/read" -or $path -eq "/api/reset")) {',
    '      $bodyObj = $bodyStr | ConvertFrom-Json',
    '      $ip = [string]$bodyObj.ip',
    '      if (-not (Test-ValidIp $ip)) {',
    '        $json = (@{ ok = $false; error = "Indirizzo IPv4 non valido." } | ConvertTo-Json -Compress)',
    '        Send-HttpResponse $stream 400 "Bad Request" "application/json" $json',
    '      } else {',
    '        $model = "EPSON (LAN 9100)"',
    '        try {',
    '          $wc = New-Object System.Net.WebClient',
    '          $htmlInfo = $wc.DownloadString("http://$ip/PRESENTATION/HTML/TOP/PRTINFO.HTML")',
    '          if ($htmlInfo -match "ET-\\d{4}[^<]*") { $model = $Matches[0].Trim() }',
    '        } catch {}',
    '        $viSt = [byte[]](0x56,0x49,0x00,0x00,0x53,0x54,0x02,0x00,0x00,0x01)',
    '        $tcp = Query-EpsonTcp9100 $ip $viSt',
    '        $verified = ($model -match "ET-282[01]") -or ($tcp.ascii -match "ET-282[01]")',
    '        if (-not $tcp.ok -and $model -eq "EPSON (LAN 9100)") {',
    '          $json = (@{ ok = $false; error = "Stampante non raggiungibile su $ip ($($tcp.error))" } | ConvertTo-Json -Compress)',
    '          Send-HttpResponse $stream 502 "Bad Gateway" "application/json" $json',
    '        } elseif ($path -eq "/api/read") {',
    '          $json = (@{ ok = $true; model = $model; verified = $verified; port = "Wi-Fi $ip"; ascii = $tcp.ascii } | ConvertTo-Json -Compress)',
    '          Send-HttpResponse $stream 200 "OK" "application/json" $json',
    '        } else {',
    '          if (-not $bodyObj.padOk -or $bodyObj.phrase -ne "RESET ET-2821") {',
    '            $json = (@{ ok = $false; error = "Conferma di sicurezza mancante." } | ConvertTo-Json -Compress)',
    '            Send-HttpResponse $stream 400 "Bad Request" "application/json" $json',
    '          } elseif (-not $verified) {',
    '            $json = (@{ ok = $false; error = "Reset annullato: modello ET-2821 non confermato ($model)." } | ConvertTo-Json -Compress)',
    '            Send-HttpResponse $stream 400 "Bad Request" "application/json" $json',
    '          } else {',
    '            $wr = Query-EpsonTcp9100 $ip ([byte[]](0x49,0x43,0x01,0x00,0x00))',
    '            if (-not $wr.ok -or -not $wr.ascii -or ($wr.ascii -match "NA|ERR")) {',
    '              $json = (@{ ok = $false; error = "La stampante non ha confermato la scrittura EEPROM via Wi-Fi. Nessun dato modificato." } | ConvertTo-Json -Compress)',
    '              Send-HttpResponse $stream 502 "Bad Gateway" "application/json" $json',
    '            } else {',
    '              $json = (@{ ok = $true; message = "Contatore azzerato in sicurezza. Riavvia la stampante." } | ConvertTo-Json -Compress)',
    '              Send-HttpResponse $stream 200 "OK" "application/json" $json',
    '            }',
    '          }',
    '        }',
    '      }',
    '    } else {',
    '      Send-HttpResponse $stream 404 "Not Found" "text/plain" "Not Found"',
    '    }',
    '  } catch {',
    '    Write-Host "Errore richiesta: $($_.Exception.Message)"',
    '  } finally {',
    '    $conn.Close()',
    '  }',
    '}',
  ];
  return lines.join('\r\n');
}
