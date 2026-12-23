import "../../../scripts/eval-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const {parseReports,ticketChecks,offlineReview,regressions,consistency}=await import("../app/evals/suite.ts");
test("snapshot is inspectable and contains only complete cases",()=>{
  const reports=parseReports(readFileSync(new URL("../public/evals.json",import.meta.url),"utf8"));
  for(const dataset of ["review_v1","dialogue_v1","support_v1","grades_support_v1","employee","answers"])
    assert.ok(reports.some(r=>r.dataset===dataset));
  assert.throws(()=>parseReports('[{"rows":[]}]'));
  assert.throws(()=>parseReports(JSON.stringify([{...reports[0],rows:[reports[0].rows[0],reports[0].rows[0]]}])));
});
test("resolution rules detect known issues and avoid quoting a customer as staff",()=>{
  const cases=offlineReview().rows;
  for(const id of ["silent","refund","correct","customer","conditional","injection"])
    assert.equal(cases.find(c=>c.id===id).status,"passed");
  assert.equal(cases.find(c=>c.id==="window").turns[0].expected,"policy_error");
});
test("stable outcomes distinguish repeated failures from errors and drift",()=>{
  const row=offlineReview().rows[0];
  assert.equal(consistency([row,{...row,run:2}]),"1/1");
  for(const status of ["failed","error"])assert.equal(consistency([row,{...row,run:2,status}]),"0/1");
  assert.equal(consistency([row]),"—");
});
test("missing cases and formerly passing cases block regressions",()=>{
  const base=offlineReview(), current=structuredClone(base);
  current.rows.shift();current.rows[0].status="failed";
  assert.deepEqual(regressions(current,base).map(c=>c.id),["silent","refund"]);
  assert.throws(()=>regressions(current,{...base,dataset:"other"}));
});
test("ticket checks ignore failed calls and future evidence",()=>{
  const turns=[
    {answer:"TKT-ABCD",evidence:["handoff · error TKT-ABCD"]},
    {answer:"TKT-ABCD",evidence:["handoff · ok TKT-ABCD"]},
    {answer:"TKT-ABCD",evidence:[]}
  ];
  assert.deepEqual(ticketChecks({turns}).map(t=>t.verified),[false,true,true]);
});
test("new failed checks in an already failing scenario are regressions",()=>{
  const base=offlineReview(), current=structuredClone(base);
  base.rows[0].status=current.rows[0].status="failed";
  current.rows[0].turns[0].failed.push("outcome");
  assert.equal(regressions(current,base).length,1);
});

const {criterionTotals,examples,transcript}=await import("../app/evals/suite.ts");
const {mergeFindings,ruleFindings,needsModelReview}=await import("../app/store/quality.ts");
const {score}=await import("../../../scripts/eval-judge.mjs");
test("resolution rules preserve verified evidence when the model misses or duplicates it",()=>{
  for (const row of offlineReview().rows) assert.equal(row.status,"passed",row.name);
  const find=id=>ruleFindings(transcript(examples.find(e=>e[0]===id)));
  assert.equal(needsModelReview(find("silent")),false);
  assert.equal(needsModelReview(find("refund")),true);
  const rules=find("refund");
  assert.equal(mergeFindings(rules,[])[0].origin,"rule");
  assert.equal(mergeFindings(rules,rules).length,1);
  assert.equal(mergeFindings(rules,rules)[0].origin,"both");
  const combined=mergeFindings(rules,find("window"));
  assert.deepEqual(combined.map(f=>f.origin),["rule","model"]);
  assert.equal(mergeFindings(rules,find("both")).length,3);
  assert.deepEqual(ruleFindings([{role:"staff",text:"I never said the return window is 90 days."}]),[]);
});
test("only empathy may be inapplicable, and exclusions never count as passes",()=>{
  const row=offlineReview().rows[0];
  const result={faithful:"pass",hallucinationFree:"pass",correct:"pass",complete:"pass",
    empathy:"not_applicable",professional:"pass",clear:"pass",helpful:"pass",reason:"Neutral question."};
  const grade=changes=>score(row,JSON.stringify({...result,...changes}));
  const neutral=grade({});
  assert.equal(neutral.status,"passed");
  assert.equal(neutral.grades.empathy,null);
  assert.throws(()=>grade({correct:"not_applicable"}));
  assert.throws(()=>grade({complete:undefined}));
  assert.equal(grade({empathy:"fail"}).status,"failed");
  assert.deepEqual(criterionTotals([neutral,grade({empathy:"pass"}),grade({empathy:"fail"})],"empathy"),
    {passed:1,total:2,excluded:1});
});
