# Connect AI assistants to SubTrack

SubTrack exposes a stateless Streamable HTTP MCP server at `/mcp`. It uses Supabase OAuth to sign assistants into an existing SubTrack account. There are no admin keys or database passwords in client configuration.

The implementation is ready to deploy. Hosted connections require the one-time Supabase configuration below; adding the code alone does not enable the project's OAuth server or register a connector in your AI client.

## Tools

| Tool | Behavior |
| --- | --- |
| `search_records` | Literal text search across expense, subscription and income names, categories and notes; optional kind, expense-date filters and paginated results. |
| `get_financial_summary` | Expenses by currency/category, scheduled income, and projected active subscription charges for explicit dates. |
| `list_upcoming_bills` | Active subscription recurrences and trial endings for explicit dates, with paginated results. |
| `add_expense` | Create an expense with a required request UUID, name, amount, currency, calendar date and category; optional notes. |

Only cloud-synced records are accessible. Investments, bank balances, loans, card statements, subscription edits/deletes and browser-local records are outside this version. Refresh SubTrack after an assistant writes data; this version does not push changes into an already-open browser tab.

Dates use `YYYY-MM-DD`. Ask the assistant to resolve relative dates in your timezone. Ranges must be ordered and span at most 367 inclusive days. Monthly/yearly schedules preserve their original day, clamping to month end when needed. Trial endings are reminders, not confirmed charges. Income is scheduled income, not verified receipt. Past income without cancellation dates and past subscriptions are excluded from projections. Totals never combine currencies or convert FX, and projected subscription charges must not be counted again as expenses.

The server fetches all relevant database pages, including when Supabase imposes a row cap below the requested page size. Large requests fail with an error rather than returning partial totals. Requests have a 32 KiB body limit, table reads have a 20,000-row/100-page budget, and bill expansion has a 20,000-occurrence budget. Narrow the date range if needed. Search date filters currently apply to expenses only.

## One-time Supabase setup

1. Open the same Supabase project used by SubTrack. Under **Authentication → OAuth Server**, enable the OAuth 2.1 server.
2. In **Authentication → URL Configuration**, ensure Site URL is your SubTrack deployment, for example `https://subtrack.zhenyong25.workers.dev`.
3. Set the OAuth authorization path to `/oauth/consent`. This produces a consent URL on your SubTrack domain. The new consent page keeps the authorization request while you sign in, shows the requesting client's name, ID, return address and scopes, and lets you allow or deny it.
4. Enable dynamic client registration for clients that register themselves (such as MCP CLI clients), or pre-register each client and configure that client with its registered ID. Use exact callback URLs supplied by the client.
5. Verify the required `expenses`, `subscriptions` and `incomes` tables and their owner-based RLS policies are installed. This MCP implementation adds no tables or migrations. The expense table must retain its unique/primary key on `id` for duplicate protection.

Supabase's [OAuth setup guide](https://supabase.com/docs/guides/auth/oauth-server/getting-started) and [MCP authentication guide](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) explain the dashboard options and client registration.

**Permission boundary:** Supabase OAuth identity scopes do not restrict database access. A consented OAuth token inherits the database permissions allowed by your RLS policies, including direct API access beyond these four MCP tools. Review those policies before granting an untrusted client access. `MCP_ENABLE_WRITES=false` hides the expense tool; it does not turn a Supabase OAuth account token into a read-only database credential. For database-level restrictions by client, add appropriate restrictive policies using the JWT `client_id` claim. See [Supabase token security](https://supabase.com/docs/guides/auth/oauth-server/token-security).

## Worker configuration and deployment

The root `wrangler.toml` already supplies public Supabase configuration and:

```toml
MCP_PUBLIC_URL = "https://subtrack.zhenyong25.workers.dev/mcp"
MCP_ENABLE_WRITES = "true"
```

Set `MCP_PUBLIC_URL` to the exact public `/mcp` URL when using another domain or a preview deployment. The server validates the request host against it. OAuth discovery is served at both `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`. Unauthenticated requests receive a `401` with a discovery challenge.

Optional Worker variables:

| Variable | Purpose |
| --- | --- |
| `MCP_ENABLE_WRITES` | Only the exact string `true` exposes `add_expense`; unset/false means read-only MCP tools. |
| `MCP_ALLOWED_CLIENT_IDS` | Comma-separated OAuth client IDs accepted by the endpoint; unset accepts any consented OAuth client from this Supabase project. This does not restrict direct Supabase API access. |
| `MCP_ALLOWED_ORIGINS` | Extra exact browser origins allowed to call the endpoint. The SubTrack origin is always allowed. Requests without Origin, including CLI/server clients, are allowed. No wildcard matching. |

No service-role key is used. Every request validates the OAuth access token with Supabase Auth, checks issuer, role, expiry, audience and OAuth client identity, then forwards that same token to owner-filtered database requests. Each MCP request gets a fresh server instance. Tokens and private data are not logged; responses use `Cache-Control: no-store`.

Build and verify before deploying with the repository's existing deployment process:

```powershell
npm run test:mcp
npm run test:mcp:browser
npm run build
node worker/node_modules/wrangler/bin/wrangler.js deploy --dry-run
```

Publish with `node worker/node_modules/wrangler/bin/wrangler.js deploy` when ready. The dry run does not publish anything. Worker-first routing ensures discovery and MCP requests reach the handler; other routes fall through to the existing application handler and static assets.

## Connect Codex

Once deployment and Supabase configuration are complete:

```powershell
codex mcp add subtrack --url https://subtrack.zhenyong25.workers.dev/mcp
codex mcp login subtrack
```

Finish sign-in and consent in the browser. Restart/reload the client if needed to discover the tools. See [Codex MCP configuration](https://developers.openai.com/codex/mcp).

## Connect Claude Code

```powershell
claude mcp add --transport http subtrack https://subtrack.zhenyong25.workers.dev/mcp
```

Open `/mcp` in Claude Code and complete authentication for `subtrack`. See [Claude Code MCP configuration](https://code.claude.com/docs/en/mcp).

## Connect Claude / Duet

Add a custom remote connector in Claude's connector settings using the same public MCP URL, then complete sign-in and consent. Duet uses connectors associated with the Claude account, subject to the client's available connector support and organization settings. This implementation does not register or publish a marketplace connector. Test that the custom connector and all four tools are available in your Duet account before relying on it. See [Duet's connector behavior](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet).

If a browser-based client sends an Origin rejected by the server, add that exact trusted origin to `MCP_ALLOWED_ORIGINS`. Avoid expanding the list for clients that call server-to-server without an Origin header.

## Try it

- “Show my expenses in MYR for December 2026, grouped by category.”
- “Which subscriptions renew between December 11 and December 18, 2026?”
- “Record MYR 25 for lunch on December 11, 2026 under Food.”

For `add_expense`, the client must generate a new UUID `request_id` for each distinct expense and reuse it for retries. The server derives a stable per-user expense ID and inserts with conflict-ignore semantics, so concurrent retries create one record. Reusing a request ID with different details returns an error and never overwrites the original. Two different request IDs intentionally create two records, even if their details match.

## Disconnect and troubleshoot

In SubTrack, open **Settings → AI connections → View connected assistants**, then choose **Disconnect** beside the client. This revokes the Supabase OAuth grant and refresh tokens; already-issued token behavior follows Supabase's session and expiry rules. Also remove the connector/client configuration if you no longer want it listed in your AI app.

- `503 MCP is not configured`: supply the three required Worker variables and verify the public URL.
- `401`: complete OAuth login again. Anonymous, ordinary browser session tokens, ID tokens and service-role tokens are not accepted by the MCP endpoint.
- `403 Invalid MCP host`: use the canonical configured URL, or update `MCP_PUBLIC_URL` for that deployment.
- `403 Origin is not allowed`: configure the exact trusted client browser origin if it needs browser access.
- `403 This OAuth client is not allowed`: check `MCP_ALLOWED_CLIENT_IDS`.
- Consent request expired: start the connection again in the AI client.
- Connection list fails: verify the OAuth server is enabled and you are signed in.
- Database tool error: verify the applicable schema migrations, RLS policies and grants. No partial summary is returned on errors.

For local development, `npm run dev` serves the same MCP handler at `http://localhost:3000/mcp`; use the options in `.env.example`. The default local handler enables expense writes unless `MCP_ENABLE_WRITES=false`. Supabase's consent URL must point to the local app or a trusted development deployment for the OAuth round trip. Use a separate Supabase development project if you do not want to change the production consent URL. Remote cloud clients require a publicly reachable HTTPS URL.

## Validation

`npm run test:mcp` drives the endpoint with the official MCP client and a mocked Supabase service. It covers initialization, tool discovery/calls, rejected authentication, concurrent user isolation, complete pagination, currency separation, recurrence dates, trial handling, input bounds, duplicate-safe writes, read-only mode, client allowlists and sanitized database errors. These tests do not enable or validate a live Supabase OAuth configuration or a real Codex/Claude account connection.

`npm run test:mcp:browser` uses headless Chrome/Edge with mocked account APIs to check that signing in preserves the authorization request, consent needs an explicit choice, allow and deny return to the client, expired requests cannot be approved, and Settings can revoke a grant. Set `CHROME_PATH` if Chromium is not installed at one of the script's default locations.
