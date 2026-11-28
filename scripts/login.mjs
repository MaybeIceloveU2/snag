// Sign in to the idealo MCP once. Opens nothing by itself: it prints a URL,
// you sign in in your browser, and idealo redirects back to this script.
// The token is saved to .idealo-token.json (git-ignored).

import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { MCP_URL, OAUTH_BASE, TOKEN_FILE } from '../src/idealo.mjs';

// idealo only accepts a fixed list of local callback addresses for public
// clients; this one (the MCP Inspector's) is on it.
const PORT = 6274;
const CALLBACK_PATH = '/oauth/callback';
const REDIRECT = `http://localhost:${PORT}${CALLBACK_PATH}`;
const SCOPE = 'openid https://mcp.idealo.com/mcp/api.full-access';

const b64url = (buf) => buf.toString('base64url');

const reg = await fetch(`${OAUTH_BASE}/oauth2/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Snag price quiz',
    redirect_uris: [REDIRECT],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: SCOPE,
  }),
});
if (!reg.ok) {
  console.error(`Could not register with idealo (${reg.status}): ${await reg.text()}`);
  process.exit(1);
}
const { client_id: clientId } = await reg.json();

const verifier = b64url(randomBytes(32));
const challenge = b64url(createHash('sha256').update(verifier).digest());
const state = b64url(randomBytes(16));
const authUrl = new URL(`${OAUTH_BASE}/oauth2/authorize`);
authUrl.search = new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: REDIRECT,
  scope: SCOPE,
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource: MCP_URL,
}).toString();

console.log('\nOpen this link in your browser and sign in to idealo:\n');
console.log(authUrl.toString());
console.log(`\nWaiting for idealo to send you back to ${REDIRECT} …`);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT);
  if (url.pathname !== CALLBACK_PATH) return res.writeHead(404).end();
  const done = (status, msg) => {
    const safe = String(msg).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<p style="font:18px system-ui;padding:2rem">${safe}</p>`);
  };
  if (url.searchParams.get('state') !== state) return done(400, 'Sign-in link mismatch. Run npm run login again.');
  const code = url.searchParams.get('code');
  if (!code) return done(400, `idealo did not sign you in: ${url.searchParams.get('error') || 'no code'}.`);
  const tok = await fetch(`${OAUTH_BASE}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: MCP_URL,
    }),
  });
  if (!tok.ok) {
    done(500, 'idealo refused the sign-in code. Run npm run login again.');
    console.error(`Token exchange failed (${tok.status}): ${await tok.text()}`);
    process.exit(1);
  }
  const t = await tok.json();
  await writeFile(
    TOKEN_FILE,
    JSON.stringify({ ...t, client_id: clientId, expires_at: Date.now() + (t.expires_in || 3600) * 1000 }, null, 2),
    { mode: 0o600 },
  );
  done(200, 'Signed in to idealo. You can close this tab and go back to the terminal.');
  console.log(`\nSigned in. Token saved to ${TOKEN_FILE}`);
  server.close();
});
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is busy (is the MCP Inspector running?). Close it and try again.` : err.message);
  process.exit(1);
});
server.listen(PORT, 'localhost');
