import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(existsSync);
if (!executable) throw new Error('Set CHROME_PATH to Chromium.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-mcp-browser-'));
let browser, socket, server;
try {
  const bundle = await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import McpConsent from './components/McpConsent';import McpConnections from './components/McpConnections';createRoot(document.getElementById('root')).render(location.pathname==='/connections'?<McpConnections/>:<McpConsent/>);`, loader: 'tsx', resolveDir: process.cwd() },
    bundle: true, write: false, format: 'esm', define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{ name: 'mock-supabase', setup(builder) {
      builder.onLoad({ filter: /[\\/]appDataService\.ts$/ }, () => ({ loader: 'ts', contents: `
        const params=new URLSearchParams(location.search);
        let session=params.has('signed')?{user:{id:'alice',email:'alice@example.test'}}:null;
        let callback=()=>{};
        window.__decisions=[];window.__revoked=[];
        const details={authorization_id:'request-123',client:{id:'client-123',name:'Test assistant'},user:{id:'alice',email:'alice@example.test'},redirect_uri:location.origin+'/callback',scope:'openid email'};
        const decide=async action=>{window.__decisions.push(action);return {data:{redirect_url:location.origin+'/callback?action='+action},error:null}};
        const client={auth:{getSession:async()=>({data:{session},error:null}),onAuthStateChange(fn){callback=fn;return {data:{subscription:{unsubscribe(){}}}}},oauth:{
          getAuthorizationDetails:async id=>id==='expired'?{data:null,error:new Error('expired')}:{data:details,error:null},
          approveAuthorization:async()=>decide('approve'),denyAuthorization:async()=>decide('deny'),
          listGrants:async()=>({data:[{client:details.client,scopes:['openid'],granted_at:'2026-12-11'}],error:null}),
          revokeGrant:async({clientId})=>{window.__revoked.push(clientId);return {error:null}}
        }}};
        export const getSupabaseClient=()=>client;
        export const signInWithPassword=async(email,password)=>{if(email!=='alice@example.test'||password!=='password123')return {error:new Error('Invalid login credentials')};session={user:{id:'alice',email}};callback('SIGNED_IN',session);return {data:{session},error:null}};
        export const signUpWithPassword=signInWithPassword;
      ` }));
    } }],
  });
  server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); }
    else if (req.url.startsWith('/callback')) { res.setHeader('Content-Type', 'text/html'); res.end('<p>Returned to assistant</p>'); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Browser startup timed out')), 15000); browser.on('error', reject); browser.stderr.on('data', data => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } }); });
  const target = await (await fetch(`http://${new URL(url).host}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const pending = new Map(), exceptions = []; let sequence = 0;
  socket.addEventListener('message', event => { const data = JSON.parse(event.data); if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text); const task = pending.get(data.id); if (task) { pending.delete(data.id); data.error ? task.reject(data.error) : task.resolve(data.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const waitFor = async expression => { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error(`Timed out: ${expression}; ${exceptions.join('; ')}`); };
  const navigate = async pathname => { await send('Page.navigate', { url: base + pathname }); };
  await send('Runtime.enable');
  await navigate('/oauth/consent?authorization_id=request-123');
  await waitFor(`!!document.querySelector('input[type="password"]')`);
  assert.equal(await evaluate(`new URLSearchParams(location.search).get('authorization_id')`), 'request-123');
  await evaluate(`for(const [selector,value] of [['input[type="email"]','alice@example.test'],['input[type="password"]','password123']]){const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await evaluate(`document.querySelector('form').requestSubmit()`);
  await waitFor(`document.body.innerText.includes('Connect Test assistant?')`);
  assert.equal(await evaluate('window.__decisions.length'), 0, 'Sign-in must not approve consent');
  assert.ok(await evaluate(`document.body.innerText.includes('alice@example.test') && document.body.innerText.includes('openid email')`));
  await evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Deny').click()`);
  await waitFor(`location.pathname==='/callback' && location.search==='?action=deny'`);
  await navigate('/oauth/consent?authorization_id=request-123&signed=1');
  await waitFor(`document.body.innerText.includes('Connect Test assistant?')`);
  await evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Allow connection').click()`);
  await waitFor(`location.pathname==='/callback' && location.search==='?action=approve'`);
  await navigate('/oauth/consent?authorization_id=expired&signed=1');
  await waitFor(`!!document.querySelector('[role="alert"]')`);
  assert.equal(await evaluate(`document.querySelectorAll('button').length`), 0, 'Expired requests cannot be approved');
  await navigate('/connections?signed=1');
  await waitFor(`document.body.innerText.includes('View connected assistants')`);
  await evaluate(`document.querySelector('button').click()`);
  await waitFor(`!!document.querySelector('button[aria-label="Disconnect Test assistant"]')`);
  await evaluate(`document.querySelector('button[aria-label="Disconnect Test assistant"]').click()`);
  await waitFor(`document.body.innerText.includes('No connected assistants.')`);
  assert.deepEqual(await evaluate('window.__revoked'), ['client-123']);
  assert.deepEqual(exceptions, []);
  console.log('PASS: sign-in preserves the authorization request; consent requires an explicit choice; allow/deny return to the client; expired requests cannot be approved; Settings can revoke a connection.');
} finally {
  socket?.close(); browser?.kill(); server?.close();
  if (browser && browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
  if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('subtrack-mcp-browser-')) throw new Error('Unexpected temporary directory');
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }); } catch { /* Chromium may briefly retain files. */ }
}
