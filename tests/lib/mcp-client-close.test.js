'use strict';

// The MCP client's close() (scripts/lib/broker/mcp-client.js): it stops the server and settles once the process has
// exited, never later than a bounded grace (config/runner.json gate.closeGraceMs, pinned) after SIGTERM plus the same
// after SIGKILL; a server whose handshake failed is still waited for (or killed). Callers that ignore the promise (the
// live runner) are unaffected: the kill is sent at once and no timer holds the process open.

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const { createMcpClient } = require('../../scripts/lib/broker/mcp-client');

const capture = () => {
  const procs = [];
  return { procs, spawnFn: (...a) => { const p = spawn(...a); procs.push(p); return p; } };
};
const gone = p => p.exitCode !== null || p.signalCode !== null;

test('mcp client close: the grace is a pinned tunable (gate.closeGraceMs, 3 s)', () => {
  const T = require('../../scripts/lib/tunables');
  assert.strictEqual(T.runner().gate.closeGraceMs, 3000);
  assert.strictEqual(T.PINS.runner['gate.closeGraceMs'], 3000);
});

test('mcp client close: a server that ignores SIGTERM is killed after the grace; close() settles, bounded', { timeout: 20000 }, async () => {
  const { procs, spawnFn } = capture();
  // Answers the handshake and every request, ignores SIGTERM.
  const src = "process.on('SIGTERM',()=>{});let b='';process.stdin.on('data',d=>{b+=d;let i;while((i=b.indexOf('\\n'))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.method==='initialize'?{protocolVersion:'x',capabilities:{}}:{tools:[]}})+'\\n');}});setInterval(()=>{},1000);";
  const c = createMcpClient({ command: process.execPath, args: ['-e', src], timeoutMs: 2000, closeGraceMs: 300, spawnFn });
  await c.listTools();
  const t0 = Date.now();
  await c.close();
  assert.ok(Date.now() - t0 < 1500, `settled in ${Date.now() - t0} ms`);
  assert.ok(gone(procs[0]));
  assert.strictEqual(procs[0].signalCode, 'SIGKILL');
});

test('mcp client close: a server whose handshake timed out is still waited for: close() settles only once it has exited', { timeout: 20000 }, async () => {
  const { procs, spawnFn } = capture();
  // Never answers initialize; exits 600 ms after SIGTERM (the review's init.js).
  const c = createMcpClient({ command: process.execPath, args: ['-e', "process.stdin.resume();process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),600))"], timeoutMs: 400, closeGraceMs: 3000, spawnFn });
  await assert.rejects(c.call('get_server_config', {}), /no answer in 0\.4 s/);
  const t0 = Date.now();
  await c.close();
  assert.ok(gone(procs[0]), 'the server has exited when close() settles');
  assert.ok(Date.now() - t0 < 2500, `settled in ${Date.now() - t0} ms`);
});

test('mcp client close: a caller that ignores the promise is unaffected: the server is stopped at once, and nothing holds the process', { timeout: 20000 }, () => {
  // A child node process that closes a client and ignores the promise must exit promptly on its own.
  const script = `const { createMcpClient } = require(${JSON.stringify(require.resolve('../../scripts/lib/broker/mcp-client'))});
const c = createMcpClient({ command: process.execPath, args: ['-e', "process.on('SIGTERM',()=>{});process.stdin.resume();setInterval(()=>{},1000)"], timeoutMs: 300 });
c.call('x', {}).catch(() => { c.close(); });`;
  const t0 = Date.now();
  const r = require('child_process').spawnSync(process.execPath, ['-e', script], { timeout: 15000 });
  assert.strictEqual(r.status, 0, String(r.stderr));
  assert.ok(Date.now() - t0 < 10000, `exited in ${Date.now() - t0} ms`);
});
