import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {staffDb} from './helpers/staff-db.mjs';
import {fakeSupabase,authConfig,authPassword} from './helpers/supabase-provider.mjs';
globalThis.__staffTestEnv={};
registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env=globalThis.__staffTestEnv;',shortCircuit:true};return next(specifier,context);}});
const {default:worker}=await import('../dist/server/index.js');
const origin='https://harbor.example';
await (await worker.fetch(new Request(`${origin}/api/staff`),{},{waitUntil(){}})).text();
const originalFetch=globalThis.fetch;
function fixture(t){for(const k of Object.keys(globalThis.__staffTestEnv))delete globalThis.__staffTestEnv[k];const {db,sqlite}=staffDb(),provider=fakeSupabase();Object.assign(globalThis.__staffTestEnv,authConfig,{DB:db});globalThis.fetch=provider.fetcher;t.after(()=>{globalThis.fetch=originalFetch;sqlite.close();});return {db,sqlite,provider};}
async function request(path='/api/storefront',cookie='',body,method=body?'POST':'GET'){
  const response=await worker.fetch(new Request(`${origin}${path}`,{method,headers:{cookie,...(body?{origin,'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),{ASSETS:{fetch:async()=>new Response('not found',{status:404})}},{waitUntil(){},passThroughOnException(){}});
  return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]||cookie};
}
const shop=(cookie,action,payload={})=>request('/api/storefront',cookie,{action,...payload});
async function login(email='owner@example.com'){const r=await request('/api/staff/auth','',{action:'login',email,password:authPassword});assert.equal(r.status,200);return r.cookie;}
async function agent(admin,email){const invite=await request('/api/staff',admin,{action:'invite',email,role:'agent'});assert.equal(invite.status,201);const token=new URLSearchParams(new URL(invite.data.url).hash.slice(1)).get('invite');const accepted=await request('/api/staff/auth','',{action:'accept',email,password:authPassword,token});assert.equal(accepted.status,200);const status=await request('/api/staff',accepted.cookie);return {cookie:accepted.cookie,id:status.data.member.user_id};}
async function customer(){const r=await request();assert.equal(r.status,200);return {cookie:r.cookie,id:r.data.session.id};}
const message=(c,text)=>shop(c.cookie,'chat',{text,requestId:crypto.randomUUID()});

test('one customer order flows through handoff, staff delivery, return draft, customer confirmation and review',async t=>{
  fixture(t);const admin=await login(),c=await customer(),foreign=await customer();
  const checkout=await shop(c.cookie,'checkout',{requestId:crypto.randomUUID(),items:[{productId:'wireless-headphones',quantity:1}]});const orderId=checkout.data.orders[0].id;
  assert.equal((await shop(foreign.cookie,'return_draft',{orderId,reason:'Battery failed'})).status,404);
  assert.equal((await shop(c.cookie,'return_draft',{orderId,reason:'Battery failed'})).status,422);
  const handoff=await message(c,`I need a person to help with my order ${orderId}`);assert.equal(handoff.data.tickets[0].kind,'handoff');
  assert.equal((await shop(admin,'deliver',{sessionId:c.id,orderId})).status,200);
  const draft=await shop(admin,'prepare_return',{sessionId:c.id,orderId,reason:'Battery failed'});assert.equal(draft.status,200);const ticket=draft.data.tickets.find(t=>t.kind==='return');assert.equal(ticket.status,'draft');assert.equal(ticket.sources[0].id,'returns');
  assert.equal((await shop(admin,'review_ticket',{sessionId:c.id,ticketId:ticket.id,status:'approved'})).status,409);
  assert.equal((await shop(foreign.cookie,'confirm_return',{ticketId:ticket.id})).status,404);
  const confirmed=await shop(c.cookie,'confirm_return',{ticketId:ticket.id});assert.equal(confirmed.data.tickets.find(t=>t.id===ticket.id).status,'pending');
  assert.equal((await shop(admin,'review_ticket',{sessionId:c.id,ticketId:ticket.id,status:'approved'})).status,200);
  const own=await request('/api/storefront',c.cookie);assert.equal(own.data.tickets.find(t=>t.id===ticket.id).status,'approved');
  await shop(c.cookie,'return_draft',{orderId,reason:'Battery failed'});assert.equal((await request('/api/storefront',c.cookie)).data.tickets.filter(t=>t.kind==='return').length,1);
});

test('assignment restricts other agents on every read and action; admins can reassign and audit',async t=>{
  fixture(t);const admin=await login(),a=await agent(admin,'one@example.com'),b=await agent(admin,'two@example.com'),c=await customer();await message(c,'I need a person');
  assert.equal((await shop(a.cookie,'takeover',{sessionId:c.id})).data.session.assigned_to,a.id);
  assert.equal((await request(`/api/storefront?view=inbox&session=${c.id}`,b.cookie)).status,403);
  for(const action of ['reply','resolve','resume','note','deliver','prepare_return','assign','metadata','review_ticket'])assert.equal((await shop(b.cookie,action,{sessionId:c.id})).status,403,action);
  const queue=await request('/api/storefront?view=inbox',b.cookie);assert.ok(!queue.data.sessions.some(s=>s.id===c.id));
  const note=await shop(a.cookie,'note',{sessionId:c.id,text:'Internal battery investigation',requestId:crypto.randomUUID()});assert.equal(note.status,200);
  const publicView=await request('/api/storefront',c.cookie);assert.ok(!JSON.stringify(publicView.data).includes('Internal battery'));assert.equal(publicView.data.notes,undefined);assert.equal(publicView.data.session.assigned_to,undefined);
  assert.equal((await shop(admin,'assign',{sessionId:c.id,assignee:b.id})).status,200);
  assert.equal((await request(`/api/storefront?view=inbox&session=${c.id}`,a.cookie)).status,403);
  assert.ok((await request(`/api/storefront?view=inbox&session=${c.id}`,b.cookie)).data.conversation.notes.length);
  for(const cookie of ['',a.cookie,b.cookie])assert.equal((await request('/api/storefront?view=analytics',cookie)).status,403);
  assert.equal((await request('/api/storefront?view=analytics',admin)).status,200);
});

test('concurrent claims have one winner and replies retain verified staff identity with safe replay',async t=>{
  const {sqlite}=fixture(t);const admin=await login(),a=await agent(admin,'one@example.com'),b=await agent(admin,'two@example.com'),c=await customer();await message(c,'A person please');
  const results=await Promise.all([shop(a.cookie,'assign',{sessionId:c.id,assignee:a.id}),shop(b.cookie,'assign',{sessionId:c.id,assignee:b.id})]);assert.equal(results.filter(r=>r.status===200).length,1);assert.ok(results.some(r=>[403,409].includes(r.status)));
  const owner=results[0].status===200?a:b,requestId=crypto.randomUUID();
  const sent=await shop(owner.cookie,'reply',{sessionId:c.id,requestId,text:'I can help.'});assert.equal(sent.status,200);assert.equal(sent.data.messages.at(-1).staff_email,owner===a?'one@example.com':'two@example.com');
  await shop(owner.cookie,'reply',{sessionId:c.id,requestId,text:'I can help.'});assert.equal(sqlite.prepare("select count(*) n from shop_messages where role='staff'").get().n,1);
  assert.equal((await shop(owner.cookie,'reply',{sessionId:c.id,requestId,text:'Different reply'})).status,409);
});

test('private recovery restores another browser; rotated, expired and brute-force codes are denied',async t=>{
  const {sqlite}=fixture(t);const c=await customer(),other=await customer();await message(c,'What is your warranty?');
  const created=await shop(c.cookie,'recovery');assert.equal(created.data.code.length,64);assert.ok(!JSON.stringify(sqlite.prepare('select * from shop_recovery').all()).includes(created.data.code));
  const restored=await shop(other.cookie,'restore',{code:created.data.code});assert.equal(restored.status,200);assert.equal(restored.data.session.id,c.id);assert.equal((await request('/api/storefront',restored.cookie)).data.messages.length,2);
  const rotated=await shop(restored.cookie,'recovery');assert.equal((await shop(other.cookie,'restore',{code:created.data.code})).status,403);
  sqlite.prepare('update shop_recovery set expires_at=0').run();assert.equal((await shop(other.cookie,'restore',{code:rotated.data.code})).status,403);
  let result;for(let i=0;i<11;i++)result=await shop(other.cookie,'restore',{code:'a'.repeat(64)});assert.equal(result.status,429);
});

test('ratings are scoped, validated and retry safe; response/resolution metrics use recorded staff events',async t=>{
  const {sqlite}=fixture(t);const admin=await login(),c=await customer(),other=await customer();const answer=await message(c,'What is your warranty?');const messageId=answer.data.messages.at(-1).id;
  assert.equal((await shop(other.cookie,'feedback',{messageId,rating:5,comment:''})).status,404);
  assert.equal((await shop(c.cookie,'feedback',{messageId,rating:6,comment:''})).status,400);
  assert.equal((await shop(c.cookie,'feedback',{rating:5,comment:''})).status,409);
  await shop(c.cookie,'feedback',{messageId,rating:4,comment:'Useful'});await shop(c.cookie,'feedback',{messageId,rating:5,comment:'Useful'});
  await message(c,'A person please');sqlite.prepare('update shop_sessions set waiting_since=? where id=?').run(Date.now()-5000,c.id);
  await shop(admin,'reply',{sessionId:c.id,text:'I can help.',requestId:crypto.randomUUID()});
  await shop(admin,'resolve',{sessionId:c.id});await shop(admin,'resolve',{sessionId:c.id});
  await shop(c.cookie,'feedback',{rating:4,comment:'Resolved'});
  const report=await request('/api/storefront?view=analytics',admin);assert.equal(report.status,200);assert.equal(report.data.summary.feedback_count,2);assert.equal(report.data.summary.satisfaction,4);assert.equal(report.data.agents[0].resolutions,1);assert.equal(report.data.agents[0].replies,1);assert.ok(report.data.agents[0].response_ms>=5000);assert.ok(report.data.agents[0].resolution_ms>=5000);assert.ok(report.data.summary.assistant_latency_ms>=0);
});

test('return eligibility includes Philippine calendar day 30 and expires before confirmation',async t=>{
  const {sqlite}=fixture(t);const admin=await login(),c=await customer();await message(c,'Hello');const order=(await shop(c.cookie,'checkout',{requestId:crypto.randomUUID(),items:[{productId:'wireless-mouse',quantity:1}]})).data.orders[0];
  sqlite.prepare("update shop_orders set status='delivered',delivered_at=? where id=?").run(Date.now()-30*86400000,order.id);
  const draft=await shop(c.cookie,'return_draft',{orderId:order.id,reason:'Stopped working'});assert.equal(draft.status,200);
  sqlite.prepare('update shop_orders set delivered_at=? where id=?').run(Date.now()-32*86400000,order.id);
  assert.equal((await shop(c.cookie,'confirm_return',{ticketId:draft.data.tickets[0].id})).status,422);
  assert.equal((await shop(admin,'review_ticket',{sessionId:c.id,ticketId:draft.data.tickets[0].id,status:'approved'})).status,409);
});

test('inbox search, tags, priority and pagination use the full server queue',async t=>{
  const {sqlite}=fixture(t);const admin=await login();for(let i=0;i<31;i++){const id=i.toString(16).padStart(64,'0');sqlite.prepare('insert into shop_sessions(id,created_at,updated_at) values(?,?,?)').run(id,i,i);sqlite.prepare("insert into shop_messages(id,session_id,role,text,created_at) values(?,?,'customer',?,?)").run(`m${i}`,id,`Issue ${i}`,i);}
  const first=await request('/api/storefront?view=inbox',admin),second=await request('/api/storefront?view=inbox&page=1',admin);assert.equal(first.data.sessions.length,25);assert.equal(first.data.total,31);assert.equal(first.data.hasMore,true);assert.equal(second.data.sessions.length,6);
  const id=first.data.sessions[0].id;await shop(admin,'metadata',{sessionId:id,priority:'urgent',tags:['battery']});const tagged=await request('/api/storefront?view=inbox&q=battery',admin);assert.equal(tagged.data.sessions.length,1);assert.equal(tagged.data.sessions[0].priority,'urgent');
});

test('knowledge gateway requires membership and signs server-owned groups without forwarding browser identity or cookies',async t=>{
  const {provider}=fixture(t);const admin=await login(),a=await agent(admin,'one@example.com');
  assert.equal((await request('/api/knowledge/v1/chats')).status,403);
  Object.assign(globalThis.__staffTestEnv,{ATLAS_API_URL:'https://knowledge.example',ATLAS_KNOWLEDGE_SECRET:'k'.repeat(48)});
  let captured;globalThis.fetch=async(url,options)=>{if(String(url).startsWith('https://knowledge.example')){captured={url:String(url),options};return Response.json({chats:[]});}return provider.fetcher(url,options);};
  const result=await request('/api/knowledge/v1/chats?user_groups=finance',a.cookie);assert.equal(result.status,200);assert.equal(new URL(captured.url).searchParams.has('user_groups'),false);
  const token=new Headers(captured.options.headers).get('authorization').slice(7),[payload,signature]=token.split('.');const claims=JSON.parse(Buffer.from(payload,'base64url'));assert.deepEqual(claims.groups,['employees']);assert.equal(claims.sub,a.id);assert.ok(claims.exp>Date.now()/1000);assert.equal(new Headers(captured.options.headers).has('cookie'),false);
  const {createHmac}=await import('node:crypto');assert.equal(createHmac('sha256','k'.repeat(48)).update(payload).digest('base64url'),signature);
  assert.equal((await request('/api/knowledge/v1/documents/restricted/permissions',a.cookie,{groups:['finance']})).status,403);
  assert.equal((await request('/api/knowledge/v1/evaluations/latest',a.cookie)).status,403);
});
