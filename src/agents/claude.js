'use strict';
// Claude Code: ~/.claude/projects/<encoded-cwd>/<session>.jsonl (subagents live deeper and are ignored).
const os = require('os');
const path = require('path');
const { lineTime, DONE_FRESH_MS } = require('./common');

const INSTANT_WAIT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const DEFAULT_SKIP_MODES = new Set(['bypassPermissions', 'dontAsk', 'auto']);

/** Per-transcript state machine for one Claude Code session. */
class ClaudeSession {
  constructor(projectDir, startedAt) {
    this.agent = 'claude';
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

  get headless() {
    return /^sdk/i.test(this.entrypoint || '');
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


const claude = {
  agent: 'claude',
  format: 'jsonl',
  root: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'),
  // <root>/<project>/<session>.jsonl
  match: (parts) => parts.length === 2 && parts[1].endsWith('.jsonl'),
  scanDirs: (root, fsx) => fsx.subdirs(root),
  create: (parts, startedAt) => new ClaudeSession(parts[0], startedAt),
};

module.exports = { ClaudeSession, claude };
