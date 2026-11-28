// Minimal Streamable-HTTP MCP client for https://mcp.idealo.com/mcp.
//
// - Reads the OAuth token saved by `npm run login` (.idealo-token.json).
// - Refreshes the access token when it is about to expire or the server says 401.
// - Serialises every call so we stay under the trial rate limit.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const MCP_URL = process.env.IDEALO_MCP_URL || 'https://mcp.idealo.com/mcp';
export const OAUTH_BASE = 'https://mcp.idealo.com';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const TOKEN_FILE = process.env.IDEALO_TOKEN_FILE || path.join(ROOT, '.idealo-token.json');

export class IdealoError extends Error {}

let token = null;
let sessionId = null;
let initialised = false;
let rpcId = 0;
let queue = Promise.resolve();
let callCount = 0;

export function hasToken() {
  return existsSync(TOKEN_FILE);
}

export function callsMade() {
  return callCount;
}

async function loadToken() {
  if (token) return token;
  if (!hasToken()) throw new IdealoError('Not signed in to idealo. Run `npm run login` first.');
  token = JSON.parse(await readFile(TOKEN_FILE, 'utf8'));
  return token;
}

async function refresh() {
  const t = await loadToken();
  if (!t.refresh_token) throw new IdealoError('idealo session expired. Run `npm run login` again.');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: t.refresh_token,
    client_id: t.client_id,
  });
  const res = await fetch(`${OAUTH_BASE}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new IdealoError(`idealo token refresh failed (${res.status}). Run \`npm run login\` again.`);
  const fresh = await res.json();
  token = {
    ...t,
    ...fresh,
    refresh_token: fresh.refresh_token || t.refresh_token,
    expires_at: Date.now() + (fresh.expires_in || 3600) * 1000,
  };
  await writeFile(TOKEN_FILE, JSON.stringify(token, null, 2), { mode: 0o600 });
  return token;
}

async function accessToken() {
  const t = await loadToken();
  if (!t.expires_at || t.expires_at - Date.now() < 60_000) return (await refresh()).access_token;
  return t.access_token;
}

// A Streamable-HTTP response is either plain JSON or an SSE stream of JSON-RPC messages.
export function parseRpcBody(text, contentType, id) {
  if (!contentType.includes('text/event-stream')) return text ? JSON.parse(text) : null;
  let found = null;
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    const msg = JSON.parse(data);
    if (id == null || msg.id === id) found = msg;
  }
  return found;
}

async function post(message, { retry = true } = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${await accessToken()}`,
    'mcp-protocol-version': '2025-06-18',
  };
  if (sessionId) headers['mcp-session-id'] = sessionId;
  const res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(message) });
  if (res.status === 401 && retry) {
    await refresh();
    return post(message, { retry: false });
  }
  if (res.status === 404 && sessionId && retry) {
    // Session expired on the server: start a new one.
    sessionId = null;
    initialised = false;
    await initialise();
    return post(message, { retry: false });
  }
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  const text = await res.text();
  if (res.status === 429) throw new IdealoError('idealo rate limit reached (trial tier: 500 calls/day). Try again later.');
  if (!res.ok && res.status !== 202) throw new IdealoError(`idealo MCP returned ${res.status}: ${text.slice(0, 200)}`);
  if (message.id == null) return null;
  const msg = parseRpcBody(text, res.headers.get('content-type') || '', message.id);
  if (msg?.error) throw new IdealoError(`idealo MCP error: ${msg.error.message || JSON.stringify(msg.error)}`);
  return msg?.result;
}

async function initialise() {
  if (initialised) return;
  await post({
    jsonrpc: '2.0',
    id: ++rpcId,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'snag', version: '2.0.0' },
    },
  });
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  initialised = true;
}

function serialised(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export function listTools() {
  return serialised(async () => {
    await initialise();
    return (await post({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/list', params: {} }))?.tools || [];
  });
}

/** Call an idealo tool and return its structured result (or the JSON inside its text content). */
export function callTool(name, args) {
  return serialised(async () => {
    await initialise();
    callCount += 1;
    const result = await post({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } });
    if (result?.isError) {
      const msg = (result.content || []).map((c) => c.text).join(' ');
      throw new IdealoError(`idealo ${name} failed: ${msg.slice(0, 200)}`);
    }
    return unwrapToolResult(result);
  });
}

export function unwrapToolResult(result) {
  if (!result) return null;
  if (result.structuredContent) return result.structuredContent;
  const text = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}
