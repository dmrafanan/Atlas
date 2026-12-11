import assert from "node:assert/strict";
import test from "node:test";
import {answerFromKnowledge,products,publicPolicies} from "../app/store/catalog.ts";

test("ANC questions retrieve product specifications without matching order cancellation",()=>{
  const a=answerFromKnowledge("Which headphones have noise cancellation?");
  assert.deepEqual(a.sources.map(s=>s.id),["wireless-headphones"]);
  assert.match(a.text,/Active \(ANC\)/);
});
test("desk recommendations use catalogue records",()=>{
  const a=answerFromKnowledge("What’s good for a desk setup?");
  assert.equal(a.sources.length,3);
  assert.ok(a.sources.every(s=>products.find(p=>p.id===s.id).category==="Workspace"));
});
test("short follow-ups preserve the previous product context",()=>{
  const a=answerFromKnowledge("How long does its battery last?",undefined,["wireless-headphones"]);
  assert.equal(a.sources[0].id,"wireless-headphones");
  assert.match(a.text,/40 hours/);
  assert.deepEqual(answerFromKnowledge("Is it wireless?",undefined,["wireless-headphones"]).sources.map(s=>s.id),["wireless-headphones"]);
  assert.deepEqual(answerFromKnowledge("Is it wireless?","mechanical-keyboard",["wireless-headphones"]).sources.map(s=>s.id),["mechanical-keyboard"]);
});
test("return evidence retains review and approval conditions",()=>{
  const a=answerFromKnowledge("Can I return a damaged item?");
  assert.match(a.text,/30 calendar days/);
  assert.match(a.text,/does not guarantee approval/);
  assert.ok(a.sources.every(s=>publicPolicies.some(p=>p.id===s.id)));
});
test("unsupported topics refuse even from a product page",()=>{
  const a=answerFromKnowledge("Tell me about cryptocurrency","wireless-headphones");
  assert.equal(a.method,"insufficient_evidence");assert.equal(a.sources.length,0);
});
test("staff requests and unsafe products require a handoff",()=>{
  for(const q of ["Can I speak to a person?","My battery is swollen","I need a policy exception"]){assert.equal(answerFromKnowledge(q).handoff,true);}
});
test("catalogue stock and prices stay factual",()=>{
  const a=answerFromKnowledge("Is the wireless charger in stock?");
  assert.match(a.text,/Currently out of stock/);assert.match(a.text,/₱790/);
});
test("budget choices do not include unavailable or over-budget products",()=>{
  const a=answerFromKnowledge("Show products under 2000");
  assert.ok(a.sources.length>0);assert.ok(a.sources.every(s=>{const p=products.find(p=>p.id===s.id);return p.price<=2000&&p.stock>0;}));
});
