"use client";
import type { Source } from "../store/catalog";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Bell, CheckCircle2, MessageCircle, RefreshCw, Send } from "lucide-react";
import { shopRequest, ShopRequestError, returnExecutionLabels, type ReturnExecution, type SupportTicket, type StaffChatSnapshot, type InboxRow } from "../store/types";
import { money } from "../store/catalog";
import { StaffGate } from "../staff/StaffGate";
import { SupportTriage } from "./SupportTriage";
import { SupportQualityReview } from "./SupportQualityReview";
import type { StaffMember } from "../staff/client";
import "../store/storefront.css";
import "./inbox.css";
import "./operations.css";

type InboxResponse={sessions:InboxRow[];conversation?:StaffChatSnapshot;hasMore:boolean;total:number;waiting:number;members:{user_id:string;email:string}[]};
const label=(mode:string)=>({auto:"Assistant active",waiting:"Needs a person",human:"Staff handling",resolved:"Resolved"}[mode]||mode);
export function InboxApp({cases=false}:{cases?:boolean}){return <StaffGate>{member=><Workspace member={member} cases={cases}/>}</StaffGate>;}
function Workspace({member,cases}:{member:StaffMember;cases:boolean}){
  const [data,setData]=useState<InboxResponse|null>(null),[selected,setSelected]=useState(""),[conversation,setConversation]=useState<StaffChatSnapshot|null>(null);
  const [mode,setMode]=useState("all"),[search,setSearch]=useState(""),[mine,setMine]=useState(false),[page,setPage]=useState(0);
  const [policy,setPolicy]=useState<Source>(), [share,setShare]=useState(false);
  const [draft,setDraft]=useState(""),[note,setNote]=useState(""),[tags,setTags]=useState(""),[priority,setPriority]=useState("normal"),[reason,setReason]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[notifications,setNotifications]=useState(false);
  const openedSample=useRef(false);
  const thread=useRef<HTMLElement>(null);
  const lastRow = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!window.matchMedia("(max-width: 700px)").matches) return;
    const target = selected ? thread.current : lastRow.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: selected ? "start" : "center" });
  }, [selected]);
  const current=useRef(""),pending=useRef<{text:string;id:string;session:string;policyId?:string}|null>(null),waiting=useRef(0),log=useRef<HTMLDivElement>(null);
  useEffect(()=>{current.current=selected;},[selected]);
  const refresh=useCallback(async()=>{
    const params=new URLSearchParams({q:search,mode,page:String(page),mine:mine?'1':'0',...(selected?{session:selected}:{})});
    try{const result=await shopRequest<InboxResponse>(undefined,{},`inbox&${params}`);if(current.current!==selected)return;
      if(result.waiting>waiting.current){setNotice(`${result.waiting} conversations need a person.`);if(notifications&&document.hidden&&Notification.permission==='granted')new Notification('Harbor support',{body:'A customer is waiting for the team.'});}
      if(!openedSample.current && member.user_id.startsWith("demo:") && result.sessions.length){
        openedSample.current=true;
        if(!selected)choose((cases && result.sessions.find(row=>row.tags?.includes("return"))) || result.sessions[0]);
      }
      waiting.current=result.waiting;setData(result);if(result.conversation)setConversation(result.conversation);setError("");
    }catch(e){if(e instanceof ShopRequestError&&e.status===403){setConversation(null);setSelected("");}setError(e instanceof Error?e.message:'The inbox is unavailable.');}
  },[selected,search,mode,page,mine,notifications,cases,member.user_id]);
  useEffect(()=>{const start=setTimeout(refresh,0);const timer=setInterval(refresh,5000);return()=>{clearTimeout(start);clearInterval(timer);}},[refresh]);
  useEffect(()=>{log.current?.scrollTo({top:log.current.scrollHeight,behavior:'smooth'});},[conversation?.messages.length]);
  async function act(action:string,payload:Record<string,unknown>={}){
    if(!selected||busy)return;setBusy(true);setError("");
    try{setConversation(await shopRequest<StaffChatSnapshot>(action,{sessionId:selected,...payload}));await refresh();setNotice('Saved.');}
    catch(e){setError(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}
  }
  async function reply(e:FormEvent){e.preventDefault();if(!draft.trim())return;const policyId=share?policy?.id:undefined;const request=pending.current?.text===draft&&pending.current.policyId===policyId&&pending.current.session===selected?pending.current:{policyId,text:draft,id:crypto.randomUUID(),session:selected};pending.current=request;
    setBusy(true);try{setConversation(await shopRequest<StaffChatSnapshot>('reply',{sessionId:selected,text:draft,policyId,requestId:request.id}));setDraft('');setPolicy(undefined);setShare(false);pending.current=null;await refresh();}catch(e){setError(e instanceof Error?e.message:'Could not send reply.');}finally{setBusy(false);}}
  function choose(row:InboxRow){setSelected(row.id);setConversation(null);setDraft('');setPolicy(undefined);setShare(false);setNote('');setReason('');setTags(JSON.parse(row.tags||'[]').join(', '));setPriority(row.priority||'normal');}
  const triageVersion = conversation && JSON.stringify([
    conversation.session.revision,
    conversation.session.mode,
    conversation.messages.length,
    conversation.messages.at(-1)?.id,
    conversation.orders.map(order => [order.id, order.status]),
    conversation.tickets.map(ticket => [ticket.id, ticket.status, ticket.execution_status]),
  ]);
  return (
    <main className="hi-main"><header className="hi-header"><strong>{cases?'Orders & cases':'Live inbox'}</strong><div><button className="hi-action" onClick={async()=>{if(!('Notification' in window)){setNotice('Browser notifications are unavailable.');return;}const p=await Notification.requestPermission();setNotifications(p==='granted');setNotice(p==='granted'?'Notifications enabled while this workspace is open.':'Notifications were not enabled.');}}><Bell size={15}/>{notifications?'Notifications on':'Enable notifications'}</button><button className="hb-icon" aria-label="Refresh inbox" onClick={()=>void refresh()}><RefreshCw size={16}/></button></div></header>
      <div className="hi-heading"><div><span className="hb-eyebrow">A CLEAR NEXT STEP.</span><h1>{cases?'Every order. Every case.':'Good conversations.'}</h1><p>{member.role==='admin'?'Oversee all conversations and the team.':'Your assigned conversations and the unassigned queue.'}</p></div><div className="hi-waiting-count"><strong>{data?.waiting||0}</strong> waiting</div></div>
      {error&&<p className="hi-error" role="alert">{error}</p>}<p className="ops-status" role="status">{notice}</p>
      <div className="ops-filters"><label>Search conversations<input value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="Message, tag or reference"/></label><label>Status<select value={mode} onChange={e=>{setMode(e.target.value);setPage(0);}}>{['all','waiting','human','auto','resolved'].map(m=><option key={m} value={m}>{m==='all'?'All statuses':label(m)}</option>)}</select></label><label className="ops-check"><input type="checkbox" checked={mine} onChange={e=>{setMine(e.target.checked);setPage(0);}}/>Assigned to me</label></div>
      <div className={`hi-inbox ops-inbox ${selected?"hi-has-selection":""}`}><section className="hi-list" aria-label="Customer conversations"><div className="hi-list-heading"><strong>{data?.total??'…'} conversations</strong></div>{data?.sessions.map(row=><button className={`hi-conversation ${selected===row.id?'hi-active':''}`} key={row.id} disabled={busy} onClick={event => { lastRow.current = event.currentTarget; choose(row); }}><span><strong>{row.customer_name||`Visitor ${row.id.slice(0,6).toUpperCase()}`} <small>{row.priority!=='normal'?row.priority:''}</small></strong><p>{row.subject&&<b>{row.subject} · </b>}{row.preview}</p><span className={`hi-mode hi-mode-${row.mode}`}>{label(row.mode)}</span><small>{row.assigned_email||'Unassigned'}</small></span></button>)}{data&&!data.sessions.length&&<p className="hi-no-conversations">No conversations match these filters.</p>}<div className="ops-pagination"><button disabled={!page||busy} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button disabled={!data?.hasMore||busy} onClick={()=>setPage(p=>p+1)}>Next</button></div></section>
        <section ref={thread} tabIndex={-1} className="hi-thread" aria-label="Selected conversation"><button className="hi-back-to-list" disabled={busy} onClick={()=>{setSelected("");setConversation(null);}}><ArrowLeft size={18}/>All conversations</button>{!selected?<div className="hi-thread-empty"><MessageCircle size={36}/><h2>Choose a conversation.</h2><p>Messages, orders, return requests and the case history live together here.</p></div>:!conversation?<p className="hi-no-conversations">Loading conversation…</p>:<><header className="hi-thread-header"><strong>{conversation.session.customer_name||`Visitor ${selected.slice(0,6).toUpperCase()}`}</strong><div><button className="hi-action" disabled={busy} onClick={()=>void act('takeover')}>Take over</button><button className="hi-action" disabled={busy} onClick={()=>void act('resume')}>Resume assistant</button><button className="hi-action" disabled={busy||conversation.session.mode==='resolved'} onClick={()=>void act('resolve')}><CheckCircle2 size={13}/>Resolve</button></div></header><div className="hi-thread-notice">{label(conversation.session.mode)} · Your reply is visible to the customer and pauses the assistant.</div>
          <div className="hi-thread-log" ref={log}>{conversation.messages.map(m=><article className={`hi-message hi-message-${m.role}`} key={m.id} id={`case-message-${m.id}`} tabIndex={-1}><small>{m.role==='customer'?'Customer':m.role==='staff'?m.staff_email||'Staff (legacy reply)':'Harbor assistant'}<span>{new Date(m.created_at).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'})}</span></small><p>{m.text}</p>{!!m.sources.length&&<details><summary>Supporting evidence</summary>{m.sources.map(s=><blockquote key={s.id}><strong>{s.title}</strong><p>{s.quote}</p></blockquote>)}</details>}</article>)}</div>
          {conversation.session.mode !== "resolved" && triageVersion && <SupportTriage
            key={conversation.session.id} sessionId={conversation.session.id} version={triageVersion}
            canInsert={!busy && !draft.trim()} insertReply={(text, source) => {
              setPolicy(source);setShare(false);
              setDraft(text);
              document.getElementById("staff-reply")?.focus();
            }}/>}
          <form className="hi-reply" onSubmit={reply}><label htmlFor="staff-reply">Reply to customer</label><textarea id="staff-reply" value={draft} maxLength={2000} onChange={e=>{setDraft(e.target.value);if(!e.target.value.trim()){setShare(false);setPolicy(undefined);}}} disabled={busy}/>
            {policy && <aside className="reply-policy">
              <label><input type="checkbox" checked={share} disabled={busy} onChange={e=>setShare(e.target.checked)}/>
                Share “{policy.title}” with the customer</label>
              <p>{policy.quote}</p>
            </aside>}
            <button className="hb-button hb-button-dark" disabled={busy||!draft.trim()}><Send size={15}/>{busy?'Saving…':'Send reply'}</button></form>
        </>}</section>
      </div>
      {conversation?.session.mode === "resolved" && conversation.session.resolved_at &&
        <SupportQualityReview key={`${conversation.session.id}:${conversation.session.resolved_at}`}
          sessionId={conversation.session.id} savedReview={conversation.qualityReview?.resolvedAt === conversation.session.resolved_at ? conversation.qualityReview : undefined}/>}
      {conversation&&<div className="ops-details"><section className="ops-card"><h2>Case details</h2><label>Assigned agent<select aria-label="Assigned agent" value={conversation.session.assigned_to||''} disabled={busy} onChange={e=>void act('assign',{assignee:e.target.value||null})}><option value="">Unassigned</option>{data?.members.filter(m=>member.role==='admin'||m.user_id===member.user_id||m.user_id===conversation.session.assigned_to).map(m=><option key={m.user_id} value={m.user_id}>{m.email}</option>)}</select></label>{!conversation.session.assigned_to&&<button disabled={busy} onClick={()=>void act('assign',{assignee:member.user_id})}>Assign to me</button>}<form onSubmit={e=>{e.preventDefault();void act('metadata',{priority,tags:tags.split(',').map(s=>s.trim()).filter(Boolean)});}}><label>Priority<select value={priority} onChange={e=>setPriority(e.target.value)}>{['normal','high','urgent'].map(p=><option key={p}>{p}</option>)}</select></label><label>Tags, separated by commas<input value={tags} onChange={e=>setTags(e.target.value)} maxLength={240}/></label><button disabled={busy}>Save case details</button></form><h3>Internal notes</h3><form onSubmit={e=>{e.preventDefault();void act('note',{text:note,requestId:crypto.randomUUID()});setNote('');}}><label>Only visible to staff<textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label><button disabled={busy||!note.trim()}>Add internal note</button></form>{conversation.notes?.map(n=><blockquote key={n.id}><small>{n.staff_email} · {new Date(n.created_at).toLocaleString('en-PH')}</small><p>{n.text}</p></blockquote>)}</section>
        <section className="ops-card"><h2>Orders & return drafts</h2>{conversation.session.customer_name&&<button className="demo-customer-button" disabled={busy} onClick={async()=>{setBusy(true);try{const r=await fetch("/api/demo/customer",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sessionId:selected})});if(!r.ok)throw new Error("Could not open customer view.");location.assign("/");}catch(e){setError(e instanceof Error?e.message:"Could not open customer view.");setBusy(false);}}}>Open this customer’s view</button>}{!conversation.orders.length&&<p>No orders in this customer session.</p>}{conversation.orders.map(o=><article className="ops-order" key={o.id}><strong>{o.id}</strong><p>{o.items.map(i=>`${i.name} × ${i.quantity}`).join(', ')}</p><p>{money(o.subtotal+o.shipping)} · {o.status}</p>{!o.delivered_at&&<button disabled={busy} onClick={()=>void act('deliver',{orderId:o.id})}>Mark delivered in demo</button>}{o.delivered_at&&<button disabled={busy||reason.trim().length<5} onClick={()=>void act('prepare_return',{orderId:o.id,reason})}>Prepare return draft</button>}</article>)}<label>Issue description<textarea value={reason} maxLength={1500} onChange={e=>setReason(e.target.value)} placeholder="Customer confirms the draft in My orders."/></label><p>All order updates and returns are simulated. Customer confirmation is required before staff review.</p><h3>Tickets</h3>{conversation.tickets.map(t=><article className="ops-order" key={t.id}><strong>{t.kind==='return'?'Return':'Human handoff'} · {t.status}</strong><small>{t.order_id}</small><p>{t.reason}</p><ReturnExecutionDetails ticket={t} execution={conversation.executions?.find(e=>e.ticket_id===t.id)} busy={busy} retry={()=>void act("retry_return",{ticketId:t.id})}/>{t.sources.map(s=><details key={s.id}><summary>{s.title}</summary><p>{s.quote}</p></details>)}{t.status==='draft'&&<p>Awaiting customer confirmation.</p>}{t.status==='pending'&&(t.kind==='return'?<div><button disabled={busy} onClick={()=>void act('review_ticket',{ticketId:t.id,status:'approved'})}>Approve simulated return</button><button disabled={busy} onClick={()=>void act('review_ticket',{ticketId:t.id,status:'rejected'})}>Reject request</button></div>:<button disabled={busy} onClick={()=>void act('review_ticket',{ticketId:t.id,status:'resolved'})}>Complete handoff ticket</button>)}</article>)}</section>
        <section className="ops-card"><h2>Activity & feedback</h2>{conversation.feedback.map((f,i)=><p key={i}>{f.message_id?'Answer':'Resolution'} rating: {f.rating}/5 {f.comment}</p>)}{conversation.events?.map(e=><p key={e.id}><strong>{e.action.replaceAll('_',' ')}</strong><br/><small>{e.actor_email||'Customer / assistant'} · {new Date(e.created_at).toLocaleString('en-PH')}</small>{e.detail&&(e.action.startsWith('return_')||e.action==='review_ticket')&&<ReturnEventDetail detail={e.detail}/>}</p>)}</section></div>}
    </main>);
}

function ReturnExecutionDetails({ticket, execution, busy, retry}: {
  ticket: SupportTicket; execution?: ReturnExecution; busy: boolean; retry: () => void;
}) {
  if (!ticket.execution_status || !execution) return null;
  return <div>
    <p>{returnExecutionLabels[ticket.execution_status]}{ticket.provider_reference && ` · ${ticket.provider_reference}`}</p>
    <small>Trace {execution.trace_id} · {execution.attempts} attempts</small>
    {execution.last_error && <p>Last error: {execution.last_error}</p>}
    {ticket.execution_status === "retrying" && <p>Next attempt after {new Date(execution.next_attempt_at).toLocaleString("en-PH")}</p>}
    {ticket.execution_status === "failed" && <button disabled={busy} onClick={retry}>Retry sandbox return</button>}
  </div>;
}

function ReturnEventDetail({detail}: {detail: string}) {
  const event = JSON.parse(detail) as { traceId?: string; status?: string; attempt?: number; executionIds?: string[]; latencyMs?: number; shipment?: {status: string; executionId?: string}; modelMethod?: string };
  if (!event.traceId) return null;
  return <><br/><small>
    {event.traceId}{event.attempt && ` · Attempt ${event.attempt}`}
    {event.status && ` · ${returnExecutionLabels[event.status] || event.status}`}
    {event.executionIds?.length ? ` · n8n ${event.executionIds.join(", ")}` : ""}
    {event.shipment?.status && event.shipment.status !== "disabled" && ` · Sandbox shipment: ${event.shipment.status}`}
    {event.shipment?.executionId && ` · n8n ${event.shipment.executionId}`}
    {event.modelMethod && ` · ${event.modelMethod === "gemini_grounded" ? "Gemini policy explanation" : event.modelMethod === "grok_grounded" ? "Grok policy explanation" : "Policy excerpts"}`}
    {typeof event.latencyMs === "number" && ` · ${event.latencyMs} ms`}
  </small></>;
}
