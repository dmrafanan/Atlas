import { env } from "cloudflare:workers";
import { currentStaff } from "../../../staff/runtime";
export const dynamic="force-dynamic";
type Config={ATLAS_API_URL?:string;ATLAS_KNOWLEDGE_SECRET?:string};
const encode=(value:string)=>btoa(value).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const json=(message:string,status:number)=>Response.json({detail:message},{status,headers:{'Cache-Control':'no-store'}});
async function proxy(request:Request,{params}:{params:Promise<{path:string[]}>}){
  try{
    const member=await currentStaff(request);if(!member)return json('Staff sign-in is required for private knowledge.',403);
    const config=env as unknown as Config;
    if(!config.ATLAS_API_URL||!config.ATLAS_KNOWLEDGE_SECRET||config.ATLAS_KNOWLEDGE_SECRET.length<32)return json('The private knowledge backend is not connected yet.',503);
    const base=new URL(config.ATLAS_API_URL);
    if(base.protocol!=='https:'&&!(import.meta.env.DEV&&['localhost','127.0.0.1'].includes(base.hostname)))return json('The knowledge service address is invalid.',503);
    const path=(await params).path.join('/');
    const allowed=/^(health|v1\/(agent(?:\/chats\/[^/]+|\/approvals\/[^/]+)?|answer|search|documents(?:\/import|\/[^/]+(?:\/(?:file|replace|permissions))?)?|chats(?:\/[^/]+)?|evaluations\/latest|knowledge\/audit))$/;
    if(!allowed.test(path)||path.includes('..')||/[%\\]/.test(path))return json('Endpoint not available.',404);
    if(request.method!=='GET'&&request.headers.get('origin')!==new URL(request.url).origin)return json('Use this website to update knowledge.',403);
    if(member.role!=='admin'&&(path==='v1/evaluations/latest'||path==='v1/knowledge/audit'||path.startsWith('v1/documents')&&request.method!=='GET'))return json('Administrator access is required.',403);
    const groups=member.role==='admin'?['employees','hr','finance','engineering','sre','leadership']:['employees'];
    const payload=encode(JSON.stringify({sub:member.user_id,groups,role:member.role,aud:'atlas-knowledge',exp:Math.floor(Date.now()/1000)+90}));
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(config.ATLAS_KNOWLEDGE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const signed=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload)));
    const token=`${payload}.${encode(String.fromCharCode(...signed))}`;
    const url=new URL(path,`${base.origin}${base.pathname.replace(/\/$/,'')}/`),query=new URL(request.url).searchParams;
    for(const [k,v]of query)if(k!=='user_groups')url.searchParams.append(k,v);
    const headers=new Headers({'Authorization':`Bearer ${token}`});
    let body:Uint8Array|undefined;
    if(request.method!=='GET'){
      const type=request.headers.get('content-type')||'application/json',limit=type.startsWith('application/pdf')?20*1024*1024:12000;
      if(Number(request.headers.get('content-length')||0)>limit)return json('Request is too large.',413);
      const reader=request.body?.getReader(),parts:Uint8Array[]=[];let length=0;
      if(reader)for(;;){const {value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>limit){await reader.cancel();return json('Request is too large.',413);}parts.push(value);}
      body=new Uint8Array(length);let position=0;for(const part of parts){body.set(part,position);position+=part.byteLength;}
      headers.set('Content-Type',type);
    }
    const response=await fetch(url,{method:request.method,headers,body:body as BodyInit|undefined,redirect:'error',signal:AbortSignal.timeout(125000)});
    const outgoing=new Headers({'Cache-Control':'no-store','Content-Type':response.headers.get('Content-Type')||'application/json','X-Content-Type-Options':'nosniff'});
    if(path==='health'&&response.ok){const health=await response.json() as Record<string,unknown>;return Response.json({...health,identity:{role:member.role,groups},chunks_path:undefined},{headers:outgoing});}
    return new Response(response.body,{status:response.status,headers:outgoing});
  }catch{return json('The private knowledge service is unavailable. Please retry.',503);}
}
export {proxy as GET,proxy as POST,proxy as DELETE};
