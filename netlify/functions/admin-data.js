exports.handler = async function(event) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret, Authorization',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control':'no-store'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Método no permitido' }) };

  const cfg=require('./staff-auth-core').mainConfig();
  const SUPABASE_URL = cfg.url;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY||cfg.service;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return { statusCode: 501, headers, body: JSON.stringify({ ok: false, error: 'Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Netlify.' }) };
  }

  const clean = (v) => String(v ?? '').trim();
  const restricted='Supabase restringió el servicio por cuota de transferencia. Los datos siguen guardados; administración debe restablecer el servicio.';
  const unavailable=(res)=>res.status===402?{ok:false,unavailable:true,code:'SERVICE_RESTRICTED',error:restricted}:res.status===429||res.status>=500?{ok:false,unavailable:true,code:'SERVICE_UNAVAILABLE',error:'El servicio de datos no está disponible temporalmente. Conservamos los datos que ya estaban cargados.'}:null;
  async function authorizeAdmin() {
    const expectedSecret = clean(process.env.THINKSTORE_ADMIN_SECRET);
    const expectedCode = clean(process.env.THINKSTORE_ADMIN_CODE);
    const provided = clean(event.headers['x-admin-secret'] || event.headers['X-Admin-Secret'] || '');
    if (provided && [expectedSecret, expectedCode].filter(Boolean).includes(provided)) return { ok:true, mode:'legacy_secret' };

    const token = clean(event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return { ok:false };
    try {
      const userRes = await fetch(SUPABASE_URL.replace(/\/$/,'') + '/auth/v1/user', { headers:{ apikey:SUPABASE_SERVICE_ROLE_KEY, Authorization:`Bearer ${token}` } });
      const u = await userRes.json().catch(()=>({}));
      const userIssue=unavailable(userRes);if(userIssue)return userIssue;
      if (!userRes.ok || !u?.id) return { ok:false };
      const profileRes = await fetch(SUPABASE_URL.replace(/\/$/,'') + '/rest/v1/profiles?select=id,role,active&id=eq.' + encodeURIComponent(u.id) + '&limit=1', { headers:{ apikey:SUPABASE_SERVICE_ROLE_KEY, Authorization:`Bearer ${SUPABASE_SERVICE_ROLE_KEY}` } });
      const arr = await profileRes.json().catch(()=>[]);
      const profileIssue=unavailable(profileRes);if(profileIssue)return profileIssue;
      const profile = Array.isArray(arr) ? arr[0] : null;
      const r = clean(profile?.role).toLowerCase();
      if (!profileRes.ok || !profile || profile.active === false || !['admin','super_admin','superadmin','administrator','gerente'].includes(r)) return { ok:false };
      return { ok:true, mode:'supabase_jwt', user_id:u.id, role:r };
    } catch (_) { return {ok:false,unavailable:true,code:'SERVICE_UNAVAILABLE',error:'No se pudo comprobar la sesión con el servicio de datos. Reintenta más tarde.'}; }
  }
  const authz = await authorizeAdmin();
  if(authz.unavailable)return {statusCode:503,headers:{...headers,'Retry-After':'60'},body:JSON.stringify({ok:false,error:authz.error,code:authz.code})};
  if (!authz.ok) return { statusCode:401, headers, body:JSON.stringify({ok:false,error:'Acceso administrador no autorizado'}) };

  const api = SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/';
  const baseHeaders = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json'
  };

  async function get(path) {
    const res = await fetch(api + path, { headers: baseHeaders });
    const data = await res.json().catch(() => []);
    const issue=unavailable(res);if(issue)throw Object.assign(new Error(issue.error),{status:503,code:issue.code});
    if (!res.ok) throw new Error(data.message || data.error || `Error leyendo ${path}`);
    return data;
  }

  async function getOptional(paths, fallback=[]) {
    let lastError = null;
    for (const path of paths) {
      try { return await get(path); } catch (e) { if(e.status===503)throw e;lastError=e; }
    }
    console.warn('ThinkStore admin optional query failed:', lastError && lastError.message);
    return fallback;
  }

  // Los comprobantes se firman bajo demanda desde admin-receipt.js.
  // Aquí solo devolvemos la ruta persistente almacenada en Supabase.


  try {
    // Live refreshes update orders/payments; keep the already loaded directory in the client.
    const includeDirectory=event.queryStringParameters?.refresh!=='live';
    const clientes=includeDirectory?await get('clientes?select=id,nombre,correo,telefono,cedula_rif,direccion,ciudad,estado,metodo_envio_preferido,agencia_destino,created_at&order=created_at.desc,id.desc&limit=1000'):null;
    // Imported contacts are business records, without creating Auth accounts.
    if(includeDirectory)for(let offset=0;offset<20000;offset+=1000){
      const page=await get('ts_customer_directory?select=id,nombre,correo,telefono,cedula_rif,direccion,ciudad,estado,created_at,source&source=neq.Registrado&order=id.asc&limit=1000&offset='+offset);
      clientes.push(...page);
      if(page.length<1000)break;
      if(offset===19000)throw new Error('El directorio supera el máximo de consulta.');
    }

    const pedidos = await getOptional([
      'pedidos?select=id,codigo,estado,metodo_pago,referencia_pago,metodo_envio,empresa_envio,numero_guia,created_at,updated_at,cliente_id,subtotal_usd,total_usd,total_bs,guest_name,guest_email,guest_document,guest_phone,guest_address,guest_city,guest_state,order_channel,sale_note,payment_decision,payment_decision_at,payment_decision_locked,discount_type,discount_value,discount_usd,discount_reason,bcv_rate,bcv_effective_date,bcv_source,bcv_checked_at,salesperson_user_id,salesperson_email,salesperson_name,pos_source,clientes(id,nombre,correo,telefono,cedula_rif,direccion,ciudad,estado,metodo_envio_preferido),pedido_items(id,pedido_id,producto,color,capacidad,cantidad,precio_usd,inventory_variant_id,sku,condicion,numero_serie,garantia_dias,chip,ram,model_code,features,item_note,image_url),order_status_history(id,pedido_id,estado,nota,created_at)&order=created_at.desc,id.desc&limit=1000',
      'pedidos?select=id,codigo,estado,metodo_pago,referencia_pago,metodo_envio,empresa_envio,numero_guia,created_at,updated_at,cliente_id,subtotal_usd,total_usd,total_bs,guest_name,guest_email,guest_document,guest_phone,guest_address,guest_city,guest_state,order_channel,sale_note,payment_decision,payment_decision_at,payment_decision_locked,discount_type,discount_value,discount_usd,discount_reason,clientes(id,nombre,correo,telefono,cedula_rif,direccion,ciudad,estado,metodo_envio_preferido),pedido_items(id,pedido_id,producto,color,capacidad,cantidad,precio_usd,inventory_variant_id,sku,condicion,numero_serie,garantia_dias,chip,ram,model_code,features,item_note,image_url)&order=created_at.desc,id.desc&limit=1000',
      'pedidos?select=id,codigo,estado,metodo_pago,referencia_pago,metodo_envio,empresa_envio,numero_guia,created_at,updated_at,cliente_id,subtotal_usd,total_bs,total_usd,guest_name,guest_email,guest_document,guest_phone,guest_address,guest_city,guest_state,order_channel,sale_note,payment_decision,payment_decision_at,payment_decision_locked,discount_type,discount_value,discount_usd,discount_reason&order=created_at.desc,id.desc&limit=1000',
      // Compatibility path for installations whose SQL migrations do not yet
      // expose one of the selected columns above.
      'pedidos?select=*,clientes(*),pedido_items(*),order_status_history(*)&order=created_at.desc,id.desc&limit=1000',
      'orders?select=*,order_items(*),order_status_history(*)&order=created_at.desc,id.desc&limit=1000',
      'orders?select=*&order=created_at.desc,id.desc&limit=1000'
    ], []);

    const bajasCorreo=includeDirectory?[]:null;
    if(includeDirectory)for (let offset = 0; ; offset += 1000) {
      const page = await get('newsletter_subscribers?select=email&status=eq.unsubscribed&order=email.asc&limit=1000&offset=' + offset);
      bajasCorreo.push(...page.map(row => row.email));
      if (page.length < 1000) break;
    }

    const comprobantesRaw = await getOptional([
      'comprobantes?select=id,pedido_id,monto,referencia,url_archivo,created_at&order=created_at.desc,id.desc&limit=1000'
    ], []);

    const comprobantes = (comprobantesRaw || []).map(c => ({ ...c, signed_url: '' }));

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ok: true, ...(includeDirectory?{bajasCorreo,clientes}:{}), pedidos, comprobantes, refreshed_at: new Date().toISOString() })
    };
  } catch (error) {
    return { statusCode: error.status||500, headers:{...headers,...(error.status===503?{'Retry-After':'60'}:{})}, body: JSON.stringify({ ok: false, error: error.message || 'Error interno',...(error.code?{code:error.code}:{}) }) };
  }
};
