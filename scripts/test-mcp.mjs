import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP stdio initialize, tools/list and tools/call', { timeout: 30000 }, async () => {
  const client = new Client({ name: 'calculator-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    // The test suite already requires Node 24. Use its native TS loader so the
    // protocol test also works in environments without a writable tsx cache.
    args: ['mcp-server/index.ts'],
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stderr: 'inherit',
  });
  try {
    await client.connect(transport);
    console.log('initialize', client.getServerVersion());
    const { tools } = await client.listTools();
    console.log('tools/list', tools.map(({ name }) => name));
    const cases = [
      ['calcProbationLimit', { contractType: 'labor', contractTermMonths: 12 }, 'maxMonths', 2],
      ['calcServicePeriodPenalty', { trainingCost: 30000, serviceMonths: 36, servedMonths: 12 }, 'maxPenalty', 20000],
      ['calcLateRentPenalty', { dailyRatePerTenThousand: 3 }, 'annualizedRatePercent', 10.95],
      ['calcOvertimeReference', { monthlyWage: 6000, hours: 10, dayType: 'workday' }, 'amount', 517.24],
    ];
    for (const [name, args, field, expected] of cases) {
      assert.ok(tools.some((tool) => tool.name === name));
      const response = await client.callTool({ name, arguments: args });
      assert.ok(!response.isError);
      const result = JSON.parse(response.content[0].text);
      assert.equal(result[field], expected);
      if (name === 'calcServicePeriodPenalty') assert.equal(result.applicable, true);
      console.log('tools/call', name, field, result[field]);
    }
    const scoped = await client.callTool({ name: 'calcServicePeriodPenalty',
      arguments: { trainingCost: 30000, serviceMonths: 36, servedMonths: 12, contractType: 'tripartite' } });
    const reference = JSON.parse(scoped.content[0].text);
    assert.equal(reference.referenceOnly, true);
    assert.equal(reference.applicable, false);
    assert.equal(reference.maxPenalty, 20000);
    console.log('tools/call calcServicePeriodPenalty tripartite referenceOnly', reference.referenceOnly);
    const invalid = await client.callTool({ name: 'calcLateRentPenalty', arguments: { dailyRatePerTenThousand: 0 } });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /日费率/u);
  } finally {
    await client.close();
  }
});
