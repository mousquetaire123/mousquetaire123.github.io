'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { createStudioService } = require('../service.cjs');
const { control, statusOf } = require('./control.cjs');
const { tools } = require('./tools.cjs');

async function start(directory) {
  // The installed entry point selects the authorized project. Tool arguments cannot change it.
  const service = createStudioService(directory);
  const guard = control(service);
  const server = new McpServer({ name: 'ether-studio', version: '1.0.0' }, {
    instructions: 'ÉTHER Studio 本地工具。通过 Studio 人工审批删除、恢复、素材重命名及正式部署。'
  });
  for (const [name, definition] of Object.entries(tools(service, guard))) {
    const read = definition.permission === 'read';
    server.registerTool(name, {
      description: definition.description, inputSchema: definition.inputSchema,
      outputSchema: z.object({ status: z.enum(['ok', 'pending', 'error']),
        data: z.record(z.string(), z.unknown()).optional(),
        error: z.object({ code: z.number(), message: z.string() }).optional() }),
      annotations: { readOnlyHint: read, destructiveHint: name === 'delete_post' || name === 'publish_site',
        openWorldHint: name === 'publish_site' }
    }, async args => {
      try {
        const value = await guard.run('codex', name, args, () => definition.run(args), !read);
        const result = { status: value?.status === 'pending' ? 'pending' : 'ok', data: value };
        return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        const code = statusOf(error);
        if (code === 500) console.error(name + ': ' + error.message);
        const result = { status: 'error', error: { code, message: code === 500 ? '操作失败，请查看本地 MCP 日志。' : error.message } };
        return { isError: true, structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
    });
  }
  const stopHeartbeat = guard.heartbeat();
  const transport = new StdioServerTransport();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    stopHeartbeat();
    await service.closePreview();
    await server.close();
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close());
  process.stdin.once('end', () => void close());
  try { await server.connect(transport); } catch (error) { await close(); throw error; }
}

if (require.main === module) {
  start().catch(error => { console.error('ÉTHER Studio MCP: ' + error.message); process.exitCode = 1; });
}

module.exports = { start };
