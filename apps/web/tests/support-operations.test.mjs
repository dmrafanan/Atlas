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
  const sent=await shop(owner.cookie,'reply',{sessionId:c.id,requestId,policyId:'returns',text:'I can help.'});assert.equal(sent.status,200);
  assert.equal(sent.data.messages.at(-1).sources[0].id,'returns');
  assert.equal((await shop(owner.cookie,'reply',{sessionId:c.id,requestId,text:'I can help.'})).status,409);
  assert.equal(sent.data.messages.at(-1).staff_email,owner===a?'one@example.com':'two@example.com');
  await shop(owner.cookie,'reply',{sessionId:c.id,requestId,policyId:'returns',text:'I can help.'});assert.equal(sqlite.prepare("select count(*) n from shop_messages where role='staff'").get().n,1);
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

test('return agent and n8n recover a lost create response without creating a duplicate', async t => {
  const {sqlite} = fixture(t);
  const staffCookie = await login(), buyer = await customer(), stranger = await customer();
  const credentials = {out: 'n8n-webhook-test-credential'.padEnd(40,'a'), in: 'atlas-workflow-test-credential'.padEnd(40,'b')};
  const webhook = process.env.ATLAS_TEST_N8N_URL || 'https://n8n.example/webhook/atlas-sandbox-returns';
  Object.assign(globalThis.__staffTestEnv, {
    N8N_RETURN_WEBHOOK_URL: webhook, N8N_RETURN_WEBHOOK_SECRET: credentials.out, ATLAS_N8N_SECRET: credentials.in,
    XAI_API_KEY: process.env.ATLAS_TEST_LIVE_XAI ? process.env.XAI_API_KEY : 'fixture-grok-key',
    XAI_MODEL: process.env.ATLAS_TEST_LIVE_XAI ? process.env.XAI_MODEL : undefined,
  });
  const headers = {authorization: `Bearer ${credentials.in}`, 'content-type': 'application/json'};
  const workflow = (body, auth = headers) => worker.fetch(new Request(`${origin}/api/return-workflow`, {
    method: 'POST', headers: auth, body: JSON.stringify(body),
  }), {}, {waitUntil(){}});
  let allowScheduledDispatch = false;
  if (process.env.ATLAS_TEST_N8N_URL) {
    const {createServer} = await import('node:http');
    const relay = createServer(async (incoming, outgoing) => {
      try {
        let raw = '';
        for await (const chunk of incoming) raw += chunk;
        const input = JSON.parse(raw);
        const response = input.action === 'dispatch' && !allowScheduledDispatch
          ? Response.json({processed:false}) : await workflow(input, incoming.headers);
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(await response.text());
      } catch { outgoing.writeHead(500).end(); }
    });
    await new Promise((resolve, reject) => relay.once('error', reject).listen(18766, '0.0.0.0', resolve));
    t.after(() => new Promise(resolve => relay.close(resolve)));
  }
  const provider = globalThis.fetch;
  const actions = [];
  let dropCreate = true, offline = false;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.x.ai/v1/responses')) {
      if (process.env.ATLAS_TEST_LIVE_XAI) return originalFetch(url, options);
      const evidence = JSON.parse(JSON.parse(options.body).input[1].content).evidence;
      const policy = evidence.find(source=>source.id==='returns');
      const parts = [{text:JSON.stringify({segments:[{text:'Staff reviews returns for defective products.',sourceId:'returns',quote:policy.quote}]})}];
      const payload = JSON.parse(options.body);
      assert.equal(options.headers.Authorization, 'Bearer fixture-grok-key');
      assert.equal(options.redirect, 'error');
      assert.equal(payload.store, false);
      assert.equal(payload.model, 'grok-4.3');
      assert.equal(payload.text.format.strict, true);
      return grokResponse(JSON.parse(parts[0].text));
    }
    if (url !== webhook) return provider(url, options);
    const input = JSON.parse(options.body);
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${credentials.out}`);
    actions.push(input.action);
    if (offline) return new Response(null, {status:503});
    let response;
    if (process.env.ATLAS_TEST_N8N_URL) {
      response = await originalFetch(url, options);
    } else {
      const result = await workflow(input);
      if (!result.ok) return result;
      response = Response.json({...await result.json(),traceId:input.traceId,executionId:String(actions.length)});
    }
    if (dropCreate && input.action === 'create' && response.ok) {
      await response.text();
      dropCreate = false;
      throw new Error('sandbox side effect happened but the HTTP response was lost');
    }
    return response;
  };
  const checkout = await shop(buyer.cookie, 'checkout', {requestId:crypto.randomUUID(),items:[{productId:'wireless-headphones',quantity:1}]});
  const orderId = checkout.data.orders[0].id;
  await shop(staffCookie, 'deliver', {sessionId:buyer.id,orderId});
  const foreign = await message(stranger, `My headphones arrived damaged for ${orderId}`);
  assert.equal(foreign.data.messages.at(-1).method,'return_agent_ineligible');
  assert.equal(foreign.data.tickets.length,0);
  assert.deepEqual(actions,[]);
  const question = await message(buyer, 'My headphones arrived damaged.');
  assert.equal(question.data.messages.at(-1).method,'return_agent_clarification');
  const draft = await message(buyer, orderId);
  assert.equal(draft.data.messages.at(-1).method,'return_agent_draft');
  const investigation = JSON.parse(sqlite.prepare("select detail from shop_events where action='return_agent_draft'").get().detail);
  if (process.env.ATLAS_TEST_LIVE_XAI) t.diagnostic(`Live Grok outcome: ${investigation.modelMethod}`);
  else {
    assert.equal(investigation.modelMethod,'grok_grounded');
    assert.equal(investigation.usage.inputTokens,12);
    assert.match(draft.data.messages.at(-1).text,/Staff reviews returns/);
  }
  const ticket = draft.data.tickets.find(ticket => ticket.kind === 'return');
  assert.equal(ticket.status, 'draft');
  assert.equal(ticket.sources[0].id,'returns');
  assert.deepEqual(actions,['shipment']);
  const approve = () => shop(staffCookie,'review_ticket',{sessionId:buyer.id,ticketId:ticket.id,status:'approved'});
  assert.equal((await approve()).status,409);
  assert.equal((await workflow({action:'dispatch'},{})).status,403);
  assert.equal((await workflow({action:'create',ticketId:ticket.id,leaseId:crypto.randomUUID()})).status,409);
  await shop(buyer.cookie,'confirm_return',{ticketId:ticket.id});
  const approvals = await Promise.all([approve(),approve()]);
  assert.ok(approvals.every(result => result.status===200));
  assert.equal(sqlite.prepare('select count(*) n from return_executions').get().n,1);
  assert.equal(approvals[0].data.tickets.find(t=>t.id===ticket.id).execution_status,'queued');
  assert.equal(sqlite.prepare("select count(*) n from shop_events where action='review_ticket'").get().n,1);

  const dispatches = await Promise.all([workflow({action:'dispatch'}), workflow({action:'dispatch'})]);
  const outcomes = await Promise.all(dispatches.map(r=>r.json()));
  assert.equal(outcomes.filter(outcome=>outcome.processed).length,1);
  assert.equal(outcomes.find(outcome=>outcome.processed).status,'retrying');
  const first = sqlite.prepare('select reference from sandbox_returns').get();
  assert.match(first.reference,/^SBX-/);
  assert.equal((await (await workflow({action:'dispatch'})).json()).processed,false);

  offline = true;
  for (const status of ['retrying','retrying','failed']) {
    sqlite.prepare('update return_executions set next_attempt_at=0').run();
    assert.equal((await (await workflow({action:'dispatch'})).json()).status,status);
  }
  offline = false;
  const recovered = await shop(staffCookie,'retry_return',{sessionId:buyer.id,ticketId:ticket.id});
  assert.equal(recovered.status,200);
  // Simulate a restart after a worker claimed the requeued job.
  sqlite.prepare("update return_executions set status='running',lease_id='expired',lease_until=0").run();
  if (process.env.ATLAS_TEST_N8N_SCHEDULE) {
    allowScheduledDispatch = true;
    const deadline = Date.now()+75_000;
    while (Date.now()<deadline && sqlite.prepare('select status from return_executions').get().status!=='succeeded') {
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    assert.equal(sqlite.prepare('select status from return_executions').get().status,'succeeded','the published n8n schedule dispatches the job');
  } else assert.equal((await (await workflow({action:'dispatch'})).json()).status,'succeeded');
  assert.equal(actions.filter(action=>action==='create').length,1);
  assert.equal(sqlite.prepare('select count(*) n from sandbox_returns').get().n,1);

  const current = await request('/api/storefront',buyer.cookie);
  assert.equal(current.data.tickets.find(t=>t.id===ticket.id).provider_reference,first.reference);
  assert.equal(current.data.executions,undefined);
  assert.equal(current.data.events,undefined);
  const staffView = await request(`/api/storefront?view=inbox&session=${buyer.id}`,staffCookie);
  assert.equal(staffView.data.conversation.executions[0].trace_id,ticket.id);
  const trail = staffView.data.conversation.events.filter(event=>event.action==='return_execution');
  assert.equal(trail.length,5);
  assert.ok(trail.every(event=>JSON.parse(event.detail).traceId===ticket.id));
  assert.ok(!JSON.stringify(trail).includes('headphones'));
});

test('quality review validates Grok evidence and saves one review per resolution for authorized staff',async t=>{
  const {sqlite}=fixture(t),admin=await login(),owner=await agent(admin,'qa@example.com'),other=await agent(admin,'other-qa@example.com'),c=await customer();
  const sessionId=c.id, review=actor=>shop(actor,'review_quality',{sessionId});
  await message(c,'I need a person to ask about my refund.');
  await shop(owner.cookie,'takeover',{sessionId});
  const claim='Your payment has been refunded.';
  await shop(owner.cookie,'reply',{sessionId,text:claim,requestId:crypto.randomUUID()});
  assert.equal((await review(owner.cookie)).status,409);
  await shop(owner.cookie,'resolve',{sessionId});
  assert.equal((await review(c.cookie)).status,403);
  assert.equal((await review(other.cookie)).status,403);
  const provider=globalThis.fetch;
  Object.assign(globalThis.__staffTestEnv,{XAI_API_KEY:'fake-quality-key',XAI_MODEL:'grok-test'});
  let calls=0;
  globalThis.fetch=async (url, options)=>{
    if (!String(url).startsWith('https://api.x.ai/v1/responses')) return provider(url,options);
    calls++;
    const input=JSON.parse(JSON.parse(options.body).input[1].content);
    const ref=input.messages.find(message=>message.text===claim).ref;
    const findings=[{
      category:'unsupported_promise', explanation:'The reply claims a real refund.',
      nextStep:'Clarify the simulated outcome.',
      messages:[{ref,quote:calls===1?'fabricated evidence':claim}],
      policyId:'checkout',policyQuote:'No payment is taken and no product is shipped.',
    }];
    return grokResponse({findings});
  };
  assert.equal((await review(owner.cookie)).status,503);
  assert.equal(sqlite.prepare("select count(*) n from shop_events where action='quality_review'").get().n,0);
  const reviewed=await review(owner.cookie);
  assert.equal(reviewed.status,200);
  assert.equal(reviewed.data.method,'grok');
  assert.equal(reviewed.data.findings.length,1);
  assert.equal(reviewed.data.findings[0].origin,'both');
  assert.equal(reviewed.data.findings[0].messages[0].quote,claim);
  assert.equal(reviewed.data.findings[0].messages[0].role,'staff');
  assert.deepEqual((await review(admin)).data,reviewed.data);
  assert.equal(calls,2);
  const view='/api/storefront?view=inbox&session='+sessionId;
  assert.deepEqual((await request(view,owner.cookie)).data.conversation.qualityReview,reviewed.data);
  assert.equal((await request('/api/storefront',c.cookie)).data.qualityReview,undefined);
  delete globalThis.__staffTestEnv.XAI_API_KEY;
  await message(c,'I still need help.');
  assert.equal((await request(view,owner.cookie)).data.conversation.qualityReview,undefined);
  assert.equal((await review(owner.cookie)).status,409);
});

test('triage brief uses verified case state and keeps the reply behind the staff send action',async t=>{
  const {sqlite,provider}=fixture(t);
  const admin=await login(), owner=await agent(admin,'one@example.com'), other=await agent(admin,'two@example.com');
  const c=await customer();
  const checkout=await shop(c.cookie,'checkout',{requestId:crypto.randomUUID(),items:[{productId:'wireless-headphones',quantity:1}]});
  const orderId=checkout.data.orders[0].id;
  await message(c,`My headphones arrived broken. I need a person for order ${orderId}.`);
  await shop(owner.cookie,'deliver',{sessionId:c.id,orderId});
  const draft=await shop(owner.cookie,'prepare_return',{sessionId:c.id,orderId,reason:'Headphones arrived broken'});
  const ticketId=draft.data.tickets.find(ticket=>ticket.kind==='return').id;
  await shop(c.cookie,'confirm_return',{ticketId});
  const brief=actor=>shop(actor,'prepare_case_brief',{sessionId:c.id});
  assert.equal((await brief(c.cookie)).status,403);
  assert.equal((await brief(other.cookie)).status,403);

  await message(c,'The left earcup is cracked.');
  const messagesBefore=sqlite.prepare('select count(*) n from shop_messages').get().n;
  const caseBrief=await brief(owner.cookie);
  assert.equal(caseBrief.status,200);
  assert.equal(caseBrief.data.method,'rules');
  assert.equal(caseBrief.data.issue.quote,'The left earcup is cracked.');
  assert.ok(caseBrief.data.facts.some(fact=>fact.includes(orderId)&&fact.includes('awaiting staff review')));
  assert.equal(caseBrief.data.policy.id,'returns');
  assert.match(caseBrief.data.reply,/awaiting staff review/);
  assert.equal(sqlite.prepare('select count(*) n from shop_messages').get().n,messagesBefore);

  globalThis.__staffTestEnv.XAI_API_KEY='triage-test-key';
  let quote='My headphones arrived broken.';
  let change=false;
  globalThis.fetch=async (url,options)=>{
    if (!String(url).includes('api.x.ai/v1/responses')) return provider.fetcher(url,options);
    const payload=JSON.parse(options.body);
    const excerpts=JSON.parse(payload.input[1].content);
    assert.equal(excerpts.length,2);
    if(change) await message(c,'The box was damaged too.');
    return grokResponse({ref:1,quote});
  };
  const ai=await brief(owner.cookie);
  assert.equal(ai.data.method,'grok');
  assert.equal(ai.data.issue.quote,quote);
  assert.equal(ai.data.reply,caseBrief.data.reply);
  quote='An invented quotation';
  assert.equal((await brief(owner.cookie)).data.method,'rules');
  change=true;
  assert.equal((await brief(owner.cookie)).status,409);

  const reply=caseBrief.data.reply+' Thanks for your patience.';
  const sent=await shop(owner.cookie,'reply',{sessionId:c.id,text:reply,requestId:crypto.randomUUID()});
  assert.equal(sent.status,200);
  assert.equal((await request('/api/storefront',c.cookie)).data.messages.at(-1).text,reply);
});

function grokResponse(value) {
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',
    content:[{type:'output_text',text:JSON.stringify(value)}]}],usage:{input_tokens:12,output_tokens:7}});
}
