// The one entry point, bundled to dist/coco.mjs:
//   coco mcp                       the MCP server for one Claude Code session (.mcp.json starts it)
//   coco hook pre|post|prompt      one hook call (hooks/hooks.json runs it)
//   coco version

import { runHook } from './hooks/hook.js';
import { VERSION } from './version.js';

const [command, event] = process.argv.slice(2);

if (command === 'mcp') {
  // Loaded only here, so hooks (which run on every edit) don't load the MCP SDK.
  const { runMcpServer } = await import('./mcp-tools/server.js');
  runMcpServer();
} else if (command === 'hook') {
  runHook(event);
} else if (command === 'version') {
  console.log(VERSION);
} else {
  console.error('usage: coco mcp | coco hook pre|post|prompt | coco version');
  process.exitCode = 1;
}
