'use strict';
// Watches agent transcript files and turns their new content into "done" / "waiting" events.
// Each agent is a "source" (see ./agents): where its files live, which files count, and a
// per-file session state machine. No dependency on the vscode API, so it unit-tests with node.
const fs = require('fs');
const path = require('path');

const MAX_INITIAL_READ = 8 * 1024 * 1024; // jsonl: only the tail of a huge transcript is read at first sight
const MAX_JSON_BYTES = 32 * 1024 * 1024; // json: whole-file snapshots bigger than this are skipped
const RECENT_MS = 30 * 60 * 1000;

const fsx = {
  subdirs(dir) {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
    } catch {
      return [];
    }
  },
};

class Tracker {
  /**
   * @param {object} o
   * @param {Array<object>} o.sources  agent sources; each `root` is resolved once at construction
   * @param {(event: object, session: object) => void} o.onEvent
   * @param {() => {delayMs: number, ignoreTools: Set<string>, skipModes?: Set<string>, waiting: boolean}} o.getConfig
   * @param {() => number} [o.now]
   */
  constructor({ sources, onEvent, getConfig, now = Date.now }) {
    this.sources = sources.map((s) => ({ ...s, rootDir: typeof s.root === 'function' ? s.root() : s.root, watcher: null }));
    this.onEvent = onEvent;
    this.getConfig = getConfig;
    this.now = now;
    this.startedAt = now();
    this.files = new Map(); // abs path -> file state
    this.timers = [];
    this.lastScan = this.startedAt;
  }

  start() {
    for (const s of this.sources) this.watch(s);
    this.timers.push(setInterval(() => this.tick(), 500));
    this.timers.push(setInterval(() => this.scan(), 5000));
  }

  /** Recursive watch on the source root; retried by scan() while the root does not exist yet. */
  watch(s) {
    if (s.watcher) return;
    try {
      s.watcher = fs.watch(s.rootDir, { recursive: true }, (_e, name) => {
        if (name) this.touch(path.join(s.rootDir, name.toString()), s);
      });
      s.watcher.on('error', () => {
        try { s.watcher.close(); } catch {}
        s.watcher = null;
      });
    } catch {
      s.watcher = null;
    }
  }

  dispose() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const s of this.sources) {
      if (s.watcher) try { s.watcher.close(); } catch {}
      s.watcher = null;
    }
  }

  /** Path segments of `file` below the source root, or null when it is not one of its transcripts. */
  partsFor(file, s) {
    const rel = path.relative(s.rootDir, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const parts = rel.split(/[\\/]/);
    return s.match(parts) ? parts : null;
  }

  sourceFor(file) {
    for (const s of this.sources) {
      const parts = this.partsFor(file, s);
      if (parts) return { s, parts };
    }
    return null;
  }

  touch(file, source) {
    let f = this.files.get(file);
    if (!f) {
      let hit;
      if (source) {
        const parts = this.partsFor(file, source);
        hit = parts && { s: source, parts };
      } else {
        hit = this.sourceFor(file);
      }
      if (!hit) return;
      let st;
      try { st = fs.statSync(file); } catch { return; }
      if (!st.isFile()) return;
      const jsonl = hit.s.format === 'jsonl';
      f = {
        source: hit.s,
        session: hit.s.create(hit.parts, this.startedAt),
        offset: jsonl ? Math.max(0, st.size - MAX_INITIAL_READ) : 0,
        skipFirst: jsonl && st.size > MAX_INITIAL_READ,
        partial: '',
        mtimeMs: -1,
        size: -1,
      };
      this.files.set(file, f);
    }
    let st;
    try { st = fs.statSync(file); } catch { return; }
    if (f.source.format === 'jsonl') {
      f.mtimeMs = st.mtimeMs;
      if (st.size < f.offset) { f.offset = 0; f.partial = ''; } // truncated / rewritten
      if (st.size !== f.offset) this.readNew(file, f, st.size);
      return;
    }
    if (st.mtimeMs === f.mtimeMs && st.size === f.size) return;
    if (this.readSnapshot(file, f, st.size)) { f.mtimeMs = st.mtimeMs; f.size = st.size; }
  }

  emit(ev, f) {
    if (ev) this.onEvent(ev, f.session);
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
        this.emit(f.session.ingest(obj, now), f);
      }
    } catch {
      // file vanished or is locked; try again on the next change
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    }
  }

  /** Whole-file JSON (rewritten on every change). Returns false when it should be retried. */
  readSnapshot(file, f, size) {
    if (size > MAX_JSON_BYTES) return true;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return false; // caught mid-write; the next tick retries
    }
    for (const ev of f.session.ingestSnapshot(data, this.now()) || []) this.emit(ev, f);
    return true;
  }

  tick() {
    const now = this.now();
    const cfg = this.getConfig();
    for (const [file, f] of this.files) {
      if (f.mtimeMs < 0 || now - f.mtimeMs < RECENT_MS) this.touch(file); // cheap poll in case fs.watch missed something
      if (!cfg.waiting) continue;
      this.emit(f.session.checkWaiting(now, cfg), f);
    }
  }

  /** Safety net for missed watch events: pick up transcripts modified since the last scan. */
  scan() {
    const since = this.lastScan - 2000;
    this.lastScan = this.now();
    for (const s of this.sources) {
      if (!s.watcher) this.watch(s);
      for (const dir of s.scanDirs(s.rootDir, fsx)) this.scanDir(s, dir, since, s.scanDepth || 1);
    }
  }

  scanDir(s, dir, since, depth) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth > 1) this.scanDir(s, p, since, depth - 1);
        continue;
      }
      if (this.files.has(p) || !this.partsFor(p, s)) continue;
      try { if (fs.statSync(p).mtimeMs >= since) this.touch(p, s); } catch {}
    }
  }
}

module.exports = { Tracker, fsx };
