import { describe, it, expect } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../tools.js';
import { SERVER_INSTRUCTIONS } from '../instructions.js';

type Cfg = { _meta?: Record<string, unknown> };

function registered(): Map<string, Cfg> {
  const cfgs = new Map<string, Cfg>();
  registerTools({ registerTool: (name: string, cfg: Cfg) => cfgs.set(name, cfg) } as unknown as McpServer);
  return cfgs;
}

describe('tool search: what loads upfront', () => {
  const ALWAYS = ['ctk_understand', 'ctk_callers', 'mem_recall', 'mem_save'];

  it('marks the daily-use tools anthropic/alwaysLoad so agents never need ToolSearch for them', () => {
    const cfgs = registered();
    for (const name of ALWAYS) expect(cfgs.get(name)?._meta?.['anthropic/alwaysLoad'], name).toBe(true);
  });

  it('leaves every other tool deferred', () => {
    const extra = [...registered()].filter(([n, c]) => !ALWAYS.includes(n) && c._meta?.['anthropic/alwaysLoad']);
    expect(extra.map(([n]) => n)).toEqual([]);
  });
});

describe('server instructions', () => {
  it('say when to reach for ctk instead of grep, within the 4,096-char cut', () => {
    expect(SERVER_INSTRUCTIONS).toContain('ctk_understand');
    expect(SERVER_INSTRUCTIONS).toMatch(/grep/);
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(1000);
  });
});
