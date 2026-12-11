'use strict';
// Cline (classic bundle) and Roo Code: every task keeps its chat as a JSON array in
//   <editor globalStorage>/<extension id>/tasks/<task id>/ui_messages.json
// rewritten on each change. Each message is {ts, type: 'ask'|'say', ask?, say?, partial?}.
// An "ask" blocks until the user answers, so the last message tells us the state directly.
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { DONE_FRESH_MS } = require('./common');

// The agent finished and handed the turn back.
const DONE_ASKS = new Set(['completion_result', 'plan_mode_respond']);
// Not waiting on a human: shown while re-opening an old task, or while a long command streams.
const QUIET_ASKS = new Set(['resume_task', 'resume_completed_task', 'command_output']);
// Let a quick click (or an auto-approve that lands a moment later) go by without a sound.
const WAIT_DEBOUNCE_MS = 1500;

class ClineSession {
  constructor(agent, taskId, startedAt) {
    this.agent = agent;
    this.sessionId = taskId;
    this.startedAt = startedAt;
    this.cwd = null;
    this.projectDir = null;
    this.headless = false;
    this.lastDoneTs = null;
    this.ask = null; // { ts, name } of an open non-completion ask
    this.waitingFired = false;
  }

  /** @param {Array<object>} messages the whole ui_messages.json array */
  ingestSnapshot(messages, now) {
    if (!Array.isArray(messages) || messages.length === 0) return [];
    const last = messages[messages.length - 1];
    if (!last || typeof last !== 'object' || last.partial) return []; // still streaming
    const ts = Number(last.ts) || 0;

    if (last.type !== 'ask' || QUIET_ASKS.has(last.ask)) {
      this.ask = null;
      return [];
    }
    if (DONE_ASKS.has(last.ask)) {
      this.ask = null;
      if (ts === this.lastDoneTs) return [];
      this.lastDoneTs = ts;
      return now - ts <= DONE_FRESH_MS ? [{ kind: 'done', id: String(ts) }] : [];
    }
    if (!this.ask || this.ask.ts !== ts) {
      this.ask = ts >= this.startedAt ? { ts, name: last.ask || 'ask' } : null;
      this.waitingFired = false;
    }
    return [];
  }

  checkWaiting(now) {
    if (!this.ask || this.waitingFired || now - this.ask.ts < WAIT_DEBOUNCE_MS) return null;
    this.waitingFired = true;
    return { kind: 'waiting', id: String(this.ask.ts), tool: this.ask.name };
  }
}

// Cline 4.x ships two bundles in one package and picks one per machine. The SDK-based ("next")
// bundle no longer writes ui_messages.json; each session has a manifest instead:
//   ~/.cline/data/sessions/<id>/<id>.json  {status: 'idle'|'running'|'completed'|'failed'|'cancelled', ...}
// running -> idle/completed/failed means the turn ended. Pending approvals stay in memory, so this
// bundle only gets "done", never "waiting".
const TURN_OVER = new Set(['idle', 'completed', 'failed']);

class ClineSdkSession {
  constructor(sessionId, startedAt) {
    this.agent = 'cline';
    this.sessionId = sessionId;
    this.startedAt = startedAt;
    this.cwd = null;
    this.projectDir = null;
    this.headless = false;
    this.status = null;
  }

  ingestSnapshot(manifest) {
    if (!manifest || typeof manifest !== 'object') return [];
    const cwd = manifest.workspace_root || manifest.cwd;
    if (cwd) this.cwd = cwd;
    const prev = this.status;
    this.status = manifest.status || null;
    if (prev !== 'running' || !TURN_OVER.has(this.status)) return [];
    // Same id in every VS Code window that sees this change, so cross-window dedupe works.
    const id = manifest.updated_at || crypto.createHash('sha1').update(JSON.stringify(manifest)).digest('hex').slice(0, 16);
    return [{ kind: 'done', id: String(id) }];
  }

  checkWaiting() {
    return null;
  }
}

function clineDataDir() {
  if (process.env.CLINE_DATA_DIR && process.env.CLINE_DATA_DIR.trim()) return process.env.CLINE_DATA_DIR.trim();
  return path.join(process.env.CLINE_DIR || path.join(os.homedir(), '.cline'), 'data');
}

/** Extension ids are lowercased in the globalStorage folder name. */
const FAMILY = [
  { agent: 'cline', id: 'saoudrizwan.claude-dev' },
  { agent: 'roo', id: 'rooveterinaryinc.roo-cline' },
];

function classicSource(agent, root) {
  return {
    agent,
    format: 'json',
    root,
    // <root>/<task id>/ui_messages.json
    match: (parts) => parts.length === 2 && parts[1] === 'ui_messages.json',
    scanDirs: (r, fsx) => fsx.subdirs(r),
    create: (parts, startedAt) => new ClineSession(agent, parts[0], startedAt),
  };
}

/** @param {string} globalStorageDir the editor's globalStorage folder (parent of every extension's storage) */
function clineSources(globalStorageDir) {
  const data = clineDataDir();
  return [
    ...FAMILY.map(({ agent, id }) => classicSource(agent, path.join(globalStorageDir, id, 'tasks'))),
    classicSource('cline', path.join(data, 'tasks')),
    {
      agent: 'cline',
      format: 'json',
      root: (process.env.CLINE_SESSION_DATA_DIR && process.env.CLINE_SESSION_DATA_DIR.trim()) || path.join(data, 'sessions'),
      // <root>/<id>/<id>.json (the manifest; messages and compaction files sit next to it)
      match: (parts) => parts.length === 2 && parts[1] === `${parts[0]}.json`,
      scanDirs: (r, fsx) => fsx.subdirs(r),
      create: (parts, startedAt) => new ClineSdkSession(parts[0], startedAt),
    },
  ];
}

module.exports = { ClineSession, ClineSdkSession, clineSources, FAMILY };
