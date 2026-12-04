'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Session, Tracker } = require('../src/tracker');

const T0 = Date.parse('2026-12-04T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const cfg = { delayMs: 8000, ignoreTools: new Set(['Agent', 'Read']), skipModes: new Set(['bypassPermissions', 'auto']) };

const assistant = (at, content, stop, id = 'msg_1') => ({
  type: 'assistant', timestamp: iso(at), sessionId: 's1', entrypoint: 'claude-vscode',
  message: { id, stop_reason: stop, content },
});
const toolUse = (id, name) => ({ type: 'tool_use', id, name, input: {} });
const toolResult = (at, id) => ({ type: 'user', timestamp: iso(at), message: { content: [{ type: 'tool_result', tool_use_id: id }] } });

test('end_turn rings done once even when the message is written as two lines', () => {
  const s = new Session('p', T0);
  const line = assistant(T0, [{ type: 'text', text: 'hi' }], 'end_turn');
  assert.deepStrictEqual(s.ingest(line, T0 + 100), { kind: 'done', id: 'msg_1' });
  assert.strictEqual(s.ingest(line, T0 + 200), null);
});

test('old end_turn from history replay does not ring', () => {
  const s = new Session('p', T0);
  assert.strictEqual(s.ingest(assistant(T0 - 3600e3, [], 'end_turn'), T0), null);
});

test('sidechain (subagent) lines are ignored', () => {
  const s = new Session('p', T0);
  assert.strictEqual(s.ingest({ ...assistant(T0, [], 'end_turn'), isSidechain: true }, T0), null);
});

test('tool call stuck past the delay rings waiting once', () => {
  const s = new Session('p', T0);
  s.ingest({ type: 'user', permissionMode: 'default', timestamp: iso(T0), message: { content: 'do it' } }, T0);
  s.ingest(assistant(T0 + 10, [toolUse('t1', 'Bash')], 'tool_use'), T0 + 10);
  assert.strictEqual(s.checkWaiting(T0 + 5000, cfg), null);
  assert.deepStrictEqual(s.checkWaiting(T0 + 9000, cfg), { kind: 'waiting', id: 't1', tool: 'Bash' });
  assert.strictEqual(s.checkWaiting(T0 + 20000, cfg), null);
});

test('tool result in time means no waiting', () => {
  const s = new Session('p', T0);
  s.ingest(assistant(T0, [toolUse('t1', 'Bash')], 'tool_use'), T0);
  s.ingest(toolResult(T0 + 2000, 't1'), T0 + 2000);
  assert.strictEqual(s.checkWaiting(T0 + 60000, cfg), null);
});

test('ignored tools and no-prompt modes do not ring, but questions always do', () => {
  const s = new Session('p', T0);
  s.ingest(assistant(T0, [toolUse('t1', 'Agent')], 'tool_use'), T0);
  assert.strictEqual(s.checkWaiting(T0 + 60000, cfg), null);

  const a = new Session('p', T0);
  a.ingest({ type: 'user', permissionMode: 'auto', timestamp: iso(T0), message: { content: 'go' } }, T0);
  a.ingest(assistant(T0, [toolUse('t2', 'Bash')], 'tool_use', 'm2'), T0);
  assert.strictEqual(a.checkWaiting(T0 + 60000, cfg), null);
  a.ingest(assistant(T0 + 1, [toolUse('t3', 'AskUserQuestion')], 'tool_use', 'm3'), T0 + 1);
  assert.deepStrictEqual(a.checkWaiting(T0 + 2, cfg), { kind: 'waiting', id: 't3', tool: 'AskUserQuestion' });
});

test('pending tool calls from before start-up never ring', () => {
  const s = new Session('p', T0);
  s.ingest(assistant(T0 - 1000, [toolUse('t1', 'Bash')], 'tool_use'), T0);
  assert.strictEqual(s.checkWaiting(T0 + 60000, cfg), null);
});

test('Tracker reads appended lines from top-level transcripts only', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'addd-'));
  const proj = path.join(root, 'c--work-proj');
  fs.mkdirSync(path.join(proj, 'sess', 'subagents'), { recursive: true });
  const events = [];
  let now = Date.now();
  const tr = new Tracker({ root, onEvent: (e) => events.push(e), getConfig: () => ({ ...cfg, waiting: true }), now: () => now });
  const file = path.join(proj, 'sess.jsonl');
  const sub = path.join(proj, 'sess', 'subagents', 'agent-1.jsonl');
  const line = (o) => JSON.stringify(o) + '\n';

  fs.writeFileSync(file, line(assistant(now, [toolUse('t1', 'Bash')], 'tool_use', 'm1')));
  fs.writeFileSync(sub, line(assistant(now, [], 'end_turn', 'sub')));
  tr.touch(file);
  tr.touch(sub);
  now += 9000;
  tr.tick();
  // half-written line must wait for its newline
  fs.appendFileSync(file, line(toolResult(now, 't1')) + JSON.stringify(assistant(now, [], 'end_turn', 'm2')).slice(0, 20));
  tr.touch(file);
  fs.appendFileSync(file, JSON.stringify(assistant(now, [], 'end_turn', 'm2')).slice(20) + '\n');
  tr.touch(file);
  tr.dispose();
  fs.rmSync(root, { recursive: true, force: true });

  assert.deepStrictEqual(events.map((e) => e.kind), ['waiting', 'done']);
});
