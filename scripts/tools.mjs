// Print the idealo MCP tools and their argument schemas.
// Use it to check src/lookup.mjs TOOL_ARGS matches what idealo expects.

import { listTools } from '../src/idealo.mjs';

try {
  for (const t of await listTools()) {
    console.log(`\n${t.name}\n  ${(t.description || '').split('\n')[0]}`);
    console.log(`  args: ${JSON.stringify(t.inputSchema?.properties || {}, null, 0)}`);
    if (t.inputSchema?.required) console.log(`  required: ${t.inputSchema.required.join(', ')}`);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
