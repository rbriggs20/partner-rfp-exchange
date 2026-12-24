import { createClient } from "npm:@supabase/supabase-js@2";

const CATS = ["Fractional CFO","Bookkeeping","Tax","Audit readiness","Quality of earnings","ERP implementation","FP&A"];
const CORS = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, content-type, mcp-protocol-version, mcp-session-id","Access-Control-Allow-Methods":"POST, GET, OPTIONS"};
const TOOLS = [
 {name:"whoami",description:"Show which Partner RFP Exchange account and company you are connected as.",inputSchema:{type:"object",properties:{}}},
 {name:"list_providers",description:"List approved service providers (name, services, short description). Use before creating a targeted RFP.",inputSchema:{type:"object",properties:{}}},
 {name:"create_rfp",description:"Create a request for proposal as the connected requester. Without provider_names it is open to all providers. If the company's RFPs need admin review it is submitted as 'Pending review' and not visible to providers until approved. Confirm the details with the user before calling.",
  inputSchema:{type:"object",required:["title","description","category","budget_min","budget_max","budget_type","deadline"],properties:{
   title:{type:"string"},description:{type:"string",description:"Scope, timeline and context"},
   category:{type:"string",enum:CATS,description:"Closest service category"},
   budget_min:{type:"number"},budget_max:{type:"number"},
   budget_type:{type:"string",enum:["total","monthly"],description:"Whether the budget is a total or per month"},
   deadline:{type:"string",description:"Proposal due date, YYYY-MM-DD"},
   provider_names:{type:"array",items:{type:"string"},description:"Optional. Send only to these providers (names from list_providers)"}}}},
 {name:"list_my_rfps",description:"List your company's RFPs with status and proposal counts.",inputSchema:{type:"object",properties:{}}},
 {name:"get_rfp_proposals",description:"List proposals received on one of your RFPs.",inputSchema:{type:"object",required:["rfp_id"],properties:{rfp_id:{type:"string"}}}}
];
const uid = () => crypto.randomUUID();
const short = () => uid().replace(/-/g,"").slice(0,10);
const todayShort = () => new Date().toLocaleDateString("en-US",{month:"short",day:"numeric"});
const json = (o:unknown,status=200,extra:Record<string,string>={}) => new Response(JSON.stringify(o),{status,headers:{"Content-Type":"application/json",...CORS,...extra}});
const text = (t:string,isError=false) => ({content:[{type:"text",text:t}],isError});

async function runTool(sb:any, user:any, name:string, a:any){
  const {data:me} = await sb.from("profiles").select("*").eq("id",user.id).maybeSingle();
  if(!me) return text("No active Partner RFP Exchange account is linked to this login.",true);
  const {data:co} = me.company_id ? await sb.from("companies").select("*").eq("id",me.company_id).maybeSingle() : {data:null};
  if(name==="whoami") return text(JSON.stringify({name:me.name,email:me.email,role:me.role,admin:me.is_admin,company:co?co.data.name:null,companyType:co?co.type:null,companyStatus:co?co.status:null}));
  if(name==="list_providers"){
    const {data,error} = await sb.from("companies").select("id,data").eq("type","provider").eq("status","approved");
    if(error) return text(error.message,true);
    return text(JSON.stringify(data.map((c:any)=>({name:c.data.name,services:c.data.services||[],about:c.data.blurb||""}))));
  }
  if(me.is_admin||!co) return text("This tool works for requester accounts. Admin accounts cannot create or list RFPs here. Connect with a requester login.",true);
  if(name==="list_my_rfps"){
    const {data:rf,error} = await sb.from("rfps").select("id,status,data").eq("company_id",co.id).order("created_at",{ascending:false});
    if(error) return text(error.message,true);
    const {data:pr} = await sb.from("proposals").select("rfp_id");
    const n:Record<string,number> = {}; (pr||[]).forEach((p:any)=>{n[p.rfp_id]=(n[p.rfp_id]||0)+1});
    return text(JSON.stringify(rf.map((r:any)=>({id:r.id,title:r.data.title,status:r.status,category:r.data.category,budget:`${r.data.min}-${r.data.max} ${r.data.bt}`,deadline:r.data.deadline,proposals:n[r.id]||0}))));
  }
  if(name==="get_rfp_proposals"){
    const {data:rf} = await sb.from("rfps").select("id,data").eq("id",String(a.rfp_id)).eq("company_id",co.id).maybeSingle();
    if(!rf) return text("RFP not found in your company.",true);
    const {data:pr,error} = await sb.from("proposals").select("*").eq("rfp_id",rf.id);
    if(error) return text(error.message,true);
    const {data:cs} = await sb.from("companies").select("id,data");
    const nm:Record<string,string> = {}; (cs||[]).forEach((c:any)=>{nm[c.id]=c.data.name});
    return text(JSON.stringify({rfp:rf.data.title,proposals:pr.map((p:any)=>({provider:nm[p.provider_id]||p.provider_id,status:p.status,price:p.data.price,pricing:p.data.pt,weeks:p.data.weeks,summary:p.data.summary}))}));
  }
  if(name==="create_rfp"){
    if(co.type!=="client") return text("Only requester companies can create RFPs.",true);
    if(co.status!=="approved") return text("Your company is still waiting for admin approval.",true);
    const title=String(a.title||"").trim(); if(!title) return text("title is required",true);
    if(!CATS.includes(a.category)) return text("category must be one of: "+CATS.join(", "),true);
    if(!["total","monthly"].includes(a.budget_type)) return text("budget_type must be total or monthly",true);
    const min=Number(a.budget_min),max=Number(a.budget_max); if(!isFinite(min)||!isFinite(max)||min<0||max<min) return text("budget_min and budget_max must be numbers with max >= min",true);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(a.deadline))) return text("deadline must be YYYY-MM-DD",true);
    const {data:provs} = await sb.from("companies").select("id,data").eq("type","provider").eq("status","approved");
    let invited:string[] = [];
    if(Array.isArray(a.provider_names)&&a.provider_names.length){
      const miss:string[]=[];
      a.provider_names.forEach((n:string)=>{const m=(provs||[]).find((p:any)=>String(p.data.name).toLowerCase()===String(n).trim().toLowerCase())||(provs||[]).find((p:any)=>String(p.data.name).toLowerCase().includes(String(n).trim().toLowerCase()));if(m)invited.push(m.id);else miss.push(n)});
      if(miss.length) return text("No approved provider matches: "+miss.join(", ")+". Use list_providers for exact names.",true);
    }
    const vis = invited.length?"targeted":"open";
    const id = "r"+short();
    const obj = {id,companyId:co.id,by:me.name,title,category:a.category,desc:String(a.description||"No description."),bt:a.budget_type,min,max,deadline:a.deadline,vis,invited,files:[],status:"Open",created:new Date().toISOString().slice(0,10),awarded:null};
    const ins = await sb.from("rfps").insert({id,company_id:co.id,status:"Open",vis,invited,awarded:null,data:obj});
    if(ins.error) return text("Could not create the RFP: "+ins.error.message,true);
    const {data:saved} = await sb.from("rfps").select("status").eq("id",id).maybeSingle();
    const status = saved?saved.status:"Open";
    const notes:any[] = []; const N=(to:string,t:string)=>notes.push({id:uid(),to_id:to,data:{to,text:t,t:todayShort(),read:false,_k:null}});
    if(status==="Pending review") N("admin",`${co.data.name} submitted "${title}" for review.`);
    else{
      const tg = vis==="open" ? (provs||[]).map((p:any)=>p.id) : invited;
      tg.forEach((pid:string)=>N(pid,(vis==="open"?"New open RFP: ":"You were invited to an RFP: ")+title));
      N(co.id,`"${title}" is live.`);
    }
    notes.forEach(n=>{n.data._k=n.id});
    if(notes.length) await sb.from("notes").insert(notes);
    const aid=uid();
    await sb.from("audit").insert({id:aid,company_id:null,data:{id:"a"+short(),t:new Date().toISOString(),who:me.name,co:co.data.name,role:"client",action:"Created RFP",type:"RFP",rid:id,label:title,changes:[],detail:(vis==="open"?"Open to all providers":"Sent to "+invited.length+" provider"+(invited.length===1?"":"s"))+" (via Claude connector)",_k:aid}});
    return text(JSON.stringify({id,title,status,visibility:vis==="open"?"open to all providers":"selected providers",message:status==="Pending review"?"Submitted. It will go live once the platform admin approves it.":"The RFP is live."}));
  }
  return text("Unknown tool: "+name,true);
}

export async function handle(req:Request, createClient:any, env:Record<string,string>):Promise<Response>{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
  const url = new URL(req.url);
  const base = env.SUPABASE_URL+"/functions/v1/mcp";
  if(url.pathname.endsWith("/.well-known/oauth-protected-resource")){
    return json({resource:base,authorization_servers:[env.SUPABASE_URL+"/auth/v1"],bearer_methods_supported:["header"],resource_name:"Partner RFP Exchange"});
  }
  const challenge = {"WWW-Authenticate":`Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`};
  const auth = req.headers.get("authorization")||""; const token = auth.replace(/^Bearer\s+/i,"");
  if(!token) return json({error:"unauthorized"},401,challenge);
  const sb = createClient(env.SUPABASE_URL,env.SUPABASE_ANON_KEY,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:ud,error:ue} = await sb.auth.getUser(token);
  if(ue||!ud||!ud.user) return json({error:"invalid_token"},401,challenge);
  if(req.method!=="POST") return json({error:"method_not_allowed"},405);
  let body:any; try{body=await req.json()}catch(_){return json({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}},400)}
  const one = async (m:any)=>{
    const id = m.id; const ok=(result:any)=>({jsonrpc:"2.0",id,result}); const bad=(code:number,message:string)=>({jsonrpc:"2.0",id,error:{code,message}});
    if(id===undefined||id===null) return null; // notification
    switch(m.method){
      case "initialize": return ok({protocolVersion:(m.params&&m.params.protocolVersion)||"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"partner-rfp-exchange",version:"1.0.0"},instructions:"Create and track RFPs on Partner RFP Exchange as the signed-in requester. Confirm RFP details with the user before create_rfp."});
      case "ping": return ok({});
      case "tools/list": return ok({tools:TOOLS});
      case "tools/call":{
        try{return ok(await runTool(sb,ud.user,m.params.name,m.params.arguments||{}))}
        catch(e){return ok(text("Error: "+((e as any).message||e),true))}}
      default: return bad(-32601,"Method not found");
    }};
  if(Array.isArray(body)){const r=(await Promise.all(body.map(one))).filter(x=>x); return r.length?json(r):new Response(null,{status:202,headers:CORS})}
  const r = await one(body); return r?json(r):new Response(null,{status:202,headers:CORS});
}
// @ts-ignore Deno runtime
if(typeof Deno!=="undefined") Deno.serve((req:Request)=>handle(req,createClient,Deno.env.toObject()));
