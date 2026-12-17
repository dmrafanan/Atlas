import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {staffDb} from './helpers/staff-db.mjs';
globalThis.__demoEnv={};
registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env=globalThis.__demoEnv;',shortCircuit:true};return next(specifier,context);}});
const {default:worker}=await import('../dist/server/index.js');
const origin='https://atlas.example',password='HarborDemo2026!';
function fixture(t){const {db,sqlite}=staffDb();Object.assign(globalThis.__demoEnv,{DB:db});t.after(()=>sqlite.close());return {db,sqlite};}
function browser(db){const jar=new Map();return {jar,async request(path,body,method=body?'POST':'GET',extra={}){const response=await worker.fetch(new Request(origin+path,{method,headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; '),...(body?{origin,'Content-Type':'application/json'}:{}),...extra},...(body?{body:JSON.stringify(body)}:{})}),{DB:db,ASSETS:{fetch:async()=>new Response('not found',{status:404})}},{waitUntil(){},passThroughOnException(){}});for(const item of response.headers.getSetCookie()){const [pair]=item.split(';'),pos=pair.indexOf('=');jar.set(pair.slice(0,pos),pair.slice(pos+1));}const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,data};}};}
const login=(b,email='admin@example.com')=>b.request('/api/demo/login',{email,password});
const action=(b,action,payload={})=>b.request('/api/storefront',{action,...payload});

test('public demo logins enforce roles and isolate browser data from production and other visitors',async t=>{
 const {db,sqlite}=fixture(t),a=browser(db),b=browser(db);
 assert.equal((await a.request('/api/demo/login',{email:'admin@example.com',password:'wrong',role:'admin'})).status,401);
 assert.equal((await login(a)).status,200);assert.equal((await login(b)).status,200);
 const inbox=await a.request('/api/storefront?view=inbox');assert.equal(inbox.status,200);assert.equal(inbox.data.total,10);assert.equal(inbox.data.sessions.filter(s=>s.mode==='resolved').length,5);
 const id=inbox.data.sessions[0].id;
 assert.equal((await action(a,'metadata',{sessionId:id,priority:'urgent',tags:['isolation']})).status,200);
 assert.equal((await action(a,'assign',{sessionId:id,assignee:'demo:employee'})).status,200);
 assert.equal((await b.request('/api/storefront?view=inbox&q=isolation')).data.total,0);
 assert.equal(sqlite.prepare('select count(*) n from staff_members').get().n,0);assert.equal(sqlite.prepare('select count(*) n from shop_sessions').get().n,0);
 assert.equal((await login(a,'employee@example.com')).status,200);
 assert.equal((await a.request('/api/staff?view=team')).status,403);assert.equal((await a.request('/api/storefront?view=analytics')).status,403);
 const status=await a.request('/api/staff');assert.equal(status.data.member.role,'agent');
 const hidden=inbox.data.sessions.find(s=>s.assigned_to==='demo:morgan');assert.equal((await a.request(`/api/storefront?view=inbox&session=${hidden.id}`)).status,403);
 assert.equal((await a.request('/api/storefront?view=inbox&q=isolation')).data.total,1);
 assert.equal((await a.request('/api/staff',{action:'revoke',userId:'demo:admin'})).status,403);
});

test('customer confirmation, staff review, resolution and feedback form a persistent complete return flow',async t=>{
 const {db}=fixture(t),b=browser(db);await login(b,'employee@example.com');
 const inbox=await b.request('/api/storefront?view=inbox');const row=inbox.data.sessions.find(s=>s.customer_name==='Sofia Ramos');
 let selected=await b.request(`/api/storefront?view=inbox&session=${row.id}`);const ticket=selected.data.conversation.tickets[0];
 assert.equal((await action(b,'review_ticket',{sessionId:row.id,ticketId:ticket.id,status:'approved'})).status,409);
 assert.equal((await action(b,'resolve',{sessionId:row.id})).status,409);
 assert.equal((await b.request('/api/demo/customer',{sessionId:row.id})).status,200);
 const customer=await b.request('/api/storefront');assert.equal(customer.data.notes,undefined);assert.equal(customer.data.events,undefined);assert.equal(customer.data.session.assigned_to,undefined);
 assert.equal((await action(b,'confirm_return',{ticketId:ticket.id})).data.tickets[0].status,'pending');
 assert.equal((await action(b,'review_ticket',{sessionId:row.id,ticketId:ticket.id,status:'approved'})).data.tickets[0].status,'approved');
 const requestId=crypto.randomUUID();await action(b,'reply',{sessionId:row.id,text:'Your simulated return is approved. Thank you!',requestId});await action(b,'reply',{sessionId:row.id,text:'Your simulated return is approved. Thank you!',requestId});
 assert.equal((await action(b,'resolve',{sessionId:row.id})).data.session.mode,'resolved');
 assert.equal((await action(b,'feedback',{rating:5,comment:'Everything was explained clearly.'})).status,200);
 selected=await b.request(`/api/storefront?view=inbox&session=${row.id}`);assert.equal(selected.data.conversation.messages.filter(m=>m.id===requestId).length,1);assert.equal(selected.data.conversation.feedback[0].rating,5);
 await login(b);const report=await b.request('/api/storefront?view=analytics');assert.ok(report.data.agents.find(a=>a.email==='employee@example.com').resolutions>=4);
});

test('leave draft needs confirmation, reserves own balance once, and can be reviewed by demo admin',async t=>{
 const {db}=fixture(t),b=browser(db);await login(b,'employee@example.com');
 const date=new Date();date.setUTCDate(date.getUTCDate()+7);while([0,6].includes(date.getUTCDay()))date.setUTCDate(date.getUTCDate()+1);const day=date.toISOString().slice(0,10);
 const request={query:'Prepare one day of annual leave',request_id:crypto.randomUUID(),mode:'workflow',leave:{start_date:day,end_date:day,leave_type:'annual',reason:'Family appointment'}};
 const draft=await b.request('/api/knowledge/v1/agent',request);assert.equal(draft.status,200);assert.equal(draft.data.approval.status,'awaiting_confirmation');
 assert.equal((await b.request('/api/demo/employee')).data.balance.annual,12);
 assert.equal((await b.request('/api/knowledge/v1/agent',request)).data.approval.id,draft.data.approval.id);
 const path=`/api/knowledge/v1/agent/approvals/${draft.data.approval.id}`;
 assert.equal((await b.request(path,{decision:'confirm'})).data.status,'pending');await b.request(path,{decision:'confirm'});
 assert.equal((await b.request('/api/demo/employee')).data.balance.annual,11);
 assert.equal((await b.request('/api/demo/hr')).status,403);
 await login(b);assert.equal((await b.request('/api/demo/employee')).data.balance.annual,15);
 assert.equal((await b.request('/api/demo/hr',{id:draft.data.approval.id,status:'approved'})).data.status,'approved');
 await login(b,'employee@example.com');const profile=await b.request('/api/demo/employee');assert.equal(profile.data.requests.find(x=>x.id===draft.data.approval.id).status,'approved');
});

test('demo invitations can be accepted without sending email or granting production membership',async t=>{
 const {db,sqlite}=fixture(t),b=browser(db);await login(b);
 assert.equal((await b.request('/api/staff',{action:'invite',email:'someone@gmail.com',role:'agent'})).status,400);
 const invite=await b.request('/api/staff',{action:'invite',email:'new-agent@example.com',role:'agent'});assert.equal(invite.status,200);
 const token=new URL(invite.data.url).hash.split('=')[1];
 const accepted=await b.request('/api/staff/auth',{action:'accept',token,email:'new-agent@example.com',password:'Fictional staff passphrase 2026'});assert.equal(accepted.status,200);
 assert.equal((await b.request('/api/staff')).data.member.email,'new-agent@example.com');assert.equal((await b.request('/api/staff?view=team')).status,403);
 assert.equal((await b.request('/api/staff/auth',{action:'accept',token,email:'new-agent@example.com',password:'Fictional staff passphrase 2026'})).status,410);
 assert.equal(sqlite.prepare('select count(*) n from staff_members').get().n,0);
});

test('demo rejects forged/expired cookies, cross-origin mutations and allows reset and logout',async t=>{
 const {db,sqlite}=fixture(t),b=browser(db);await login(b);
 assert.equal((await b.request('/api/demo/reset',{},'POST',{origin:'https://other.example'})).status,403);
 const reset=await b.request('/api/demo/reset',{});assert.equal(reset.status,200);assert.equal((await b.request('/api/storefront?view=inbox')).data.total,10);
 assert.equal((await b.request('/api/staff/auth',{action:'logout'})).status,200);assert.equal((await b.request('/api/storefront?view=inbox')).status,403);
 await login(b);sqlite.prepare('update demo_logins set expires_at=0').run();assert.equal((await b.request('/api/storefront?view=inbox')).status,403);
 b.jar.set('__Host-harbor_demo_workspace','f'.repeat(64));assert.equal((await b.request('/api/storefront?view=inbox')).status,401);
});

test('knowledge chats persist per role, sources are real sample passages, and unauthorized document writes fail',async t=>{
 const {db}=fixture(t),b=browser(db);await login(b,'employee@example.com');
 const chats=await b.request('/api/knowledge/v1/chats');assert.equal(chats.data.chats.length,1);
 const history=await b.request(`/api/knowledge/v1/chats/${chats.data.chats[0].id}`);assert.equal(history.data.turns.length,2);
 const chat=await b.request('/api/knowledge/v1/chats',{title:'Leave evidence'});const answer=await b.request('/api/knowledge/v1/answer',{query:'How much annual leave do full-time employees receive?',conversation_id:chat.data.id});assert.equal(answer.data.generation_provider,'demo_extractive');assert.ok(answer.data.sources.length);
 assert.equal((await b.request(`/api/knowledge/v1/chats/${chat.data.id}`)).data.turns.length,1);
 assert.equal((await b.request('/api/knowledge/v1/documents/employee-handbook-2026/permissions',{groups:['hr']})).status,403);
 await login(b);assert.equal((await b.request(`/api/knowledge/v1/chats/${chat.data.id}`)).status,404);
});

test('fictional refund promise has a saved, staff-only quality finding with exact evidence',async t=>{
 const {db}=fixture(t),b=browser(db),other=browser(db);
 await login(b,'employee@example.com');
 const inbox=await b.request('/api/storefront?view=inbox&mode=resolved');
 const row=inbox.data.sessions.find(s=>s.subject==='Refund promise · QA sample');
 const result=await action(b,'review_quality',{sessionId:row.id});
 assert.equal(result.status,200);
 assert.equal(result.data.method,'rules');
 assert.equal(result.data.findings[0].category,'unsupported_promise');
 assert.equal(result.data.findings[0].messages[0].quote,'Your payment has been refunded.');
 assert.equal(result.data.findings[0].policy.quote,'No payment is taken and no product is shipped.');
 const view='/api/storefront?view=inbox&session='+row.id;
 assert.deepEqual((await b.request(view)).data.conversation.qualityReview,result.data);
 assert.equal((await b.request('/api/demo/customer',{sessionId:row.id})).status,200);
 assert.equal((await b.request('/api/storefront')).data.qualityReview,undefined);
 await login(other);
 assert.equal((await other.request(view)).data.conversation.qualityReview,undefined);
});

test('sample inbox triage stays in the demo and leaves the workspace unchanged',async t=>{
 const {db,sqlite}=fixture(t),b=browser(db);await login(b,'employee@example.com');
 const inbox=await b.request('/api/storefront?view=inbox');
 const row=inbox.data.sessions.find(s=>s.customer_name==='Sofia Ramos');
 const before=sqlite.prepare('select version from demo_workspaces').get().version;
 const result=await action(b,'prepare_case_brief',{sessionId:row.id});
 assert.equal(result.status,200);
 assert.equal(result.data.method,'rules');
 assert.equal(result.data.policy.id,'returns');
 assert.match(result.data.reply,/confirm/);
 assert.equal(sqlite.prepare('select version from demo_workspaces').get().version,before);
});
