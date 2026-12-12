import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createSubTrackMcp } from './mcpTools';

export interface McpEnv {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  MCP_PUBLIC_URL?: string;
  MCP_ENABLE_WRITES?: string;
  MCP_ALLOWED_ORIGINS?: string;
  // Optional comma-separated OAuth client IDs. Empty means any consented project client.
  MCP_ALLOWED_CLIENT_IDS?: string;
}

const metadataPaths = new Set(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']);
export const isMcpPath = (path: string) => path === '/mcp' || metadataPaths.has(path);
const split = (value?: string) => value?.split(',').map(item => item.trim()).filter(Boolean) ?? [];

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store', ...headers },
});

// Reject malformed/non-OAuth claims early, then require Supabase's /auth/v1/user
// to validate the signature/session. Decoding alone never authenticates a request.
async function authenticate(request: Request, env: Required<Pick<McpEnv, 'SUPABASE_URL' | 'SUPABASE_PUBLISHABLE_KEY'>>, fetcher: typeof fetch) {
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || token.length > 16_384) return null;
  let claims: Record<string, unknown>;
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(part));
  } catch { return null; }
  const issuer = `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1`;
  if (claims.iss !== issuer || claims.role !== 'authenticated' || claims.aud !== 'authenticated'
    || typeof claims.client_id !== 'string' || !claims.client_id
    || typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) return null;
  const response = await fetcher(`${issuer}/user`, {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Auth service unavailable');
  const user = await response.json() as { id?: string; is_anonymous?: boolean };
  if (!user.id || user.id !== claims.sub || user.is_anonymous) return null;
  return { token, userId: user.id, clientId: claims.client_id };
}

export async function handleMcp(request: Request, env: McpEnv, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.MCP_PUBLIC_URL) {
    return json({ error: 'MCP is not configured. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and MCP_PUBLIC_URL.' }, 503);
  }
  const resource = new URL(env.MCP_PUBLIC_URL);
  const requestUrl = new URL(request.url);
  if (requestUrl.host !== resource.host) return json({ error: 'Invalid MCP host.' }, 403);
  const origin = request.headers.get('Origin');
  const allowedOrigins = [resource.origin, ...split(env.MCP_ALLOWED_ORIGINS)];
  if (origin && !allowedOrigins.includes(origin)) return json({ error: 'Origin is not allowed.' }, 403);
  const cors: Record<string, string> = origin ? {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, MCP-Protocol-Version',
  } : {};
  const respond = (response: Response) => {
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (metadataPaths.has(requestUrl.pathname)) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405, { ...cors, Allow: 'GET, OPTIONS' });
    return json({
      resource: resource.href,
      resource_name: 'SubTrack',
      authorization_servers: [`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1`],
      bearer_methods_supported: ['header'],
    }, 200, { ...cors, 'Access-Control-Allow-Origin': '*' });
  }
  const metadata = `${resource.origin}/.well-known/oauth-protected-resource/mcp`;
  const challenge = `Bearer resource_metadata="${metadata}"`;
  let identity: Awaited<ReturnType<typeof authenticate>>;
  try {
    identity = await authenticate(request, { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY }, fetcher);
  } catch {
    return json({ error: 'Sign-in service is unavailable. Try again shortly.' }, 503, cors);
  }
  if (!identity) return json({ error: 'Sign in with SubTrack OAuth to connect.' }, 401, { ...cors, 'WWW-Authenticate': challenge });
  const allowedClients = split(env.MCP_ALLOWED_CLIENT_IDS);
  if (allowedClients.length && !allowedClients.includes(identity.clientId)) return json({ error: 'This OAuth client is not allowed.' }, 403, cors);
  if (request.method !== 'POST') return json({ error: 'This stateless MCP server accepts POST requests.' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Expected application/json.' }, 415, cors);
  // Read with a bound even when the client omits Content-Length.
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 32_768) {
        await reader.cancel();
        return json({ error: 'MCP request is too large.' }, 413, cors);
      }
      chunks.push(next.value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let parsedBody: unknown;
  try { parsedBody = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, cors); }

  // One server per request prevents identities/state leaking between concurrent users.
  const server = createSubTrackMcp({
    supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY,
    token: identity.token, userId: identity.userId, fetcher,
  }, env.MCP_ENABLE_WRITES === 'true');
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return respond(await transport.handleRequest(request, { parsedBody }));
  } catch {
    return json({ error: 'MCP request failed.' }, 500, cors);
  } finally {
    await server.close();
  }
}
