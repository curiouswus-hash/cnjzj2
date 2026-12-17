import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { calculators } from '../src/lib/tools/calculators.ts';

const server = new McpServer({ name: 'pre-sign-review-calculators', version: '1.0.0' });

for (const [name, { schema, description, run }] of Object.entries(calculators)) {
  server.registerTool(name, {
    description, inputSchema: schema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async (args: unknown): Promise<CallToolResult> => {
    try {
      const input = { contractType: 'labor', ...(args as Record<string, unknown>) };
      return { content: [{ type: 'text', text: JSON.stringify(run(input)) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: '计算失败：' + (error instanceof Error ? error.message : '请检查输入') }] };
    }
  });
}

server.connect(new StdioServerTransport()).then(() => {
  console.error('合同计算器 MCP 已启动（stdio），已注册 4 个工具。');
}).catch((error) => {
  console.error('MCP 启动失败', error);
  process.exitCode = 1;
});
