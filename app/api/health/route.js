import {diagnose,limited} from '../../../lib/llm';
export const runtime='nodejs';
export const maxDuration=30;
// Open /api/health on your deployment to check the NVIDIA key and which models answer.
export async function GET(req){
  if(limited(req,10))return Response.json({error:'Too many requests.'},{status:429});
  return Response.json(await diagnose(),{headers:{'cache-control':'no-store'}});
}
