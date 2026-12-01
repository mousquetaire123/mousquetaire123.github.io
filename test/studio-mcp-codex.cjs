'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

async function connectCodex({ codex, directory, serverArgs }) {
  const root = directory.replace(/\\/g, '/');
  const child = spawn(codex, ['-c', 'mcp_servers.ether_studio.command="node"',
    '-c', 'mcp_servers.ether_studio.args=' + JSON.stringify(serverArgs),
    '-c', 'mcp_servers.ether_studio.cwd=' + JSON.stringify(root),
    '-c', 'mcp_servers.ether_studio.tool_timeout_sec=120', 'app-server'], {
    cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  const closed = once(child, 'close').catch(() => {});
  let stderr = '';
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-2500); });
  const calls = new Map();
  let serial = 0;
  child.once('error', error => {
    for (const call of calls.values()) call.reject(error);
  });
  child.once('exit', code => {
    for (const call of calls.values()) call.reject(new Error('Codex app-server exited (' + code + '). ' + stderr));
  });
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    const call = calls.get(message.id);
    if (!call) return;
    calls.delete(message.id);
    if (message.error) call.reject(new Error(JSON.stringify(message.error)));
    else call.resolve(message.result);
  });
  function request(method, params) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(method + ' timed out. ' + stderr)), 45000);
      calls.set(id, { resolve: data => { clearTimeout(timeout); resolve(data); },
        reject: error => { clearTimeout(timeout); reject(error); } });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  async function close() {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await closed;
    clearTimeout(timer);
  }
  try {
    await request('initialize', { clientInfo: { name: 'ether-studio-qa', version: '1.0.0' } });
    child.stdin.write('{"method":"initialized"}\n');
    const result = await request('mcpServerStatus/list', { serverName: 'ether_studio', detail: 'toolsAndAuthOnly' });
    const server = result.data.find(item => item.name === 'ether_studio');
    assert(server?.serverCapabilities?.tools, 'Codex did not initialize the STDIO MCP.');
    const { thread } = await request('thread/start', { cwd: root, ephemeral: true });
    return { close, listTools: () => ({ tools: Object.values(server.tools) }),
      callTool: ({ name: tool, arguments: args }) =>
        request('mcpServer/tool/call', { threadId: thread.id, server: 'ether_studio', tool, arguments: args }) };
  } catch (error) {
    await close();
    throw error;
  }
}

async function main() {
  const directory = path.resolve(__dirname, '..');
  const client = await connectCodex({ codex: process.argv[2] || 'codex', directory,
    serverArgs: [path.join(directory, 'tools/studio/mcp/server.cjs')] });
  try {
    const { tools } = client.listTools();
    assert.equal(tools.length, 28);
    const list = await client.callTool({ name: 'list_posts', arguments: {} });
    assert.equal(list.structuredContent.status, 'ok');
    assert(list.structuredContent.data.items.length > 0);
    console.log('Codex app-server initialized all ' + tools.length + ' tools and read ' + list.structuredContent.data.total + ' Studio documents.');
    if (process.argv.includes('--preview')) {
      const preview = await client.callTool({ name: 'preview_site', arguments: {} });
      assert.equal(preview.structuredContent?.status, 'ok', JSON.stringify(preview.content));
      const page = await fetch(preview.structuredContent.data.url);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /ÉTHER/);
      console.log('Codex opened a real local Hexo preview (HTTP 200).');
    }
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { connectCodex };
