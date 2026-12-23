import { storeEnv } from "../store/server";
import { replyEvidence } from "../store/replyEvidence";
import { tokenHash, StaffError } from "../staff/access";
import type { StaffMember } from "../staff/client";
import { demoAccounts } from "./accounts";
import { manilaDay, refreshSamples, seedDemo, type DemoState, type Conversation } from "./seed";
import { respondToShopper } from "../store/chat";
import { validateDelivery } from "../store/return-agent";
import { products, publicPolicies } from "../store/catalog";
import { qualityTranscript, reviewRecord, ruleFindings } from "../store/quality";
import { prepareCaseBrief, triageMessageLimit } from "../store/triage";
import { answerFromDemoCorpus, documents } from "../atlas-data";
import type { AgentResult, LeaveDraft } from "../employee-client";

const LIFETIME=8*3600000;
const token=()=>crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
const cookieName=(r:Request,name:string)=>(new URL(r.url).protocol==="https:"?"__Host-":"")+`harbor_demo_${name}`;
const readCookie=(r:Request,name:string)=>r.headers.get("cookie")?.split(";").map(s=>s.trim()).find(s=>s.startsWith(`${cookieName(r,name)}=`))?.split("=")[1];
function cookie(r:Request,name:string,value:string,seconds:number){return `${cookieName(r,name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${new URL(r.url).protocol==="https:"?"; Secure":""}`;}
function json(data:unknown,status=200,cookies:string[]=[]){const headers=new Headers({"Content-Type":"application/json","Cache-Control":"no-store","Referrer-Policy":"no-referrer"});cookies.forEach(c=>headers.append("Set-Cookie",c));return new Response(JSON.stringify(data),{status,headers});}
type Context={state:DemoState;id:string;version:number;member:StaffMember|null;sessionId?:string};
async function context(r:Request,db:D1Database,retry=true):Promise<Context|null>{
  const raw=readCookie(r,"workspace");if(!raw||!/^[a-f0-9]{64}$/.test(raw))return null;
  const id=await tokenHash(raw),row=await db.prepare("SELECT payload,version FROM demo_workspaces WHERE id=? AND expires_at>?").bind(id,Date.now()).first<{payload:string;version:number}>();
  if(!row)return null;
  const state=JSON.parse(row.payload) as DemoState;
  const auth=readCookie(r,"auth"),sessionId=auth&&/^[a-f0-9]{64}$/.test(auth)?await tokenHash(auth):undefined;
  const session=sessionId?await db.prepare("SELECT user_id FROM demo_logins WHERE id=? AND workspace_id=? AND expires_at>?").bind(sessionId,id,Date.now()).first<{user_id:string}>():null;
  const member=state.members.find(m=>m.user_id===session?.user_id&&m.status==="active")||null;
  const current={state,id,version:row.version,member,sessionId};
  if(state.sampleDay!==manilaDay()){
    refreshSamples(state);
    try {await save(db,current);}
    catch(error){
      // Multiple panes may open simultaneously on the first visit of the day.
      if(retry && error instanceof StaffError && error.status===409)return context(r,db,false);
      throw error;
    }
  }
  return current;
}
async function save(db:D1Database,c:Context){
  if(JSON.stringify(c.state).length>600000)throw new StaffError("This demo is full. Remove an unused knowledge chat to free space.",409);
  const result=await db.prepare("UPDATE demo_workspaces SET payload=?,version=version+1 WHERE id=? AND version=?").bind(JSON.stringify(c.state),c.id,c.version).run();
  if(!result.meta.changes)throw new StaffError("Another action just updated this demo. Refresh and try again.",409);
  c.version++;
}
function balance(c:Context,owner:string){return c.state.employee.balances[owner]??={annual:20,sick:10};}
function requireStaff(c:Context,admin=false){if(!c.member||(admin&&c.member.role!=="admin"))throw new StaffError(admin?"Administrator access is required.":"Sign in with a demo staff account.",403);return c.member;}
function visible(c:Context,chat:Conversation){return c.member?.role==="admin"||!chat.session.assigned_to||chat.session.assigned_to===c.member?.user_id;}
function selected(c:Context,id:unknown){requireStaff(c);const chat=c.state.conversations.find(x=>x.session.id===id);if(!chat||!visible(c,chat))throw new StaffError("This conversation is unavailable to your account.",403);return chat;}
function event(chat:Conversation,c:Context,action:string,detail:Record<string,unknown>={}){chat.events.push({id:crypto.randomUUID(),action,actor_email:c.member?.email||"Customer / assistant",actor_id:c.member?.user_id||null,created_at:Date.now(),detail:JSON.stringify(detail)});chat.session.updated_at=Date.now();chat.session.revision++;}
function publicChat(chat:Conversation){const {assigned_to,assigned_email,customer_name,subject,waiting_since,...session}=chat.session;void assigned_to;void assigned_email;void customer_name;void subject;void waiting_since;return {session,messages:chat.messages.map(({staff_email,...m})=>{void staff_email;return m;}),orders:chat.orders,tickets:chat.tickets,feedback:chat.feedback,assistant:storeEnv().XAI_API_KEY ? "AI + verified sources" : "Catalogue & policy search"};}
function inbox(c:Context,url:URL){requireStaff(c);const query=(url.searchParams.get("q")||"").toLowerCase(),mode=url.searchParams.get("mode")||"all",page=Math.max(0,Math.floor(Number(url.searchParams.get("page"))||0));
  const all=c.state.conversations.filter(x=>visible(c,x));
  const rows=all.filter(x=>(mode==="all"||x.session.mode===mode)&&(url.searchParams.get("mine")!=="1"||x.session.assigned_to===c.member!.user_id)&&JSON.stringify([x.session,x.messages]).toLowerCase().includes(query)).sort((a,b)=>({urgent:2,high:1}[b.session.priority as "high"]||0)-({urgent:2,high:1}[a.session.priority as "high"]||0)||b.session.updated_at-a.session.updated_at);
  return {sessions:rows.slice(page*25,page*25+25).map(x=>({...x.session,assigned_email:c.state.members.find(m=>m.user_id===x.session.assigned_to)?.email,preview:x.messages.at(-1)?.text,message_count:x.messages.length})),total:rows.length,page,hasMore:rows.length>(page+1)*25,waiting:all.filter(x=>x.session.mode==="waiting").length,members:c.state.members.filter(m=>m.status==="active"),...(url.searchParams.get("session")?{conversation:selected(c,url.searchParams.get("session"))}:{})};
}
const mean=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
function analytics(c:Context){requireStaff(c,true);const chats=c.state.conversations,events=chats.flatMap(x=>x.events),feedback=chats.flatMap(x=>x.feedback),messages=chats.flatMap(x=>x.messages),assistant=messages.filter(m=>m.role==="assistant");return {
  summary:{conversations:chats.length,waiting:chats.filter(x=>x.session.mode==="waiting").length,pending_tickets:chats.flatMap(x=>x.tickets).filter(t=>t.status==="pending").length,satisfaction:mean(feedback.filter(f=>!f.message_id).map(f=>f.rating)),answer_rating:mean(feedback.filter(f=>!!f.message_id).map(f=>f.rating)),feedback_count:feedback.length,assistant_latency_ms:mean(assistant.map(m=>m.latency_ms||0)),handoffs:events.filter(e=>e.action==="handoff").length,handoff_conversations:chats.filter(x=>x.events.some(e=>e.action==="handoff")).length,active_conversations:chats.length},
  agents:c.state.members.map(m=>({user_id:m.user_id,email:m.email,workload:chats.filter(x=>x.session.assigned_to===m.user_id&&x.session.mode!=="resolved").length,replies:messages.filter(x=>x.role==="staff"&&x.staff_email===m.email).length,resolutions:events.filter(e=>e.actor_id===m.user_id&&e.action==="resolve").length,response_ms:mean(events.filter(e=>e.actor_id===m.user_id&&e.action==="first_reply").map(e=>JSON.parse(e.detail).response_ms)),resolution_ms:mean(events.filter(e=>e.actor_id===m.user_id&&e.action==="resolve").map(e=>JSON.parse(e.detail).resolution_ms).filter(n=>typeof n==="number"))})),
  methods:[...new Set(assistant.map(m=>m.method))].map(method=>({method,count:assistant.filter(m=>m.method===method).length,latency_ms:mean(assistant.filter(m=>m.method===method).map(m=>m.latency_ms||0))})),events:events.toSorted((a,b)=>b.created_at-a.created_at).slice(0,100),windowDays:30,measurement:"Fictional sample activity plus your demo actions. Times are calculated from recorded demo events; no live AI performance is claimed."};}
async function body(r:Request){if(!r.headers.get("content-type")?.startsWith("application/json"))throw new StaffError("Send a JSON request.",415);if(Number(r.headers.get("content-length")||0)>12000)throw new StaffError("Request is too large.",413);const text=await r.text();if(text.length>12000)throw new StaffError("Request is too large.",413);let data;try{data=JSON.parse(text);}catch{throw new StaffError("Invalid request.");}if(!data||typeof data!=="object"||Array.isArray(data))throw new StaffError("Invalid request.");return data as Record<string,unknown>;}
const short=(value:unknown,max=2000)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw new StaffError(`Enter text up to ${max} characters.`);return value.trim();};
async function login(r:Request,db:D1Database,data:Record<string,unknown>){
  const email=String(data.email).trim().toLowerCase(),account=demoAccounts.find(a=>a.email===email);
  let c=await context(r,db);const cookies:string[]=[];
  const invited=c?.state.members.find(m=>m.email===email);
  if(account?data.password!==account.password:!invited||!c?.state.credentials[invited.user_id]||await tokenHash(String(data.password))!==c.state.credentials[invited.user_id])throw new StaffError("Check the demo email and password.",401);
  if(!c){const raw=token(),id=await tokenHash(raw),state=seedDemo();await db.prepare("INSERT INTO demo_workspaces(id,payload,version,expires_at) VALUES(?,?,0,?)").bind(id,JSON.stringify(state),Date.now()+7*86400000).run();c={id,state,version:0,member:null};cookies.push(cookie(r,"workspace",raw,7*86400));}
  const member=c.state.members.find(m=>m.email===email);if(member?.status!=="active")throw new StaffError("This demo account was revoked. Reset the demo from the other account.",403);
  const raw=token();await db.batch([
    db.prepare("DELETE FROM demo_logins WHERE expires_at<=? OR id=?").bind(Date.now(),c.sessionId||""),
    db.prepare("INSERT INTO demo_logins(id,workspace_id,user_id,expires_at) VALUES(?,?,?,?)").bind(await tokenHash(raw),c.id,member.user_id,Date.now()+LIFETIME),
    db.prepare("DELETE FROM demo_workspaces WHERE id IN (SELECT id FROM demo_workspaces WHERE expires_at<=? LIMIT 20)").bind(Date.now()),
  ]);cookies.push(cookie(r,"auth",raw,LIFETIME/1000));return json({signedIn:true,demo:true,role:member.role},200,cookies);
}
function eligible(chat:Conversation,orderId:unknown){const order=chat.orders.find(o=>o.id===orderId);if(!order)throw new StaffError("Order not found.",404);validateDelivery(order);return order;}
function returnDraft(chat:Conversation,c:Context,data:Record<string,unknown>){const order=eligible(chat,data.orderId),reason=short(data.reason,1500);if(reason.length<5)throw new StaffError("Describe the issue in at least five characters.");if(chat.tickets.some(t=>t.order_id===order.id&&t.kind==="return"))return;const policy=publicPolicies.find(p=>p.id==="returns")!;chat.tickets.push({id:crypto.randomUUID(),order_id:order.id,kind:"return",status:"draft",reason,sources:[{id:policy.id,title:policy.title,quote:policy.text}],created_at:Date.now()});event(chat,c,"return_draft",{orderId:order.id});}
async function shop(c:Context,r:Request,data:Record<string,unknown>|null){const url=new URL(r.url),view=url.searchParams.get("view");if(!data){if(view==="inbox")return inbox(c,url);if(view==="analytics")return analytics(c);return publicChat(c.state.conversations.find(x=>x.session.id===c.state.customerId)!);}
  const action=String(data.action),staffActions=["takeover","resume","resolve","reply","assign","metadata","note","prepare_return","review_ticket","deliver"];
  if (action === "review_quality") {
    const chat = selected(c,data.sessionId);
    const resolvedAt = chat.session.resolved_at;
    if (chat.session.mode !== "resolved" || !resolvedAt) throw new StaffError("Resolve this conversation before running a quality review.",409);
    if (chat.qualityReview?.resolvedAt === resolvedAt) return chat.qualityReview;
    const previous = chat.events.findLast(event => event.action === "resolve" && event.created_at < resolvedAt);
    const transcript = qualityTranscript(chat.messages,resolvedAt,previous?.created_at ?? -1);
    if (!transcript.length) throw new StaffError("There are no messages to review in this resolution cycle.",422);
    chat.qualityReview = reviewRecord(resolvedAt,transcript,"rules",ruleFindings(transcript));
    return chat.qualityReview;
  }
  if(staffActions.includes(action)){
    const member=requireStaff(c),chat=selected(c,data.sessionId);
    if(action==="assign"){
      if(member.role!=="admin"&&data.assignee!==member.user_id)throw new StaffError("Only an administrator can reassign conversations.",403);
      if(data.assignee!==null&&!c.state.members.some(m=>m.user_id===data.assignee&&m.status==="active"))throw new StaffError("Choose an active team member.");chat.session.assigned_to=data.assignee as string|null;
    }else if(action==="reply"){
      const sources=replyEvidence(data.policyId);
      const text=short(data.text),id=short(data.requestId,80),old=chat.messages.find(m=>m.id===id);if(old){if(old.text!==text||old.staff_email!==member.email||JSON.stringify(old.sources)!==JSON.stringify(sources))throw new StaffError("This reply reference is already in use.",409);return chat;}
      if(!chat.messages.some(m=>m.role==="staff"))event(chat,c,"first_reply",{response_ms:Date.now()-(chat.session.waiting_since||Date.now())});
      chat.messages.push({id,role:"staff",text,sources,staff_email:member.email,created_at:Date.now()});chat.session.mode="human";chat.session.resolved_at=null;
    }else if(action==="resolve"){
      if(chat.session.mode==="resolved")return chat;
      if(chat.tickets.some(t=>t.status==="pending"||t.status==="draft"))throw new StaffError("Review open tickets before resolving this conversation.",409);
      chat.session.mode="resolved";chat.session.resolved_at=Date.now();event(chat,c,"resolve",{resolution_ms:Date.now()-(chat.session.waiting_since||Date.now())});return chat;
    }else if(action==="resume"||action==="takeover"){chat.session.mode=action==="resume"?"auto":"human";chat.session.resolved_at=null;}
    else if(action==="metadata"){
      if(!["normal","high","urgent"].includes(String(data.priority))||!Array.isArray(data.tags)||data.tags.length>8||data.tags.some(t=>typeof t!=="string"||!/^[a-zA-Z0-9 -]{1,30}$/.test(t)))throw new StaffError("Choose a valid priority and up to eight short tags.");chat.session.priority=String(data.priority);chat.session.tags=JSON.stringify(data.tags);
    }else if(action==="note"){
      const text=short(data.text),id=short(data.requestId,80),old=chat.notes!.find(n=>n.id===id);if(old&&old.text!==text)throw new StaffError("This note reference is already in use.",409);if(!old)chat.notes!.push({id,text,staff_email:member.email,created_at:Date.now()});
    }else if(action==="deliver"){const order=chat.orders.find(o=>o.id===data.orderId);if(!order)throw new StaffError("Order not found.",404);order.delivered_at=order.delivered_at||Date.now();order.status="delivered";}
    else if(action==="prepare_return")returnDraft(chat,c,data);
    else if(action==="review_ticket"){
      const ticket=chat.tickets.find(t=>t.id===data.ticketId);if(!ticket||ticket.status!=="pending")throw new StaffError("This ticket is unavailable or already reviewed.",409);
      if(!(ticket.kind==="return"?["approved","rejected"]:["resolved"]).includes(String(data.status)))throw new StaffError("Choose a valid review decision.");ticket.status=String(data.status);
    }
    if(action!=="assign")chat.session.assigned_to=chat.session.assigned_to||member.user_id;
    event(chat,c,action,{...(["review_ticket","assign","metadata"].includes(action)?data:{})});return chat;
  }
  const chat=c.state.conversations.find(x=>x.session.id===c.state.customerId)!;
  if(action==="chat"){
    const text=short(data.text,1500),id=short(data.requestId,80),old=chat.messages.find(m=>m.id===id);if(old){if(old.text!==text)throw new StaffError("Message reference already in use.",409);return publicChat(chat);}
    if(!text || !/^[a-zA-Z0-9_-]{8,80}$/.test(id))throw new StaffError("Write a message of up to 1,500 characters.");
    if(chat.messages.filter(m=>m.role==="customer" && m.created_at>Date.now()-3600000).length>=40)
      throw new StaffError("You’ve reached the demo chat limit. Please try again later.",429);
    chat.messages.push({id,role:"customer",text,sources:[],created_at:Date.now()});
    if(chat.session.mode==="auto"||chat.session.mode==="resolved"){
      const started=Date.now();
      const turns=chat.messages.flatMap((m,i)=>{
        const customer=chat.messages[i-1];
        return m.role==="assistant" && customer?.role==="customer"
          ? [{question:customer.text,reply:m.text,ids:m.sources.map(s=>s.id),method:m.method}] : [];
      }).slice(-4);
      const answer=await respondToShopper(chat.session.id,0,text,typeof data.productId==="string"?data.productId:undefined,
        turns,async()=>[...chat.orders].sort((a,b)=>b.created_at-a.created_at),{
          eligible:orderId=>eligible(chat,orderId),
          existing:orderId=>chat.tickets.some(t=>t.order_id===orderId && t.kind==="return"),
          draft:(orderId,reason)=>returnDraft(chat,c,{orderId,reason}),
        });
      chat.messages.push({id:`${id}:answer`,role:"assistant",text:answer.text,sources:answer.sources,
        method:answer.method,latency_ms:Date.now()-started,created_at:Date.now()});
      chat.session.mode=answer.handoff?"waiting":"auto";chat.session.resolved_at=null;
      if(answer.handoff){chat.session.waiting_since=Date.now();if(!chat.tickets.some(t=>t.kind==="handoff"&&t.status==="pending"))chat.tickets.push({id:crypto.randomUUID(),order_id:null,kind:"handoff",status:"pending",reason:text,sources:[],created_at:Date.now()});event(chat,c,"handoff");}
    }
  }else if(action==="checkout"){
    const requestId=short(data.requestId,80);if(chat.orders.some(o=>o.id===`HBR-${requestId.slice(0,8).toUpperCase()}`))return publicChat(chat);
    if(!Array.isArray(data.items)||!data.items.length||data.items.length>20)throw new StaffError("Review your cart.");const seen=new Set();
    const items=data.items.map((item:{productId:string;quantity:number})=>{const p=products.find(p=>p.id===item.productId);if(!p||!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>5||item.quantity>p.stock||seen.has(p.id))throw new StaffError("An item is unavailable.",422);seen.add(p.id);return {productId:p.id,name:p.name,price:p.price,quantity:item.quantity};});const subtotal=items.reduce((sum,i)=>sum+i.price*i.quantity,0);chat.orders.push({id:`HBR-${requestId.slice(0,8).toUpperCase()}`,items,subtotal,shipping:subtotal>=3000?0:150,created_at:Date.now(),status:"placed",delivered_at:null});
  }else if(action==="return_draft")returnDraft(chat,c,data);
  else if(action==="confirm_return"){
    const ticket=chat.tickets.find(t=>t.id===data.ticketId&&t.kind==="return");if(!ticket||!["draft","pending"].includes(ticket.status))throw new StaffError("Return draft not found.",404);eligible(chat,ticket.order_id);ticket.status="pending";chat.session.mode="waiting";chat.session.waiting_since=Date.now();
  }else if(action==="feedback"){
    if(!Number.isInteger(data.rating)||Number(data.rating)<1||Number(data.rating)>5||typeof data.comment!=="string"||data.comment.length>1000)throw new StaffError("Choose a rating from 1 to 5.");const id=typeof data.messageId==="string"?data.messageId:null;if(id&&!chat.messages.some(m=>m.id===id&&m.role!=="customer"))throw new StaffError("Message not found.",404);if(!id&&chat.session.mode!=="resolved")throw new StaffError("Resolve the conversation before rating it.",409);const old=chat.feedback.find(f=>f.message_id===id);if(old)Object.assign(old,{rating:Number(data.rating),comment:data.comment});else chat.feedback.push({message_id:id,rating:Number(data.rating),comment:data.comment});return {saved:true};
  }else throw new StaffError("This action is unavailable in the demo.",400);
  event(chat,c,action);return publicChat(chat);
}

function team(c:Context,data:Record<string,unknown>|null){const member=requireStaff(c,true);if(!data)return {member,members:c.state.members,invites:c.state.invites.map(({token,...i})=>{void token;return i;}),emailEnabled:false,demo:true};
  if(data.action==="invite"){
    const email=short(data.email,254).toLowerCase();if(!/^[a-z0-9._+-]+@example\.com$/.test(email))throw new StaffError("Use a fictional @example.com address for demo invitations.");if(!["admin","agent"].includes(String(data.role)))throw new StaffError("Choose a role.");if(c.state.members.some(m=>m.email===email&&m.status==="active"))throw new StaffError("This email already has access.",409);
    c.state.invites.filter(i=>i.email===email&&!i.accepted_at&&!i.revoked_at).forEach(i=>i.revoked_at=Date.now());const invite={id:crypto.randomUUID(),email,role:data.role as "admin"|"agent",token:token(),created_at:Date.now(),expires_at:Date.now()+48*3600000,accepted_at:null,revoked_at:null,delivery:"demo"};c.state.invites.push(invite);return {id:invite.id,token:invite.token,expiresAt:invite.expires_at,delivery:"demo"};
  }
  if(data.action==="cancel"){const i=c.state.invites.find(i=>i.id===data.id&&!i.accepted_at);if(!i)throw new StaffError("Invitation not found.",404);i.revoked_at=Date.now();return {cancelled:true};}
  if(data.action==="revoke"){if(data.userId===member.user_id)throw new StaffError("You cannot revoke your own access.");const m=c.state.members.find(m=>m.user_id===data.userId);if(!m)throw new StaffError("Member not found.",404);m.status="revoked";return {revoked:true};}
  throw new StaffError("Unknown team action.");
}

async function knowledge(c:Context,r:Request,data:Record<string,unknown>|null){
  const member=requireStaff(c),path=new URL(r.url).pathname.replace("/api/knowledge/",""),groups=member.role==="admin"?["employees","hr","finance","engineering","sre","leadership"]:["employees"];
  if(path==="health")return {status:"ok",mode:"fictional_demo",demo:true,pdf_import_enabled:false,identity:{role:member.role,groups}};
  if(path==="v1/documents"&&r.method==="GET"){const docs=documents.filter(d=>d.status!=="Superseded"&&d.groups.some(g=>groups.includes(g)));return {source:"local_chunks",total_documents:docs.length,total_chunks:docs.reduce((n,d)=>n+d.chunks,0),documents:docs.map(d=>({document_id:d.id,title:d.title,version:d.version,effective_date:"2026-01-01",status:"active",page_count:d.pages,chunk_count:d.chunks,allowed_groups:d.groups}))};}
  if(path.startsWith("v1/documents/")&&path.endsWith("/file")&&r.method==="GET"){
    const id=path.split("/")[2];if(!documents.some(d=>d.id===id&&d.status!=="Superseded"&&d.groups.some(g=>groups.includes(g))))throw new StaffError("Document not found.",404);
    return Response.redirect(new URL(`/documents/${encodeURIComponent(id)}.pdf`,r.url).href,302);
  }
  if(path.startsWith("v1/documents"))throw new StaffError("Demo documents are read-only. Browse the library or open a cited PDF.",403);
  if(path==="v1/chats"&&!data)return {chats:c.state.chats.filter(x=>x.owner===member.user_id).map(({id,title})=>({id,title}))};
  if(path==="v1/chats"&&data){const chat={id:crypto.randomUUID(),title:short(data.title,100),owner:member.user_id,turns:[]};c.state.chats.unshift(chat);return {id:chat.id};}
  if(path.startsWith("v1/chats/")){const id=path.split("/")[2],chat=c.state.chats.find(x=>x.id===id&&x.owner===member.user_id);if(!chat)throw new StaffError("Conversation not found.",404);if(r.method==="DELETE"){c.state.chats=c.state.chats.filter(x=>x!==chat);return {deleted:true};}return {turns:chat.turns};}
  if(path==="v1/answer"&&data){const query=short(data.query,1000),result=answerFromDemoCorpus(query,groups);result.generation_provider="demo_extractive";const chat=c.state.chats.find(x=>x.id===data.conversation_id&&x.owner===member.user_id);if(data.conversation_id&&!chat)throw new StaffError("Conversation not found.",404);chat?.turns.push({query,result,state:result.state});return result;}
  if(path==="v1/agent"&&data)return employee(c,data);
  if(path==="v1/agent/chats"&&!data){
    const latest=c.state.employee.chats.findLast(x=>x.owner===member.user_id);
    return {id:latest?.id||"",turns:latest?.turns||[]};
  }
  if(path.startsWith("v1/agent/chats/")){const chat=c.state.employee.chats.find(x=>x.id===path.split("/").at(-1)&&x.owner===member.user_id);if(!chat)throw new StaffError("Conversation not found.",404);return {turns:chat.turns};}
  if(path.startsWith("v1/agent/approvals/")&&data){const draft=c.state.employee.requests.find(x=>x.id===path.split("/").at(-1)&&x.owner===member.user_id);if(!draft)throw new StaffError("Leave draft not found.",404);if(!["confirm","cancel"].includes(String(data.decision)))throw new StaffError("Choose confirm or cancel.");if(draft.status!=="awaiting_confirmation")return {status:draft.status};if(draft.expires_at<Date.now())throw new StaffError("This draft expired. Prepare another one.",409);if(data.decision==="confirm"){if(balance(c,draft.owner)[draft.leave_type]<draft.working_days)throw new StaffError("Insufficient demo leave balance.",409);if(c.state.employee.requests.some(x=>x!==draft&&x.owner===draft.owner&&["pending","approved"].includes(x.status)&&x.start_date<=draft.end_date&&x.end_date>=draft.start_date))throw new StaffError("This request overlaps another request.",409);balance(c,draft.owner)[draft.leave_type]-=draft.working_days;draft.status="pending";}else draft.status="cancelled";for(const chat of c.state.employee.chats)for(const t of chat.turns)if(t.result.approval?.id===draft.id){t.result.approval.status=draft.status;t.result.answer=draft.status==="pending"?"Demo leave request submitted and pending simulated HR review.":"Demo leave draft cancelled.";}return {status:draft.status};}
  throw new StaffError("This endpoint is unavailable in the fictional demo.",404);
}
function employee(c:Context,data:Record<string,unknown>):AgentResult{
  const member=requireStaff(c),query=short(data.query,1000),requestId=short(data.request_id,100),key=`${member.user_id}:${requestId}`;
  if(c.state.employee.replays[key])return c.state.employee.replays[key];
  let chat=c.state.employee.chats.find(x=>x.id===data.conversation_id&&x.owner===member.user_id);if(data.conversation_id&&!chat)throw new StaffError("Conversation not found.",404);if(!chat){chat={id:crypto.randomUUID(),owner:member.user_id,turns:[]};c.state.employee.chats.push(chat);}
  const evidence=answerFromDemoCorpus(query,["employees"]);let approval:LeaveDraft|null=null,answer=evidence.answer,clarification:string|null=null;
  if(data.leave){const form=data.leave as Record<string,unknown>,start=String(form.start_date),end=String(form.end_date),type=String(form.leave_type);if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||!Number.isFinite(Date.parse(start))||new Date(start).toISOString().slice(0,10)!==start||!Number.isFinite(Date.parse(end))||new Date(end).toISOString().slice(0,10)!==end||start>end||start<manilaDay()||Date.parse(end)-Date.parse(start)>90*86400000||!["annual","sick"].includes(type))throw new StaffError("Choose valid future dates within 90 days and an annual or sick leave type.",422);
    let days=0;for(let d=Date.parse(start);d<=Date.parse(end);d+=86400000)if(![0,6].includes(new Date(d).getUTCDay()))days++;
    if(!days||days>balance(c,member.user_id)[type as "annual"|"sick"])throw new StaffError("The requested working days exceed the demo leave balance or fall only on a weekend.",422);
    approval={id:crypto.randomUUID(),start_date:start,end_date:end,leave_type:type as "annual"|"sick",reason:short(form.reason,500),working_days:days,expires_at:Date.now()+15*60000,status:"awaiting_confirmation"};c.state.employee.requests.push({...approval,owner:member.user_id});answer="I prepared a fictional leave draft. Review the dates and confirm to submit it for simulated HR review. No request is submitted yet.";
  }else if(/balance|remaining/i.test(query))answer=`Your fictional balance is ${balance(c,member.user_id).annual} annual leave days and ${balance(c,member.user_id).sick} sick leave days. These are sample entitlements for testing.`;
  else if(/leave|time off/i.test(query)&&/request|book|apply|take/i.test(query)){answer="I can prepare a fictional leave request for your review.";clarification="Select Include a leave form, enter the dates, leave type and reason, then send your message.";}
  const result:AgentResult={conversation_id:chat.id,trace_id:crypto.randomUUID(),answer,clarification,approval,sources:evidence.sources,steps:[{tool:approval?"prepare_demo_leave_draft":/balance|remaining/i.test(query)?"read_demo_leave_balance":"search_demo_documents",status:"completed",latency_ms:0}],latency_ms:0,stop_reason:approval?"awaiting_confirmation":"demo_completed"};chat.turns.push({query,result});c.state.employee.replays[key]=result;return result;
}

/** All authenticated demo API traffic terminates here, before production routes. */
export async function handleDemo(r:Request,db?:D1Database):Promise<Response|null>{
  const url=new URL(r.url),path=url.pathname;if(!path.startsWith("/api/"))return null;
  const demoRoute=path.startsWith("/api/demo/"),hasWorkspace=!!readCookie(r,"workspace");
  if(!demoRoute&&!hasWorkspace&&path!=="/api/staff/auth")return null;
  let data:Record<string,unknown>|null=null;
  try{
    if(r.method!=="GET"&&r.method!=="HEAD"){
      if(r.headers.get("origin")!==url.origin){if(!demoRoute&&!hasWorkspace)return null;throw new StaffError("Use this website to update the demo.",403);}
      if(path==="/api/staff/auth"&&!hasWorkspace){const candidate=await r.clone().json().catch(()=>null) as Record<string,unknown>|null;if(!demoAccounts.some(a=>a.email===String(candidate?.email||"").trim().toLowerCase()))return null;}
      // Leave unrelated production sign-ins to the normal authentication route.
      if(path==="/api/staff/auth"&&hasWorkspace){const candidate=await r.clone().json().catch(()=>null) as Record<string,unknown>|null;if(candidate?.action==="login"&&!String(candidate.email||"").toLowerCase().endsWith("@example.com"))throw new StaffError("Exit the demo first to sign in with your real account.",409);}
      if(r.method!=="DELETE")data=await body(r);
    }
    if(!db)throw new StaffError("The demo database is unavailable.",503);
    if(path==="/api/demo/status"){
      const c=await context(r,db);return json({demo:!!c,member:c?.member||null,available:true});
    }
    if(path==="/api/demo/login"||path==="/api/staff/auth"&&data?.action==="login"){
      if(r.method!=="POST"||!data)throw new StaffError("Use POST to sign in.",405);return await login(r,db,data);
    }
    const c=await context(r,db);
    if(!c){if(demoRoute||hasWorkspace)return json({error:"Your demo expired. Sign in again to start a fresh workspace.",detail:"Your demo expired. Sign in again."},401,[cookie(r,"workspace","",0),cookie(r,"auth","",0)]);return null;}
    if(path==="/api/demo/exit"||path==="/api/staff/auth"&&data?.action==="logout"){
      if(!data)throw new StaffError("Use POST to sign out.",405);if(c.sessionId)await db.prepare("DELETE FROM demo_logins WHERE id=?").bind(c.sessionId).run();return json({signedOut:true},200,[cookie(r,"auth","",0),...(path.endsWith("/exit")?[cookie(r,"workspace","",0)]:[])]);
    }
    if(path==="/api/demo/reset"){if(!data)throw new StaffError("Use POST to reset.",405);requireStaff(c);refreshSamples(c.state);await save(db,c);return json({reset:true});}
    if(path==="/api/demo/customer"){if(!data)throw new StaffError("Use POST to select a customer.",405);const chat=selected(c,data.sessionId);c.state.customerId=chat.session.id;await save(db,c);return json({selected:true});}
    if(path==="/api/staff/auth"&&data?.action==="accept"){
      const invite=c.state.invites.find(i=>i.token===data!.token&&i.email===String(data!.email).toLowerCase()&&!i.accepted_at&&!i.revoked_at&&i.expires_at>Date.now());
      if(!invite)throw new StaffError("This demo invitation is invalid or expired.",410);
      const password=short(data.password,128);if(password.length<15)throw new StaffError("Use at least 15 characters for the demo password.");
      let member=c.state.members.find(m=>m.email===invite.email);
      if(member?.status==="active")throw new StaffError("This account already has access. Sign in instead.",409);
      if(!member){member={user_id:`demo:${crypto.randomUUID()}`,email:invite.email,role:invite.role,status:"active"};c.state.members.push(member);}else{member.role=invite.role;member.status="active";}
      c.state.credentials[member.user_id]=await tokenHash(password);invite.accepted_at=Date.now();await save(db,c);
      return await login(r,db,{email:invite.email,password});
    }
    if(path==="/api/demo/hr"){
      requireStaff(c,true);
      if(!data)return json({requests:c.state.employee.requests.filter(x=>x.status!=="awaiting_confirmation").map(x=>({...x,email:c.state.members.find(m=>m.user_id===x.owner)?.email}))});
      const draft=c.state.employee.requests.find(x=>x.id===data!.id);if(!draft||draft.status!=="pending")throw new StaffError("This leave request is not pending review.",409);
      if(!["approved","rejected"].includes(String(data.status)))throw new StaffError("Choose approve or reject.");
      draft.status=String(data.status);if(draft.status==="rejected")balance(c,draft.owner)[draft.leave_type]+=draft.working_days;
      for(const chat of c.state.employee.chats)for(const turn of chat.turns)if(turn.result.approval?.id===draft.id){turn.result.approval.status=draft.status;turn.result.answer=`Your fictional leave request was ${draft.status} by the demo administrator.`;}
      await save(db,c);return json({status:draft.status});
    }
    if(path==="/api/demo/employee"){const member=requireStaff(c);return json({balance:balance(c,member.user_id),requests:c.state.employee.requests.filter(x=>x.owner===member.user_id),name:member.user_id==="demo:admin"?"Alex Rivera":"Jamie Cruz",demo:true});}
    if (path === "/api/storefront" && data?.action === "prepare_case_brief") {
      const chat = selected(c, data.sessionId);
      if (chat.session.mode === "resolved") throw new StaffError("This case is resolved.", 409);
      const brief = await prepareCaseBrief({...chat, messages: chat.messages.slice(-triageMessageLimit)});
      if (!brief) throw new StaffError("This conversation has no recent customer messages to brief.", 422);
      return json(brief);
    }
    let result:unknown;
    if(path==="/api/staff"){
      if(url.searchParams.get("view")==="team"||data){result=team(c,data);if(data?.action==="invite"){const invite=result as {token:string};result={...result as object,url:`${url.origin}/staff/accept#invite=${invite.token}`};}}
      else result={identity:c.member?{email:c.member.email}:null,member:c.member,authReady:true,demo:true};
    }else if(path==="/api/staff/auth")throw new StaffError("Password recovery and registration are unavailable for public demo accounts. Use the two sample logins.",400);
    else if(path==="/api/storefront")result=await shop(c,r,data);
    else if(path.startsWith("/api/knowledge/"))result=await knowledge(c,r,data);
    else throw new StaffError("Endpoint unavailable in the demo workspace.",404);
    if(data||r.method==="DELETE")await save(db,c);
    return result instanceof Response?result:json(result);
  }catch(e){const status=e instanceof StaffError?e.status:503,message=e instanceof StaffError?e.message:"The demo could not complete this request. Refresh and try again.";return json({error:message,detail:message},status);}
}
