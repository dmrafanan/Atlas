import { database, generateAnswer, getSession, products, snapshot } from "../../store/server";
import type { Source } from "../../store/catalog";
import { inbox, analytics, operation, handoff, recordEvent } from "../../store/operations";
import { investigateReturn } from "../../store/return-agent";
import { StaffError } from "../../staff/access";
export const dynamic = "force-dynamic";

const json = (data: unknown, status=200, cookie?: string) => Response.json(data,{
  status,headers:{"Cache-Control":"no-store",...(cookie ? {"Set-Cookie":cookie}: {})},
});
const validId = (s: unknown) => typeof s === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(s);
export async function GET(request: Request) {
  try {
    const url=new URL(request.url);
    if (url.searchParams.get("view")==="inbox") return json(await inbox(request));
    if (url.searchParams.get("view")==="analytics") return json(await analytics(request));
    const session=await getSession(request);
    return json(await snapshot(session.id),200,session.cookie);
  } catch (e) { if(e instanceof StaffError)return json({error:e.message},e.status); return json({error:"The store service is unavailable. Your existing cart is safe; please retry."},503); }
}
export async function POST(request: Request) {
  const origin=request.headers.get("origin");
  if (origin!==new URL(request.url).origin) return json({error:"Please send this request from the store website."},403);
  if (Number(request.headers.get("content-length")||0)>12000) return json({error:"Request is too large."},413);
  let data:Record<string,unknown>;
  try {
    const body=await request.text();
    if (body.length>12000) return json({error:"Request is too large."},413);
    data=JSON.parse(body);
    if (!data || typeof data!=="object" || Array.isArray(data)) return json({error:"Invalid request."},400);
  } catch { return json({error:"Invalid request."},400); }
  try {
    const db=database();
    const operationResult=await operation(request,data);
    if(operationResult)return operationResult;
    const session=await getSession(request);
    if (data.action==="checkout") {
      if (!validId(data.requestId) || !Array.isArray(data.items) || !data.items.length || data.items.length>20) return json({error:"Your cart could not be checked. Please review it."},400);
      const seen=new Set<string>();
      const items=[];
      for (const item of data.items) {
        const p=products.find(p=>p.id===item.productId);
        if (!p || seen.has(p.id) || !Number.isInteger(item.quantity) || item.quantity<1 || item.quantity>5 || item.quantity>p.stock) return json({error:"An item is unavailable or has an invalid quantity. Please review your cart."},422);
        seen.add(p.id); items.push({productId:p.id,name:p.name,price:p.price,quantity:item.quantity});
      }
      const requestId=`${session.id}:${data.requestId}`;
      const existing=await db.prepare("SELECT * FROM shop_orders WHERE request_id=?").bind(requestId).first();
      if (existing && existing.items!==JSON.stringify(items)) return json({error:"This checkout reference was already used for a different cart."},409);
      const subtotal=items.reduce((n,i)=>n+i.price*i.quantity,0);
      await db.prepare("INSERT OR IGNORE INTO shop_orders(id,session_id,request_id,items,subtotal,shipping,created_at) VALUES(?,?,?,?,?,?,?)")
        .bind(`HBR-${crypto.randomUUID().slice(0,8).toUpperCase()}`,session.id,requestId,JSON.stringify(items),subtotal,subtotal>=3000?0:150,Date.now()).run();
      return json(await snapshot(session.id),200,session.cookie);
    }
    if (data.action!=="chat") return json({error:"Unknown store action."},400);
    if (typeof data.text!=="string" || !data.text.trim() || data.text.length>1500 || !validId(data.requestId)) return json({error:"Write a message of up to 1,500 characters."},400);
    const text=data.text.trim();
    const messageId=`${session.id}:${data.requestId}`;
    const previous=await db.prepare("SELECT text FROM shop_messages WHERE id=?").bind(messageId).first();
    if (previous) return previous.text!==text ? json({error:"This message reference is already in use."},409) : json(await snapshot(session.id),200,session.cookie);
    const recent=await db.prepare("SELECT COUNT(*) AS count FROM shop_messages WHERE session_id=? AND role='customer' AND created_at>?").bind(session.id,Date.now()-3600000).first<{count:number}>();
    if ((recent?.count||0)>=40) return json({error:"You’ve reached the demo chat limit. Please try again later."},429);
    const current=await db.prepare("SELECT mode,revision FROM shop_sessions WHERE id=?").bind(session.id).first<{mode:string;revision:number}>();
    const revision=Number(current?.revision||0);
    // Claim the current revision. A concurrent message must retry instead of reordering replies.
    const claim=await db.prepare("UPDATE shop_sessions SET revision=revision+1,updated_at=? WHERE id=? AND revision=?").bind(Date.now(),session.id,revision).run();
    if (!claim.meta.changes) return json({error:"Another message is being saved. Please retry."},409);
    const previousSourceRow=await db.prepare("SELECT sources FROM shop_messages WHERE session_id=? AND role='assistant' ORDER BY created_at DESC LIMIT 1").bind(session.id).first<{sources:string}>();
    await db.prepare("INSERT INTO shop_messages(id,session_id,role,text,created_at) VALUES(?,?,'customer',?,?)").bind(messageId,session.id,text,Date.now()).run();
    if (current?.mode==="human" || current?.mode==="waiting") return json(await snapshot(session.id),200,session.cookie);
    if (current?.mode==="resolved") await db.prepare("UPDATE shop_sessions SET mode='auto',waiting_since=NULL,resolved_at=NULL WHERE id=? AND revision=?").bind(session.id,revision+1).run();
    const startedAt=Date.now();
    let answer;
    const needsPerson=/\b(human|person|agent|staff|specialist|team|manager|complaint|hot|swollen|leaking|smoke|unsafe|burning)\b/i.test(text);
    if (!needsPerson) {
      const previous = await db.prepare(`SELECT a.method,c.text AS customerText FROM shop_messages a
        JOIN shop_messages c ON a.id=c.id||':answer' WHERE a.session_id=? AND a.role='assistant'
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1`).bind(session.id).first<{method:string|null;customerText:string}>();
      answer = await investigateReturn(session.id,revision+1,text,previous);
    }
    if (!answer && !needsPerson && /(?:\b(my|where|track|cancel)\b.*\b(order|package|delivery)\b|\bHBR-[A-Z0-9]+\b)/i.test(text)) {
      const orders=(await snapshot(session.id)).orders;
      const requested=/\bHBR-[A-Z0-9]+\b/i.exec(text)?.[0].toUpperCase();
      const order=requested ? orders.find(o=>o.id===requested) : orders[0];
      answer={text:order ? `Your simulated order ${order.id} is ${order.status==='delivered'?'marked delivered in the demo':'saved'}. This portfolio demo does not process payments or dispatch physical goods. You can see its items and return requests in My orders. Ask for our team if you need help.` : "I can’t find that order in your browser’s demo session. Open My orders to check your references, or ask to speak to the team. I can only access orders from this session.",sources:[],handoff:false,method:"order_lookup"};
    } else if (!answer) answer=await generateAnswer(text, typeof data.productId==="string"?data.productId:undefined,JSON.parse(previousSourceRow?.sources||"[]") as Source[]);
    // Human takeover or a newer turn invalidates in-flight automatic replies.
    const result=await db.prepare("INSERT OR IGNORE INTO shop_messages(id,session_id,role,text,sources,created_at,method,latency_ms) SELECT ?,id,'assistant',?,?,?,?,? FROM shop_sessions WHERE id=? AND revision=? AND mode='auto'")
      .bind(`${messageId}:answer`,answer.text,JSON.stringify(answer.sources),Date.now(),answer.method,Date.now()-startedAt,session.id,revision+1).run();
    if (answer.handoff && result.meta.changes) { await handoff(session.id,text); await recordEvent(session.id,null,'handoff'); }
    if(answer.usage&&result.meta.changes)await recordEvent(session.id,null,'assistant_usage',answer.usage);
    return json({...await snapshot(session.id),method:answer.method},200,session.cookie);
  } catch (e) { if(e instanceof StaffError)return json({error:e.message},e.status); return json({error:"We couldn’t complete that request. Please refresh the conversation before retrying."},503); }
}
