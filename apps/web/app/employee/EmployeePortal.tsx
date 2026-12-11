"use client";
import { useEffect,useState } from "react";
import { StaffGate } from "../staff/StaffGate";
import { EmployeeAgent } from "../EmployeeAgent";
import type { LeaveDraft } from "../employee-client";
import "../store/storefront.css";
import "../inbox/operations.css";
import "../demo/demo.css";
type Summary={name:string;balance:{annual:number;sick:number};requests:LeaveDraft[]};
export function EmployeePortal(){return <StaffGate>{()=> <Portal/>}</StaffGate>;}
function Portal(){
  const [summary,setSummary]=useState<Summary|null>(null),[error,setError]=useState("");
  useEffect(()=>{let active=true;async function load(){try{const r=await fetch("/api/demo/employee",{cache:"no-store"});if(!r.ok)throw new Error("This sample employee portal is available with a demo account. Open the knowledge workspace for your staff account.");const d=await r.json() as Summary;if(active){setSummary(d);setError("");}}catch(e){if(active)setError(e instanceof Error?e.message:"Could not load employee profile.");}}void load();const t=setInterval(load,5000);return()=>{active=false;clearInterval(t);};},[]);
  return <main className="hb-store demo-employee"><header><div><span className="hb-eyebrow">YOUR EMPLOYEE WORKSPACE</span><h1>{summary?`Hello, ${summary.name.split(" ")[0]}.`:"Your workday, connected."}</h1><p>Review your leave, find company policies, and prepare requests.</p></div><nav><a href="/inbox">Support inbox</a><a href="/knowledge">Knowledge & documents</a><a href="/staff">My account</a></nav></header>{error&&<p role="alert">{error}</p>}{summary&&<><div className="ops-summary"><article className="ops-metric"><small>Annual leave remaining</small><strong>{summary.balance.annual} days</strong></article><article className="ops-metric"><small>Sick leave remaining</small><strong>{summary.balance.sick} days</strong></article><article className="ops-metric"><small>Pending requests</small><strong>{summary.requests.filter(r=>r.status==="pending").length}</strong></article></div><section className="ops-card"><h2>My leave requests</h2><p>Sample balances include past approved leave. Confirmed new requests reserve days while awaiting simulated HR review.</p><div className="ops-table-wrap"><table><thead><tr><th>Dates</th><th>Type</th><th>Days</th><th>Status</th><th>Reason</th></tr></thead><tbody>{summary.requests.map(r=><tr key={r.id}><td>{r.start_date} — {r.end_date}</td><td>{r.leave_type}</td><td>{r.working_days}</td><td>{r.status.replaceAll("_"," ")}</td><td>{r.reason}</td></tr>)}</tbody></table></div></section><EmployeeAgent base="/api/knowledge" demo/></>}</main>;
}
