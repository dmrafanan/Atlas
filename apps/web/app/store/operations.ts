import { defaultGrokModel } from "./grok";
import { database, getSession, snapshot, storeEnv } from "./server";
import { currentStaff } from "../staff/runtime";
import { replyEvidence } from "./replyEvidence";
import { StaffError, tokenHash, type Member } from "../staff/access";
import { eligibleOrder, prepareReturn } from "./return-agent";
import { requeueReturn, reviewTicket } from "./return-execution";
import { maxQualityMessages, mergeFindings, modelFindings, needsModelReview, qualityTranscript, reviewRecord, ruleFindings, type QualityReview } from "./quality";
import { prepareCaseBrief, triageMessageLimit } from "./triage";
import type { ChatMessage, ShopOrder, ShopSession, SupportTicket } from "./types";

export const validId = (s: unknown): s is string => typeof s === "string" && /^[a-zA-Z0-9:_-]{8,160}$/.test(s);
const json = (data: unknown, status = 200, cookie?: string) => Response.json(data, {status, headers: {"Cache-Control":"no-store", ...(cookie ? {"Set-Cookie":cookie} : {})}});
export async function staff(request: Request, admin = false): Promise<Member> {
  const member = await currentStaff(request);
  if (!member || (admin && member.role !== "admin")) throw new StaffError(admin ? "Administrator access is required." : "Staff sign-in is required.",403);
  return member;
}
export async function accessible(id: unknown, member: Member) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new StaffError("Invalid conversation.");
  const row = await database().prepare("SELECT * FROM shop_sessions WHERE id=?").bind(id).first<ShopSession & {waiting_since:number|null}>();
  if (!row || (member.role !== "admin" && row.assigned_to && row.assigned_to !== member.user_id)) throw new StaffError("This conversation is unavailable to your account.",403);
  return row;
}
export async function recordEvent(sessionId: string, actor: string | null, action: string, detail: Record<string, unknown> = {}) {
  await database().prepare("INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at) VALUES(?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),sessionId,actor,action,JSON.stringify(detail),Date.now()).run();
}
export async function handoff(sessionId: string, reason: string, orderId?: string) {
  const db = database(), now = Date.now();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO shop_tickets(id,session_id,order_id,kind,status,reason,created_at,updated_at) VALUES(?,?,?,'handoff','pending',?,?,?)")
      .bind(crypto.randomUUID(),sessionId,orderId||null,reason.slice(0,1500),now,now),
    db.prepare("UPDATE shop_sessions SET mode='waiting',waiting_since=?,resolved_at=NULL,updated_at=? WHERE id=? AND mode='auto'").bind(now,now,sessionId),
  ]);
}
async function boundedRate(key: string, limit: number) {
  const now = Date.now(), db = database();
  const result = await db.prepare(`INSERT INTO staff_auth_limits(id,count,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,expires_at=CASE WHEN expires_at<=? THEN ? ELSE expires_at END RETURNING count`)
    .bind(key,now+3600000,now,now,now+3600000).first<{count:number}>();
  if (!result || result.count > limit) throw new StaffError("Too many attempts. Please try again later.",429);
}
export async function inbox(request: Request) {
  const member = await staff(request), url = new URL(request.url), db=database();
  const query = (url.searchParams.get("q")||"").slice(0,100), mode=url.searchParams.get("mode")||"all";
  const page=Math.max(0,Math.min(10000,Number(url.searchParams.get("page"))||0));
  const clauses=["EXISTS(SELECT 1 FROM shop_messages WHERE session_id=s.id)"];
  const args: (string|number)[]=[];
  if(member.role!=="admin") {clauses.push("(s.assigned_to IS NULL OR s.assigned_to=?)");args.push(member.user_id);}
  if(["auto","waiting","human","resolved"].includes(mode)){clauses.push("s.mode=?");args.push(mode);}
  if(url.searchParams.get("mine")==="1"){clauses.push("s.assigned_to=?");args.push(member.user_id);}
  if(query){clauses.push("(s.id LIKE ? OR s.tags LIKE ? OR EXISTS(SELECT 1 FROM shop_messages WHERE session_id=s.id AND text LIKE ?))");args.push(`%${query}%`,`%${query}%`,`%${query}%`);}
  const where=clauses.join(" AND ");
  const sessions=await db.prepare(`SELECT s.*,(SELECT text FROM shop_messages WHERE session_id=s.id ORDER BY created_at DESC,id DESC LIMIT 1) preview,(SELECT COUNT(*) FROM shop_messages WHERE session_id=s.id) message_count,(SELECT email FROM staff_members WHERE user_id=s.assigned_to) assigned_email FROM shop_sessions s WHERE ${where} ORDER BY CASE s.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,s.updated_at DESC LIMIT 26 OFFSET ?`).bind(...args,page*25).all();
  const count=await db.prepare(`SELECT COUNT(*) total FROM shop_sessions s WHERE ${where}`).bind(...args).first();
  const waiting=await db.prepare(`SELECT COUNT(*) total FROM shop_sessions WHERE mode='waiting' ${member.role!=='admin'?'AND (assigned_to IS NULL OR assigned_to=?)':''}`).bind(...(member.role!=='admin'?[member.user_id]:[])).first();
  const members=await db.prepare("SELECT user_id,email FROM staff_members WHERE status='active' ORDER BY email").all();
  const id=url.searchParams.get("session");
  let conversation;
  if(id){await accessible(id,member);conversation=await staffSnapshot(id);}
  return {sessions:sessions.results.slice(0,25),hasMore:sessions.results.length>25,total:count?.total||0,waiting:waiting?.total||0,members:members.results,conversation,page};
}
export async function staffSnapshot(id: string) {
  const db=database();
  const [chat,notes,events,executions]=await Promise.all([
    snapshot(id),db.prepare("SELECT n.*,m.email staff_email FROM shop_notes n LEFT JOIN staff_members m ON m.user_id=n.staff_id WHERE session_id=? ORDER BY created_at DESC LIMIT 100").bind(id).all(),
    db.prepare("SELECT e.*,m.email actor_email FROM shop_events e LEFT JOIN staff_members m ON m.user_id=e.actor_id WHERE session_id=? ORDER BY created_at DESC LIMIT 100").bind(id).all(),
    db.prepare(`SELECT e.ticket_id,e.trace_id,e.attempts,e.last_error,e.next_attempt_at
      FROM return_executions e JOIN shop_tickets t ON e.ticket_id=t.id WHERE t.session_id=?`).bind(id).all(),
  ]);
  const session=await db.prepare("SELECT * FROM shop_sessions WHERE id=?").bind(id).first<ShopSession>();
  const messages=await db.prepare("SELECT c.*,m.email staff_email FROM shop_messages c LEFT JOIN staff_members m ON c.staff_id=m.user_id WHERE session_id=? ORDER BY created_at,id").bind(id).all();
  const qualityReview = session?.mode === "resolved" && session.resolved_at
    ? await savedQualityReview(id, session.resolved_at)
    : undefined;
  return {...chat,session,messages:messages.results.map(m=>({...m,sources:JSON.parse(String(m.sources))})),notes:notes.results,events:events.results,executions:executions.results,qualityReview};
}

const qualityReviewId = (sessionId: string, resolvedAt: number) => `quality:${sessionId}:${resolvedAt}`;

async function savedQualityReview(sessionId: string, resolvedAt: number) {
  const row = await database().prepare("SELECT detail FROM shop_events WHERE id=? AND action='quality_review'")
    .bind(qualityReviewId(sessionId,resolvedAt)).first<{detail:string}>();
  return row ? JSON.parse(row.detail) as QualityReview : undefined;
}

async function reviewQuality(request: Request, sessionId: unknown) {
  const member = await staff(request);
  const session = await accessible(sessionId, member);
  const resolvedAt = session.resolved_at;
  if (session.mode !== "resolved" || !resolvedAt) throw new StaffError("Resolve this conversation before running a quality review.",409);
  const existing = await savedQualityReview(session.id,resolvedAt);
  if (existing) return json(existing);

  const db = database();
  const previousResolution = await db.prepare(`SELECT MAX(created_at) AS at FROM shop_events
    WHERE session_id=? AND action='resolve' AND created_at<?`).bind(session.id,resolvedAt).first<{at:number|null}>();
  const lowerBound = previousResolution?.at ?? -1;
  const messages = await db.prepare(`SELECT id,role,text,created_at FROM shop_messages
    WHERE session_id=? AND created_at>? AND created_at<=? ORDER BY created_at DESC,rowid DESC LIMIT ?`)
    .bind(session.id,lowerBound,resolvedAt,maxQualityMessages+1).all<ChatMessage>();
  const transcript = qualityTranscript(messages.results.reverse(),resolvedAt,lowerBound);
  if (!transcript.length) throw new StaffError("There are no messages to review in this resolution cycle.",422);

  const {XAI_API_KEY:key,XAI_MODEL:model = defaultGrokModel} = storeEnv();
  let findings = ruleFindings(transcript);
  const reviewKey = needsModelReview(findings) ? key : undefined;
  if (reviewKey) {
    await boundedRate(`quality:${member.user_id}`,12);
    try {
      findings = mergeFindings(findings,await modelFindings(transcript,reviewKey,model));
    } catch {
      throw new StaffError("The AI quality review could not be completed. Please try again.",503);
    }
  }

  const currentMember = await staff(request);
  const review = reviewRecord(resolvedAt,transcript,reviewKey ? "grok" : "rules",findings);
  const saved = await db.prepare(`INSERT OR IGNORE INTO shop_events(id,session_id,actor_id,action,detail,created_at)
    SELECT ?,id,?,'quality_review',?,? FROM shop_sessions
    WHERE id=? AND mode='resolved' AND resolved_at=? AND revision=?
      AND (assigned_to IS NULL OR assigned_to=? OR ?='admin')`)
    .bind(qualityReviewId(session.id,resolvedAt),currentMember.user_id,JSON.stringify(review),review.reviewedAt,
      session.id,resolvedAt,session.revision,currentMember.user_id,currentMember.role).run();
  if (saved.meta.changes) return json(review);
  const current = await accessible(session.id,currentMember);
  if (current.mode === "resolved" && current.resolved_at === resolvedAt) {
    const concurrent = await savedQualityReview(session.id,resolvedAt);
    if (concurrent) return json(concurrent);
  }
  throw new StaffError("The conversation changed during review. Refresh and try again.",409);
}

export async function analytics(request: Request) {
  await staff(request,true);const db=database(), since=Date.now()-30*86400000;
  const [summary,agents,methods,events]=await Promise.all([
    db.prepare(`SELECT (SELECT COUNT(*) FROM shop_sessions) conversations,(SELECT COUNT(*) FROM shop_sessions WHERE mode='waiting') waiting,(SELECT COUNT(*) FROM shop_tickets WHERE status='pending') pending_tickets,(SELECT AVG(rating) FROM shop_feedback WHERE message_id IS NULL AND created_at>=?) satisfaction,(SELECT AVG(rating) FROM shop_feedback WHERE message_id IS NOT NULL AND created_at>=?) answer_rating,(SELECT COUNT(*) FROM shop_feedback WHERE created_at>=?) feedback_count,(SELECT AVG(latency_ms) FROM shop_messages WHERE role='assistant' AND created_at>=?) assistant_latency_ms,(SELECT COUNT(*) FROM shop_events WHERE action='handoff' AND created_at>=?) handoffs,(SELECT COUNT(DISTINCT session_id) FROM shop_events WHERE action='handoff' AND created_at>=?) handoff_conversations,(SELECT COUNT(DISTINCT session_id) FROM shop_messages WHERE created_at>=?) active_conversations`).bind(since,since,since,since,since,since,since).first(),
    db.prepare(`SELECT m.user_id,m.email,(SELECT COUNT(*) FROM shop_sessions WHERE assigned_to=m.user_id AND mode!='resolved') workload,(SELECT COUNT(*) FROM shop_messages WHERE staff_id=m.user_id AND created_at>=?) replies,(SELECT COUNT(*) FROM shop_events WHERE actor_id=m.user_id AND action='resolve' AND created_at>=?) resolutions,(SELECT AVG(CAST(json_extract(detail,'$.response_ms') AS REAL)) FROM shop_events WHERE actor_id=m.user_id AND action='first_reply' AND created_at>=?) response_ms,(SELECT AVG(CAST(json_extract(detail,'$.resolution_ms') AS REAL)) FROM shop_events WHERE actor_id=m.user_id AND action='resolve' AND created_at>=?) resolution_ms FROM staff_members m ORDER BY m.email`).bind(since,since,since,since).all(),
    db.prepare("SELECT method,COUNT(*) count,AVG(latency_ms) latency_ms FROM shop_messages WHERE role='assistant' AND created_at>=? GROUP BY method").bind(since).all(),
    db.prepare("SELECT e.id,e.action,e.session_id,e.detail,e.created_at,m.email actor_email FROM shop_events e LEFT JOIN staff_members m ON m.user_id=e.actor_id ORDER BY e.created_at DESC LIMIT 100").all(),
  ]);
  return {summary,agents:agents.results,methods:methods.results,events:events.results,windowDays:30,measurement:"Response and resolution times start when human help is requested. Legacy messages without staff identity are excluded from per-agent metrics. Model token usage is reported only when supplied by the provider."};
}

export async function operation(request: Request, data: Record<string,unknown>): Promise<Response|null> {
  const action=String(data.action), db=database();
  if(action==="review_quality") return reviewQuality(request,data.sessionId);
  if(action==="prepare_case_brief") {
    const member = await staff(request);
    const session = await accessible(data.sessionId, member);
    if (session.mode === "resolved") throw new StaffError("This case is resolved.", 409);

    const readCase = async () => {
      const [messages, orders, tickets] = await db.batch([
        db.prepare("SELECT id,role,text FROM shop_messages WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT ?").bind(session.id, triageMessageLimit),
        db.prepare("SELECT id,status FROM shop_orders WHERE session_id=? ORDER BY id").bind(session.id),
        db.prepare(`SELECT t.order_id,t.kind,t.status,e.status AS execution_status FROM shop_tickets t
          LEFT JOIN return_executions e ON e.ticket_id=t.id WHERE t.session_id=? ORDER BY t.id`).bind(session.id),
      ]);
      return {
        messages: messages.results.reverse() as Pick<ChatMessage, "id" | "role" | "text">[],
        orders: orders.results as Pick<ShopOrder, "id" | "status">[],
        tickets: tickets.results as Pick<SupportTicket, "order_id" | "kind" | "status" | "execution_status">[],
      };
    };
    const records = await readCase();
    const {XAI_API_KEY: key, XAI_MODEL: model = defaultGrokModel} = storeEnv();
    if (key) await boundedRate(`triage:${member.user_id}`, 20);
    const brief = await prepareCaseBrief(records, key ? {key, model} : undefined);
    const current = await accessible(session.id, await staff(request));
    if (current.revision !== session.revision || current.mode !== session.mode ||
        JSON.stringify(await readCase()) !== JSON.stringify(records)) {
      throw new StaffError("The case changed while preparing the brief. Try again for the latest details.", 409);
    }
    if (!brief) throw new StaffError("This conversation has no recent customer messages to brief.", 422);
    return json(brief);
  }
  if(action==="restore"){
    await boundedRate(`recovery:${await tokenHash(request.headers.get('CF-Connecting-IP')||'shared')}`,10);
    if(typeof data.code!=="string"||!/^[a-f0-9]{64}$/.test(data.code)) throw new StaffError("The recovery code is invalid or expired.",403);
    const row=await db.prepare("SELECT session_id FROM shop_recovery WHERE token_hash=? AND expires_at>?").bind(await tokenHash(data.code),Date.now()).first<{session_id:string}>();
    if(!row)throw new StaffError("The recovery code is invalid or expired.",403);
    const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    await db.prepare("INSERT INTO shop_access(token_hash,session_id,expires_at) VALUES(?,?,?)").bind(await tokenHash(token),row.session_id,Date.now()+30*86400000).run();
    return json(await snapshot(row.session_id),200,`harbor_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${new URL(request.url).protocol==='https:'?'; Secure':''}`);
  }
  if(["recovery","feedback","return_draft","confirm_return"].includes(action)){
    const session=await getSession(request);
    if(action==="recovery"){
      const code=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
      await db.prepare("INSERT INTO shop_recovery(token_hash,session_id,expires_at) VALUES(?,?,?) ON CONFLICT(session_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at").bind(await tokenHash(code),session.id,Date.now()+365*86400000).run();
      return json({code,expiresInDays:365},200,session.cookie);
    }
    if(action==="feedback"){
      if(!Number.isInteger(data.rating)||Number(data.rating)<1||Number(data.rating)>5||typeof data.comment!=="string"||data.comment.length>1000)throw new StaffError("Choose a rating from 1 to 5 and a comment up to 1,000 characters.");
      const messageId=typeof data.messageId==='string'?data.messageId:null;
      if(messageId){if(!await db.prepare("SELECT id FROM shop_messages WHERE id=? AND session_id=? AND role IN ('assistant','staff')").bind(messageId,session.id).first())throw new StaffError("Message not found.",404);}
      const resolved=messageId?null:await db.prepare("SELECT resolved_at FROM shop_sessions WHERE id=? AND mode='resolved'").bind(session.id).first<{resolved_at:number}>();
      if(!messageId&&!resolved)throw new StaffError("You can rate a conversation after it is resolved.",409);
      const id=messageId?`${session.id}:${messageId}`:`resolution:${session.id}:${resolved!.resolved_at}`;
      await db.prepare("INSERT INTO shop_feedback(id,session_id,message_id,rating,comment,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment").bind(id,session.id,messageId,Number(data.rating),data.comment,Date.now()).run();
      return json({saved:true},200,session.cookie);
    }
    if(action==='return_draft')await prepareReturn(session.id,data.orderId,data.reason,null);
    else if(action==='confirm_return'){
      const ticket=await db.prepare("SELECT id,order_id,status FROM shop_tickets WHERE id=? AND session_id=? AND kind='return' AND status IN ('draft','pending')").bind(String(data.ticketId),session.id).first<{id:string;order_id:string;status:string}>();
      if(!ticket)throw new StaffError("Return draft not found.",404);
      if(ticket.status==='draft')await eligibleOrder(session.id,ticket.order_id);
      await db.batch([
        db.prepare("UPDATE shop_tickets SET status='pending',updated_at=? WHERE id=? AND session_id=? AND status='draft'")
          .bind(Date.now(),ticket.id,session.id),
        db.prepare(`INSERT INTO shop_events(id,session_id,action,detail,created_at)
          SELECT ?,?,'return_confirmed',json_object('traceId',?),? WHERE changes()>0`)
          .bind(crypto.randomUUID(),session.id,ticket.id,Date.now()),
      ]);
      await handoff(session.id,"Customer confirmed a return request.",ticket.order_id);
    }
    return json(await snapshot(session.id),200,session.cookie);
  }
  if(!["takeover","resume","resolve","reply","assign","metadata","note","prepare_return","review_ticket","retry_return","deliver"].includes(action))return null;
  const member=await staff(request), session=await accessible(data.sessionId,member),now=Date.now();
  if(action==='reply'&&(typeof data.text!=='string'||!data.text.trim()||data.text.length>2000||!validId(data.requestId)))throw new StaffError("Write a reply of up to 2,000 characters.");
  if(action==='note'&&(typeof data.text!=='string'||!data.text.trim()||data.text.length>2000||!validId(data.requestId)))throw new StaffError("Write a note up to 2,000 characters.");
  if(action==='metadata'&&(!['normal','high','urgent'].includes(String(data.priority))||!Array.isArray(data.tags)||data.tags.length>8||data.tags.some(t=>typeof t!=='string'||!/^[a-zA-Z0-9 -]{1,30}$/.test(t))))throw new StaffError("Choose a valid priority and up to eight short tags.");
  if(action==='assign'){
    if(member.role!=='admin'&&data.assignee!==member.user_id)throw new StaffError("Only an administrator can reassign conversations.",403);
    if(data.assignee!==null&&!await db.prepare("SELECT user_id FROM staff_members WHERE user_id=? AND status='active'").bind(String(data.assignee)).first())throw new StaffError("Choose an active team member.");
    const result=await db.prepare("UPDATE shop_sessions SET assigned_to=?,revision=revision+1 WHERE id=? AND (assigned_to IS NULL OR assigned_to=? OR ?='admin')").bind(data.assignee,session.id,member.user_id,member.role).run();
    if(!result.meta.changes)throw new StaffError("Another agent has claimed this conversation.",409);
    await recordEvent(session.id,member.user_id,'assign',{assignee:data.assignee});
  }else{
    const claim=await db.prepare("UPDATE shop_sessions SET assigned_to=COALESCE(assigned_to,?) WHERE id=? AND (assigned_to IS NULL OR assigned_to=? OR ?='admin')").bind(member.user_id,session.id,member.user_id,member.role).run();
    if(!claim.meta.changes)throw new StaffError("Another agent has claimed this conversation.",409);
    if(action==='reply'){
      if(typeof data.text!=='string'||!data.text.trim()||data.text.length>2000||!validId(data.requestId))throw new StaffError("Write a reply of up to 2,000 characters.");
      const sources=JSON.stringify(replyEvidence(data.policyId));
      const id=`${session.id}:staff:${data.requestId}`, existing=await db.prepare("SELECT text,staff_id,sources FROM shop_messages WHERE id=?").bind(id).first<{text:string;staff_id:string;sources:string}>();
      if(existing){if(existing.text!==data.text.trim()||existing.staff_id!==member.user_id||existing.sources!==sources)throw new StaffError("This reply reference was already used.",409);return json(await staffSnapshot(session.id));}
      const saved=await db.batch([
        db.prepare("UPDATE shop_sessions SET mode='human',revision=revision+1,resolved_at=NULL,updated_at=? WHERE id=?").bind(now,session.id),
        db.prepare("INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at) SELECT ?,id,?,'first_reply',json_object('response_ms',?-waiting_since),? FROM shop_sessions WHERE id=? AND waiting_since IS NOT NULL AND NOT EXISTS(SELECT 1 FROM shop_messages WHERE session_id=? AND role='staff' AND created_at>=waiting_since)").bind(crypto.randomUUID(),member.user_id,now,now,session.id,session.id),
        db.prepare("INSERT OR IGNORE INTO shop_messages(id,session_id,role,text,staff_id,sources,created_at) VALUES(?,?,'staff',?,?,?,?)").bind(id,session.id,data.text.trim(),member.user_id,sources,now),
        db.prepare("INSERT INTO shop_events(id,session_id,actor_id,action,created_at) SELECT ?,?,?, 'reply',? WHERE changes()>0").bind(crypto.randomUUID(),session.id,member.user_id,now),
      ]);
      if(!saved[2].meta.changes){const actual=await db.prepare("SELECT text,staff_id,sources FROM shop_messages WHERE id=?").bind(id).first<{text:string;staff_id:string;sources:string}>();if(actual?.text!==data.text.trim()||actual.staff_id!==member.user_id||actual.sources!==sources)throw new StaffError("This reply reference was already used.",409);}
    }else if(['takeover','resume','resolve'].includes(action)){
      const mode=action==='takeover'?'human':action==='resume'?'auto':'resolved';
      if(action==='resolve'&&session.mode==='resolved')return json(await staffSnapshot(session.id));
      const detail=JSON.stringify(action==='resolve'?{resolution_ms:session.waiting_since?now-session.waiting_since:null}:{});
      const changed=await db.batch([
        db.prepare("INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at) SELECT ?,id,?,?,?,? FROM shop_sessions WHERE id=? AND mode=?").bind(crypto.randomUUID(),member.user_id,action,detail,now,session.id,session.mode),
        db.prepare("UPDATE shop_sessions SET mode=?,revision=revision+1,resolved_at=?,waiting_since=CASE WHEN ?='auto' THEN NULL ELSE waiting_since END,updated_at=? WHERE id=? AND mode=?").bind(mode,mode==='resolved'?now:null,mode,now,session.id,session.mode),
      ]);
      if(!changed[1].meta.changes)throw new StaffError("The conversation changed. Refresh and retry.",409);
    }else if(action==='metadata'){
      if(!['normal','high','urgent'].includes(String(data.priority))||!Array.isArray(data.tags)||data.tags.length>8||data.tags.some(t=>typeof t!=='string'||!/^[a-zA-Z0-9 -]{1,30}$/.test(t)))throw new StaffError("Choose a valid priority and up to eight short tags.");
      await db.prepare("UPDATE shop_sessions SET priority=?,tags=? WHERE id=?").bind(data.priority,JSON.stringify(data.tags),session.id).run();
      await recordEvent(session.id,member.user_id,'metadata',{priority:data.priority,tags:data.tags});
    }else if(action==='note'){
      if(typeof data.text!=='string'||!data.text.trim()||data.text.length>2000||!validId(data.requestId))throw new StaffError("Write a note up to 2,000 characters.");
      const noteId=`${session.id}:${data.requestId}`,old=await db.prepare("SELECT text FROM shop_notes WHERE id=?").bind(noteId).first<{text:string}>();
      if(old&&old.text!==data.text.trim())throw new StaffError("This note reference was already used.",409);
      await db.prepare("INSERT OR IGNORE INTO shop_notes(id,session_id,staff_id,text,created_at) VALUES(?,?,?,?,?)").bind(noteId,session.id,member.user_id,data.text.trim(),now).run();
    }else if(action==='prepare_return')await prepareReturn(session.id,data.orderId,data.reason,member.user_id);
    else if(action==='deliver'){
      const result=await db.prepare("UPDATE shop_orders SET status='delivered',delivered_at=COALESCE(delivered_at,?) WHERE id=? AND session_id=?").bind(now,String(data.orderId),session.id).run();
      if(!result.meta.changes)throw new StaffError("Order not found.",404);
      await recordEvent(session.id,member.user_id,'demo_delivery',{orderId:data.orderId});
    }else if(action==='review_ticket'){
      if(!['approved','rejected','resolved'].includes(String(data.status)))throw new StaffError("Choose a valid review decision.");
      await reviewTicket(session.id, String(data.ticketId), String(data.status), member.user_id);
    }else if(action==='retry_return'){
      await requeueReturn(session.id, String(data.ticketId), member.user_id);
    }
  }
  return json(await staffSnapshot(session.id));
}
