'use strict';
// Watches Claude Code transcript files (~/.claude/projects/<project>/<session>.jsonl)
// and turns new lines into "done" / "waiting" events. No dependency on the vscode API,
// so it can be unit tested with plain node.
const fs = require('fs');
const path = require('path');

const INSTANT_WAIT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const DEFAULT_SKIP_MODES = new Set(['bypassPermissions', 'dontAsk', 'auto']);
const DONE_FRESH_MS = 30000; // ignore "done" lines older than this (history replay)
const MAX_INITIAL_READ = 8 * 1024 * 1024;

function lineTime(obj, fallback) {
  const t = obj && obj.timestamp ? Date.parse(obj.timestamp) : NaN;
  return Number.isFinite(t) ? t : fallback;
}

/** Per-transcript state machine. */
class Session {
  constructor(projectDir, startedAt) {
    this.projectDir = projectDir;
    this.startedAt = startedAt; // only lines at/after this can create waiting alerts
    this.sessionId = null;
    this.entrypoint = null;
    this.cwd = null;
    this.mode = null;
    this.pending = new Map(); // tool_use id -> { name, at }
    this.lastDoneId = null;
    this.waitingFired = false;
  }

  /** @returns {null | {kind: 'done', id: string}} */
  ingest(obj, now) {
    if (!obj || typeof obj !== 'object' || obj.isSidechain) return null;
    if (obj.sessionId) this.sessionId = obj.sessionId;
    if (obj.entrypoint && !this.entrypoint) this.entrypoint = obj.entrypoint;
    if (obj.cwd && !this.cwd) this.cwd = obj.cwd;
    if (obj.permissionMode) this.mode = obj.permissionMode;
    const msg = obj.message;
    if (!msg || typeof msg !== 'object') return null;
    const at = lineTime(obj, now);

    if (obj.type === 'assistant') {
      this.waitingFired = false;
      for (const block of Array.isArray(msg.content) ? msg.content : []) {
        if (block && block.type === 'tool_use' && block.id && at >= this.startedAt) {
          this.pending.set(block.id, { name: block.name || '', at });
        }
      }
      if (msg.stop_reason === 'end_turn' && msg.id && msg.id !== this.lastDoneId) {
        this.lastDoneId = msg.id; // the same message can be written as several lines
        this.pending.clear();
        if (now - at <= DONE_FRESH_MS) return { kind: 'done', id: msg.id };
      }
      return null;
    }

    if (obj.type === 'user') {
      this.waitingFired = false;
      const content = msg.content;
      if (typeof content === 'string') {
        this.pending.clear(); // a new prompt / interrupt resets everything
        return null;
      }
      for (const block of Array.isArray(content) ? content : []) {
        if (block && block.type === 'tool_result') this.pending.delete(block.tool_use_id);
        else if (block && block.type === 'text' && !obj.isMeta && !obj.toolUseResult) this.pending.clear();
      }
    }
    return null;
  }

  /** @returns {null | {kind: 'waiting', id: string, tool: string}} */
  checkWaiting(now, { delayMs, ignoreTools, skipModes = DEFAULT_SKIP_MODES }) {
    if (this.waitingFired || this.pending.size === 0) return null;
    const instantOnly = this.mode && skipModes.has(this.mode); // these modes never show permission prompts
    for (const [id, { name, at }] of this.pending) {
      const instant = INSTANT_WAIT_TOOLS.has(name);
      if (!instant && (instantOnly || ignoreTools.has(name))) continue;
      if (instant || now - at >= delayMs) {
        this.waitingFired = true;
        return { kind: 'waiting', id, tool: name };
      }
    }
    return null;
  }
}

class Tracker {
  /**
   * @param {object} o
   * @param {string} o.root  the ".../.claude/projects" directory
   * @param {(event: object, session: Session) => void} o.onEvent
   * @param {() => {delayMs: number, ignoreTools: Set<string>, waiting: boolean}} o.getConfig
   * @param {() => number} [o.now]
   */
  constructor({ root, onEvent, getConfig, now = Date.now }) {
    this.root = root;
    this.onEvent = onEvent;
    this.getConfig = getConfig;
    this.now = now;
    this.startedAt = now();
    this.files = new Map(); // abs path -> { offset, partial, session, mtimeMs }
    this.timers = [];
    this.watcher = null;
    this.lastScan = this.startedAt;
  }

  start() {
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (_e, name) => {
        if (name) this.touch(path.join(this.root, name.toString()));
      });
      this.watcher.on('error', () => {});
    } catch {
      // root may not exist yet; the periodic scan picks files up once it does
    }
    this.timers.push(setInterval(() => this.tick(), 500));
    this.timers.push(setInterval(() => this.scan(), 5000));
  }

  dispose() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.watcher) this.watcher.close();
  }

  /** Only top-level transcripts: <root>/<project>/<session>.jsonl (subagents live deeper). */
  isTranscript(file) {
    if (!file.endsWith('.jsonl')) return false;
    const rel = path.relative(this.root, file);
    return !rel.startsWith('..') && rel.split(/[\\/]/).length === 2;
  }

  touch(file) {
    if (!this.isTranscript(file)) return;
    let st;
    try { st = fs.statSync(file); } catch { return; }
    let f = this.files.get(file);
    if (!f) {
      const projectDir = path.basename(path.dirname(file));
      f = { offset: Math.max(0, st.size - MAX_INITIAL_READ), partial: '', session: new Session(projectDir, this.startedAt), mtimeMs: 0, skipFirst: st.size > MAX_INITIAL_READ };
      this.files.set(file, f);
    }
    f.mtimeMs = st.mtimeMs;
    if (st.size < f.offset) { f.offset = 0; f.partial = ''; } // truncated / rewritten
    if (st.size === f.offset) return;
    this.readNew(file, f, st.size);
  }

  readNew(file, f, size) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(size - f.offset);
      const n = fs.readSync(fd, buf, 0, buf.length, f.offset);
      f.offset += n;
      const text = f.partial + buf.subarray(0, n).toString('utf8');
      const lines = text.split('\n');
      f.partial = lines.pop();
      if (f.skipFirst) { lines.shift(); f.skipFirst = false; }
      const now = this.now();
      for (const line of lines) {
        if (!line.trim()) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        const ev = f.session.ingest(obj, now);
        if (ev) this.onEvent(ev, f.session);
      }
    } catch {
      // file vanished or is locked; try again on the next change
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    }
  }

  tick() {
    const now = this.now();
    const cfg = this.getConfig();
    for (const [file, f] of this.files) {
      if (now - f.mtimeMs < 30 * 60 * 1000) this.touch(file); // cheap poll in case fs.watch missed something
      if (!cfg.waiting) continue;
      const ev = f.session.checkWaiting(now, cfg);
      if (ev) this.onEvent(ev, f.session);
    }
  }

  /** Safety net for missed watch events: pick up transcripts modified since the last scan. */
  scan() {
    const since = this.lastScan - 2000;
    this.lastScan = this.now();
    let dirs;
    try { dirs = fs.readdirSync(this.root, { withFileTypes: true }); } catch { return; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(this.root, d.name);
      let names;
      try { names = fs.readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(dir, name);
        if (this.files.has(file)) continue;
        try { if (fs.statSync(file).mtimeMs >= since) this.touch(file); } catch {}
      }
    }
  }
}

module.exports = { Session, Tracker };
