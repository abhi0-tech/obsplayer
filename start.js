const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const binary = path.join(process.cwd(), 'lucid-obs-player');
const partsDir = path.join(process.cwd(), 'parts');
const ytdlpDir = path.join(process.cwd(), 'bin');
const ytdlpBin = path.join(ytdlpDir, 'yt-dlp');
const ytdlpUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

function assembleBinaryFromParts() {
  if (!fs.existsSync(partsDir)) return;
  const parts = fs
    .readdirSync(partsDir)
    .filter((f) => f.startsWith('bin.part-'))
    .sort();
  if (parts.length === 0) return;

  console.log(`[start.js] Assembling lucid-obs-player from ${parts.length} chunks...`);
  const out = fs.openSync(binary, 'w');
  for (const part of parts) {
    const buf = fs.readFileSync(path.join(partsDir, part));
    fs.writeSync(out, buf);
  }
  fs.closeSync(out);
  fs.chmodSync(binary, 0o755);
  console.log('[start.js] Binary assembled.');
}

async function ensureYtdlp() {
  if (fs.existsSync(ytdlpBin)) {
    fs.chmodSync(ytdlpBin, 0o755);
    return;
  }
  fs.mkdirSync(ytdlpDir, { recursive: true });
  console.log('[start.js] Downloading Linux yt-dlp binary...');
  try {
    const res = await fetch(ytdlpUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(ytdlpBin, buf);
    fs.chmodSync(ytdlpBin, 0o755);
    console.log('[start.js] yt-dlp installed.');
  } catch (err) {
    console.warn(`[start.js] Warning: could not download yt-dlp (${err.message}). Trying system PATH.`);
  }
}

async function main() {
  assembleBinaryFromParts();
  if (!fs.existsSync(binary)) {
    console.error(`[start.js] Missing binary: ${binary}`);
    process.exit(1);
  }
  fs.chmodSync(binary, 0o755);
  await ensureYtdlp();

  const resolvedPort =
    process.env.PORT || process.env.SERVER_PORT || process.env.APP_PORT || '5000';
  const env = {
    ...process.env,
    HOST: process.env.HOST || '0.0.0.0',
    PORT: resolvedPort,
  };

  console.log(`[start.js] Launching lucid-obs-player on ${env.HOST}:${env.PORT}...`);
  const child = spawn(binary, [], { stdio: 'inherit', env });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => child.kill(sig));
  }
}

main();
