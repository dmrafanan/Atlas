import { generateAnswer } from "./server";
import { investigateReturn, type DemoReturns } from "./return-agent";
import type { Turn } from "./retrieval";
import type { AssistantAnswer } from "./catalog";

export async function respondToShopper(
  sessionId:string, revision:number, text:string, productId:string|undefined, turns:Turn[],
  loadOrders:()=>Promise<{id:string;status:string}[]>, demo?:DemoReturns,
):Promise<AssistantAnswer> {
  const needsPerson=/\b(human|person|agent|staff|specialist|team|manager|complaint|exception|hot|swollen|leaking|smoke|unsafe|burning)\b/i.test(text);
  if (!needsPerson) {
    const last=turns.at(-1);
    const answer=await investigateReturn(sessionId,revision,text,last ? {method:last.method??null,customerText:last.question}:null,demo);
    if (answer) return answer;
    if (/(?:\b(my|where|track|cancel)\b.*\b(order|package|delivery)\b|\bHBR-[A-Z0-9]+\b)/i.test(text)) {
      const orders=await loadOrders();
      const requested=/\bHBR-[A-Z0-9]+\b/i.exec(text)?.[0].toUpperCase();
      const order=requested ? orders.find(o=>o.id===requested) : orders[0];
      return {text:order ? `Your simulated order ${order.id} is ${order.status==='delivered'?'marked delivered in the demo':'saved'}. This portfolio demo does not process payments or dispatch physical goods. You can see its items and return requests in My orders. Ask for our team if you need help.` : "I can’t find that order in your browser’s demo session. Open My orders to check your references, or ask to speak to the team. I can only access orders from this session.",sources:[],handoff:false,method:"order_lookup"};
    }
  }
  return generateAnswer(text,productId,turns);
}
