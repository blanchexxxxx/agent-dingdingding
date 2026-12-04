'use strict';
// Plays an audio file with whatever the OS already ships. No npm dependencies.
const { spawn } = require('child_process');

const MAX_PLAY_MS = 10000;

// Windows: WPF MediaPlayer handles wav/mp3/wma (and m4a/aac when the codec is present).
// File path and volume go in through env vars so no quoting/escaping of user paths is needed.
const PS_SCRIPT = [
  'Add-Type -AssemblyName PresentationCore',
  '$p = New-Object System.Windows.Media.MediaPlayer',
  '$p.Volume = [double]$env:ADDD_VOLUME',
  '$p.Open([Uri]$env:ADDD_FILE)',
  '$i = 0; while (-not $p.NaturalDuration.HasTimeSpan -and $i -lt 60) { Start-Sleep -Milliseconds 50; $i++ }',
  '$p.Play()',
  '$ms = 3000; if ($p.NaturalDuration.HasTimeSpan) { $ms = $p.NaturalDuration.TimeSpan.TotalMilliseconds + 150 }',
  `Start-Sleep -Milliseconds ([Math]::Min($ms, ${MAX_PLAY_MS}))`,
  '$p.Close()',
].join('; ');

function run(cmd, args, env) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: 'ignore', windowsHide: true });
    } catch {
      return resolve(false);
    }
    const timer = setTimeout(() => child.kill(), MAX_PLAY_MS + 5000);
    child.on('error', () => { clearTimeout(timer); resolve(false); });
    child.on('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}

/**
 * @param {string} file absolute path
 * @param {number} volume 0-100
 * @returns {Promise<boolean>} whether a player ran successfully
 */
async function play(file, volume) {
  const v = Math.max(0, Math.min(100, Number(volume) || 0)) / 100;
  if (v === 0) return true;
  if (process.platform === 'win32') {
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT], {
      ADDD_FILE: file,
      ADDD_VOLUME: String(v),
    });
  }
  if (process.platform === 'darwin') {
    return run('afplay', ['-v', String(v), file]);
  }
  // Linux: paplay covers wav/ogg/flac; ffplay/mpv cover mp3 and friends if installed.
  const pct = String(Math.round(v * 100));
  const attempts = [
    ['paplay', [`--volume=${Math.round(v * 65536)}`, file]],
    ['ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', '-volume', pct, file]],
    ['mpv', ['--no-video', '--really-quiet', `--volume=${pct}`, file]],
    ['aplay', ['-q', file]],
  ];
  for (const [cmd, args] of attempts) {
    if (await run(cmd, args)) return true;
  }
  return false;
}

module.exports = { play };
