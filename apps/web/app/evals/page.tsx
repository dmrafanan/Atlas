"use client";
import {useEffect,useState} from "react";
import {ArrowLeft, Download, Play, Upload} from "lucide-react";
import {criterionTotals,consistency,regressions,ticketChecks,offlineReview,parseReports,type Report,type Row} from "./suite";
import "./evals.css";

const suites=new Map(Object.entries({
  support_v1:"Support agent",dialogue_v1:"Four-turn conversations",review_v1:"Resolution review",
  grades_support_v1:"Answer quality",grades_dialogue_v1:"Dialogue quality",employee:"Employee agent",
  golden_v1:"Retrieval · top five",semantic_v1:"Paraphrases · top five",answers:"Refusals & citations"
}));
const pretty=(name:string)=>name.replaceAll("_"," ").replace(/([A-Z])/g," $1");
const passed=(r:Report)=>r.rows.filter(c=>c.status==="passed").length;
function Details({row}:{row:Row}){
  return <>
    <h3>{row.name}</h3>
    <p data-state={row.status}>{row.status.toUpperCase()} {row.ms!==undefined&&" · "+Math.round(row.ms)+" ms"}</p>
    {row.grades&&<div className="ev-criteria">{Object.entries(row.grades).map(([name,value])=>
      <span key={name} data-state={value===null?"skipped":value?"passed":"failed"}>
        {pretty(name)} · {value===null?"N/A":value?"Pass":"Fail"}</span>)}</div>}
    {row.reason&&<p><b>Model assessment · unverified</b><br/>{row.reason}</p>}
    {ticketChecks(row).map(check=><p key={check.turn+check.id} data-state={check.verified?"passed":"failed"}>
      Turn {check.turn} · {check.id} {check.verified?"appears in a successful tool record.":"has no matching successful tool record."}
    </p>)}
    {!!row.failed.length&&<p data-state="failed">{row.failed.map(pretty).join(" · ")}</p>}
    {row.turns.map((t,i)=><section key={i}>
      <small>Turn {i+1}</small><h4>{t.query}</h4>
      {t.policyMethod&&<small>{t.policyMethod==="extractive"?"Policy excerpt · direct quote":"Cited policy answer · "+t.policyMethod}</small>}
      <p className="ev-answer">{t.answer||"No reply recorded"}</p>
      <div className="ev-pair"><div><small>Expected</small>{t.expected.replaceAll("_"," ")}</div><div><small>Observed</small>{pretty(t.actual)}</div></div>
      {!!t.failed.length&&<p data-state="failed">Failed · {t.failed.map(pretty).join(" · ")}</p>}
      {!!t.evidence.length&&<details><summary>Sources &amp; evidence ({t.evidence.length})</summary>{t.evidence.map((e,j)=><blockquote key={j}>{e}</blockquote>)}</details>}
    </section>)}
  </>;
}

export default function Evaluations(){
  const [reports,setReports]=useState<Report[]>([]),[index,setIndex]=useState(0),[compare,setCompare]=useState(-1);
  const [filter,setFilter]=useState("all"),[search,setSearch]=useState(""),[selected,setSelected]=useState<Row>();
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/evals.json",{signal:controller.signal}).then(r=>r.text()).then(parseReports).then(setReports)
      .catch(()=>{if(!controller.signal.aborted)setNotice("The snapshot could not load. Import dashboard.json or run the review rules.")});
    return ()=>controller.abort();
  },[]);
  function choose(i:number){
    setIndex(i);setCompare(-1);setFilter("all");setSearch("");setSelected(undefined);
  }
  function add(items:Report[]){
    setReports(prev=>[...items,...prev]);choose(0);setNotice("Added "+items.length+" report(s) to this session.");
  }
  const current=reports[index],base=reports[compare];
  const match=(row:Row)=>base?.rows.find(c=>c.id===row.id&&c.run===row.run);
  const lost=base?regressions(current,base):[];
  const shown=current?.rows.filter(c=>(filter==="all"||(filter==="flagged"&&c.grades?.hallucinationFree===false)||filter===c.status||
    (filter==="regressed"&&lost.includes(match(c)!)))&&
    JSON.stringify(c).toLowerCase().includes(search.toLowerCase()))??[];
  const row=selected&&shown.includes(selected)?selected:shown[0];
  const graded=current?.rows.filter(c=>c.grades)??[];
  const metrics=Object.keys(graded[0]?.grades??{});
  const previous=row&&match(row);
  return <main className="ev">
    <header><a href="/portfolio"><ArrowLeft size={16}/> Atlas / Project evidence</a><span>HARBOR ELECTRONICS</span></header>
    <div className="ev-title"><div><h1>AI evaluations</h1><p>Fictional cases · Recorded runs and local checks</p></div>
      <div className="ev-actions">
        <button onClick={()=>add([offlineReview()])}><Play size={15}/> Run review rules</button>
        <label><Upload size={15}/> Import<input type="file" accept=".json" onChange={async e=>{
          const file=e.target.files?.[0];e.target.value="";if(!file)return;
          try{if(file.size>5000000)throw Error();add(parseReports(await file.text()))}
          catch{setNotice("Choose a valid dashboard JSON report under 5 MB.")}
        }}/></label>
        <button disabled={!current} onClick={()=>{
          const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([JSON.stringify([current],null,2)],{type:"application/json"}));
          a.download=current.dataset+".json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
        }}><Download size={15}/> Export</button>
      </div>
    </div>
    <p role="status">{notice||(!current?"Loading results…":"")}</p>
    {current&&<>
      <div className="ev-controls">
        <label>Evaluation<select value={current.dataset} onChange={e=>choose(reports.findIndex(r=>r.dataset===e.target.value))}>
          {[...new Set(reports.map(r=>r.dataset))].map(d=><option key={d} value={d}>{suites.get(d)??d}</option>)}
        </select></label>
        {["Run","Compare with"].map((label,j)=><label key={label}>{label}
          <select value={j?compare:index} onChange={e=>j?(setFilter("all"),setCompare(+e.target.value)):choose(+e.target.value)}>
            {j===1&&<option value={-1}>No comparison</option>}
            {reports.map((r,i)=>r.dataset===current.dataset&&(!j||i!==index)&&<option value={i} key={i}>{r.label} · {r.date.slice(0,16).replace("T"," ")} UTC · #{i+1}</option>)}
          </select></label>)}
      </div>
      <div className="ev-stats">
        {[["Passed",passed(current)+"/"+current.rows.length],["Failed",current.rows.filter(c=>c.status==="failed").length],
          ["Errors / skipped",current.rows.filter(c=>c.status==="error").length+" / "+current.rows.filter(c=>c.status==="skipped").length],
          ["Stable outcomes",consistency(current.rows)]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}
      </div>
      {base&&<p>Comparison · {base.label} passed {passed(base)}/{base.rows.length}. {lost.length} regressions or missing cases. Matched by case and repeat number. Runs may have different coverage.</p>}
      {metrics.length>0&&<><p>{current.label.endsWith(" · independent")?"Independent model assessment":"Model self-assessment"} of conversations with replies. A pass requires every applicable criterion. N/A excludes empathy from scoring when there is no reported problem or distress.</p>
        <p><b>Hallucination flags · {Math.round(100*graded.filter(c=>!c.grades?.hallucinationFree).length/graded.length)}%</b> of graded conversations. Check the records before accepting a flag. The model can misread tool results.</p>
        <div className="ev-metrics">{metrics.map(k=>{
          const {passed:count,total,excluded}=criterionTotals(graded,k);
          return <div key={k}>{pretty(k)} <b>{total?count+"/"+total:"N/A"}</b>
            {excluded>0&&<small>{excluded} N/A</small>}
            {total>0&&<meter min={0} max={total} value={count}/>}</div>
        })}</div></>}
      <div className="ev-browser"><aside>
        <input placeholder="Search cases or replies" aria-label="Search cases" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Filter results" value={filter} onChange={e=>setFilter(e.target.value)}>
          {["all","failed","passed","error","skipped",...(base?["regressed"]:[]),...(graded.length?["flagged"]:[])].map(v=><option key={v} value={v}>{v==="all"?"All results":v==="flagged"?"Hallucination flags":v}</option>)}
        </select>
        <small>{shown.length} results</small>
        <div className="ev-list">{shown.map(c=><button key={c.id+"-"+c.run} aria-pressed={row===c} onClick={()=>setSelected(c)}>
          <span data-state={c.status}>{c.status} · Run {c.run}</span>{c.name}
        </button>)}</div>
      </aside><article>{row?<><Details row={row}/>{base&&<details className="ev-other"><summary>Compare with {base.label} · {previous?.status??"No matching run"}</summary>{previous&&<Details row={previous}/>}</details>}</>:<p>No matching cases.</p>}</article></div>
    </>}
    <footer>Stable outcomes count repeated cases with the same actions and result every time, including consistent failures. Run <code>make eval-suite</code> locally for fresh workflow checks and import <code>evals/results/dashboard.json</code>. Live runs use <code>make eval-live</code> and may incur API charges.</footer>
  </main>;
}
