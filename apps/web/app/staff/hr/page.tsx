"use client";
import { useEffect,useState } from "react";
import { StaffGate } from "../StaffGate";
import type { LeaveDraft } from "../../employee-client";
import "../../store/storefront.css";
import "../../inbox/operations.css";
import "../../demo/demo.css";
export default function LeaveReview(){return <StaffGate>{member=>member.role==="admin"?<Reviews/>:<main className="demo-employee"><h1>Administrator access required</h1><a href="/employee">Employee portal</a></main>}</StaffGate>;}
function Reviews(){
  const [requests,setRequests]=useState<(LeaveDraft&{email:string})[]>([]),[error,setError]=useState("");
  async function load(){try{const r=await fetch("/api/demo/hr",{cache:"no-store"}),d=await r.json() as {requests:typeof requests;error?:string};if(!r.ok)throw new Error(d.error||"Could not load leave requests.");setRequests(d.requests);}catch(e){setError(e instanceof Error?e.message:"Could not load requests.");}}
  useEffect(()=>{void load();},[]);
  async function review(id:string,status:string){try{const r=await fetch("/api/demo/hr",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,status})}),d=await r.json() as {error?:string};if(!r.ok)throw new Error(d.error||"Could not review request.");setError("");await load();}catch(e){setError(e instanceof Error?e.message:"Could not review request.");}}
  return <main className="hb-store demo-employee"><header><div><a href="/staff/analytics">← Performance & quality</a><h1>Leave reviews</h1><p>Simulated HR decisions for this browser’s fictional employee requests.</p></div><a href="/employee">Employee portal</a></header>{error&&<p role="alert">{error}</p>}{!requests.length&&<p>No submitted requests yet. Switch to employee, prepare a draft and confirm it.</p>}{requests.map(r=><article className="ops-card" key={r.id}><h2>{r.email} · {r.leave_type} leave</h2><p>{r.start_date} to {r.end_date} · {r.working_days} working days</p><p>{r.reason}</p><strong>{r.status}</strong>{r.status==="pending"&&<div><button className="hb-button" onClick={()=>void review(r.id,"approved")}>Approve simulated leave</button><button className="hb-button" onClick={()=>void review(r.id,"rejected")}>Reject request</button></div>}</article>)}</main>;
}
