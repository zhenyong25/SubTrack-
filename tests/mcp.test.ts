import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { handleMcp, type McpEnv } from '../server/mcp';
import { occurrences, validDate } from '../server/mcpFinance';
import worker from '../server/index';

const env: McpEnv = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'publishable', MCP_PUBLIC_URL: 'https://subtrack.example/mcp', MCP_ENABLE_WRITES: 'true' };
const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
const clientId = '33333333-3333-4333-8333-333333333333';
const token = (userId: string, extra = {}) => `e30.${Buffer.from(JSON.stringify({ sub: userId, iss: `${env.SUPABASE_URL}/auth/v1`, aud: 'authenticated', role: 'authenticated', client_id: clientId, exp: Date.now() / 1000 + 3600, ...extra })).toString('base64url')}.signature`;
const row = (fields: Record<string, unknown>) => ({ id: crypto.randomUUID(), user_id: alice, name: 'Lunch', category: 'Food', currency: 'MYR', amount: 25, notes: null, expense_date: '2026-12-11', ...fields });

function fixture() {
  const tokens = new Map([[token(alice), alice], [token(bob), bob]]);
  const data: Record<string, ReturnType<typeof row>[]> = {
    expenses: [row({}), row({ name: 'Private Bob record', user_id: bob, amount: 999 }), row({ name: 'Coffee', amount: 5 }), row({ name: 'Lunch in Singapore', currency: 'SGD', amount: 10 })],
    subscriptions: [row({ name: 'Netflix', price: 20, billing_cycle: 'Monthly', first_payment_date: '2026-01-31', next_payment_date: '2026-02-28', status: 'Active', cancellation_date: null }), row({ name: 'Trial', price: 100, billing_cycle: 'Free Trial', first_payment_date: '2026-12-15', next_payment_date: '2026-12-15', status: 'Active' })],
    incomes: [row({ name: 'Salary', amount: 3000, income_mode: 'Recurring', income_cycle: 'Monthly', first_income_date: '2026-01-01', status: 'Active', cancellation_date: null })],
  };
  let failTable: string | undefined;
  let requests = 0;
  const fetcher: typeof fetch = async (input, init) => {
    requests++;
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const user = tokens.get(headers.get('Authorization')?.replace('Bearer ', '') || '');
    if (url.pathname === '/auth/v1/user') return Response.json(user ? { id: user, is_anonymous: user === 'anonymous' } : { error: 'invalid token' }, { status: user ? 200 : 401 });
    assert.equal(headers.get('apikey'), 'publishable');
    const table = url.pathname.split('/').pop()!;
    if (table === failTable) return Response.json({ message: 'sensitive database detail' }, { status: 500 });
    assert.equal(url.searchParams.get('user_id'), `eq.${user}`);
    assert.ok(!url.searchParams.get('select')?.includes('*'));
    if (init?.method === 'POST') {
      const record = JSON.parse(String(init.body));
      assert.equal(record.user_id, user);
      assert.equal(headers.get('Prefer'), 'resolution=ignore-duplicates,return=representation');
      if (data[table].some(item => item.id === record.id)) return Response.json([]);
      data[table].push(record);
      return Response.json([record], { status: 201 });
    }
    let rows = data[table].filter(item => item.user_id === user);
    const id = url.searchParams.get('id');
    if (id) rows = rows.filter(item => `eq.${item.id}` === id);
    const and = url.searchParams.get('and');
    if (and) {
      const [, from, to] = and.match(/expense_date.gte.([\d-]+),expense_date.lte.([\d-]+)/)!;
      rows = rows.filter(item => String(item.expense_date) >= from && String(item.expense_date) <= to);
    }
    rows = rows.sort((a, b) => a.id.localeCompare(b.id));
    const start = Number(url.searchParams.get('offset') || 0);
    const page = rows.slice(start, start + 2); // Emulate a Supabase row cap below the requested page size.
    return Response.json(page, { headers: { 'Content-Range': `${start}-${start + page.length - 1}/${rows.length}` } });
  };
  async function connect(userId = alice, config = env) {
    const accessToken = [...tokens].find(([, id]) => id === userId)![0];
    const client = new Client({ name: 'subtrack-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(config.MCP_PUBLIC_URL!), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
      fetch: async (url, init) => handleMcp(new Request(url, init), config, fetcher),
    });
    await client.connect(transport);
    return client;
  }
  const request = (body: unknown, accessToken?: string, extra: RequestInit = {}) => handleMcp(new Request(env.MCP_PUBLIC_URL!, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...extra.headers }, body: JSON.stringify(body),
  }), env, fetcher);
  return { data, tokens, fetcher, connect, request, fail: (table: string) => { failTable = table; }, requests: () => requests };
}

const output = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.parse((result.content as { text: string }[])[0].text);

test('calendar recurrence handles month ends, leap years, bounds and malformed dates', () => {
  assert.deepEqual(occurrences('2024-01-31', 'Monthly', '2024-02-01', '2024-04-30'), ['2024-02-29', '2024-03-31', '2024-04-30']);
  assert.deepEqual(occurrences('2024-02-29', 'Yearly', '2025-01-01', '2028-12-31'), ['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  assert.deepEqual(occurrences('2026-12-01', 'Daily', '2026-12-10', '2026-12-20', '2026-12-11'), ['2026-12-10', '2026-12-11']);
  for (const value of ['2026-02-30', '2026-99-99', 'garbage', '2026-1-01']) assert.equal(validDate(value), false);
});

test('metadata and unauthenticated challenge discover the OAuth server without accessing data', async () => {
  const f = fixture();
  const response = await f.request({});
  assert.equal(response.status, 401);
  assert.match(response.headers.get('WWW-Authenticate')!, /resource_metadata="https:\/\/subtrack.example\/\.well-known\/oauth-protected-resource\/mcp"/);
  const metadata = await handleMcp(new Request('https://subtrack.example/.well-known/oauth-protected-resource/mcp'), env, f.fetcher);
  assert.deepEqual((await metadata.json()).authorization_servers, [`${env.SUPABASE_URL}/auth/v1`]);
  assert.equal(metadata.headers.get('Cache-Control'), 'no-store');
  assert.equal(f.requests(), 0);
});

test('Worker serves consent HTML in place without losing the authorization URL or caching it', async () => {
  const assetRequests: string[] = [];
  const config = {
    ...env, HF_TOKEN: '', ASSETS: { fetch: async (request: Request) => {
      const url = new URL(request.url);
      assetRequests.push(url.pathname);
      if (url.pathname === '/index.html') return new Response(null, { status: 307, headers: { Location: '/' } });
      return new Response('<html><div id="root"></div></html>', { headers: { 'Content-Type': 'text/html' } });
    } },
  };
  const response = await worker.fetch(new Request('https://subtrack.example/oauth/consent?authorization_id=keep-me'), config);
  assert.equal(response.status, 200);
  assert.deepEqual(assetRequests, ['/']);
  assert.equal(response.headers.get('Location'), null);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal((await worker.fetch(new Request('https://subtrack.example/oauth/consent', { method: 'POST' }), config)).status, 405);
  assert.equal((await worker.fetch(new Request('https://subtrack.example/.well-known/oauth-protected-resource/mcp'), config)).status, 200);
  assert.deepEqual(assetRequests, ['/'], 'Discovery must not fall through to HTML assets');
});

test('reject forged, expired, anonymous, wrong-issuer and non-OAuth tokens', async () => {
  const f = fixture();
  const anonymous = token('anonymous');
  f.tokens.set(anonymous, 'anonymous');
  for (const candidate of ['invalid', token('forged'), anonymous, token(alice, { exp: 0 }), token(alice, { iss: 'https://evil.example/auth/v1' }), token(alice, { client_id: undefined }), token(alice, { role: 'service_role' })]) {
    assert.equal((await f.request({}, candidate)).status, 401);
  }
  assert.equal((await f.request({}, [...f.tokens.keys()][0], { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await handleMcp(new Request('https://evil.example/mcp'), env, f.fetcher)).status, 403);
  assert.equal((await handleMcp(new Request(env.MCP_PUBLIC_URL!), {}, f.fetcher)).status, 503);
});

test('official MCP client initializes, discovers four tools and calls isolated paginated searches', async () => {
  const f = fixture();
  const [a, b] = await Promise.all([f.connect(alice), f.connect(bob)]);
  try {
    const tools = await a.listTools();
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ['add_expense', 'get_financial_summary', 'list_upcoming_bills', 'search_records']);
    const [aResult, bResult] = await Promise.all([
      a.callTool({ name: 'search_records', arguments: { query: 'Lunch', kind: 'expense', limit: 1 } }),
      b.callTool({ name: 'search_records', arguments: { query: 'Private', kind: 'expense' } }),
    ]);
    assert.equal(output(aResult).total, 2);
    assert.equal(output(aResult).next_offset, 1);
    assert.equal(output(bResult).total, 1);
    assert.equal(output(bResult).records[0].name, 'Private Bob record');
    assert.equal(output(await a.callTool({ name: 'search_records', arguments: { query: 'Private' } })).total, 0);
  } finally { await Promise.all([a.close(), b.close()]); }
});

test('summaries keep currencies separate, paginate fully and distinguish income and trial projections', async () => {
  const f = fixture();
  const client = await f.connect();
  try {
    const summary = output(await client.callTool({ name: 'get_financial_summary', arguments: { from: '2026-12-01', to: '2026-12-31' } }));
    assert.equal(summary.currencies.MYR.expenses, 30);
    assert.equal(summary.currencies.SGD.expenses, 10);
    assert.equal(summary.currencies.MYR.scheduled_income, 3000);
    assert.equal(summary.currencies.MYR.scheduled_subscriptions, 20);
    const bills = output(await client.callTool({ name: 'list_upcoming_bills', arguments: { from: '2026-12-01', to: '2026-12-31' } }));
    assert.deepEqual(bills.bills.map((bill: { date: string }) => bill.date), ['2026-12-15', '2026-12-31']);
    assert.equal(bills.bills[0].kind, 'trial_end');
  } finally { await client.close(); }
});

test('expense retries are idempotent, conflicting reuse cannot overwrite, and caller cannot set owner', async () => {
  const f = fixture();
  const client = await f.connect();
  try {
    const input = { request_id: crypto.randomUUID(), name: 'Dinner', amount: 42, currency: 'MYR', expense_date: '2026-12-11', category: 'Food' };
    const before = f.data.expenses.length;
    const results = await Promise.all([client.callTool({ name: 'add_expense', arguments: input }), client.callTool({ name: 'add_expense', arguments: input })]);
    assert.equal(f.data.expenses.length, before + 1);
    assert.equal(output(results[0]).expense.id, output(results[1]).expense.id);
    assert.ok(results.some(result => output(result).already_existed));
    const conflict = await client.callTool({ name: 'add_expense', arguments: { ...input, amount: 99 } });
    assert.equal(conflict.isError, true);
    assert.match((conflict.content as { text: string }[])[0].text, /already used/);
    const invalid = await client.callTool({ name: 'add_expense', arguments: { ...input, user_id: bob } });
    assert.equal(invalid.isError, true);
    assert.equal(f.data.expenses.length, before + 1);
  } finally { await client.close(); }
});

test('read-only mode hides writes; client allowlist and input bounds are enforced', async () => {
  const f = fixture();
  const client = await f.connect(alice, { ...env, MCP_ENABLE_WRITES: 'false' });
  try {
    assert.equal((await client.listTools()).tools.some(tool => tool.name === 'add_expense'), false);
    assert.equal((await client.callTool({ name: 'list_upcoming_bills', arguments: { from: '2026-99-99', to: '2026-12-31' } })).isError, true);
    assert.equal((await client.callTool({ name: 'get_financial_summary', arguments: { from: '2026-12-31', to: '2026-12-01' } })).isError, true);
  } finally { await client.close(); }
  const response = await handleMcp(new Request(env.MCP_PUBLIC_URL!, { method: 'POST', headers: { Authorization: `Bearer ${[...f.tokens.keys()][0]}` } }), { ...env, MCP_ALLOWED_CLIENT_IDS: 'different-client' }, f.fetcher);
  assert.equal(response.status, 403);
  assert.equal((await f.request('x'.repeat(33_000), [...f.tokens.keys()][0])).status, 413);
});

test('database failures produce an error rather than a partial summary and do not leak details', async () => {
  const f = fixture();
  const client = await f.connect();
  try {
    f.fail('incomes');
    const response = await client.callTool({ name: 'get_financial_summary', arguments: { from: '2026-12-01', to: '2026-12-31' } });
    assert.equal(response.isError, true);
    assert.doesNotMatch(JSON.stringify(response), /sensitive database detail/);
  } finally { await client.close(); }
});
