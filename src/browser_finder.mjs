import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';

function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function queryWindowsAppPath(exeName) {
  const keys = [
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
  ];
  for (const key of keys) {
    try {
      const out = execFileSync('reg', ['query', key, '/ve'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = out.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im);
      if (match) {
        const candidate = match[1].trim().replace(/^"(.*)"$/, '$1');
        if (fileExists(candidate)) return candidate;
      }
    } catch {
      // ignore missing key
    }
  }
  return null;
}

function findInPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const full = path.join(dir, name);
      if (fileExists(full)) return full;
    }
  }
  return null;
}

function getBrowserVersion(executablePath) {
  if (!executablePath) return null;
  if (process.platform === 'win32') {
    try {
      const dir = path.dirname(executablePath);
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const verDir = entries
        .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => {
          const pa = a.split('.').map(Number);
          const pb = b.split('.').map(Number);
          for (let i = 0; i < 4; i++) {
            if (pa[i] !== pb[i]) return pb[i] - pa[i];
          }
          return 0;
        })[0];
      if (verDir) return verDir;
    } catch {
      // fall through
    }
    return null;
  }
  try {
    const out = execFileSync(executablePath, ['--version'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim() || null;
  } catch {
    return null;
  }
}

export function readDevToolsActivePort(userDataDir) {
  if (!userDataDir) return null;
  const dtFile = path.join(userDataDir, 'DevToolsActivePort');
  try {
    if (!fs.existsSync(dtFile)) return null;
    const raw = fs.readFileSync(dtFile, 'utf8').trim();
    if (!raw) return null;
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return null;
    const port = Number.parseInt(lines[0], 10);
    const wsPath = lines[1];
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !wsPath.startsWith('/')) {
      return null;
    }
    return {
      port,
      wsPath,
      wsEndpoint: `ws://127.0.0.1:${port}${wsPath}`,
      filePath: dtFile,
    };
  } catch {
    return null;
  }
}

export function isTcpPortOpen(port, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve(false);
      return;
    }
    const socket = new net.Socket();
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(val);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

function findEdgeInfo() {
  const home = os.homedir();
  let candidates = [];
  let defaultUserDataDir = '';

  if (process.platform === 'win32') {
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates = [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    defaultUserDataDir = path.join(localAppData, 'Microsoft', 'Edge', 'User Data');
  } else if (process.platform === 'darwin') {
    candidates = ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
    defaultUserDataDir = path.join(home, 'Library', 'Application Support', 'Microsoft Edge');
  } else {
    defaultUserDataDir = path.join(home, '.config', 'microsoft-edge');
  }

  let executablePath = candidates.find(fileExists) || null;
  if (!executablePath && process.platform === 'win32') {
    executablePath = queryWindowsAppPath('msedge.exe');
  }
  if (!executablePath && process.platform !== 'win32' && process.platform !== 'darwin') {
    executablePath = findInPath(['microsoft-edge', 'microsoft-edge-stable', 'microsoft-edge-beta', 'microsoft-edge-dev']);
  }

  return {
    browser: 'edge',
    installed: Boolean(executablePath),
    executablePath,
    version: getBrowserVersion(executablePath),
    defaultUserDataDir,
    devToolsActivePort: readDevToolsActivePort(defaultUserDataDir),
  };
}

function findChromeInfo() {
  const home = os.homedir();
  let candidates = [];
  let defaultUserDataDir = '';

  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates = [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    defaultUserDataDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
  } else if (process.platform === 'darwin') {
    candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
    defaultUserDataDir = path.join(home, 'Library', 'Application Support', 'Google', 'Chrome');
  } else {
    defaultUserDataDir = path.join(home, '.config', 'google-chrome');
  }

  let executablePath = candidates.find(fileExists) || null;
  if (!executablePath && process.platform === 'win32') {
    executablePath = queryWindowsAppPath('chrome.exe');
  }
  if (!executablePath && process.platform !== 'win32' && process.platform !== 'darwin') {
    executablePath = findInPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']);
  }

  return {
    browser: 'chrome',
    installed: Boolean(executablePath),
    executablePath,
    version: getBrowserVersion(executablePath),
    defaultUserDataDir,
    devToolsActivePort: readDevToolsActivePort(defaultUserDataDir),
  };
}

export async function detectBrowsers() {
  const edge = findEdgeInfo();
  const chrome = findChromeInfo();

  for (const info of [edge, chrome]) {
    if (info.devToolsActivePort) {
      info.devToolsActivePort.listening = await isTcpPortOpen(info.devToolsActivePort.port);
    }
  }

  return { edge, chrome };
}

export async function resolveBrowserChoice(requested = 'auto', customExecutablePath = null) {
  const normalized = String(requested || 'auto').trim().toLowerCase();
  const detected = await detectBrowsers();

  if (customExecutablePath) {
    if (!fileExists(customExecutablePath)) {
      throw new Error(`Custom browser executable not found: ${customExecutablePath}`);
    }
    const inferred = normalized === 'chrome' || /chrome/i.test(path.basename(customExecutablePath)) ? 'chrome' : 'edge';
    return {
      browser: inferred,
      executablePath: customExecutablePath,
      defaultUserDataDir: detected[inferred]?.defaultUserDataDir || null,
      devToolsActivePort: detected[inferred]?.devToolsActivePort || null,
      detected,
    };
  }

  if (normalized === 'edge' || normalized === 'msedge') {
    if (!detected.edge.installed) {
      throw new Error('Microsoft Edge is not installed or could not be located on this machine. You can pass executablePath explicitly or use browser: "chrome".');
    }
    return { ...detected.edge, detected };
  }

  if (normalized === 'chrome' || normalized === 'google-chrome' || normalized === 'chromium') {
    if (!detected.chrome.installed) {
      throw new Error('Google Chrome is not installed or could not be located on this machine. You can pass executablePath explicitly or use browser: "edge".');
    }
    return { ...detected.chrome, detected };
  }

  // auto selection
  const envDefault = String(process.env.LOCAL_BROWSER_DEFAULT || '').trim().toLowerCase();
  if (envDefault === 'chrome' && detected.chrome.installed) {
    return { ...detected.chrome, detected };
  }
  if ((envDefault === 'edge' || envDefault === 'msedge') && detected.edge.installed) {
    return { ...detected.edge, detected };
  }
  if (detected.edge.installed) {
    return { ...detected.edge, detected };
  }
  if (detected.chrome.installed) {
    return { ...detected.chrome, detected };
  }

  throw new Error('Neither Microsoft Edge nor Google Chrome was found on this machine. Please install Edge or Chrome, or pass executablePath explicitly.');
}
