// Server-only data access. Always forward the verified user's token, never a service-role key.
export interface McpDataContext {
  supabaseUrl: string;
  supabaseKey: string;
  token: string;
  userId: string;
  fetcher?: typeof fetch;
}

export type RecordRow = Record<string, unknown> & { id: string; name: string; currency: string; category: string; notes?: string | null };
export type RecordKind = 'expense' | 'subscription' | 'income';
const tables = { expense: 'expenses', subscription: 'subscriptions', income: 'incomes' };
// Exclude payment-card numbers, attachment paths, user metadata, and unrelated columns.
const columns = {
  expense: 'id,name,amount,currency,expense_date,category,notes',
  subscription: 'id,name,price,currency,billing_cycle,first_payment_date,next_payment_date,cancellation_date,category,notes,status',
  income: 'id,name,amount,currency,income_mode,income_cycle,income_date,first_income_date,next_income_date,cancellation_date,category,notes,status',
};

async function request(context: McpDataContext, url: URL, init?: RequestInit) {
  const response = await (context.fetcher ?? fetch)(url, {
    ...init,
    headers: { apikey: context.supabaseKey, Authorization: `Bearer ${context.token}`, ...init?.headers },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // Database errors can include private row values; return only the status to clients.
    throw new Error(`SubTrack database request failed (${response.status}). Check sign-in and required table migrations.`);
  }
  return response;
}

function tableUrl(context: McpDataContext, kind: RecordKind) {
  const url = new URL(`${context.supabaseUrl.replace(/\/$/, '')}/rest/v1/${tables[kind]}`);
  url.searchParams.set('select', columns[kind]);
  url.searchParams.set('user_id', `eq.${context.userId}`);
  return url;
}

export async function readRecords(context: McpDataContext, kind: RecordKind, filters: Record<string, string> = {}) {
  const url = tableUrl(context, kind);
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  url.searchParams.set('order', 'id.asc');
  url.searchParams.set('limit', '500');
  const rows: RecordRow[] = [];
  // Content-Range accounts for projects whose configured maximum page size is below 500.
  for (let page = 0; page < 100; page++) {
    url.searchParams.set('offset', String(rows.length));
    const response = await request(context, url, { headers: { Prefer: 'count=exact' } });
    const batch = await response.json() as RecordRow[];
    if (!Array.isArray(batch)) throw new Error('Invalid database response.');
    rows.push(...batch);
    const total = response.headers.get('Content-Range')?.split('/')[1];
    if (total && total !== '*' && rows.length >= Number(total)) return rows;
    if (batch.length === 0) return rows;
    if (rows.length > 20_000) break;
  }
  throw new Error('Too many records for one request. Use a narrower date range. No partial totals were returned.');
}

export interface NewExpense {
  request_id: string;
  name: string;
  amount: number;
  currency: string;
  expense_date: string;
  category: string;
  notes?: string;
}

export async function addExpense(context: McpDataContext, input: NewExpense) {
  // A stable per-user UUID makes concurrent retries safe using the existing expenses PK.
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    JSON.stringify(['subtrack-mcp-expense-v1', context.userId, input.request_id]),
  ))).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const { request_id: _requestId, ...fields } = input;
  const row = { ...fields, id, user_id: context.userId, color: '#ef4444', notes: input.notes ?? null };
  const url = tableUrl(context, 'expense');
  url.searchParams.set('on_conflict', 'id');
  const inserted = await request(context, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify(row),
  });
  const created = await inserted.json() as RecordRow[];
  if (created.length) return { expense: created[0], already_existed: false };
  const existingUrl = tableUrl(context, 'expense');
  existingUrl.searchParams.set('id', `eq.${id}`);
  const existing = await (await request(context, existingUrl)).json() as RecordRow[];
  const saved = existing[0];
  if (!saved || Object.entries(fields).some(([key, value]) => (
    key === 'amount' ? Number(saved[key]) !== value : saved[key] !== value
  )) || (saved.notes ?? null) !== row.notes) {
    throw new Error('This request_id was already used with different expense details. Use a new request_id for a new expense.');
  }
  return { expense: saved, already_existed: true };
}
