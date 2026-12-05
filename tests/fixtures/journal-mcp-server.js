'use strict';

// Minimal stand-in broker MCP server for the gateway's journal view: answers initialize (instructions), tools/list,
// prompts/get, resources/read and tools/call journal_read from the environment (FAKE_JOURNAL is the reply's text, as
// the real servers send it: a JSON list); every other tool answers with its name.
let buffer = '';
const send = o => process.stdout.write(`${JSON.stringify(o)}\n`);
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    for (const msg of [].concat(JSON.parse(line))) {
      if (msg.id === undefined) continue;
      const name = msg.params && msg.params.name;
      const e = process.env;
      if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'fake', version: '1' }, instructions: e.FAKE_INSTRUCTIONS || '' } });
      else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools: JSON.parse(e.FAKE_TOOLS || '[]') } });
      else if (msg.method === 'prompts/get') send({ jsonrpc: '2.0', id: msg.id, result: { messages: [{ role: 'user', content: { type: 'text', text: e.FAKE_PROMPT || '' } }] } });
      else if (msg.method === 'resources/read') send({ jsonrpc: '2.0', id: msg.id, result: { contents: [{ uri: 'x://guide', mimeType: 'text/markdown', text: e.FAKE_GUIDE || '' }] } });
      else if (name === 'journal_read') send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: e.FAKE_JOURNAL || '[]' }], ...(e.FAKE_STRUCTURED ? { structuredContent: JSON.parse(e.FAKE_STRUCTURED) } : {}) } });
      else send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `forwarded:${msg.method}${name ? `:${name}` : ''}` }] } });
    }
  }
});
process.stdin.on('end', () => setTimeout(() => process.exit(0), 50));
