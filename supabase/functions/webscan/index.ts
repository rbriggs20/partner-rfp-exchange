import { createClient } from "npm:@supabase/supabase-js@2";
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, content-type, apikey, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(o:unknown,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"Content-Type":"application/json",...CORS}});
const priv=(ip:string)=>{
  if(ip.includes(":")){const l=ip.toLowerCase();return l==="::1"||l==="::"||l.startsWith("fc")||l.startsWith("fd")||l.startsWith("fe80")||l.startsWith("::ffff:")}
  const p=ip.split(".").map(Number);if(p.length!==4||p.some(isNaN))return true;
  return p[0]===10||p[0]===127||p[0]===0||p[0]>=224||(p[0]===169&&p[1]===254)||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)||(p[0]===100&&p[1]>=64&&p[1]<=127);
};
async function safeUrl(u:URL){
  if(!/^https?:$/.test(u.protocol))throw new Error("Only http(s) sites");
  if(u.port&&!["80","443"].includes(u.port))throw new Error("Unsupported port");
  const h=u.hostname;
  if(!h.includes(".")||h.endsWith(".local")||h.endsWith(".internal")||/^[\d.]+$/.test(h)||h.includes(":"))throw new Error("Unsupported host");
  let ips:string[]=[];
  for(const t of ["A","AAAA"] as const){try{ips=ips.concat(await Deno.resolveDns(h,t))}catch(_){}}
  if(!ips.length)throw new Error("Could not resolve site");
  if(ips.some(priv))throw new Error("Site not allowed");
}
async function fetchPage(start:string){
  let u=new URL(start);
  for(let i=0;i<4;i++){
    await safeUrl(u);
    const c=new AbortController();const t=setTimeout(()=>c.abort(),8000);
    const r=await fetch(u,{redirect:"manual",signal:c.signal,headers:{"User-Agent":"PartnerRFPExchangeBot/1.0","Accept":"text/html"}});
    clearTimeout(t);
    if(r.status>=300&&r.status<400){const l=r.headers.get("location");if(!l)throw new Error("Bad redirect");u=new URL(l,u);continue}
    if(!r.ok)throw new Error("Site returned "+r.status);
    if(!(r.headers.get("content-type")||"").includes("html"))throw new Error("Not a web page");
    const reader=r.body!.getReader();let got=0;const chunks:Uint8Array[]=[];
    while(got<800000){const {done,value}=await reader.read();if(done)break;chunks.push(value);got+=value.length}
    try{await reader.cancel()}catch(_){}
    const buf=new Uint8Array(got);let o=0;for(const c2 of chunks){buf.set(c2,o);o+=c2.length}
    return new TextDecoder().decode(buf);
  }
  throw new Error("Too many redirects");
}
function toText(h:string){
  const title=(h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||"";
  const meta=(h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)||[])[1]||"";
  const body=h.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi," ").replace(/<[^>]+>/g," ")
   .replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&#?\w+;/g," ").replace(/\s+/g," ").trim();
  return (title+". "+meta+". "+body).slice(0,6000);
}
Deno.serve(async(req)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
  try{
    const auth=req.headers.get("Authorization")||"";
    const sb=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:auth}}});
    const {data:{user}}=await sb.auth.getUser(auth.replace(/^Bearer /,""));
    if(!user)return json({error:"Not signed in"},401);
    const {company_id}=await req.json();
    const {data:me}=await sb.from("profiles").select("company_id,is_admin").eq("id",user.id).maybeSingle();
    if(!me||(!me.is_admin&&me.company_id!==company_id))return json({error:"Not allowed"},403);
    const {data:co}=await sb.from("companies").select("id,type,data").eq("id",company_id).maybeSingle();
    if(!co)return json({error:"Company not found"},404);
    let site=String((co.data?.profile?.site)||"").trim();
    if(!site||site==="-")return json({error:"No website on profile"},400);
    if(!/^https?:\/\//i.test(site))site="https://"+site;
    const html=await fetchPage(site);
    return json({web:{text:toText(html),ext:[],synced:new Date().toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}),ts:Date.now(),live:true}});
  }catch(e){return json({error:String((e as Error).message||e)},502)}
});
