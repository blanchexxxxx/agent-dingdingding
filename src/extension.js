'use strict';
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Tracker } = require('./tracker');
const { claude } = require('./agents/claude');
const { codex } = require('./agents/codex');
const { clineSources } = require('./agents/cline');
const { play } = require('./player');

const NS = 'agentDingDingDong';
const AUDIO_EXT = ['wav', 'mp3', 'm4a', 'aac', 'wma', 'aiff', 'aif', 'ogg', 'flac'];
const MAX_SOUND_BYTES = 5 * 1024 * 1024;
// One marker dir shared by every VS Code window, so each event rings exactly once.
const MARK_DIR = path.join(os.tmpdir(), 'agent-dingdingdong');

let tracker;
let ctx;

function cfg() {
  return vscode.workspace.getConfiguration(NS);
}

function soundFor(kind) {
  const custom = cfg().get(kind === 'done' ? 'doneSound' : 'waitingSound', '');
  if (custom && fs.existsSync(custom)) return custom;
  return path.join(ctx.extensionPath, 'media', `${kind}.wav`);
}

async function ring(kind) {
  const ok = await play(soundFor(kind), cfg().get('volume', 70));
  if (!ok) vscode.window.setStatusBarMessage(vscode.l10n.t('Agent DingDingDong: no audio player found'), 5000);
  return ok;
}

// Claude Code names project dirs after the launch cwd with every non-alphanumeric char -> '-'.
function encodeDir(p) {
  return p.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
}

const norm = (p) => p.toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');

function inThisWindow(session) {
  const folders = vscode.workspace.workspaceFolders || [];
  const dir = (session.projectDir || '').toLowerCase();
  const cwd = session.cwd ? norm(session.cwd) : '';
  // Cline-family tasks live in this editor's own storage and carry no cwd: count them as local.
  if (!dir && !cwd) return session.agent !== 'claude' && session.agent !== 'codex';
  return folders.some((f) => {
    const fp = norm(f.uri.fsPath);
    return (dir && encodeDir(f.uri.fsPath) === dir) || (cwd && (cwd === fp || cwd.startsWith(fp + '/')));
  });
}

/** Atomically claim an event across windows; false if another window already rang it. */
function claim(key) {
  try {
    fs.mkdirSync(MARK_DIR, { recursive: true });
    const name = crypto.createHash('sha1').update(key).digest('hex').slice(0, 20);
    fs.writeFileSync(path.join(MARK_DIR, name), '', { flag: 'wx' });
    return true;
  } catch (e) {
    return e && e.code !== 'EEXIST'; // if marking is impossible, ring anyway
  }
}

function cleanupMarks() {
  try {
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const n of fs.readdirSync(MARK_DIR)) {
      const p = path.join(MARK_DIR, n);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch {}
}

function onEvent(ev, session) {
  const c = cfg();
  if (!c.get('enabled', true)) return;
  const agents = c.get('agents', {});
  if (agents && agents[session.agent] === false) return;
  if (!c.get('includeHeadless', false) && session.headless) return;
  if (c.get('scope', 'all') === 'thisWindow' && !inThisWindow(session)) return;
  if (c.get('onlyWhenUnfocused', false) && vscode.window.state.focused) return;
  if (!claim(`${session.agent}:${ev.kind}:${session.sessionId}:${ev.id}`)) return;
  ring(ev.kind);
}

function trackerConfig() {
  const c = cfg();
  return {
    waiting: c.get('enabled', true) && c.get('waitingAlert', true),
    delayMs: Math.max(1, c.get('waitingDelaySeconds', 8)) * 1000,
    ignoreTools: new Set(c.get('waitingIgnoreTools', [])),
    skipModes: new Set(c.get('waitingSkipModes', [])),
  };
}

async function pickSound(kind) {
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: vscode.l10n.t('Use this sound'),
    filters: { [vscode.l10n.t('Audio')]: AUDIO_EXT },
  });
  if (!picked || !picked[0]) return;
  const src = picked[0].fsPath;
  const size = fs.statSync(src).size;
  if (size > MAX_SOUND_BYTES) {
    vscode.window.showWarningMessage(vscode.l10n.t('That file is over 5 MB. Pick a short clip (a few seconds).'));
    return;
  }
  // Copy into extension storage so moving/deleting the original does not break it.
  const dir = ctx.globalStorageUri.fsPath;
  fs.mkdirSync(dir, { recursive: true });
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${kind}.`)) fs.unlinkSync(path.join(dir, n));
  const dest = path.join(dir, `${kind}${path.extname(src).toLowerCase()}`);
  fs.copyFileSync(src, dest);
  await cfg().update(kind === 'done' ? 'doneSound' : 'waitingSound', dest, vscode.ConfigurationTarget.Global);
  vscode.window.setStatusBarMessage(kind === 'done' ? vscode.l10n.t('Agent DingDingDong: "done" sound set') : vscode.l10n.t('Agent DingDingDong: "waiting for you" sound set'), 4000);
  ring(kind);
}

async function resetSounds() {
  await cfg().update('doneSound', undefined, vscode.ConfigurationTarget.Global);
  await cfg().update('waitingSound', undefined, vscode.ConfigurationTarget.Global);
  vscode.window.setStatusBarMessage(vscode.l10n.t('Agent DingDingDong: default sounds restored'), 4000);
}

async function toggle() {
  const next = !cfg().get('enabled', true);
  await cfg().update('enabled', next, vscode.ConfigurationTarget.Global);
  vscode.window.setStatusBarMessage(next ? vscode.l10n.t('Agent DingDingDong: on') : vscode.l10n.t('Agent DingDingDong: muted'), 4000);
}

function activate(context) {
  ctx = context;
  cleanupMarks();
  tracker = new Tracker({
    // globalStorageUri is <editor>/User/globalStorage/<this extension>; its parent holds every extension's storage.
    sources: [claude, codex, ...clineSources(path.dirname(context.globalStorageUri.fsPath))],
    onEvent,
    getConfig: trackerConfig,
  });
  tracker.start();
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(`${NS}.${id}`, fn));
  reg('pickDoneSound', () => pickSound('done'));
  reg('pickWaitingSound', () => pickSound('waiting'));
  reg('previewDone', () => ring('done'));
  reg('previewWaiting', () => ring('waiting'));
  reg('resetSounds', resetSounds);
  reg('toggle', toggle);
  context.subscriptions.push({ dispose: () => tracker.dispose() });
}

function deactivate() {
  if (tracker) tracker.dispose();
}

module.exports = { activate, deactivate };
