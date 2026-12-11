'use strict';
// OpenAI Codex (VS Code extension, desktop app, CLI):
//   $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl, one {timestamp,type,payload} per line.
// done    = event_msg/task_complete (one per turn, keyed by turn_id).
// waiting = Codex does not write approval prompts to the rollout, so we infer them: a tool call that
//           asked for escalated permissions (or any call under approval_policy "untrusted") with no
//           output yet. Approvals handled by the auto-review guardian never ring.
const os = require('os');
const path = require('path');
const { lineTime, DONE_FRESH_MS } = require('./common');

const ESCALATED = /require_escalated|with_escalated_permissions\*"?\s*:\s*true/;
const ASKS_USER = /request_user_input/;
const CALL_TYPES = new Set(['function_call', 'custom_tool_call', 'local_shell_call']);

class CodexSession {
  constructor(startedAt) {
    this.agent = 'codex';
    this.startedAt = startedAt;
    this.sessionId = null;
    this.cwd = null;
    this.projectDir = null;
    this.source = null;
    this.child = false; // subagent / guardian-review thread: never rings
    this.policy = null;
    this.reviewer = null;
    this.pending = new Map(); // call_id -> { name, at, escalated, instant }
    this.lastDoneId = null;
    this.waitingFired = false;
  }

  get headless() {
    return this.source === 'exec' || this.source === 'mcp';
  }

  ingest(obj, now) {
    const p = obj && obj.payload;
    if (!p || typeof p !== 'object') return null;
    const at = lineTime(obj, now);

    if (obj.type === 'session_meta') {
      this.sessionId = p.id || p.session_id || this.sessionId;
      if (p.cwd) this.cwd = p.cwd;
      if (typeof p.source === 'string') this.source = p.source;
      if (p.parent_thread_id || (p.source && typeof p.source === 'object') || (p.thread_source && p.thread_source !== 'user')) this.child = true;
      return null;
    }
    if (obj.type === 'turn_context') {
      if (p.approval_policy) this.policy = p.approval_policy;
      this.reviewer = p.approvals_reviewer || null;
      if (p.cwd) this.cwd = p.cwd;
      return null;
    }
    if (obj.type === 'response_item') {
      if (CALL_TYPES.has(p.type)) {
        this.waitingFired = false;
        const id = p.call_id || p.id;
        if (id && at >= this.startedAt) {
          const args = typeof p.input === 'string' ? p.input : typeof p.arguments === 'string' ? p.arguments : JSON.stringify(p.action || p.arguments || '');
          this.pending.set(id, { name: p.name || p.type, at, escalated: ESCALATED.test(args), instant: ASKS_USER.test(args) || p.name === 'request_user_input' });
        }
      } else if (/_output$/.test(p.type || '') && p.call_id) {
        this.pending.delete(p.call_id);
      }
      return null;
    }
    if (obj.type !== 'event_msg') return null;

    // Older Codex builds did log approval requests as events.
    if (/approval_request$/.test(p.type || '') || p.type === 'request_user_input') {
      this.waitingFired = false;
      if (at >= this.startedAt) this.pending.set(p.call_id || p.id || `${p.type}@${at}`, { name: p.type, at, escalated: true, instant: true });
      return null;
    }
    if (p.type === 'task_complete' || p.type === 'turn_complete') {
      this.pending.clear();
      this.waitingFired = false;
      const id = p.turn_id || obj.timestamp;
      if (this.child || !id || id === this.lastDoneId) return null;
      this.lastDoneId = id;
      return now - at <= DONE_FRESH_MS ? { kind: 'done', id } : null;
    }
    if (p.type === 'turn_aborted' || p.type === 'task_started' || p.type === 'user_message' ||
        (p.type === 'item_completed' && p.item && p.item.type === 'UserMessage')) {
      this.pending.clear();
      this.waitingFired = false;
    }
    return null;
  }

  checkWaiting(now, { delayMs }) {
    if (this.child || this.waitingFired || this.pending.size === 0) return null;
    const humanApproves = this.policy !== 'never' && this.reviewer !== 'auto_review';
    for (const [id, c] of this.pending) {
      const ask = c.instant || (humanApproves && (c.escalated || this.policy === 'untrusted'));
      if (!ask) continue;
      if (c.instant || now - c.at >= delayMs) {
        this.waitingFired = true;
        return { kind: 'waiting', id, tool: c.name };
      }
    }
    return null;
  }
}

function pad(n) {
  return String(n).padStart(2, '0');
}

const codex = {
  agent: 'codex',
  format: 'jsonl',
  root: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions'),
  // <root>/YYYY/MM/DD/rollout-*.jsonl
  match: (parts) => parts.length === 4 && parts[3].startsWith('rollout-') && parts[3].endsWith('.jsonl'),
  // Only today's and yesterday's folders (local date), so the scan stays cheap.
  scanDirs: (root) => [0, 1].map((d) => {
    const t = new Date(Date.now() - d * 86400000);
    return path.join(root, String(t.getFullYear()), pad(t.getMonth() + 1), pad(t.getDate()));
  }),
  create: (_parts, startedAt) => new CodexSession(startedAt),
};

module.exports = { CodexSession, codex };
