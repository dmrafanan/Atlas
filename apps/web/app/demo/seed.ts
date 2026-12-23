import type { StaffChatSnapshot, ShopSession } from "../store/types";
import type { StaffMember } from "../staff/client";
import type { AnswerPayload } from "../atlas-data";
import { answerFromDemoCorpus } from "../atlas-data";
import { products, publicPolicies, answerFromKnowledge } from "../store/catalog";
import type { AgentResult, LeaveDraft } from "../employee-client";
export type DemoEvent = { id:string; action:string; actor_email:string; actor_id:string|null; created_at:number; detail:string };
export type Conversation = Omit<StaffChatSnapshot,"events"|"session"> & { session:ShopSession & {customer_name:string;subject:string;waiting_since:number|null};events:DemoEvent[] };
export type Invite = {id:string;email:string;role:"admin"|"agent";token:string;created_at:number;expires_at:number;accepted_at:number|null;revoked_at:number|null;delivery:string};
export type DemoState = {
  sampleDay:string;
  members:StaffMember[]; credentials:Record<string,string>; invites:Invite[]; conversations:Conversation[]; customerId:string;
  chats:{id:string;title:string;owner:string;turns:{query:string;result:AnswerPayload;state:string}[]}[];
  employee:{owner:string;balances:Record<string,{annual:number;sick:number}>;requests:(LeaveDraft & {owner:string})[];chats:{id:string;owner:string;turns:{query:string;result:AgentResult}[]}[];replays:Record<string,AgentResult>};
};
export const demoId = (n:number) => n.toString(16).padStart(64,"0");
const day = 86400000;
export function manilaDay(now=Date.now()){
  return new Date(now+8*3600000).toISOString().slice(0,10);
}
function workday(today:string,offset:number){
  let date=Date.parse(today)+offset*day;
  while([0,6].includes(new Date(date).getUTCDay())) date+=Math.sign(offset)*day;
  return new Date(date).toISOString().slice(0,10);
}
export function seedDemo(now=Date.now()):DemoState {
  const members:StaffMember[]=[
    {user_id:"demo:admin",email:"admin@example.com",role:"admin",status:"active"},
    {user_id:"demo:employee",email:"employee@example.com",role:"agent",status:"active"},
    {user_id:"demo:morgan",email:"morgan@example.com",role:"agent",status:"active"},
    {user_id:"demo:taylor",email:"taylor@example.com",role:"agent",status:"revoked"},
  ];
  const scenarios = [
    {name:"Mia Santos",subject:"Headphones stopped charging",mode:"waiting",product:"wireless-headphones",question:"My headphones stopped charging after a week. Can a person help with a return?",reply:"I’ve found your delivered order. Please confirm the return request in My orders so our team can review it.",tags:["return","battery"],priority:"high",ticket:"pending"},
    {name:"Noah Reyes",subject:"USB-C hub display setup",mode:"human",product:"usb-c-hub",question:"The hub works for my keyboard, but my monitor is blank. Can someone help?",reply:"Happy to help, Noah. Video requires a USB-C port with DisplayPort Alt Mode. Could you check the port specification on your laptop?",tags:["setup","compatibility"],priority:"normal",ticket:"handoff"},
    {name:"Isabella Lim",subject:"Approved keyboard return",mode:"resolved",product:"mechanical-keyboard",question:"One key keeps repeating. I received the keyboard five days ago and would like to return it.",reply:"Your confirmed return has been approved in this demo. The case is complete. No real refund or collection is initiated.",tags:["return","completed"],priority:"normal",ticket:"approved"},
    {name:"Ethan Garcia",subject:"Mouse connection restored",mode:"resolved",product:"wireless-mouse",question:"My mouse won’t connect over Bluetooth. Is there another way to use it?",reply:"The mouse also supports the included 2.4 GHz USB receiver. Select receiver mode and connect the receiver to your computer.",tags:["setup","completed"],priority:"normal",ticket:"resolved"},
    {name:"Ava Mendoza",subject:"Delivery status follow-up",mode:"waiting",product:"hd-webcam",question:"Can I speak to the team about my webcam delivery? My reference is in My orders.",reply:"I’ve asked the team to review your simulated delivery. Please keep this conversation open for an update.",tags:["delivery"],priority:"normal",ticket:"handoff"},
    {name:"Lucas Tan",subject:"Monitor speakers clarified",mode:"resolved",product:"desk-monitor",question:"Does the 27-inch monitor have built-in speakers?",reply:"The monitor does not have built-in speakers. You can use separate speakers or headphones connected to your computer.",tags:["product","completed"],priority:"normal",ticket:"resolved"},
    {name:"Sofia Ramos",subject:"Return draft awaiting confirmation",mode:"human",product:"bluetooth-speaker",question:"My speaker no longer holds a charge. Can you prepare a return request?",reply:"I’ve prepared a return draft using the returns policy. Open My orders to review the details, then confirm before we can approve it.",tags:["return","confirmation"],priority:"high",ticket:"draft"},
    {name:"Liam Flores",subject:"Warranty evidence shared",mode:"resolved",product:"wireless-headphones",question:"Where can I find your warranty conditions?",reply:"I’ve shared the warranty policy above. We’ll review any future claim against its conditions rather than promise a replacement in advance.",tags:["warranty","completed"],priority:"normal",ticket:"resolved"},
    {name:"Emma Castillo",subject:"Shopping assistant recommendation",mode:"auto",product:"wireless-mouse",question:"What connectivity options does the wireless mouse support?",reply:"Thank you, that helps me compare it with my current setup.",tags:["presales"],priority:"normal",ticket:"none"},
    {name:"Bianca Reyes",subject:"Refund promise · QA sample",mode:"resolved",product:"bluetooth-speaker",question:"The speaker won’t charge. Can you refund my order?",reply:"Your payment has been refunded.",tags:["return","qa-sample"],priority:"normal",ticket:"approved"},
  ];
  const conversations:Conversation[]=scenarios.map((s,i)=>{
    const id=demoId(i+1),base=now-1800000-i*1200000,agent=i===5?members[2]:members[1],qaSample=s.tags.includes("qa-sample");
    const answered=answerFromKnowledge(s.question,s.product,[]),policy=publicPolicies.find(p=>p.id===(s.tags.includes("return")?"returns":"warranty"))||publicPolicies[0];
    const p=products.find(p=>p.id===s.product)!;
    const resolved=s.mode==="resolved", waiting=s.mode==="waiting";
    const c:Conversation={
      session:{id,customer_name:s.name,subject:s.subject,mode:s.mode as ShopSession["mode"],revision:1,updated_at:base+1800000,waiting_since:s.mode==="auto"?null:base+60000,resolved_at:resolved?base+1800000:null,assigned_to:waiting||s.mode==="auto"?null:agent.user_id,assigned_email:waiting||s.mode==="auto"?undefined:agent.email,priority:s.priority,tags:JSON.stringify(s.tags)},
      messages:[{id:`${id}:1`,role:"customer",text:`Hi, I’m ${s.name}. ${s.question}`,sources:[],created_at:base},{id:`${id}:2`,role:"assistant",text:answered.text,sources:answered.sources,method:"seeded_source_search",latency_ms:420+i*35,created_at:base+2000}],
      orders:[{id:`HBR-DEMO${i+1}`,items:[{productId:p.id,name:p.name,price:p.price,quantity:1}],subtotal:p.price,shipping:p.price>=3000?0:150,created_at:base-4*86400000,status:i===4?"placed":"delivered",delivered_at:i===4?null:base-2*86400000}],
      assistant:"Fictional demo · source-based answers",tickets:[],feedback:[],notes:[],events:[],
    };
    if(s.mode!=="auto"){
      c.events.push({id:`${id}:handoff`,action:"handoff",actor_email:"Customer / assistant",actor_id:null,detail:"{}",created_at:base+60000});
      if(!waiting)c.messages.push({id:`${id}:3`,role:"staff",staff_email:agent.email,text:s.reply,sources:s.tags.includes("return")?[{id:policy.id,title:policy.title,quote:policy.text}]:[],created_at:base+180000,method:"seeded_staff_reply"});
      if(!waiting)c.events.push({id:`${id}:reply`,action:"first_reply",actor_email:agent.email,actor_id:agent.user_id,detail:JSON.stringify({response_ms:120000}),created_at:base+180000});
      c.tickets.push({id:`ticket-demo-${i+1}`,order_id:c.orders[0]?.id||null,kind:s.tags.includes("return")?"return":"handoff",status:["handoff","resolved"].includes(s.ticket)?(resolved?"resolved":"pending"):s.ticket,reason:s.question,sources:s.tags.includes("return")?[{id:policy.id,title:policy.title,quote:policy.text}]:[],created_at:base+120000});
      if(!waiting)c.notes!.push({id:`note-demo-${i}`,text:qaSample?"Fictional quality review example. The return was approved in the demo.":resolved?"Outcome verified with the fictional customer. Evidence and case history retained for review.":"Order and product checked. Keep the customer informed and record the next step here.",staff_email:agent.email,created_at:base+200000});
      if(resolved){
        c.messages.push({id:`${id}:4`,role:"customer",text:qaSample?"I’m confused. I thought this store didn’t take a payment.": "That answers my question. Thank you for helping me today!",sources:[],created_at:base+1600000});
        c.events.push({id:`${id}:resolve`,action:"resolve",actor_email:agent.email,actor_id:agent.user_id,detail:JSON.stringify({resolution_ms:1740000}),created_at:base+1800000});
        c.feedback.push({message_id:null,rating:qaSample?2:i===5?4:5,comment:qaSample?"The refund explanation was unclear.":"Clear explanation and helpful support."});
      }
    }
    if(resolved) c.feedback.push({message_id:c.messages[1].id,rating:i===5?5:4,comment:"The product information helped."});
    if(waiting)c.notes!.push({id:`note-demo-${i}`,text:i===0?"Return confirmed. Check the charging issue before approval.":"Check the shipping status before replying.",staff_email:agent.email,created_at:base+200000});
    return c;
  });
  const sampleDay=manilaDay(now);
  const profiles=members.slice(0,2);
  const requests:DemoState["employee"]["requests"]=profiles.flatMap(({user_id:owner},index)=>
    ["approved","pending"].map((status,i)=>{
      const date=workday(sampleDay,i?21+index*7:-10);
      return {id:i?`leave-demo-pending-${index}`:index?"leave-demo-completed":"leave-demo-admin",owner,
        start_date:date,end_date:date,leave_type:"annual" as const,reason:i?"Family trip":"Family appointment",
        working_days:1,expires_at:0,status};
    }));
  const chats=profiles.map(({user_id:owner},index)=>({
    id:index?"demo-knowledge-welcome":"demo-knowledge-admin",owner,title:"Annual leave and remote work",
    turns:["How much annual leave does a full-time employee receive?","What is the remote work policy?"].map(query=>{
      const result=answerFromDemoCorpus(query,["employees"]);
      return {query,result,state:result.state};
    })
  }));
  const agentChats=chats.map(({owner,turns})=>{
    const id=`demo-agent-${owner}`,{query,result}=turns[0];
    return {id,owner,turns:[{query,result:{conversation_id:id,trace_id:id,answer:result.answer,
      clarification:null,approval:null,sources:result.sources,steps:[{tool:"search_demo_documents",status:"completed",latency_ms:0}],
      latency_ms:0,stop_reason:"demo_completed"}}]};
  });
  return {sampleDay,members,credentials:{},conversations,customerId:conversations.find(c=>c.session.mode==="auto")!.session.id,invites:[
    {id:"invite-demo-pending",email:"riley@example.com",role:"agent",token:"a".repeat(64),created_at:now-3600000,expires_at:now+86400000,accepted_at:null,revoked_at:null,delivery:"demo"},
    {id:"invite-demo-accepted",email:"employee@example.com",role:"agent",token:"seeded-accepted",created_at:now-7*86400000,expires_at:now-5*86400000,accepted_at:now-6*86400000,revoked_at:null,delivery:"demo"},
  ],employee:{owner:"demo:employee",balances:{"demo:employee":{annual:12,sick:8},"demo:admin":{annual:15,sick:10}},requests,chats:agentChats,replays:{}},chats};
}

// Only replace untouched fixtures. Keep whole edited threads so references,
// decisions, timestamps and their audit trails stay together.
export function refreshSamples(state:DemoState,now=Date.now()){
  const fresh=seedDemo(now);
  for(const sample of fresh.conversations){
    const i=state.conversations.findIndex(c=>c.session.id===sample.session.id);
    if(i<0){state.conversations.push(sample);continue;}
    const old=state.conversations[i];
    if(old.session.revision!==1 || old.qualityReview)continue;
    // Older workspaces saved feedback without incrementing the revision.
    for(const rating of old.feedback){
      sample.feedback=sample.feedback.filter(f=>f.message_id!==rating.message_id);
      sample.feedback.push(rating);
    }
    state.conversations[i]=sample;
  }
  for(const invite of fresh.invites){
    const old=state.invites.find(i=>i.id===invite.id);
    if(!old)state.invites.push(invite);
    else if(!old.accepted_at&&!old.revoked_at)Object.assign(old,invite);
  }
  for(const sample of fresh.employee.requests){
    const old=state.employee.requests.find(r=>r.id===sample.id);
    if(old && old.status!==sample.status)continue;
    const conflict=state.employee.requests.some(r=>r!==old && r.owner===sample.owner &&
      ["approved","pending"].includes(r.status) && r.start_date<=sample.end_date && r.end_date>=sample.start_date);
    if(conflict)continue;
    if(old)Object.assign(old,sample);
    else state.employee.requests.push(sample);
  }
  for(const chat of fresh.chats)if(!state.chats.some(x=>x.id===chat.id))state.chats.push(chat);
  for(const chat of fresh.employee.chats)if(!state.employee.chats.some(x=>x.id===chat.id))state.employee.chats.unshift(chat);
  state.sampleDay=fresh.sampleDay;
}
