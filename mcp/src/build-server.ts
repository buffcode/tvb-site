import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from './context.ts';
import { registerTools } from './tools/index.ts';

z.config(z.locales.de());

/** The MCP server with all tools on `ctx`; no I/O and nothing Node-only, so stdio (Node) and a Worker can both build it. */
export function buildServer(ctx: ToolContext, instructions: string): McpServer {
  const server = new McpServer({ name: 'tvb-website', version: '0.1.0' }, { instructions });
  registerTools(server, ctx);
  return server;
}
