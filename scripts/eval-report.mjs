import "./eval-loader.mjs";
import {grader,independentGrader} from "./eval-judge.mjs";
import {statSync,readFileSync,writeFileSync,existsSync,mkdirSync} from "node:fs";
const {regressions,parseReports,offlineReview,reviewRow,examples,transcript}=await import("../apps/web/app/evals/suite.ts");
const {modelFindings,mergeFindings,needsModelReview,ruleFindings}=await import("../apps/web/app/store/quality.ts");
const {defaultGrokModel,grokJSON}=await import("../apps/web/app/store/grok.ts");

const read = path=>JSON.parse(readFileSync(path,"utf8"));
const failed = checks=>Object.keys(checks).filter(k=>!checks[k]);
function support(path){
  const data=read(path);
  const rows=data.cases.map(c=>{
    const turns=c.turns.map(t=>{
      const r=t.result;
      return {query:t.query,answer:r?.answer??t.error??"",expected:t.expected,actual:t.actual,
        policyMethod:r?.policy_answer?.state==="answered"?r.policy_answer.method:undefined,
        failed:failed(t.checks), evidence:[
          ...(r?.sources??[]).map(s=>s.title+" · p. "+s.page_number+" — "+s.quote),
          ...(r?.steps??[]).filter(s=>s.tool!=="search_knowledge").map(s=>s.tool+" · "+s.status+" "+JSON.stringify(s.result))
        ]};
    });
    return {id:c.id,name:c.name,run:c.repeat,ms:c.latency_ms,turns,failed:failed(c.checks),
      status:turns.some(t=>t.actual==="error")?"error":c.passed?"passed":"failed"};
  });
  const label=data.cases[0].mode==="workflow"?"Workflow":data.model;
  return {label,dataset:data.dataset,date:data.completed_at,rows};
}
const live=process.argv.includes("--judge");
const key=process.env.XAI_API_KEY;
const model=process.env.ATLAS_GENERATION_MODEL||defaultGrokModel;
const judgeModel=process.env.ATLAS_EVAL_JUDGE_MODEL||"gemini-3.5-flash-lite";
async function attempt(row,call){
  try{return await call();}
  catch(error){
    const message=/^Gemini HTTP [0-9]{3}$/.test(error.message)?error.message:"Model or validation error";
    return {...row,status:"error",failed:[message],turns:row.turns};
  }
}
mkdirSync("evals/results",{recursive:true});
const reports=["grok-support","grok-dialogue","workflow","dialogue"].map(k=>"evals/results/"+k+".json")
  .filter(existsSync).map(support);
reports.push(support("portfolio/evidence/gemini-benchmark.json"));
const cache="evals/results/judgments.json";
const inputs=reports.filter(r=>r.label===model);
const signature=JSON.stringify(["rubric_v2",judgeModel,...inputs.map(r=>[r.label,r.dataset,r.date])]);
if(live){
  if(!key||!inputs.length)throw Error("Run the live support benchmark and configure XAI_API_KEY first.");
  const resume=process.argv.includes("--retry-errors")?read(cache):null;
  if(resume&&resume.signature!==signature)throw Error("Cannot retry changed inputs");
  const saved=(label,dataset,id,run)=>resume?.graded.find(r=>r.label===label&&r.dataset===dataset)
    ?.rows.find(row=>row.id===id&&row.run===run&&row.status!=="error");
  const judges=[
    [judgeModel+" · independent",independentGrader(process.env.GEMINI_API_KEY,judgeModel)],
    [model+" · self-grade",grader(grokJSON,key,model)]
  ];
  const review={label:model+" + rules",dataset:"review_v1",date:new Date().toISOString(),rows:[]};
  const raw={...review,label:model+" alone",rows:[]};
  for(const example of examples){
    const messages=transcript(example);
    const empty=reviewRow(example,[]);
    empty.turns[0].actual="Unavailable";
    const rules=ruleFindings(messages);
    const previous=saved(review.label,review.dataset,empty.id,1);
    const priorModel=saved(raw.label,raw.dataset,empty.id,1);
    if(previous&&priorModel){
      review.rows.push(previous);
      raw.rows.push(priorModel);
      continue;
    }
    let ai;
    const standalone=await attempt(empty,async()=>{
      ai=await modelFindings(messages,key,model);
      return reviewRow(example,ai);
    });
    raw.rows.push(standalone);
    const combined=!needsModelReview(rules)?reviewRow(example,rules):
      ai?reviewRow(example,mergeFindings(rules,ai)):standalone;
    review.rows.push(combined);
    console.log("Review",example[0],combined.status);
  }
  const graded=[review,raw];
  for(const input of inputs){
    const runs=await Promise.all(judges.map(async ([label,grade])=>{
      const rows=[];
      for(const row of input.rows){
        if(row.status==="error"||!row.turns.some(t=>t.answer))continue;
        const cached=saved(label,"grades_"+input.dataset,row.id,row.run);
        if(cached){rows.push(cached);continue;}
        const result=await attempt(row,()=>grade(row));
        rows.push(result);
        console.log(label,row.id,result.status,result.failed.join(","));
      }
      return {...input,label,dataset:"grades_"+input.dataset,rows};
    }));
    graded.push(...runs.filter(run=>run.rows.length));
  }
  if(graded.some(r=>r!==raw&&r.rows.some(c=>c.status==="error")))process.exitCode=1;
  writeFileSync(cache,JSON.stringify({signature,graded}));
}
if(existsSync(cache)&&read(cache).signature===signature)reports.push(...read(cache).graded);
reports.push(offlineReview());
for(const name of ["live-grok","latest","live-gemini"]){
  const file="evals/employee/results/"+name+".json";
  if(!existsSync(file))continue;
  const data=read(file);
  const rows=data.scenarios.map(s=>{
    const checks=Object.fromEntries(Object.entries(s).filter(([key])=>["completed","tool_selection_correct"].includes(key)));
    return {id:s.name,name:s.name.replaceAll("_"," "),run:1,ms:s.latency_ms,
      status:s.skipped?"skipped":s.error_type?"error":s.passed?"passed":"failed",failed:failed(checks),
      turns:[{query:s.query||s.name.replaceAll("_"," "),answer:s.answer||s.reason||s.error_type||"",expected:s.required||"pass",actual:s.stop_reason||(s.skipped?"skipped":s.passed?"pass":"fail"),
        failed:[],evidence:(s.tools||[]).map(tool=>"Tool · "+tool)}]};
  });
  reports.push({label:data.live_model_evaluation?data.provider:"Workflow",date:statSync(file).mtime.toISOString(),dataset:"employee",rows});
}
for(const [name,dataset] of [["semantic_hybrid_baseline","golden_v1"],["semantic_paraphrases","semantic_v1"],["lexical_paraphrases","semantic_v1"],["semantic_hybrid_answer_baseline","answers"]]){
  const file="evals/results/"+name+".json";
  if(!existsSync(file))continue;
  const data=read(file);
  const gold=readFileSync("evals/datasets/"+(dataset==="answers"?"golden_v1":dataset)+".jsonl","utf8").split("\n").filter(s=>s.trim()).map(s=>JSON.parse(s));
  const rows=data.cases.map(c=>{
    if(c.metrics&&c.should_refuse)return null;
    const ref=gold.find(g=>g.id===c.id);
    const checks=c.metrics?{top_five:c.metrics.recall_at_5===1}:
      {answer_state:c.state_correct,...(c.expected_refusal?{}:{citations:c.citation_precision===1&&c.citation_recall===1})};
    return {id:c.id,name:c.question||ref.question,run:1,status:failed(checks).length?"failed":"passed",failed:failed(checks),
      turns:[{query:ref.question,expected:ref.should_refuse?"Refuse":ref.expected_answer,actual:c.state||(c.retrieved.length?"Retrieved":"Empty"),
        answer:c.answer||"",failed:[],evidence:(c.retrieved||c.cited_sources).map(s=>s.document_id+" · p. "+s.page)}]};
  });
  reports.push({label:name.startsWith("lexical")?"Keyword":"Hybrid",dataset,date:data.created_at,rows:rows.filter(Boolean)});
}

const output=JSON.stringify(reports);
parseReports(output);
const checkOffline=process.argv.includes("--check-offline");
if(checkOffline||process.argv.includes("--check-live")){
  const baseline=parseReports(readFileSync("apps/web/public/evals.json","utf8"));
  for(const base of baseline){
    const offline=["Review rules","Workflow"].includes(base.label);
    if(checkOffline?!offline:(!base.label.startsWith("grok")&&!base.label.endsWith(" · independent")))continue;
    if(base.label.endsWith(" alone"))continue;
    const current=reports.find(r=>r.dataset===base.dataset&&r.label===(base.dataset==="review_v1"&&base.label===model?model+" + rules":base.label));
    const lost=current?regressions(current,base):base.rows;
    if(!current||lost.length){
      console.error("Regression or missing report",base.dataset,base.label,lost.map(c=>c.id+" #"+c.run));
      process.exitCode=1;
    }
  }
}
writeFileSync("evals/results/dashboard.json",output);
if(process.argv.includes("--snapshot")){
  const path="apps/web/public/evals.json";
  const previous=existsSync(path)?parseReports(readFileSync(path,"utf8")):[];
  const preserved=previous.filter(p=>!reports.some(r=>r.dataset===p.dataset&&r.label===p.label));
  writeFileSync(path,JSON.stringify([...reports,...preserved]));
}
for(const r of reports)console.log(r.dataset,r.label,r.rows.filter(c=>c.status==="passed").length+"/"+r.rows.length,"errors",r.rows.filter(c=>c.status==="error").length);
if(process.argv.includes("--strict")&&reports.some(r=>r.rows.some(c=>c.status!=="passed")))process.exitCode=1;
