const {randomBytes,createHash,timingSafeEqual}=require('node:crypto');
const {restRequest}=require('../lib/jaeger-supabase-cache');
const {validate}=require('../public/member-model');

const cookie='__Host-jaeger_member';
const digest=value=>createHash('sha256').update(value).digest('hex');
const secret=()=>randomBytes(32).toString('base64url');
const tokenOK=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(value);
async function rpc(op,payload){
  const result=await restRequest('rpc/jaeger_member_request',{method:'POST',body:JSON.stringify({op,payload})});
  if(!result.ok)throw Error('No disponible');
  return JSON.parse(result.text||'null');
}
function setSession(res,token){
  res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; Max-Age='+(token?2592000:0)+'; HttpOnly; Secure; SameSite=Strict');
}
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  const fail=(status,error)=>res.status(status).json({error});
  if(req.method!=='POST')return fail(405,'Usa POST.');
  if(req.headers['x-jaeger-space']!=='1'||!/^application\/json(\s*;|$)/i.test(req.headers['content-type']||'')||
     (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))return fail(403,'Solicitud no permitida.');
  const {op,token,id,key,revision,data,space}=req.body||{};
  const unauthorized=()=>fail(401,'Acceso no válido o caducado.');
  const ok=value=>res.status(200).json(value);
  try{
    if(['invite','list','revoke','owner'].includes(op)){
      const master=process.env.APP_ACCESS_KEY,provided=req.headers['x-app-key'];
      if(!master||!provided||!timingSafeEqual(Buffer.from(digest(master)),Buffer.from(digest(provided))))return unauthorized();
      if(op==='owner')return ok({ok:true});
      if(op==='invite'){
        const raw=secret();
        return ok({...await rpc(op,{token:digest(raw)}),token:raw});
      }
      if(op==='revoke'&&!/^[\da-f-]{36}$/.test(id))return fail(400,'Invitación no válida.');
      return ok(await rpc(op,{id}));
    }
    if(!['check','join','login','read','logout','save'].includes(op))return fail(400,'Acción desconocida.');
    if(['join','check'].includes(op)&&!tokenOK(token))return unauthorized();
    if(op==='check')return ok(await rpc(op,{token:digest(token)}));
    const raw=(req.headers.cookie||'').split(/;\s*/).find(c=>c.startsWith(cookie+'='))?.slice(cookie.length+1);
    const session=tokenOK(raw)?digest(raw):null;
    if(op==='logout'){
      if(session)await rpc(op,{session});
      setSession(res,'');return ok({ok:true});
    }
    const login=op==='join'||op==='login';
    if(login&&!(typeof key==='string'&&key.startsWith('jsp_')&&tokenOK(key.slice(4))))return unauthorized();
    if(!login&&!session)return unauthorized();
    if(op==='join'||op==='save'){
      if(!data||Buffer.byteLength(JSON.stringify(data))>3000000)return fail(400,'Datos inválidos o demasiado grandes.');
      try{validate(data);}catch{return fail(400,'Revisa los datos antes de guardar.');}
    }
    if(login){
      const fresh=secret();
      const member=await rpc(op,{key:digest(key),token:op==='join'?digest(token):undefined,session:digest(fresh),data:op==='join'?data:undefined});
      if(!member)return unauthorized();
      setSession(res,fresh);return ok(member);
    }
    const current=await rpc('read',{session});
    if(!current)return unauthorized();
    if(op==='read')return ok(current);
    const conflict=()=>fail(409,'La sesión o los datos cambiaron. Recarga antes de guardar.');
    if(current.space!==space||current.revision!==revision)return conflict();
    const saved=await rpc('save',{session,revision,data});
    if(!saved)return unauthorized();
    return saved.conflict?conflict():ok(saved);
  }catch{return fail(503,'No se pudo confirmar la operación. Revisa tu conexión y vuelve a intentarlo.');}
};
