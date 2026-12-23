"use client";
import { useEffect,useState } from "react";
import { demoAccounts } from "./accounts";
import "./demo.css";
type Status={demo:boolean;member:{email:string;role:string}|null};
export function DemoBanner(){
  const [expanded, setExpanded] = useState(false);
  const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{fetch("/api/demo/status",{cache:"no-store"}).then(async r=>r.ok?await r.json() as Status:null).then(setStatus).catch(()=>{});},[]);
  async function run(path:string,body:object,next:string){setBusy(true);setError("");try{const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),d=await r.json() as {error?:string};if(!r.ok)throw new Error(d.error||"Could not update demo.");location.assign(next);}catch(e){setError(e instanceof Error?e.message:"Could not update demo.");setBusy(false);}}
  if(!status?.demo)return null;
  return <aside className="demo-banner" aria-label="Fictional demo workspace"><div><strong>Demo workspace</strong>
    <button className="demo-toggle" aria-expanded={expanded} aria-controls="demo-controls" onClick={() => setExpanded(!expanded)}>
      {expanded ? "Hide controls" : "Controls"} <span aria-hidden="true">{expanded ? "−" : "+"}</span>
    </button>
    <span>Samples refresh daily on Manila time. Your changes stay in this browser’s seven-day demo.</span></div><nav id="demo-controls" aria-label="Demo controls">{!/^\/(inbox|employee|support|staff\/(analytics|team|hr))\/?$/.test(location.pathname)&&<a href="/inbox">Staff workspace</a>}{demoAccounts.map(a=><button key={a.role} disabled={busy} onClick={()=>void run("/api/demo/login",a,a.role==="admin"?"/staff/analytics":"/employee")}>Switch to {a.role==="admin"?"admin":"employee"}</button>)}<button disabled={busy||!status.member} onClick={()=>void run("/api/demo/reset",{},location.pathname)}>Refresh samples for today</button><button disabled={busy} onClick={()=>void run("/api/demo/exit",{},"/staff")}>Exit demo</button></nav>{error&&<p role="alert">{error}</p>}</aside>;
}
export function DemoLogins(){
  const [busy,setBusy]=useState(""),[error,setError]=useState("");
  async function enter(account:typeof demoAccounts[number]){setBusy(account.role);setError("");try{const r=await fetch("/api/demo/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(account)}),data=await r.json() as {error?:string};if(!r.ok)throw new Error(data.error||"Demo sign-in failed.");location.assign(account.role==="admin"?"/staff/analytics":"/employee");}catch(e){setError(e instanceof Error?e.message:"Demo sign-in failed.");setBusy("");}}
  return <section className="demo-logins" aria-label="Test accounts"><span className="hb-eyebrow">TRY THE COMPLETE WORKFLOW</span><h2>Explore with a test account.</h2><p>Sample conversations, resolved cases, return reviews and team activity are ready to try. Each browser gets its own fictional data.</p><div className="demo-login-grid">{demoAccounts.map(a=><article key={a.email}><strong>{a.role==="admin"?"Administrator":"Employee"}</strong><code>{a.email}</code><code>{a.password}</code><button className="hb-button hb-button-dark" disabled={!!busy} onClick={()=>void enter(a)}>{busy===a.role?"Opening…":`Try ${a.role==="admin"?"admin":"employee"} account`}</button></article>)}</div>{error&&<p role="alert" className="hs-error">{error}</p>}<p className="hs-hint">These public credentials open only the demo workspace. Email, payments, deliveries, returns and HR review are simulated.</p></section>;
}
