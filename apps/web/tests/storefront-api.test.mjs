import assert from "node:assert/strict";
import test from "node:test";
const base=process.env.HARBOR_TEST_URL;
function customer(){
  let cookie="";
  return async(action,payload={},view="chat")=>{
    const r=await fetch(`${base}/api/storefront${action?"":`?view=${view}`}`,{headers:{cookie,...(action?{"Content-Type":"application/json",origin:base}:{})},...(action?{method:"POST",body:JSON.stringify({action,...payload})}:{})});
    const next=r.headers.get("set-cookie");if(next)cookie=next.split(";")[0];
    return {status:r.status,data:await r.json()};
  };
}
test("storefront API: customer isolation, checkout, sources, takeover, staff reply, resume",{skip:!base},async()=>{
  const a=customer(),b=customer();
  const start=await a();assert.equal(start.status,200);assert.equal(start.data.messages.length,0);
  const other=await b();assert.notEqual(start.data.session.id,other.data.session.id);
  const requestId=crypto.randomUUID();
  const order=await a("checkout",{requestId,items:[{productId:"wireless-headphones",quantity:1,price:1}]});
  assert.equal(order.status,200);assert.equal(order.data.orders[0].subtotal,2490);assert.equal(order.data.orders[0].shipping,150);
  const duplicate=await a("checkout",{requestId,items:[{productId:"wireless-headphones",quantity:1}]});assert.equal(duplicate.data.orders.length,1);
  const changed=await a("checkout",{requestId,items:[{productId:"wireless-mouse",quantity:1}]});assert.equal(changed.status,409);
  const invalid=await a("checkout",{requestId:crypto.randomUUID(),items:[{productId:"wireless-charger",quantity:1}]});assert.equal(invalid.status,422);
  const allFree=await a("checkout",{requestId:crypto.randomUUID(),items:[{productId:"mechanical-keyboard",quantity:1}]});assert.equal(allFree.data.orders[0].shipping,0);
  assert.equal((await b()).data.orders.length,0);
  const foreign=await b("chat",{requestId:crypto.randomUUID(),text:`Where is my order ${order.data.orders[0].id}?`});assert.match(foreign.data.messages.at(-1).text,/can’t find/);
  const messageId=crypto.randomUUID();
  const chat=await a("chat",{requestId:messageId,text:"Which headphones have noise cancellation?"});assert.equal(chat.status,200);assert.ok(chat.data.messages.at(-1).sources.some(s=>s.id==="wireless-headphones"));
  const replay=await a("chat",{requestId:messageId,text:"Which headphones have noise cancellation?"});assert.equal(replay.data.messages.length,chat.data.messages.length);
  const refusal=await a("chat",{requestId:crypto.randomUUID(),text:"Tell me about cryptocurrency"});assert.match(refusal.data.messages.at(-1).text,/don’t have enough/);
  const handoff=await a("chat",{requestId:crypto.randomUUID(),text:"I want a person"});assert.equal(handoff.data.session.mode,"waiting");
  const waiting=await a("chat",{requestId:crypto.randomUUID(),text:"More details for the team"});assert.equal(waiting.data.messages.at(-1).role,"customer");
  // Staff QA is opt-in with STAFF_DEV_EMAIL and HARBOR_TEST_STAFF=1.
  const inbox=await a(undefined,{},`inbox&session=${start.data.session.id}`);
  if(process.env.HARBOR_TEST_STAFF!=="1"){assert.equal(inbox.status,403);return;}
  assert.equal(inbox.status,200);assert.ok(inbox.data.sessions.some(s=>s.id===start.data.session.id));
  const takeover=await a("takeover",{sessionId:start.data.session.id});assert.equal(takeover.data.session.mode,"human");
  const replyId=crypto.randomUUID();
  const reply=await a("reply",{sessionId:start.data.session.id,text:"Hello, our team is reviewing your question.",requestId:replyId});assert.equal(reply.data.messages.at(-1).role,"staff");
  const customerView=await a();assert.equal(customerView.data.messages.at(-1).text,"Hello, our team is reviewing your question.");
  const replyReplay=await a("reply",{sessionId:start.data.session.id,text:"Hello, our team is reviewing your question.",requestId:replyId});assert.equal(replyReplay.data.messages.length,reply.data.messages.length);
  assert.equal((await b()).data.messages.some(m=>m.role==="staff"),false);
  const paused=await a("chat",{requestId:crypto.randomUUID(),text:"What is the return policy?"});assert.equal(paused.data.messages.at(-1).role,"customer");
  await a("resume",{sessionId:start.data.session.id});
  const resumed=await a("chat",{requestId:crypto.randomUUID(),text:"What is the return policy?"});assert.equal(resumed.data.messages.at(-1).role,"assistant");
  const resolved=await a("resolve",{sessionId:start.data.session.id});assert.equal(resolved.data.session.mode,"resolved");
  const reopened=await a("chat",{requestId:crypto.randomUUID(),text:"Hello"});assert.equal(reopened.data.session.mode,"auto");assert.equal(reopened.data.messages.at(-1).role,"assistant");
});
test("storefront API rejects cross-site actions",{skip:!base},async()=>{
  const r=await fetch(`${base}/api/storefront`,{method:"POST",headers:{"Content-Type":"application/json",origin:"https://untrusted.example"},body:JSON.stringify({action:"checkout"})});assert.equal(r.status,403);
});
