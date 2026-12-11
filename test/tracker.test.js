'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Tracker } = require('../src/tracker');
const { ClaudeSession: Session, claude } = require('../src/agents/claude');
const { CodexSession, codex } = require('../src/agents/codex');
const { ClineSession, ClineSdkSession, clineSources } = require('../src/agents/cline');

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
  const tr = new Tracker({ sources: [{ ...claude, root }], onEvent: (e) => events.push(e), getConfig: () => ({ ...cfg, waiting: true }), now: () => now });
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

// ---------- Codex ----------
const cx = (at, type, payload) => ({ timestamp: iso(at), type, payload });
const meta = (extra = {}) => cx(T0, 'session_meta', { id: 'th1', cwd: 'C:\\work', source: 'vscode', ...extra });
const turnCtx = (policy, reviewer = 'user') => cx(T0, 'turn_context', { turn_id: 'u1', approval_policy: policy, approvals_reviewer: reviewer });
const call = (at, id, input) => cx(at, 'response_item', { type: 'custom_tool_call', name: 'exec', call_id: id, input });
const out = (at, id) => cx(at, 'response_item', { type: 'custom_tool_call_output', call_id: id, output: 'ok' });
const complete = (at, turn) => cx(at, 'event_msg', { type: 'task_complete', turn_id: turn, last_agent_message: 'done' });

test('codex: task_complete rings done once per turn, history does not', () => {
  const s = new CodexSession(T0);
  s.ingest(meta(), T0);
  assert.strictEqual(s.ingest(complete(T0 - 3600e3, 'old'), T0), null);
  assert.deepStrictEqual(s.ingest(complete(T0, 't1'), T0 + 50), { kind: 'done', id: 't1' });
  assert.strictEqual(s.ingest(complete(T0, 't1'), T0 + 60), null);
});

test('codex: subagent / guardian threads never ring', () => {
  const s = new CodexSession(T0);
  s.ingest(meta({ parent_thread_id: 'th0', source: { subagent: { other: 'guardian' } } }), T0);
  assert.strictEqual(s.ingest(complete(T0, 't1'), T0), null);
});

test('codex: escalated command waiting for a human rings after the delay', () => {
  const s = new CodexSession(T0);
  s.ingest(meta(), T0);
  s.ingest(turnCtx('on-request'), T0);
  s.ingest(call(T0, 'c1', 'await tools.exec_command({cmd:"rm x", sandbox_permissions:"require_escalated"})'), T0);
  s.ingest(call(T0, 'c2', 'await tools.exec_command({cmd:"npm test"})'), T0);
  assert.strictEqual(s.checkWaiting(T0 + 3000, cfg), null);
  assert.deepStrictEqual(s.checkWaiting(T0 + 9000, cfg), { kind: 'waiting', id: 'c1', tool: 'exec' });
  assert.strictEqual(s.checkWaiting(T0 + 20000, cfg), null);
});

test('codex: plain sandboxed commands, auto-review and never-policy do not ring', () => {
  const plain = new CodexSession(T0);
  plain.ingest(turnCtx('on-request'), T0);
  plain.ingest(call(T0, 'c1', 'await tools.exec_command({cmd:"npm run build"})'), T0);
  assert.strictEqual(plain.checkWaiting(T0 + 60000, cfg), null);

  for (const [policy, reviewer] of [['on-request', 'auto_review'], ['never', 'user']]) {
    const s = new CodexSession(T0);
    s.ingest(turnCtx(policy, reviewer), T0);
    s.ingest(call(T0, 'c1', 'sandbox_permissions:"require_escalated"'), T0);
    assert.strictEqual(s.checkWaiting(T0 + 60000, cfg), null, policy + '/' + reviewer);
  }
});

test('codex: answered approval and asking the user', () => {
  const s = new CodexSession(T0);
  s.ingest(turnCtx('on-request'), T0);
  s.ingest(call(T0, 'c1', 'sandbox_permissions:"require_escalated"'), T0);
  s.ingest(out(T0 + 2000, 'c1'), T0 + 2000);
  assert.strictEqual(s.checkWaiting(T0 + 60000, cfg), null);
  s.ingest(call(T0 + 1, 'q1', 'await tools.request_user_input({questions:[]})'), T0 + 1);
  assert.deepStrictEqual(s.checkWaiting(T0 + 2, cfg), { kind: 'waiting', id: 'q1', tool: 'exec' });
});

test('codex source matches only dated rollout files', () => {
  assert.ok(codex.match(['2026', '12', '04', 'rollout-2026-12-04T16-11-47-abc.jsonl']));
  assert.ok(!codex.match(['session_index.jsonl']));
  assert.ok(!codex.match(['2026', '12', '04', 'other.jsonl']));
});

// ---------- Cline family ----------
const ask = (ts, kind, extra = {}) => ({ ts, type: 'ask', ask: kind, text: '', ...extra });
const say = (ts, kind) => ({ ts, type: 'say', say: kind, text: '' });

test('cline: completion_result rings done once, old tasks do not', () => {
  const s = new ClineSession('cline', 'task1', T0);
  assert.deepStrictEqual(s.ingestSnapshot([say(T0 - 9e6, 'task'), ask(T0 - 9e6, 'completion_result')], T0), []);
  const msgs = [say(T0, 'task'), say(T0 + 10, 'text'), ask(T0 + 20, 'completion_result')];
  assert.deepStrictEqual(s.ingestSnapshot(msgs, T0 + 100), [{ kind: 'done', id: String(T0 + 20) }]);
  assert.deepStrictEqual(s.ingestSnapshot(msgs, T0 + 200), []);
});

test('cline: approval ask rings waiting after a short debounce; answering cancels it', () => {
  const s = new ClineSession('cline', 'task1', T0);
  s.ingestSnapshot([say(T0, 'task'), ask(T0 + 10, 'command')], T0 + 10);
  assert.strictEqual(s.checkWaiting(T0 + 500), null);
  assert.deepStrictEqual(s.checkWaiting(T0 + 2000), { kind: 'waiting', id: String(T0 + 10), tool: 'command' });
  assert.strictEqual(s.checkWaiting(T0 + 5000), null);

  const quick = new ClineSession('cline', 'task2', T0);
  quick.ingestSnapshot([ask(T0 + 10, 'tool')], T0 + 10);
  quick.ingestSnapshot([ask(T0 + 10, 'tool'), say(T0 + 400, 'api_req_started')], T0 + 400);
  assert.strictEqual(quick.checkWaiting(T0 + 5000), null);
});

test('cline: partial, resume and command_output asks stay quiet', () => {
  const s = new ClineSession('roo', 't', T0);
  for (const m of [ask(T0 + 1, 'followup', { partial: true }), ask(T0 + 2, 'resume_task'), ask(T0 + 3, 'command_output')]) {
    assert.deepStrictEqual(s.ingestSnapshot([m], T0 + 5), []);
    assert.strictEqual(s.checkWaiting(T0 + 60000), null);
  }
});

test('Tracker re-reads rewritten Cline ui_messages.json', () => {
  const gs = fs.mkdtempSync(path.join(os.tmpdir(), 'addd-gs-'));
  const [src] = clineSources(gs);
  const dir = path.join(src.root, 'task-1');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'ui_messages.json');
  const events = [];
  let now = Date.now();
  const tr = new Tracker({ sources: [src], onEvent: (e, s) => events.push(s.agent + ':' + e.kind), getConfig: () => ({ ...cfg, waiting: true }), now: () => now });
  fs.writeFileSync(file, JSON.stringify([say(now, 'task'), ask(now, 'followup')]));
  tr.touch(file);
  now += 2000;
  tr.tick();
  fs.writeFileSync(file, '[{"ts": 1, "ty'); // caught mid-write
  tr.touch(file);
  fs.writeFileSync(file, JSON.stringify([say(now - 2000, 'task'), ask(now - 2000, 'followup'), say(now, 'user_feedback'), ask(now + 5, 'completion_result')]));
  tr.touch(file);
  tr.dispose();
  fs.rmSync(gs, { recursive: true, force: true });
  assert.deepStrictEqual(events, ['cline:waiting', 'cline:done']);
});

test('cline sdk: running -> idle rings done once with a window-independent id', () => {
  const a = new ClineSdkSession('s1', T0);
  const b = new ClineSdkSession('s1', T0);
  const running = { session_id: 's1', status: 'running', workspace_root: 'C:\work' };
  const idle = { ...running, status: 'idle' };
  assert.deepStrictEqual(a.ingestSnapshot(idle), []); // first sight: nothing to compare with
  assert.deepStrictEqual(a.ingestSnapshot(running), []);
  const [ev] = a.ingestSnapshot(idle);
  assert.strictEqual(ev.kind, 'done');
  assert.deepStrictEqual(a.ingestSnapshot(idle), []);
  b.ingestSnapshot(running);
  assert.strictEqual(b.ingestSnapshot(idle)[0].id, ev.id);
  assert.strictEqual(a.cwd, 'C:\work');
  a.ingestSnapshot(running);
  assert.deepStrictEqual(a.ingestSnapshot({ ...running, status: 'cancelled' }), []);
  assert.strictEqual(a.checkWaiting(T0 + 60000), null);
});

test('cline sdk source matches only the session manifest', () => {
  const sdk = clineSources(os.tmpdir()).at(-1);
  assert.ok(sdk.match(['abc', 'abc.json']));
  assert.ok(!sdk.match(['abc', 'abc.messages.json']));
  assert.ok(!sdk.match(['sessions.index.json']));
});
