// NVIDIA NIM (OpenAI-compatible) helper. Server-side only.
// Hosted models get retired, so we list what the key can use and fall back through a preference list.
const BASE=()=>(process.env.NVIDIA_BASE_URL||'https://integrate.api.nvidia.com/v1').replace(/\/$/,'');
const PREF={
  text:['meta/llama-4-maverick-17b-128e-instruct','meta/llama-3.3-70b-instruct','meta/llama-3.1-70b-instruct','qwen/qwen2.5-72b-instruct','meta/llama-3.1-8b-instruct'],
  vision:['meta/llama-4-maverick-17b-128e-instruct','meta/llama-4-scout-17b-16e-instruct','meta/llama-3.2-90b-vision-instruct','meta/llama-3.2-11b-vision-instruct','nvidia/llama-3.1-nemotron-nano-vl-8b-v1','microsoft/phi-4-multimodal-instruct']
};
const SKIP=/vision|embed|guard|reward|safety|rerank|parse|clip|retriev|riva|tts|asr|translat|diffusion|code|math|bge|rag/i;
export class NimError extends Error{constructor(code,msg,status,detail){super(msg);this.code=code;this.status=status;this.detail=detail}}
// Tolerate common copy-paste mistakes in the env var: quotes, spaces, a "Bearer " prefix.
export const apiKey=()=>(process.env.NVIDIA_API_KEY||'').trim().replace(/^bearer\s+/i,'').replace(/^["'`]+|["'`]+$/g,'').trim();
const cache={ids:null,at:0,good:{}};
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
  let list=[...new Set([env,cache.good[kind],...PREF[kind]].filter(Boolean))];
  if(ids){
    const ok=list.filter(m=>ids.has(m));
    const extra=[...ids].filter(m=>!ok.includes(m)&&(kind==='vision'?/vision|-vl|multimodal|maverick|scout/i.test(m):/instruct|chat/i.test(m)&&!SKIP.test(m)));
    list=[...ok,...extra];
    if(!list.length)list=[...new Set([env,...PREF[kind]].filter(Boolean))];
  }
  return list.slice(0,4);
}
// kind: 'text' or 'vision'. Tries up to 4 candidate models; stops early on key or rate-limit errors.
export async function nim(kind,messages,max=800){
  const k=apiKey();
  if(!k)throw new NimError(503,'nokey');
  let last=null;
  for(const model of await candidates(kind,k)){
    let r;
    try{r=await fetch(BASE()+'/chat/completions',{method:'POST',headers:{'content-type':'application/json',accept:'application/json',Authorization:'Bearer '+k},signal:AbortSignal.timeout(15000),body:JSON.stringify({model,messages,max_tokens:max,temperature:.2,stream:false})})}
    catch{last=new NimError(504,'timeout',0,model);continue}
    if(r.ok){
      const t=(await r.json()).choices?.[0]?.message?.content||'';
      if(t){cache.good[kind]=model;return t}
      last=new NimError(502,'empty',200,model);continue;
    }
    let d='';try{d=(await r.text()).replace(/\s+/g,' ').slice(0,140)}catch{}
    if(r.status===401||r.status===403)throw new NimError(401,'key',r.status,d);
    if(r.status===429)throw new NimError(429,'rate',429);
    last=new NimError(502,'upstream',r.status,`${model}: ${d}`);
  }
  throw last||new NimError(502,'nomodel');
}
export function parseJson(t){
  const m=t.replace(/```json|```/g,'').match(/\{[\s\S]*\}/);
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
  if(e?.code===502)return [502,`No NVIDIA model answered (${e.status||'?'}${e.detail?': '+e.detail:''}). Open /api/health to see which models are available.`];
  return [500,'Something went wrong. Try again.'];
}
// Safe diagnostics for /api/health: never returns the key itself.
export async function diagnose(){
  const k=apiKey(),out={keyPresent:!!process.env.NVIDIA_API_KEY,keyLooksValid:k.startsWith('nvapi-'),keyLength:k.length};
  if(!k)return out;
  try{
    const ids=await listModels(k);
    out.modelsListed=ids?ids.size:null;
    out.textCandidates=await candidates('text',k);
    out.visionCandidates=await candidates('vision',k);
    await nim('text',[{role:'user',content:'Reply with the single word ok.'}],8);
    out.textTest='ok';out.textModelUsed=cache.good.text;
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
