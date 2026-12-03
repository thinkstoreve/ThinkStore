const H={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization, x-admin-secret','Access-Control-Allow-Methods':'POST,OPTIONS'};
exports.handler=async(event)=>{
  if(event.httpMethod==='OPTIONS')return reply(200,{ok:true});
  if(event.httpMethod!=='POST')return reply(405,{ok:false,error:'Método no permitido'});
  const supabaseUrl=String(process.env.SUPABASE_URL||'').replace(/\/$/,'');
  const service=String(process.env.SUPABASE_SERVICE_ROLE_KEY||'');
  if(!supabaseUrl||!service)return reply(501,{ok:false,error:'Faltan variables de Supabase en Netlify.'});
  if(!(await authorizeAdmin(event,supabaseUrl,service)))return reply(401,{ok:false,error:'Acceso administrador no autorizado'});
  const endpoint=String(process.env.THINKSTORE_MEDIA_UPLOAD_URL||'').trim();
  const token=String(process.env.THINKSTORE_MEDIA_UPLOAD_TOKEN||'').trim();
  if(!endpoint||!token)return reply(503,{ok:false,error:'Falta configurar el servidor de medios en Netlify.'});
  let body={};try{body=JSON.parse(event.body||'{}')}catch{return reply(400,{ok:false,error:'JSON inválido'})}
  const mime=String(body.mime||'').toLowerCase();
  if(!['image/jpeg','image/png','image/webp'].includes(mime))return reply(400,{ok:false,error:'Formato no permitido. Usa JPG, PNG o WEBP.'});
  const base64=String(body.base64||'').replace(/^data:[^;]+;base64,/,'').replace(/\s/g,'');
  if(!base64||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))return reply(400,{ok:false,error:'Imagen inválida.'});
  const bytes=Buffer.from(base64,'base64');
  if(!bytes.length||bytes.length>4*1024*1024)return reply(413,{ok:false,error:'La imagen optimizada debe pesar máximo 4 MB.'});
  try{
    const response=await fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({scope:'catalog',product_key:body.product_key,product_name:body.product_name,dataUrl:`data:${mime};base64,${base64}`})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.publicUrl)return reply(response.status||502,{ok:false,error:result.error||'No se pudo subir la imagen al servidor de medios.'});
    return reply(201,{ok:true,image_url:result.publicUrl,path:`media:${result.key||''}`,object_key:result.key,bytes:result.size,format:mime.split('/')[1],provider:'thinkstore-media-server'});
  }catch(error){return reply(502,{ok:false,error:'No se pudo conectar con el servidor de medios.',details:String(error?.message||error)})}
};
function reply(status,body){return{statusCode:status,headers:H,body:JSON.stringify(body)}}
async function authorizeAdmin(event,url,service){
  const legacy=String(event.headers['x-admin-secret']||event.headers['X-Admin-Secret']||'').trim();
  const allowed=[process.env.THINKSTORE_ADMIN_SECRET,process.env.THINKSTORE_ADMIN_CODE].filter(Boolean).map(String);
  if(legacy&&allowed.includes(legacy))return true;
  const token=String(envent.headersauthorization||event.headers.Authorization||'').replace(/^Bearer\s+/i,'');
  if(!token)return false;
  try{
    const ur=await fetch(`${url}/auth/v1/user`,{headers:{apikey:service,Authorization:`Bearer ${token}`}});
    const user=await ur.json().catch(()=>({}));if(!ur.ok||!user.id)return false;
    const pr=await fetch(`${url}/rest/v1/profiles?select=role,active&id=eq.${encodeURIComponent(user.id)}&limit=1`,{headers:{apikey:service,Authorization:`Bearer ${service}`}});
    const rows=await pr.json().catch(()=>[]),profile=Array.isArray(rows)?rows[0]:null;
    return !!(pr.ok&&profile&&profile.active!==false&&['admin','super_admin','superadmin','administrator','gerente'].includes(String(profile.role||'').toLowerCase()));
  }catch{return false}
}
