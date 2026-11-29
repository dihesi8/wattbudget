// NVIDIA NIM (OpenAI-compatible) helper. Server-side only.
// Hosted models get retired (and retired ones can still appear in the model list), so we try
// several candidates, remember which ones answer, and skip the ones that return 404.
const BASE=()=>(process.env.NVIDIA_BASE_URL||'https://integrate.api.nvidia.com/v1').replace(/\/$/,'');
const PREF={
  text:['minimaxai/minimax-m3.1-flash','z-ai/glm-5.3-flash','nvidia/nemotron-3.5-lightning-30b-a3b','mistralai/mistral-large-4-1t-a52b','meta/llama-4-maverick-17b-128e-instruct','meta/llama-3.3-70b-instruct','meta/llama-3.1-70b-instruct','qwen/qwen2.5-72b-instruct'],
  vision:['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning','nvidia/nemotron-3.5-super-vl-120b-a12b','meta/llama-4-maverick-17b-128e-instruct','meta/llama-3.2-90b-vision-instruct','meta/llama-3.2-11b-vision-instruct']
};
const NOT_CHAT=/embed|rerank|retriev|guard|safety|reward|parse|clip|riva|tts|asr|translat|diffusion|bge|paddle|ocr|pii|topic|coder|math|detect|calibrat|synthetic|gliner|cosmos|nvclip|topic|content-safety|starcoder/i;
const ALLOW=/gemma|llama|mistral|mixtral|minimax|kimi|moonshot|qwen|glm|step|nemotron|deepseek|gpt|phi|granite|laguna|instruct|chat/i;
const VISION=/vision|(^|[-_/])vl([-_]|$)|vlm|multimodal|maverick|scout|omni|pixtral|llava|vila|neva|fuyu|paligemma/i;
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
export class NimError extends Error{constructor(code,msg,status,detail){super(msg);this.code=code;this.status=status;this.detail=detail}}
// Tolerate common copy-paste mistakes in the env var: quotes, spaces, a "Bearer " prefix.
export const apiKey=()=>(process.env.NVIDIA_API_KEY||'').trim().replace(/^bearer\s+/i,'').replace(/^["'`]+|["'`]+$/g,'').trim();
const cache={ids:null,at:0,good:{},dead:new Map()};
async function listModels(k){
  if(cache.ids&&Date.now()-cache.at<3600000)return cache.ids;
  try{
    const r=await fetch(BASE()+'/models',{headers:{Authorization:'Bearer '+k},signal:AbortSignal.timeout(8000)});
    if(r.status===401||r.status===403)throw new NimError(401,'key',r.status);
    if(!r.ok)return null;
    const ids=new Set(((await r.json()).data||[]).map(m=>m.id));
    if(ids.size){cache.ids=ids;cache.at=Date.now()}
    return ids.size?ids:null;
  }catch(e){if(e instanceof NimError)throw e;return null}
}
async function candidates(kind,k){
  const env=kind==='vision'?process.env.NVIDIA_VISION_MODEL:process.env.NVIDIA_MODEL;
  const ids=await listModels(k);
  const pref=[...new Set([env,cache.good[kind],...PREF[kind]].filter(Boolean))];
  let list=pref;
  if(ids){
    const ok=pref.filter(m=>ids.has(m)),pri=/instruct|-it\b|chat/i;
    const extra=[...ids].filter(m=>!ok.includes(m)&&!NOT_CHAT.test(m)&&(kind==='vision'?VISION.test(m):ALLOW.test(m)&&!VISION.test(m))).sort((a,b)=>pri.test(b)-pri.test(a));
    list=[...ok,...extra];
    if(!list.length)list=pref;
  }
  const fresh=list.filter(m=>!(cache.dead.get(m)>Date.now()-21600000));
  return (fresh.length?fresh:list).slice(0,8);
}
const post=(model,messages,max,k,ms,extra)=>fetch(BASE()+'/chat/completions',{method:'POST',headers:{'content-type':'application/json',accept:'application/json',Authorization:'Bearer '+k},signal:AbortSignal.timeout(ms),body:JSON.stringify({model,messages,max_tokens:max,temperature:.2,stream:false,...extra})});
// Asks reasoning models not to "think" (so they do not use up the output limit); retries without that field if rejected.
async function call(model,messages,max,k,ms=22000){
  let r;
  try{
    r=await post(model,messages,max,k,ms,{chat_template_kwargs:{enable_thinking:false}});
    if(r.status===400||r.status===422)r=await post(model,messages,max,k,ms,{});
  }catch{return {status:0}}
  if(!r.ok){let d='';try{d=(await r.text()).replace(/\s+/g,' ').slice(0,140)}catch{}return {status:r.status,detail:d}}
  let t='';try{t=(await r.json()).choices?.[0]?.message?.content||''}catch{}
  return {status:200,text:t};
}
// kind: 'text' or 'vision'. Tries up to 8 candidate models and stops early on key or rate-limit errors.
export async function nim(kind,messages,max=800){
  const k=apiKey();
  if(!k)throw new NimError(503,'nokey');
  const t0=Date.now();let last=null,tries=0,n403=0;
  for(const model of await candidates(kind,k)){
    if(Date.now()-t0>50000)break;
    tries++;
    const r=await call(model,messages,max,k);
    if(r.status===200&&r.text){cache.good[kind]=model;return r.text}
    if(r.status===200){last=new NimError(502,'empty',200,model);continue}
    if(r.status===401)throw new NimError(401,'key',401,r.detail);
    if(r.status===403){n403++;last=new NimError(401,'key',403,r.detail);continue}
    if(r.status===429)throw new NimError(429,'rate',429);
    if(r.status===404||r.status===410)cache.dead.set(model,Date.now());
    last=r.status===0?new NimError(504,'timeout',0,model):new NimError(502,'upstream',r.status,`${model}: ${r.detail}`);
  }
  if(tries&&n403===tries)throw last;
  throw last||new NimError(502,'nomodel');
}
export function parseJson(t){
  const m=t.replace(/<think>[\s\S]*?<\/think>/gi,'').replace(/```json|```/g,'').match(/\{[\s\S]*\}/);
  if(!m)throw new SyntaxError('no json');
  return JSON.parse(m[0]);
}
// Maps any error to [http status, message for the user].
export function errInfo(e){
  if(e?.code===503)return [503,'The AI is not configured. Add NVIDIA_API_KEY to the environment variables and redeploy.'];
  if(e?.code===401)return [502,`NVIDIA rejected the API key (${e.status}). Use a current nvapi- key from build.nvidia.com, with no quotes or spaces, check the account is verified, then redeploy.`];
  if(e?.code===429)return [429,'The free NVIDIA API is busy right now. Wait a minute and try again.'];
  if(e?.code===504)return [504,'The AI took too long to answer. Try again.'];
  if(e instanceof SyntaxError)return [502,'The AI answered in an unexpected format. Try again.'];
  if(e?.code===502)return [502,`No NVIDIA model answered (${e.status||'?'}${e.detail?': '+e.detail:''}). Open /api/health to see which models work.`];
  return [500,'Something went wrong. Try again.'];
}
// Safe diagnostics for /api/health: never returns the key itself. Probes each candidate model.
export async function diagnose(){
  const k=apiKey(),out={keyPresent:!!process.env.NVIDIA_API_KEY,keyLooksValid:k.startsWith('nvapi-'),keyLength:k.length};
  if(!k)return out;
  try{
    cache.dead.clear();
    const ids=await listModels(k);
    out.modelsListed=ids?ids.size:null;out.models=ids?[...ids].sort():null;
    const ping=[{role:'user',content:'Reply with the single word ok.'}];
    const img=[{role:'user',content:[{type:'text',text:'Reply with the single word ok.'},{type:'image_url',image_url:{url:PNG}}]}];
    for(const [kind,msgs] of [['text',ping],['vision',img]]){
      const list=await candidates(kind,k);
      out[kind]=await Promise.all(list.map(async m=>({id:m,status:await (async()=>{const x=await call(m,msgs,16,k,12000);return x.status===200&&!x.text?'200-empty':x.status})()})));
      const good=out[kind].find(x=>x.status===200);
      out[kind+'Working']=good?good.id:null;
      if(good)cache.good[kind]=good.id;
      out[kind].forEach(x=>{if(x.status===404)cache.dead.set(x.id,Date.now())});
    }
  }catch(e){out.error=e.message;out.status=e.status;out.detail=e.detail}
  return out;
}
// Best-effort per-IP rate limit (in memory, per server instance) to protect the free API key.
const hits=new Map();
export function limited(req,max=20,windowMs=600000){
  const ip=(req.headers.get('x-forwarded-for')||'local').split(',')[0].trim(),now=Date.now();
  const a=(hits.get(ip)||[]).filter(t=>now-t<windowMs);a.push(now);hits.set(ip,a);
  if(hits.size>5000)hits.clear();
  return a.length>max;
}
// Force the advisor's answer into a fixed, text-only shape so unexpected fields can never break the page.
const S=v=>typeof v==='string'?v:v==null?'':typeof v==='number'||typeof v==='boolean'?String(v):Array.isArray(v)?v.map(S).filter(Boolean).join(', '):typeof v==='object'?Object.values(v).map(S).filter(Boolean).join(' · '):String(v);
const items=a=>(Array.isArray(a)?a:[]).slice(0,6).map(x=>x&&typeof x==='object'&&!Array.isArray(x)
  ?{title:S(x.title||x.name||x.issue||x.heading||x.tip||''),detail:S(x.detail||x.details||x.description||x.reason||x.text||x.advice||'')}
  :{title:'',detail:S(x)}).filter(x=>x.title||x.detail);
export function cleanAdvice(o){
  o=o&&typeof o==='object'?o:{};
  const tip=x=>x&&typeof x==='object'&&!Array.isArray(x)&&x.hour!=null&&x.tip?`${S(x.hour)}: ${S(x.tip)}${x.duration?' ('+S(x.duration)+')':''}`:S(x);
  return {
    verdict:S(o.verdict||o.summary),
    issues:items(o.issues),
    suggestions:items(o.suggestions||o.tips),
    schedule:(Array.isArray(o.schedule)?o.schedule:[]).slice(0,5).map(tip).filter(Boolean),
    plan:(Array.isArray(o.plan)?o.plan:[]).slice(0,5).map(p=>({appliance:S(p?.appliance||p?.name),startHour:Number(p?.startHour??p?.start??p?.hour)})).filter(p=>p.appliance&&Number.isFinite(p.startHour))
  };
}
