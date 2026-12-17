const {mainConfig}=require('./staff-auth-core');
const Funds = require('./enterprise-funds-core');
const H={
  'Content-Type':'application/json',
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization,content-type',
  'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
  'Cache-Control':'no-store'
};
const clean=v=>String(v??'').trim();
const norm=v=>clean(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const num=v=>{const n=Number(v||0);return Number.isFinite(n)?n:0};
const money=v=>Math.round((num(v)+Number.EPSILON)*100)/100;
const out=(statusCode,body)=>({statusCode,headers:H,body:JSON.stringify(body)});
const svc=k=>({apikey:k,Authorization:`Bearer ${k}`,'Content-Type':'application/json'});
const safeDate=v=>{const d=new Date(v||'');return Number.isNaN(d.getTime())?null:d};

function caracasKey(value=new Date()){
  const d=value instanceof Date?value:new Date(value||'');
  if(Number.isNaN(d.getTime()))return '';
  try{return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Caracas',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
  catch{return d.toISOString().slice(0,10)}
}
function weekRange(seed){
  const key=/^\d{4}-\d{2}-\d{2}$/.test(clean(seed))?clean(seed):caracasKey();
  const anchor=new Date(key+'T12:00:00-04:00');
  const shift=(anchor.getUTCDay()+6)%7;
  const monday=new Date(anchor);monday.setUTCDate(monday.getUTCDate()-shift);
  const sunday=new Date(monday);sunday.setUTCDate(sunday.getUTCDate()+6);
  const start=caracasKey(monday),end=caracasKey(sunday);
  return {start,end,startIso:`${start}T00:00:00-04:00`,endIso:`${end}T23:59:59.999-04:00`};
}
function quarterRange(key){
 if(!/^20[0-9]{2}-Q[1-4]$/.test(String(key||'')))return null;
 const year=Number(key.slice(0,4)),month=(Number(key.slice(-1))-1)*3;
 const start=new Date(Date.UTC(year,month,1)).toISOString().slice(0,10),end=new Date(Date.UTC(year,month+3,0)).toISOString().slice(0,10);
 return {start,end,startIso:start+'T00:00:00-04:00',endIso:end+'T23:59:59.999-04:00'};
}
function inRange(value,range){const d=safeDate(value);return d&&d>=new Date(range.startIso)&&d<=new Date(range.endIso)}
function orderCollectAtDelivery(o){const method=norm(o.metodo_pago||o.payment_method||o.payment||'');const channel=norm(o.order_channel||o.channel||o.canal||'online');return channel!=='presencial'&&/^(efectivo(?: usd| bs)?|punto de venta(?: bs)?|pos)$/.test(method)}
function paymentApproved(o){const decision=norm(o.payment_decision),st=norm(o.estado||o.status);return decision==='approved'||(!orderCollectAtDelivery(o)&&/pago verificado|preparando pedido|comprando proveedor|transito|disponible para|enviado|entregado|completado/.test(st))}
function orderCancelled(o){return /cancel|rechaz|anulad/.test(norm(o.estado||o.status))}
function orderPending(o){return !orderCancelled(o)&&!paymentApproved(o)&&(orderCollectAtDelivery(o)||/pago por verificar|pago recibido|pendiente|preparando pedido|comprando proveedor|transito|disponible para|enviado|entregado/.test(norm(o.estado||o.status)))}
function orderPaidDate(o){return o.payment_decision_at||o.updated_at||o.created_at||''}
function serviceCancelled(o){return /cancel|no aprobado|rechaz/.test(norm(o.status))}
function servicePendingAmount(o){return serviceCancelled(o)?0:Math.max(0,money(num(o.quote_amount)-num(o.amount_paid)))}
function storeReceivable(o,payments=[]){
  if(orderCancelled(o))return null;
  const total=money(o.total_usd??o.total??o.monto_total);
  const actual=payments.filter(p=>String(p.pedido_id)===String(o.id)&&norm(p.status)==='confirmed');
  const explicit=o.paid_usd??o.amount_paid??o.monto_pagado;
  if(!orderPending(o)&&!paymentApproved(o)&&!hasNum(explicit)&&!actual.length)return null;
  const paid=hasNum(explicit)?money(explicit):actual.length?sum(actual,p=>p.usd_equivalent):paymentApproved(o)?total:0;
  const pending=Math.max(0,money(total-paid));
  if(!pending)return null;
  return {order_id:o.id,order_code:clean(o.codigo||o.numero_pedido||o.order_code||o.id),client_name:clean(o.client_name||o.customer_name||o.nombre_cliente||o.nombre),quote_usd:total,paid_usd:paid,pending_usd:pending,status:clean(o.estado||o.status),source:'pedidos',updated_at:o.updated_at||null};
}
function isOperatingExpenseType(t){return ['expense','refund','fee','warranty_cost'].includes(t)}
function isCashExpenseType(t){return ['expense','purchase','refund','fee','warranty_cost'].includes(t)}
function dataRow(r){const d=r?.data&&typeof r.data==='object'&&!Array.isArray(r.data)?r.data:r||{};return{...d,id:d.id??r?.id,workspace_key:r?.workspace_key??d.workspace_key}}
function arr(v){if(Array.isArray(v))return v;if(typeof v==='string'){try{const x=JSON.parse(v);return Array.isArray(x)?x:[]}catch{return []}}return []}
function hasNum(v){return v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))}
function parseOverrides(profile={}){let o=profile?.permission_overrides||{};if(typeof o==='string'){try{o=JSON.parse(o)}catch{o={}}}return{allow:Array.isArray(o.allow)?o.allow:[],deny:Array.isArray(o.deny)?o.deny:[]}}
function enterpriseAccess(profile={}){const role=norm(profile?.role||profile?.rol).replace(/\s+/g,'_'),active=(profile?.active??profile?.activo??true)!==false;if(!profile||!active)return{ok:false,role:'viewer',admin:false};const admin=['admin','super_admin','superadmin','administrator','gerente'].includes(role);const o=parseOverrides(profile);const allowed=admin||(!o.deny.includes('platform.enterprise')&&o.allow.includes('platform.enterprise'));const erole=admin||o.allow.includes('enterprise.role.manager')?'manager':'viewer';return{ok:allowed,role:erole,admin}}

async function req(base,key,path,options={}){
  const r=await fetch(`${base}/rest/v1/${path}`,{...options,signal:options.signal||AbortSignal.timeout(12000),headers:{...svc(key),...(options.headers||{})}});
  const text=await r.text();let data=null;try{data=text?JSON.parse(text):null}catch{data=text}
  if(!r.ok){const e=new Error(data?.message||data?.error||`HTTP ${r.status}`);e.status=r.status;e.code=data?.code;throw e}
  return data;
}
async function optionalReq(base,key,path){try{return await req(base,key,path)}catch(e){if(e.status===404||e.code==='42P01'||/does not exist|not found/i.test(e.message))return [];throw e}}
async function authManager(event,base,key){
  const token=clean(event.headers.authorization||event.headers.Authorization).replace(/^Bearer\s+/i,'');
  if(!token)return{ok:false,error:'Sesión Enterprise requerida'};
  const r=await fetch(`${base}/auth/v1/user`,{headers:{apikey:key,Authorization:`Bearer ${token}`}});
  const user=await r.json().catch(()=>({}));if(!r.ok||!user?.id)return{ok:false,error:'Sesión Enterprise inválida'};
  let profile=null;
  for(const path of [`profiles?select=*&id=eq.${encodeURIComponent(user.id)}&limit=1`,user.email?`roles_usuarios?select=*&email=ilike.${encodeURIComponent(user.email)}&limit=1`:null].filter(Boolean)){
    try{const rows=await req(base,key,path);if(rows?.[0]){profile=rows[0];break}}catch{}
  }
  const access=enterpriseAccess(profile);
  if(!access.ok||access.role!=='manager')return{ok:false,error:'Enterprise requiere permiso Manager para administrar finanzas'};
  return{ok:true,user,profile,access};
}
function actorName(auth){return clean(auth?.profile?.full_name||auth?.profile?.nombre||auth?.user?.user_metadata?.full_name||auth?.user?.user_metadata?.name||auth?.user?.email||'Administrador')}
function normalizeMethod(v){const s=clean(v)||'Sin definir';return s.replace(/pago movil/i,'Pago Móvil').replace(/^zelle$/i,'Zelle').replace(/efectivo usd/i,'Efectivo USD').replace(/efectivo bs/i,'Efectivo Bs')}
function addMethod(map,method,amount,source){const key=normalizeMethod(method);if(!map[key])map[key]={method:key,amount:0,count:0,sources:{}};map[key].amount=money(map[key].amount+num(amount));map[key].count+=1;map[key].sources[source]=(map[key].sources[source]||0)+1}
function entryDate(e){return e.occurred_at||e.created_at}
function entryActive(e){return norm(e.status)!=='void'}
function sum(rows,fn){return money((rows||[]).reduce((n,r)=>n+num(fn(r)),0))}
function staffMovementUsd(m){
  if(hasNum(m?.usd_equivalent))return Math.max(0,num(m.usd_equivalent));
  if(clean(m?.currency).toUpperCase()==='USD')return Math.max(0,num(m.amount));
  return 0;
}
function pettyMethod(m){return clean(m?.currency).toUpperCase()==='VES'?'Caja Chica Bs':'Caja Chica USD'}
function movementSigned(row,valueFn=m=>m.amount){return (clean(row?.direction)==='out'?-1:1)*Math.max(0,num(valueFn(row)))}

async function buildSummary({mainUrl,mainKey,supportUrl,supportKey,range}){
  const errors=[];
  let orders=[],orderItems=[],receipts=[],entries=[],settings=[],settlements=[],audits=[],reconciliations=[],orderPayments=[],staffCashSessions=[],staffCashMovements=[],pettyAccounts=[],pettyMovements=[],pettyAudits=[],pettyBankAccounts=[],pettyBankMovements=[];
  let invProductsRaw=[],invSuppliersRaw=[],invPurchasesRaw=[],invStockRaw=[],invUnitsRaw=[],invBridge=[];
  let supportOrders=[],supportEvents=[],supportParts=[],supportPartMoves=[],supportOrderParts=[];
  const sourceHealth={store_orders:false,store_payments:false,staff_cash_sessions:false,staff_cash_movements:false,support_orders:false,support_payment_events:false};
  const loads=[];
  loads.push((async()=>{try{orders=await req(mainUrl,mainKey,'pedidos?select=*&order=created_at.desc&limit=5000');sourceHealth.store_orders=true}catch(e){errors.push('ventas: '+e.message)}})());
  loads.push((async()=>{try{orderItems=await optionalReq(mainUrl,mainKey,'pedido_items?select=*&limit=10000')}catch(e){errors.push('líneas de venta: '+e.message)}})());
  loads.push((async()=>{try{receipts=await optionalReq(mainUrl,mainKey,'comprobantes?select=*&order=created_at.desc&limit=5000')}catch(e){errors.push('comprobantes: '+e.message)}})());
  loads.push((async()=>{try{entries=await optionalReq(mainUrl,mainKey,'enterprise_finance_entries?select=*&order=occurred_at.desc&limit=5000')}catch(e){errors.push('finanzas: '+e.message)}})());
  loads.push((async()=>{try{settings=await optionalReq(mainUrl,mainKey,'enterprise_finance_settings?select=*&id=eq.default&limit=1')}catch(e){errors.push('configuración financiera: '+e.message)}})());
  loads.push((async()=>{try{settlements=await optionalReq(mainUrl,mainKey,'enterprise_service_settlements?select=*&order=settled_at.desc&limit=3000')}catch(e){errors.push('liquidaciones de servicio: '+e.message)}})());
  loads.push((async()=>{try{audits=await optionalReq(mainUrl,mainKey,'enterprise_weekly_audits?select=*&order=week_start.desc&limit=5000')}catch(e){errors.push('auditorías: '+e.message)}})());
  loads.push((async()=>{try{reconciliations=await optionalReq(mainUrl,mainKey,'enterprise_reconciliations?select=*&order=period_start.desc&limit=30')}catch(e){errors.push('conciliaciones: '+e.message)}})());
  loads.push((async()=>{try{orderPayments=await optionalReq(mainUrl,mainKey,'ts_order_payments?select=*&status=eq.confirmed&order=confirmed_at.desc&limit=10000');sourceHealth.store_payments=true}catch(e){errors.push('pagos mixtos: '+e.message)}})());
  loads.push((async()=>{try{staffCashSessions=await optionalReq(mainUrl,mainKey,'ts_staff_cash_sessions?select=*&order=opened_at.desc&limit=1500');sourceHealth.staff_cash_sessions=true}catch(e){errors.push('caja Staff: '+e.message)}})());
  loads.push((async()=>{try{staffCashMovements=await optionalReq(mainUrl,mainKey,'ts_staff_cash_movements?select=*&order=created_at.desc&limit=10000');sourceHealth.staff_cash_movements=true}catch(e){errors.push('movimientos Caja Staff: '+e.message)}})());
  loads.push((async()=>{try{pettyAccounts=await optionalReq(mainUrl,mainKey,'enterprise_petty_cash_accounts?select=*&active=eq.true&order=created_at.asc&limit=20')}catch(e){errors.push('Caja Chica: '+e.message)}})());
  loads.push((async()=>{try{pettyMovements=await optionalReq(mainUrl,mainKey,'enterprise_petty_cash_movements?select=*&order=occurred_at.desc&limit=10000')}catch(e){errors.push('movimientos Caja Chica: '+e.message)}})());
  loads.push((async()=>{try{pettyAudits=await optionalReq(mainUrl,mainKey,'enterprise_petty_cash_audit?select=*&order=created_at.desc&limit=100')}catch(e){errors.push('auditoría Caja Chica: '+e.message)}})());
  loads.push((async()=>{try{pettyBankAccounts=await optionalReq(mainUrl,mainKey,'enterprise_petty_cash_bank_accounts?select=*&active=eq.true&order=currency.asc,sort_order.asc,created_at.asc&limit=50')}catch(e){errors.push('cuentas Caja Chica: '+e.message)}})());
  loads.push((async()=>{try{pettyBankMovements=await optionalReq(mainUrl,mainKey,'enterprise_petty_cash_bank_movements?select=*&order=occurred_at.desc,created_at.desc&limit=10000')}catch(e){errors.push('movimientos por cuenta Caja Chica: '+e.message)}})());

  // Inventory Central: misma fuente operativa del stock; Enterprise solo lee para contabilidad y auditoría.
  loads.push((async()=>{try{invProductsRaw=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_products?select=*&workspace_key=eq.main&limit=5000')}catch(e){errors.push('inventory productos: '+e.message)}})());
  loads.push((async()=>{try{invSuppliersRaw=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_suppliers?select=*&workspace_key=eq.main&limit=2500')}catch(e){errors.push('inventory proveedores: '+e.message)}})());
  loads.push((async()=>{try{invPurchasesRaw=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_purchases?select=*&workspace_key=eq.main&limit=5000')}catch(e){errors.push('inventory compras: '+e.message)}})());
  loads.push((async()=>{try{invStockRaw=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_stock?select=*&workspace_key=eq.main&limit=10000')}catch(e){errors.push('inventory stock: '+e.message)}})());
  loads.push((async()=>{try{invUnitsRaw=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_units?select=*&workspace_key=eq.main&limit=10000')}catch(e){errors.push('inventory unidades: '+e.message)}})());
  loads.push((async()=>{try{invBridge=await optionalReq(mainUrl,mainKey,'thinkstore_inventory_bridge?select=*&workspace_key=eq.main&limit=5000')}catch(e){errors.push('inventory bridge: '+e.message)}})());

  if(supportUrl&&supportKey){
    loads.push((async()=>{try{supportOrders=await optionalReq(supportUrl,supportKey,'service_orders?select=*&order=created_at.desc&limit=5000');sourceHealth.support_orders=true}catch(e){errors.push('soporte: '+e.message)}})());
    loads.push((async()=>{try{supportEvents=await optionalReq(supportUrl,supportKey,'service_payment_events?select=*&order=occurred_at.desc&limit=5000');sourceHealth.support_payment_events=true}catch(e){errors.push('abonos soporte: '+e.message)}})());
    loads.push((async()=>{try{supportParts=await optionalReq(supportUrl,supportKey,'service_parts?select=*&limit=5000')}catch(e){errors.push('repuestos soporte: '+e.message)}})());
    loads.push((async()=>{try{supportPartMoves=await optionalReq(supportUrl,supportKey,'service_part_movements?select=*&order=created_at.desc&limit=10000')}catch(e){errors.push('consumo repuestos: '+e.message)}})());
    loads.push((async()=>{try{supportOrderParts=await optionalReq(supportUrl,supportKey,'service_order_parts?select=*&status=eq.consumed&limit=10000')}catch(e){errors.push('costos de repuestos por orden: '+e.message)}})());
  }else errors.push('soporte: faltan variables SUPPORT_SUPABASE_*');

  await Promise.all(loads);

  const invProducts=invProductsRaw.map(dataRow),invSuppliers=invSuppliersRaw.map(dataRow),invPurchases=invPurchasesRaw.map(dataRow),invStock=invStockRaw.map(dataRow),invUnits=invUnitsRaw.map(dataRow);
  const productMap=new Map(invProducts.map(p=>[String(p.id),p]));
  const supplierMap=new Map(invSuppliers.map(x=>[String(x.id),x]));
  const bridgeByVariant=new Map(),bridgeBySku=new Map();
  invBridge.forEach(b=>{if(b.variant_id)bridgeByVariant.set(String(b.variant_id),b);if(b.sku)bridgeBySku.set(norm(b.sku),b)});

  const cfg=settings?.[0]||{company_share_pct:50,freddy_share_pct:25,nelson_share_pct:25,technician_default_pct:50,technician_parts_default_pct:null,technician_service_default_pct:null,seller_default_pct:null};
  const weekEntries=entries.filter(e=>entryActive(e)&&inRange(entryDate(e),range));
  const activeEntries=entries.filter(entryActive);
  const paidSales=orders.filter(o=>paymentApproved(o)&&inRange(orderPaidDate(o),range));
  const storeReceivableRows=orders.map(o=>storeReceivable(o,orderPayments)).filter(Boolean);
  const storePending=sum(storeReceivableRows,o=>o.pending_usd);
  const paidOrderIds=new Set(paidSales.map(o=>String(o.id)));
  const paidItems=orderItems.filter(i=>paidOrderIds.has(String(i.pedido_id)));
  const storeCashRows=Funds.storeCash(orders,orderPayments,range);
  const shopCollected=sum(storeCashRows,p=>p.amount_usd);

  // Pagos mixtos: Enterprise usa cada abono real para métodos/conciliación,
  // pero conserva el total del pedido para ingresos y evita duplicar ventas.
  const weekOrderPayments=orderPayments.filter(p=>norm(p.status)==='confirmed'&&inRange(p.confirmed_at||p.created_at,range));
  const paymentsByOrder=new Map();
  weekOrderPayments.forEach(p=>{const k=String(p.pedido_id);if(!paymentsByOrder.has(k))paymentsByOrder.set(k,[]);paymentsByOrder.get(k).push(p)});

  // Caja Staff: movimientos no derivados de una venta (gastos, ingresos, retiros, ajustes).
  const activeStaffMovements=staffCashMovements.filter(m=>norm(m.status)!=='void');
  const weekStaffMovements=activeStaffMovements.filter(m=>inRange(m.created_at,range));
  const unconvertedStaffVes=weekStaffMovements.filter(m=>clean(m.currency).toUpperCase()==='VES'&&!hasNum(m.usd_equivalent));
  if(unconvertedStaffVes.length)errors.push(`Caja Staff: ${unconvertedStaffVes.length} movimiento(s) VES histórico(s) sin equivalencia USD; se muestran pero no alteran la utilidad hasta registrar tasa histórica.`);
  const staffOtherIncome=sum(weekStaffMovements.filter(m=>m.type==='ingreso'&&m.direction==='in'),staffMovementUsd);
  const staffOperatingExpenses=sum(weekStaffMovements.filter(m=>['gasto','devolucion'].includes(m.type)&&m.direction==='out'),staffMovementUsd);

  // Caja Chica: movimientos propios, sin convertir una reposición de fondos en gasto.
  const activePetty=pettyMovements.filter(m=>norm(m.status)!=='void');
  const weekPetty=activePetty.filter(m=>inRange(m.occurred_at||m.created_at,range));
  const pettyExpense=sum(weekPetty.filter(m=>m.movement_type==='expense'&&m.direction==='out'),m=>m.usd_equivalent);
  const pettyRefund=sum(weekPetty.filter(m=>m.movement_type==='refund'&&m.direction==='in'),m=>m.usd_equivalent);
  const pettyOperatingNet=money(pettyExpense-pettyRefund);
  const pettyFundedByPartner=partner=>sum(activePetty.filter(m=>m.movement_type==='fund'&&m.funded_by===partner),m=>m.usd_equivalent);
  const pettyFundedByPartnerWeek=sum(weekPetty.filter(m=>m.movement_type==='fund'&&['freddy','nelson'].includes(clean(m.funded_by))),m=>m.usd_equivalent);

  // Costo de mercancía vendida. Prioridad: snapshot histórico de la línea; fallback al costo actual de Inventory.
  let costedLines=0,missingCostLines=0;
  const itemCost=i=>{
    const qty=Math.max(1,num(i.cantidad)||1);
    if(hasNum(i.cost_total_usd)){costedLines++;return Math.max(0,num(i.cost_total_usd))}
    if(hasNum(i.unit_cost_usd)){costedLines++;return Math.max(0,num(i.unit_cost_usd))*qty}
    let pid=clean(i.inventory_product_id),bridge=null;
    if(!pid&&i.inventory_variant_id)bridge=bridgeByVariant.get(String(i.inventory_variant_id));
    if(!bridge&&i.sku)bridge=bridgeBySku.get(norm(i.sku));
    if(!pid&&bridge)pid=clean(bridge.inventory_product_id);
    let p=pid?productMap.get(String(pid)):null;
    if(!p&&i.sku)p=invProducts.find(x=>norm(x.sku)===norm(i.sku));
    if(p&&hasNum(p.purchase_price)){costedLines++;return Math.max(0,num(p.purchase_price))*qty}
    missingCostLines++;return 0;
  };
  const storeCogs=money(paidItems.reduce((n,i)=>n+itemCost(i),0));
  const storeGrossMargin=money(shopCollected-storeCogs);
  const storeGrossMarginPct=shopCollected>0?money(storeGrossMargin/shopCollected*100):0;

  // Valor actual del inventario a costo.
  const stockByProduct=new Map();invStock.forEach(s=>stockByProduct.set(String(s.product_id),num(stockByProduct.get(String(s.product_id)))+Math.max(0,num(s.quantity))));
  const unitsByProduct=new Map();invUnits.filter(u=>!['vendido','baja'].includes(norm(u.status))).forEach(u=>unitsByProduct.set(String(u.product_id),(unitsByProduct.get(String(u.product_id))||0)+1));
  const inventoryValue=money(invProducts.reduce((total,p)=>{const qty=norm(p.tracking_mode)==='quantity'?(stockByProduct.get(String(p.id))||0):(unitsByProduct.get(String(p.id))||0);return total+qty*Math.max(0,num(p.purchase_price))},0));

  // Compras de Inventory: son adquisición de activo/mercancía. Afectan caja y cuentas por pagar, pero NO se descuentan nuevamente como gasto al calcular utilidad; el P&L usa COGS.
  const activePurchases=invPurchases.filter(p=>norm(p.status)!=='void');
  const purchasePayments=[];
  activePurchases.forEach(p=>arr(p.payments).forEach(pay=>purchasePayments.push({...pay,purchase_id:p.id,product_id:p.product_id,product_name:p.product_name,supplier_id:p.supplier_id,supplier_name:p.supplier_name,purchase_total:num(p.total_usd)})));
  const weekPurchasePayments=purchasePayments.filter(p=>inRange(p.occurred_at||p.created_at,range));
  const weekPurchases=activePurchases.filter(p=>inRange(p.purchase_date?`${p.purchase_date}T12:00:00-04:00`:p.created_at,range));
  const purchaseValueWeek=sum(weekPurchases,p=>p.total_usd);
  const purchaseCashWeek=sum(weekPurchasePayments,p=>p.amount_usd);
  const supplierPayable=money(activePurchases.reduce((n,p)=>n+Math.max(0,num(p.total_usd)-sum(arr(p.payments),x=>x.amount_usd)),0));
  const payablePurchases=activePurchases.map(p=>{const paid=sum(arr(p.payments),x=>x.amount_usd),pending=Math.max(0,money(num(p.total_usd)-paid));return{...p,paid_usd:paid,pending_usd:pending,supplier_name:p.supplier_name||supplierMap.get(String(p.supplier_id))?.name||''}}).filter(p=>p.pending_usd>0).sort((a,b)=>b.pending_usd-a.pending_usd);

  let supportCollected=0;
  const weekSupportEvents=Funds.supportCashEvents(supportOrders,supportEvents,range);
  if(weekSupportEvents.length){supportCollected=sum(weekSupportEvents,e=>e.amount_delta)}
  else supportCollected=sum([],o=>o.amount_paid);
  const supportPendingRows=supportOrders.filter(o=>servicePendingAmount(o)>0);
  const supportPending=sum(supportPendingRows,servicePendingAmount);
  // Evidencia por orden: preserva los importes de origen y permite explicar el agregado.
  const supportReceivableRows=supportPendingRows.map(o=>({
    order_code:clean(o.code||o.order_code),order_id:o.id||null,
    client_name:clean(o.client_name),device_model:clean(o.device_model),currency:clean(o.quote_currency)||'USD',
    financing:o.reception_checklist?.__financing?.enabled===true,due_date:o.reception_checklist?.__financing?.due_date||null,
    quote_usd:money(o.quote_amount),paid_usd:money(o.amount_paid),
    pending_usd:money(servicePendingAmount(o)),payment_status:clean(o.payment_status),
    status:clean(o.status),updated_at:o.updated_at||null
  })).sort((a,b)=>b.pending_usd-a.pending_usd);

  // Costos reales de repuestos consumidos en Soporte.
  const supportPartMap=new Map(supportParts.map(p=>[String(p.id),p]));
  const orderPartCost=new Map();
  for(const row of supportOrderParts){if(hasNum(row.unit_cost_snapshot))orderPartCost.set(String(row.order_code)+'|'+String(row.part_id),num(row.unit_cost_snapshot));}
  const supportCodeById=new Map(supportOrders.map(o=>[String(o.id),o.code]));
  function movementCost(m){
    const explicit=m.unit_cost_usd??m.unit_cost??m.cost_unit_usd??m.metadata?.unit_cost_usd??m.metadata?.cost_unit_usd;
    if(hasNum(explicit))return {unit:num(explicit),source:'movement_snapshot'};
    const id=String(m.order_code||m.order_id||''),code=supportCodeById.get(id)||id;
    const saved=orderPartCost.get(code+'|'+String(m.part_id));
    if(saved!==undefined)return {unit:saved,source:'order_snapshot'};
    return {unit:num(supportPartMap.get(String(m.part_id))?.unit_cost),source:'current_catalog_estimate'};
  }
  const consumedMove=m=>num(m.quantity)<0||/consumo|salida|utiliz|instalad/.test(norm(m.movement_type));
  const realPartsByOrder=new Map();
  supportPartMoves.filter(consumedMove).forEach(m=>{const p=supportPartMap.get(String(m.part_id)),cost=Math.abs(num(m.quantity))*Math.max(0,movementCost(m).unit);if(m.order_id){const key=String(m.order_id);realPartsByOrder.set(key,money((realPartsByOrder.get(key)||0)+cost))}});
  // Auditoría de repuestos por orden (lectura): no mueve fondos ni genera una segunda venta.
  // Preferir costo capturado en el movimiento; en ausencia de snapshot, marcar el costo como estimado.
  const supportPartDetailByOrder=new Map();
  for(const m of supportPartMoves.filter(consumedMove)){
    const part=supportPartMap.get(String(m.part_id))||{};
    const orderKey=clean(m.order_id||m.order_code);
    if(!orderKey)continue;
    const qty=Math.abs(num(m.quantity));
    const snapshotRaw=m.unit_cost_usd??m.unit_cost??m.cost_unit_usd??m.metadata?.unit_cost_usd??m.metadata?.cost_unit_usd;
    const hasSnapshot=snapshotRaw!==null&&snapshotRaw!==undefined&&snapshotRaw!=='';
    const unitCost=movementCost(m).unit;
    const priceRaw=m.unit_price_usd??m.sale_price_usd??m.metadata?.unit_price_usd??m.metadata?.sale_price_usd;
    const hasPrice=priceRaw!==null&&priceRaw!==undefined&&priceRaw!=='';
    const unitPrice=hasPrice?num(priceRaw):null;
    const rows=supportPartDetailByOrder.get(orderKey)||[];
    rows.push({movement_id:m.id||null,part_id:m.part_id||null,name:clean(part.name||part.nombre||m.part_name||'Repuesto'),quantity:qty,unit_cost_usd:money(unitCost),cost_total_usd:money(unitCost*qty),cost_source:movementCost(m).source,unit_sale_price_usd:unitPrice===null?null:money(unitPrice),sale_total_usd:unitPrice===null?null:money(unitPrice*qty),gross_margin_usd:unitPrice===null?null:money((unitPrice-unitCost)*qty),supplier_id:m.supplier_id||null,purchase_id:m.purchase_id||null,created_at:m.created_at||null});
    supportPartDetailByOrder.set(orderKey,rows);
  }
  const weekConsumedMoves=supportPartMoves.filter(m=>consumedMove(m)&&inRange(m.created_at,range));
  const supportPartsActual=sum(weekConsumedMoves,m=>Math.abs(num(m.quantity))*Math.max(0,movementCost(m).unit));

  const otherIncome=money(sum(weekEntries.filter(e=>e.entry_type==='other_income'||e.entry_type==='receivable_collection'),e=>e.amount_usd)+staffOtherIncome);
  const operatingExpenses=money(sum(weekEntries.filter(e=>isOperatingExpenseType(e.entry_type)),e=>e.amount_usd)+staffOperatingExpenses+pettyOperatingNet);
  const manualPurchaseCash=sum(weekEntries.filter(e=>e.entry_type==='purchase'),e=>e.amount_usd);
  const techAccrued=sum(weekEntries.filter(e=>e.entry_type==='technician_commission'),e=>e.amount_usd);
  const sellerAccrued=sum(weekEntries.filter(e=>e.entry_type==='seller_commission'),e=>e.amount_usd);
  const commissionEntries=weekEntries.filter(e=>e.entry_type==='technician_commission');
  const supportDirectCosts=sum(commissionEntries,e=>e.metadata?.direct_cost);
  const supportPartsFallback=sum(commissionEntries.filter(e=>{
    const sid=String(e.source_id||'');const code=String(e.source_code||'');return !(realPartsByOrder.get(sid)||realPartsByOrder.get(code));
  }),e=>e.metadata?.parts_cost);
  const supportPartsCost=money(supportPartsActual+supportPartsFallback);
  const weekSettlements=(settlements||[]).filter(x=>inRange(x.settled_at||x.updated_at,range));
  const supportStoreProductCost=sum(weekSettlements,x=>x.store_product_cost_usd);
  const inventoryRecoveryWeek=sum(weekSettlements,x=>x.inventory_recovery_usd);
  const serviceCompanyProfitWeek=sum(weekSettlements,x=>x.company_profit_usd);

  const serviceRecognition=Funds.serviceProfit(supportOrders,weekSettlements,weekSupportEvents);
  errors.push(...serviceRecognition.warnings);
  const manualTech=sum(weekEntries.filter(e=>e.entry_type==='technician_commission'&&e.source_system!=='support_auto'),e=>e.amount_usd);
  const manualSeller=sum(weekEntries.filter(e=>e.entry_type==='seller_commission'&&e.source_system!=='support_auto'),e=>e.amount_usd);
  const manualDirect=sum(weekEntries.filter(e=>e.entry_type==='technician_commission'&&e.source_system!=='support_auto'),e=>e.metadata?.direct_cost);
  // Cash received remains in collections. Profit recognizes only complete,
  // verified settlements and includes prior-week advances exactly once.
  const distributableRaw=money(shopCollected-storeCogs+serviceRecognition.profit+otherIncome-operatingExpenses-manualTech-manualSeller-manualDirect);
  const distributable=serviceRecognition.blocked?0:Math.max(0,distributableRaw);
  const grossCollected=money(shopCollected+supportCollected+otherIncome);

  const shareCompany=money(distributable*num(cfg.company_share_pct)/100);
  const shareFreddy=money(distributable*num(cfg.freddy_share_pct)/100);
  const shareNelson=money(distributable*num(cfg.nelson_share_pct)/100);

  const purchaseFundedAll=partner=>sum(purchasePayments.filter(p=>clean(p.funded_by)===partner),p=>p.amount_usd);
  const partnerBalance=partner=>{
    const lent=sum(activeEntries.filter(e=>e.entry_type==='partner_advance'&&e.partner_key===partner),e=>e.amount_usd);
    const fundedManual=sum(activeEntries.filter(e=>isCashExpenseType(e.entry_type)&&e.funded_by===partner),e=>e.amount_usd);
    const fundedPurchases=purchaseFundedAll(partner);
    const fundedPetty=pettyFundedByPartner(partner);
    const repaid=sum(activeEntries.filter(e=>e.entry_type==='partner_repayment'&&e.partner_key===partner),e=>e.amount_usd);
    return{partner,advances:lent,company_expenses_paid:fundedManual,inventory_purchases_paid:fundedPurchases,petty_cash_funded:fundedPetty,repaid,balance:money(lent+fundedManual+fundedPurchases+fundedPetty-repaid)};
  };
  const partners={freddy:partnerBalance('freddy'),nelson:partnerBalance('nelson')};

  const manualReceivables=activeEntries.filter(e=>e.entry_type==='receivable');
  const linkedCollections=new Map();
  activeEntries.filter(e=>e.entry_type==='receivable_collection'&&e.related_entry_id).forEach(e=>linkedCollections.set(e.related_entry_id,money((linkedCollections.get(e.related_entry_id)||0)+num(e.amount_usd))));
  const manualReceivableRows=manualReceivables.map(e=>({...e,collected_usd:linkedCollections.get(e.id)||0,pending_usd:Math.max(0,money(num(e.amount_usd)-(linkedCollections.get(e.id)||0)))})).filter(e=>e.pending_usd>0);
  const manualPending=sum(manualReceivableRows,e=>e.pending_usd);
  const pendingTotal=money(storePending+supportPending+manualPending);

  const commissions=activeEntries.filter(e=>e.entry_type==='technician_commission');
  const techPayments=new Map();
  activeEntries.filter(e=>e.entry_type==='technician_payment'&&e.related_entry_id).forEach(e=>techPayments.set(e.related_entry_id,money((techPayments.get(e.related_entry_id)||0)+num(e.amount_usd))));
  const commissionRows=commissions.map(e=>({...e,paid_usd:techPayments.get(e.id)||0,pending_usd:Math.max(0,money(num(e.amount_usd)-(techPayments.get(e.id)||0)))}));
  const techPending=sum(commissionRows,e=>e.pending_usd);

  const methodMap={};
  storeCashRows.forEach(p=>addMethod(methodMap,p.method,p.amount_usd,p.legacy?'Tienda · cobro histórico':'Tienda · pago confirmado'));
  if(weekSupportEvents.length){weekSupportEvents.filter(e=>num(e.amount_delta)!==0).forEach(e=>addMethod(methodMap,e.payment_method,e.amount_delta,'Servicio Técnico'))}
  else{[].forEach(o=>addMethod(methodMap,o.payment_method,o.amount_paid,'Servicio Técnico'))}
  weekEntries.filter(e=>['other_income','receivable_collection'].includes(e.entry_type)).forEach(e=>addMethod(methodMap,e.payment_method,e.amount_usd,'Enterprise'));
  weekStaffMovements.filter(m=>m.type==='ingreso'&&m.direction==='in'&&staffMovementUsd(m)>0).forEach(m=>addMethod(methodMap,m.method,staffMovementUsd(m),'Caja Staff'));
  const paymentMethods=Object.values(methodMap).sort((a,b)=>b.amount-a.amount);
  const purchaseMethodMap={};weekPurchasePayments.forEach(p=>addMethod(purchaseMethodMap,p.payment_method,p.amount_usd,'Compras Inventory'));
  const purchasePaymentMethods=Object.values(purchaseMethodMap).sort((a,b)=>b.amount-a.amount);

  // V10.9 · Conciliación: movimiento esperado por método.
  // Solo se resta dinero realmente pagado por la empresa; si pagó Freddy/Nelson,
  // queda como deuda con el socio y no altera la caja de ThinkStore hasta el reembolso.
  const reconMap={};
  // Solo diagnóstico: conserva método original y referencia, sin recalcular saldos.
  const reconciliationTrace=[];
  const movementLedger=[];
  const traceReconciliation=(method,amount,direction,source,record)=>{
    const normalized=normalizeMethod(method);
    movementLedger.push({method:normalized,raw_method:clean(method)||null,direction,amount_usd:money(amount),source,source_id:clean(record?.id||record?.event_id||record?.payment_id)||null,order_id:clean(record?.pedido_id||record?.order_id||record?.source_id||record?.related_order_id)||null,reference:clean(record?.reference||record?.referencia)||null,occurred_at:record?.occurred_at||record?.confirmed_at||record?.created_at||record?.updated_at||null});
    if(normalized!=='Pago Móvil'&&normalized!=='Sin definir')return;
    reconciliationTrace.push({method:normalized,raw_method:clean(method)||null,direction,amount_usd:money(amount),source,
      source_id:clean(record?.id||record?.event_id||record?.payment_id)||null,
      order_id:clean(record?.pedido_id||record?.order_id||record?.source_id||record?.related_order_id)||null,
      reference:clean(record?.reference||record?.referencia)||null,
      occurred_at:record?.occurred_at||record?.confirmed_at||record?.created_at||record?.updated_at||null});
  };
  const reconLine=method=>{const k=normalizeMethod(method);if(!reconMap[k])reconMap[k]={method:k,inflow:0,outflow:0,in_count:0,out_count:0,sources:{}};return reconMap[k]};
  const reconIn=(method,amount,source,record)=>{traceReconciliation(method,amount,'in',source,record);const x=reconLine(method);x.inflow=money(x.inflow+num(amount));x.in_count++;x.sources[source]=(x.sources[source]||0)+1};
  const reconOut=(method,amount,source,record)=>{traceReconciliation(method,amount,'out',source,record);const x=reconLine(method);x.outflow=money(x.outflow+num(amount));x.out_count++;x.sources[source]=(x.sources[source]||0)+1};
  storeCashRows.forEach(p=>reconIn(p.method,p.amount_usd,p.legacy?'Tienda · cobro histórico':'Tienda · pago confirmado',p));
  if(weekSupportEvents.length){weekSupportEvents.forEach(e=>{const a=num(e.amount_delta);if(a>0)reconIn(e.payment_method,a,'Servicio Técnico',e);else if(a<0)reconOut(e.payment_method,Math.abs(a),'Reverso Servicio Técnico',e)})}
  else{[].forEach(o=>reconIn(o.payment_method,o.amount_paid,'Servicio Técnico',o))}
  weekEntries.filter(e=>e.entry_type==='other_income'||e.entry_type==='receivable_collection').forEach(e=>reconIn(e.payment_method,e.amount_usd,'Enterprise',e));
  weekEntries.filter(e=>e.entry_type==='partner_advance').forEach(e=>reconIn(e.payment_method,e.amount_usd,'Aporte socio',e));
  weekEntries.filter(e=>isCashExpenseType(e.entry_type)&&clean(e.funded_by||'company')==='company').forEach(e=>reconOut(e.payment_method,e.amount_usd,'Gasto Enterprise',e));
  weekPurchasePayments.filter(p=>clean(p.funded_by||'company')==='company').forEach(p=>reconOut(p.payment_method,p.amount_usd,'Compras Inventory',p));
  weekEntries.filter(e=>e.entry_type==='partner_repayment').forEach(e=>reconOut(e.payment_method,e.amount_usd,'Devolución socio',e));
  weekEntries.filter(e=>e.entry_type==='technician_payment').forEach(e=>reconOut(e.payment_method,e.amount_usd,'Pago técnico',e));
  weekEntries.filter(e=>e.entry_type==='seller_payment').forEach(e=>reconOut(e.payment_method,e.amount_usd,'Pago vendedor',e));

  // Movimientos de Caja Staff ajenos a ventas: entradas/salidas reales por método.
  weekStaffMovements.forEach(m=>{
    const usd=staffMovementUsd(m);if(!(usd>0))return;
    if(m.direction==='in')reconIn(m.method,usd,'Caja Staff',m);
    else reconOut(m.method,usd,'Caja Staff',m);
  });

  // Caja Chica: la reposición es transferencia interna; el gasto sale desde la propia Caja Chica.
  weekPetty.forEach(m=>{
    const usd=num(m.usd_equivalent);if(!(usd>0))return;
    const petty=pettyMethod(m);
    if(m.movement_type==='fund'){
      if(clean(m.funded_by||'company')==='company'&&m.source_payment_method)reconOut(m.source_payment_method,usd,'Fondeo Caja Chica',m);
      reconIn(petty,usd,m.funded_by==='company'?'Caja Chica':'Aporte socio Caja Chica',m);
    }else if(m.direction==='in')reconIn(petty,usd,'Caja Chica',m);
    else reconOut(petty,usd,'Caja Chica',m);
  });

  const previousRecon=[...reconciliations].filter(r=>r.status==='closed'&&String(r.period_end||'')<range.start).sort((a,b)=>String(b.period_end).localeCompare(String(a.period_end)))[0]||null;
  const previousActual=previousRecon?.actual&&typeof previousRecon.actual==='object'?previousRecon.actual:{};
  const currentRecon=reconciliations.find(r=>String(r.period_start)===range.start&&String(r.period_end)===range.end&&String(r.period_type||'weekly')==='weekly')||null;
  const currentActual=currentRecon?.actual&&typeof currentRecon.actual==='object'?currentRecon.actual:{};
  const reconMethods=new Set([...Object.keys(reconMap),...Object.keys(previousActual),...Object.keys(currentActual)]);
  const reconciliationLines=[...reconMethods].sort().map(method=>{
    const x=reconMap[method]||{method,inflow:0,outflow:0,in_count:0,out_count:0,sources:{}};
    const saved=currentActual[method]||{};const prev=previousActual[method]||{};
    const opening=hasNum(saved.opening_balance)?num(saved.opening_balance):(hasNum(prev.actual_closing)?num(prev.actual_closing):0);
    const expectedClosing=money(opening+num(x.inflow)-num(x.outflow));
    const actualClosing=hasNum(saved.actual_closing)?num(saved.actual_closing):null;
    return{...x,opening_balance:money(opening),expected_closing:expectedClosing,actual_closing:actualClosing,difference:actualClosing===null?null:money(actualClosing-expectedClosing),notes:clean(saved.notes)};
  });
  const reconExpectedTotal=money(reconciliationLines.reduce((n,x)=>n+num(x.expected_closing),0));
  const reconActualKnown=reconciliationLines.filter(x=>x.actual_closing!==null);
  const reconActualTotal=money(reconActualKnown.reduce((n,x)=>n+num(x.actual_closing),0));
  const reconDifferenceTotal=reconActualKnown.length===reconciliationLines.length&&reconciliationLines.length?money(reconActualTotal-reconExpectedTotal):null;

  const staffAdjustmentIn=sum(weekStaffMovements.filter(m=>m.type==='ajuste'&&m.direction==='in'),staffMovementUsd);
  const staffAdjustmentOut=sum(weekStaffMovements.filter(m=>m.type==='ajuste'&&m.direction==='out'),staffMovementUsd);
  const pettyAdjustmentIn=sum(weekPetty.filter(m=>m.movement_type==='adjustment'&&m.direction==='in'),m=>m.usd_equivalent);
  const pettyAdjustmentOut=sum(weekPetty.filter(m=>m.movement_type==='adjustment'&&m.direction==='out'),m=>m.usd_equivalent);
  const cashIn=money(grossCollected+sum(weekEntries.filter(e=>e.entry_type==='partner_advance'),e=>e.amount_usd)+pettyFundedByPartnerWeek+pettyRefund+pettyAdjustmentIn+staffAdjustmentIn);
  const companyManualCash=sum(weekEntries.filter(e=>isCashExpenseType(e.entry_type)&&e.funded_by==='company'),e=>e.amount_usd);
  const companyInventoryCash=sum(weekPurchasePayments.filter(p=>clean(p.funded_by||'company')==='company'),p=>p.amount_usd);
  const repayments=sum(weekEntries.filter(e=>e.entry_type==='partner_repayment'),e=>e.amount_usd);
  const techPaid=sum(weekEntries.filter(e=>e.entry_type==='technician_payment'),e=>e.amount_usd);
  const sellerPaid=sum(weekEntries.filter(e=>e.entry_type==='seller_payment'),e=>e.amount_usd);
  const cashOut=money(companyManualCash+companyInventoryCash+repayments+techPaid+sellerPaid+staffOperatingExpenses+pettyExpense+pettyAdjustmentOut+staffAdjustmentOut);

  // V10.14 · serie diaria real para las gráficas ejecutivas.
  // Separa ingresos por origen y salidas de caja sin duplicar transferencias internas de Caja Chica.
  const dayRows=[];
  {
    const cursor=new Date(`${range.start}T12:00:00-04:00`);
    const end=new Date(`${range.end}T12:00:00-04:00`);
    while(cursor<=end){
      const key=caracasKey(cursor);dayRows.push({date:key,shop:0,support:0,other:0,inflow:0,outflow:0,net:0});
      cursor.setUTCDate(cursor.getUTCDate()+1);
    }
  }
  const dayMap=new Map(dayRows.map(x=>[x.date,x]));
  const dayAt=value=>dayMap.get(caracasKey(value));
  const addDaily=(value,field,amount)=>{const row=dayAt(value);if(row)row[field]=money(row[field]+num(amount))};
  storeCashRows.forEach(p=>{const dt=p.confirmed_at||p.created_at;addDaily(dt,'shop',p.amount_usd);addDaily(dt,'inflow',p.amount_usd)});
  if(weekSupportEvents.length){
    weekSupportEvents.forEach(e=>{const v=num(e.amount_delta),dt=e.occurred_at||e.created_at;if(v>0){addDaily(dt,'support',v);addDaily(dt,'inflow',v)}else if(v<0)addDaily(dt,'outflow',Math.abs(v))});
  }else{
    [].forEach(o=>{const v=num(o.amount_paid),dt=o.paid_at||o.updated_at||o.created_at;addDaily(dt,'support',v);addDaily(dt,'inflow',v)});
  }
  weekEntries.forEach(e=>{const dt=entryDate(e),v=num(e.amount_usd);if(['other_income','receivable_collection'].includes(e.entry_type)){addDaily(dt,'other',v);addDaily(dt,'inflow',v)}else if(e.entry_type==='partner_advance'){addDaily(dt,'inflow',v)}else if(isCashExpenseType(e.entry_type)&&clean(e.funded_by||'company')==='company'){addDaily(dt,'outflow',v)}else if(['partner_repayment','technician_payment','seller_payment'].includes(e.entry_type)){addDaily(dt,'outflow',v)}});
  weekPurchasePayments.filter(p=>clean(p.funded_by||'company')==='company').forEach(p=>addDaily(p.occurred_at||p.created_at,'outflow',p.amount_usd));
  weekStaffMovements.forEach(m=>{const v=staffMovementUsd(m),dt=m.created_at;if(!(v>0))return;if(m.direction==='in'){addDaily(dt,'inflow',v);if(m.type==='ingreso')addDaily(dt,'other',v)}else addDaily(dt,'outflow',v)});
  weekPetty.forEach(m=>{const v=num(m.usd_equivalent),dt=m.occurred_at||m.created_at;if(!(v>0))return;if(m.movement_type==='fund'){if(['freddy','nelson'].includes(clean(m.funded_by)))addDaily(dt,'inflow',v);return}if(m.direction==='in')addDaily(dt,'inflow',v);else addDaily(dt,'outflow',v)});
  dayRows.forEach(r=>{r.net=money(r.inflow-r.outflow)});

  const pettyBalanceUsd=money(activePetty.filter(m=>clean(m.currency).toUpperCase()==='USD').reduce((n,m)=>n+movementSigned(m,x=>x.amount),0));
  const pettyBalanceVes=money(activePetty.filter(m=>clean(m.currency).toUpperCase()==='VES').reduce((n,m)=>n+movementSigned(m,x=>x.amount),0));
  const pettyAccount=pettyAccounts.find(a=>a.slug==='main')||pettyAccounts[0]||null;
  const activePettyBankMovements=pettyBankMovements.filter(m=>norm(m.status)!=='void');
  const operationalBankMovements=activePettyBankMovements.filter(m=>['sale_receipt','service_receipt','expense_payment'].includes(norm(m.movement_type)));
  const operationalBankUsd=money(operationalBankMovements.filter(m=>clean(m.currency).toUpperCase()==='USD').reduce((n,m)=>n+movementSigned(m,x=>x.amount),0));
  const operationalBankVes=money(operationalBankMovements.filter(m=>clean(m.currency).toUpperCase()==='VES').reduce((n,m)=>n+movementSigned(m,x=>x.amount),0));
  // Auditoría informativa: jamás altera saldos, estados, caja ni historial.
  const settlementByCode=new Map(settlements.map(s=>[clean(s.order_code),s]));
  const settlementDiscrepancies=supportOrders.flatMap(o=>{
    const code=clean(o.code||o.order_code),row=settlementByCode.get(code);
    if(!row||!hasNum(row.collected_usd)||!hasNum(o.amount_paid))return [];
    const delta=money(num(row.collected_usd)-num(o.amount_paid));
    return Math.abs(delta)>=0.01?[{order_code:code,enterprise_collected_usd:money(row.collected_usd),support_paid_usd:money(o.amount_paid),difference_usd:delta}]:[];
  });
  const paymentLinesByOrder=new Map();
  orderPayments.filter(p=>norm(p.status)==='confirmed').forEach(p=>{
    const key=clean(p.pedido_id);
    if(!paymentLinesByOrder.has(key))paymentLinesByOrder.set(key,[]);
    paymentLinesByOrder.get(key).push(p);
  });
  const partialStoreOrders=orders.flatMap(o=>{
    const lines=paymentLinesByOrder.get(clean(o.id))||[];
    if(!lines.length)return [];
    const amount=sum(lines,p=>p.amount_usd??p.usd_equivalent??0),total=money(o.total_usd);
    if(amount+0.01>=total)return [];
    return [{order_id:o.id,order_code:o.codigo||o.code||null,order_total_usd:total,confirmed_payments_usd:amount,unpaid_usd:money(total-amount),payment_approved:paymentApproved(o)}];
  });
  const settlementWithoutSupport=settlements.filter(s=>clean(s.order_code)&&!supportOrders.some(o=>clean(o.code||o.order_code)===clean(s.order_code))).map(s=>({order_code:s.order_code,enterprise_collected_usd:money(s.collected_usd)}));
  const pettyAvailableUsd=money(pettyBalanceUsd+operationalBankUsd);
  const pettyAvailableVes=money(pettyBalanceVes+operationalBankVes);
  const pettyBankRows=(pettyBankAccounts||[]).map(a=>{
    const moves=activePettyBankMovements.filter(m=>String(m.account_id)===String(a.id));
    const balance=money(num(a.opening_balance)+moves.reduce((n,m)=>n+movementSigned(m,x=>x.amount),0));
    return {...a,balance,movement_count:moves.length,last_movement_at:moves[0]?.occurred_at||moves[0]?.created_at||null};
  });
  const pettyBankAssignedUsd=money(pettyBankRows.filter(a=>clean(a.currency).toUpperCase()==='USD').reduce((n,a)=>n+num(a.balance),0));
  const pettyBankAssignedVes=money(pettyBankRows.filter(a=>clean(a.currency).toUpperCase()==='VES').reduce((n,a)=>n+num(a.balance),0));
  const pettyBankUnassignedUsd=money(pettyAvailableUsd-pettyBankAssignedUsd);
  const pettyBankUnassignedVes=money(pettyAvailableVes-pettyBankAssignedVes);
  const staffOpenSessions=staffCashSessions.filter(x=>x.status==='open');
  const staffClosedWeek=staffCashSessions.filter(x=>x.status==='closed'&&inRange(x.closed_at||x.updated_at||x.opened_at,range));

  const enrichedSupport=supportOrders.slice(0,250).map(o=>({id:o.id,code:o.code,client_name:o.client_name,device_model:o.device_model,service_type:o.service_type,quote_amount:num(o.quote_amount),amount_paid:num(o.amount_paid),payment_method:o.payment_method,assigned_technician_email:o.assigned_technician_email,status:o.status,created_at:o.created_at,updated_at:o.updated_at,parts_cost:money(realPartsByOrder.get(String(o.id))||realPartsByOrder.get(String(o.code))||0)}));
  const pnlCosts=money(storeCogs+supportPartsCost+supportStoreProductCost+supportDirectCosts+operatingExpenses+techAccrued+sellerAccrued);
  const costCoverage=paidItems.length?money(costedLines/paidItems.length*100):100;

  // V10.20 · lectura ejecutiva de hoy, histórico de gastos y comisiones pendientes.
  // No crea ni transforma registros existentes: solo agrega vistas derivadas sobre el libro actual.
  const todayKey=caracasKey();
  const onToday=value=>caracasKey(value)===todayKey;
  const todaySales=paidSales.filter(o=>onToday(orderPaidDate(o)));
  const todaySalesIds=new Set(todaySales.map(o=>String(o.id)));
  const todayShopCollected=sum(storeCashRows.filter(p=>onToday(p.confirmed_at||p.created_at)),p=>p.amount_usd);
  const todayStoreCogs=money(orderItems.filter(i=>todaySalesIds.has(String(i.pedido_id))).reduce((n,i)=>n+itemCost(i),0));
  const todaySupportCollected=weekSupportEvents.length
    ?sum(weekSupportEvents.filter(e=>onToday(e.occurred_at||e.created_at)),e=>e.amount_delta)
    :sum([],o=>o.amount_paid);
  const todayOtherIncome=money(
    sum(activeEntries.filter(e=>onToday(entryDate(e))&&(e.entry_type==='other_income'||e.entry_type==='receivable_collection')),e=>e.amount_usd)+
    sum(activeStaffMovements.filter(m=>onToday(m.created_at)&&m.type==='ingreso'&&m.direction==='in'),staffMovementUsd)
  );
  const todayOperatingExpenses=money(
    sum(activeEntries.filter(e=>onToday(entryDate(e))&&isOperatingExpenseType(e.entry_type)),e=>e.amount_usd)+
    sum(activeStaffMovements.filter(m=>onToday(m.created_at)&&['gasto','devolucion'].includes(m.type)&&m.direction==='out'),staffMovementUsd)+
    sum(activePetty.filter(m=>onToday(m.occurred_at||m.created_at)&&m.movement_type==='expense'&&m.direction==='out'),m=>m.usd_equivalent)-
    sum(activePetty.filter(m=>onToday(m.occurred_at||m.created_at)&&m.movement_type==='refund'&&m.direction==='in'),m=>m.usd_equivalent)
  );
  const todaySettlements=(settlements||[]).filter(x=>onToday(x.settled_at||x.updated_at));
  const todayRecognition=Funds.serviceProfit(supportOrders,todaySettlements,weekSupportEvents.filter(e=>onToday(e.occurred_at||e.created_at)));
  const todayManualCosts=sum(activeEntries.filter(e=>onToday(entryDate(e))&&e.source_system!=='support_auto'&&['technician_commission','seller_commission'].includes(e.entry_type)),e=>num(e.amount_usd)+num(e.metadata?.direct_cost));
  const todayEstimatedProfit=money(todayShopCollected-todayStoreCogs+todayRecognition.profit+todayOtherIncome-todayOperatingExpenses-todayManualCosts);
  const todayCashRow=dayRows.find(x=>x.date===todayKey)||{inflow:0,outflow:0,net:0};
  const cashPosition=reconDifferenceTotal!==null?reconActualTotal:reconExpectedTotal;
  const cashPositionMode=reconDifferenceTotal!==null?'actual':'expected';

  const expenseHistory=activeEntries
    .filter(e=>isOperatingExpenseType(e.entry_type))
    .slice(0,750);
  const partnerHistory=activeEntries
    .filter(e=>['partner_advance','partner_repayment'].includes(e.entry_type)||['freddy','nelson'].includes(clean(e.funded_by)))
    .slice(0,500);

  const sellerCommissions=activeEntries.filter(e=>e.entry_type==='seller_commission');
  const sellerPayments=new Map();
  activeEntries.filter(e=>e.entry_type==='seller_payment'&&e.related_entry_id).forEach(e=>sellerPayments.set(e.related_entry_id,money((sellerPayments.get(e.related_entry_id)||0)+num(e.amount_usd))));
  const sellerCommissionRows=sellerCommissions.map(e=>({...e,paid_usd:sellerPayments.get(e.id)||0,pending_usd:Math.max(0,money(num(e.amount_usd)-(sellerPayments.get(e.id)||0)))}));
  const sellerPending=sum(sellerCommissionRows,e=>e.pending_usd);

  // Historial unificado en lectura: cada orden una vez; los pagos no son ventas nuevas.
  // Las operaciones de Staff requieren su orden de venta vinculada: movimientos de caja
  // por sí solos no prueban una venta y no se convierten en ventas ficticias.
  const saleRows=[];
  const idText=v=>clean(v);
  const maybeNumber=v=>hasNum(v)?money(v):null;
  const orderItemsByOrder=new Map();
  orderItems.forEach(it=>{const id=idText(it.pedido_id||it.order_id||it.pedido_uuid||'');if(!id)return;
    if(!orderItemsByOrder.has(id))orderItemsByOrder.set(id,[]);
    orderItemsByOrder.get(id).push({name:clean(it.nombre||it.product_name||it.name||it.descripcion||'Producto'),quantity:hasNum(it.cantidad)?num(it.cantidad):null,amount_usd:maybeNumber(it.total_usd??it.subtotal_usd??it.precio_total_usd)});
  });
  orders.forEach((o,i)=>{
    const id=idText(o.id||o.codigo||o.order_code||`index-${i}`);
    saleRows.push({kind:'Tienda / pedido',source:'pedidos',id,code:clean(o.codigo||o.numero_pedido||o.order_code||o.id)||`Pedido ${i+1}`,
      date:o.created_at||o.fecha||null,status:clean(o.estado||o.status||o.payment_status)||'No identificado',
      total_usd:maybeNumber(o.total_usd??o.total??o.monto_total),
      collected_usd:maybeNumber(o.paid_usd??o.amount_paid??o.monto_pagado),
      payment_verified:paymentApproved(o),payment_method:clean(o.metodo_pago||o.payment_method),
      items:orderItemsByOrder.get(id)||[],note:'Pedido único. Los abonos relacionados no se cuentan como nuevas ventas.'});
  });
  const saleSettlementByCode=new Map();
  settlements.forEach(t=>{const code=clean(t.order_code||t.service_order_code||t.code);if(code&&!saleSettlementByCode.has(code))saleSettlementByCode.set(code,t)});
  const supportByCode=new Map();
  supportOrders.forEach(o=>{const code=clean(o.order_code||o.code||o.order_number);if(code&&!supportByCode.has(code))supportByCode.set(code,o)});
  const supportCodes=new Set([...saleSettlementByCode.keys(),...supportByCode.keys()]);
  supportCodes.forEach(code=>{
    const t=saleSettlementByCode.get(code)||{},o=supportByCode.get(code)||{};
    const paid=o.amount_paid??t.collected_usd;
    const total=o.quote_amount??t.total_usd??t.quote_usd;
    const remaining=serviceCancelled(o)?0:(hasNum(total)&&hasNum(paid))?Math.max(0,money(num(total)-num(paid))):null;
    saleRows.push({kind:'Servicio Técnico',source:clean(t.id)?'enterprise_service_settlements + service_orders':'service_orders',
      id:clean(t.id||o.id||code),source_id:clean(o.id),code,date:t.settled_at||o.created_at||t.created_at||null,
      status:clean(serviceCancelled(o)?o.status:t.status||o.status||o.payment_status)||'Sin estado',total_usd:maybeNumber(total),
      collected_usd:maybeNumber(paid),pending_usd:remaining,
      parts_cost_usd:maybeNumber(t.parts_cost_usd??t.recovered_inventory_usd),
      technician_commission_usd:maybeNumber(t.technician_commission_usd),
      payment_verified:hasNum(paid),payment_method:clean(t.payment_method||o.payment_method),
      items:(supportPartDetailByOrder.get(String(o.id))||supportPartDetailByOrder.get(code)||[]).slice(0,60),
      note:'La instalación de repuestos integra la reparación. No se registra como una segunda venta.'});
  });
  saleRows.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  const salesLedger={records:saleRows.slice(0,3000),total_found:saleRows.length,
    truncated:saleRows.length>3000||orders.length>=5000||settlements.length>=3000||supportOrders.length>=5000,
    sources:{store_orders:sourceHealth.store_orders,support_orders:sourceHealth.support_orders,
      settlements_available:true,staff_sales_linked:false,staff_cash_movements:sourceHealth.staff_cash_movements},
    warning:'No se confirma cobertura total de ventas presenciales Staff sin su fuente de órdenes. No sumar pagos y reparaciones por separado.'};

  return{
    ok:true,generated_at:new Date().toISOString(),timezone:'America/Caracas',period:{start:range.start,end:range.end},
    settings:{company_pct:hasNum(cfg.company_share_pct)?num(cfg.company_share_pct):50,freddy_pct:hasNum(cfg.freddy_share_pct)?num(cfg.freddy_share_pct):25,nelson_pct:hasNum(cfg.nelson_share_pct)?num(cfg.nelson_share_pct):25,technician_pct:10,technician_commission_model:'gross_total_10pct',technician_parts_pct:cfg.technician_parts_default_pct??null,technician_service_pct:cfg.technician_service_default_pct??null,technician_hardware_pct:cfg.technician_hardware_default_pct??null,technician_software_pct:cfg.technician_software_default_pct??null,seller_pct:cfg.seller_default_pct??null},
    sales_ledger:salesLedger,
    capital_accumulated:Funds.companyCapital(audits),
    voided_entries:entries.filter(e=>!entryActive(e)).slice(0,250),
    movement_ledger:{records:movementLedger.slice(0,2000),total_found:movementLedger.length,truncated:movementLedger.length>2000,scope:"cash_reconciliation"},
    collections:{shop:shopCollected,support:supportCollected,other:otherIncome,gross:grossCollected},
    outflows:{
      manual_commissions_and_direct:money(manualTech+manualSeller+manualDirect),operating_expenses:operatingExpenses,store_cogs:storeCogs,support_parts:supportPartsCost,support_store_products:supportStoreProductCost,support_direct:supportDirectCosts,
      technician_commissions:techAccrued,seller_commissions:sellerAccrued,expenses_and_purchases:money(operatingExpenses+storeCogs+supportPartsCost+supportStoreProductCost+supportDirectCosts),
      inventory_purchase_cash:purchaseCashWeek,inventory_purchase_value:purchaseValueWeek,manual_purchase_cash:manualPurchaseCash,total:pnlCosts
    },
    result:{service_profit_recognized:serviceRecognition.profit,service_receipts_held:serviceRecognition.held,profit_review_required:serviceRecognition.blocked,net:distributableRaw,distributable,company:shareCompany,freddy:shareFreddy,nelson:shareNelson,loss_carry:distributableRaw<0?Math.abs(distributableRaw):0},
    cash:{in:cashIn,out:cashOut,net:money(cashIn-cashOut),inventory_purchases_paid:purchaseCashWeek},
    partners,receivables:{store:storePending,store_rows:storeReceivableRows,support:supportPending,manual:manualPending,total:pendingTotal,manual_rows:manualReceivableRows.slice(0,100),support_rows:supportReceivableRows.slice(0,250),support_count:supportReceivableRows.length},
    today:{
      date:todayKey,shop:todayShopCollected,support:todaySupportCollected,other:todayOtherIncome,
      gross:money(todayShopCollected+todaySupportCollected+todayOtherIncome),store_cogs:todayStoreCogs,
      operating_expenses:todayOperatingExpenses,estimated_profit:todayEstimatedProfit,
      cash_in:num(todayCashRow.inflow),cash_out:num(todayCashRow.outflow),cash_net:num(todayCashRow.net)
    },
    cash_position:{amount:money(cashPosition),mode:cashPositionMode,actual:reconActualTotal,expected:reconExpectedTotal,lines:reconciliationLines.map(x=>({method:x.method,inflow:x.inflow,outflow:x.outflow,opening_balance:x.opening_balance,expected_closing:x.expected_closing,actual_closing:x.actual_closing,difference:x.difference}))},
    expenses:{rows:expenseHistory},
    partner_history:partnerHistory,
    technicians:{accrued_week:techAccrued,pending_total:techPending,commissions:commissionRows.slice(0,250)},
    sellers:{accrued_week:sellerAccrued,pending_total:sellerPending,commissions:sellerCommissionRows.slice(0,250)},
    inventory:{
      connected:invProductsRaw.length>0||invBridge.length>0,value:inventoryValue,cogs_week:storeCogs,gross_margin_week:storeGrossMargin,gross_margin_pct:storeGrossMarginPct,
      purchase_value_week:purchaseValueWeek,purchase_cash_week:purchaseCashWeek,supplier_payable:supplierPayable,products_count:invProducts.length,supplier_count:invSuppliers.length,
      cost_coverage_pct:costCoverage,costed_lines:costedLines,missing_cost_lines:missingCostLines,purchases:activePurchases.slice(0,100),payables:payablePurchases.slice(0,100),suppliers:invSuppliers.slice(0,100)
    },
    treasury_allocations:{inventory_recovery_week:inventoryRecoveryWeek,service_company_profit_week:serviceCompanyProfitWeek,technician_commissions_week:techAccrued,seller_commissions_week:sellerAccrued,settlements_week:weekSettlements.length,settlements:weekSettlements.slice(0,100)},
    payment_methods:paymentMethods,purchase_payment_methods:purchasePaymentMethods,
    mixed_payments:{connected:Array.isArray(orderPayments),lines_week:weekOrderPayments.slice(0,500),count_week:weekOrderPayments.length},
    staff_cash:{
      connected:Array.isArray(staffCashSessions)&&Array.isArray(staffCashMovements),
      open_sessions:staffOpenSessions.length,closed_week:staffClosedWeek.length,
      sessions:staffCashSessions.slice(0,100),movements_week:weekStaffMovements.slice(0,250),
      other_income_week:staffOtherIncome,operating_expenses_week:staffOperatingExpenses,
      unconverted_ves:unconvertedStaffVes.length
    },
    petty_cash:{
      connected:Array.isArray(pettyAccounts)&&Array.isArray(pettyMovements),account:pettyAccount,
      balance_usd:pettyAvailableUsd,balance_ves:pettyAvailableVes,
      spent_week:pettyExpense,refunds_week:pettyRefund,net_expense_week:pettyOperatingNet,
      funded_week:sum(weekPetty.filter(m=>m.movement_type==='fund'),m=>m.usd_equivalent),
      movements:activePetty.slice(0,250),audits:pettyAudits.slice(0,50),
      banking:{
        connected:Array.isArray(pettyBankAccounts)&&pettyBankAccounts.length>0,
        accounts:pettyBankRows,
        movements:activePettyBankMovements.slice(0,500),
        assigned_usd:pettyBankAssignedUsd,assigned_ves:pettyBankAssignedVes,
        unassigned_usd:pettyBankUnassignedUsd,unassigned_ves:pettyBankUnassignedVes,
        operational_receipts_usd:operationalBankUsd,operational_receipts_ves:operationalBankVes
      }
    },
    reconciliation:{
      current:currentRecon,previous:previousRecon,lines:reconciliationLines,
      totals:{expected:reconExpectedTotal,actual:reconActualTotal,difference:reconDifferenceTotal,completed:reconActualKnown.length===reconciliationLines.length&&reconciliationLines.length>0},
      history:reconciliations.slice(0,20)
    },
    charts:{daily_cash_flow:dayRows},
    support_part_details:enrichedSupport.map(o=>({order_code:o.code,order_id:o.id,items:supportPartDetailByOrder.get(String(o.id))||supportPartDetailByOrder.get(String(o.code))||[]})).filter(o=>o.items.length>0),
    entries:weekEntries.slice(0,200),support_orders:enrichedSupport,audits:audits.slice(0,20),
    source_health:sourceHealth,
    audit_readonly:{
      payment_method_trace:{
        records:reconciliationTrace.slice(0,500),
        total_found:reconciliationTrace.length,
        truncated:reconciliationTrace.length>500,
        method_totals:['Pago Móvil','Sin definir'].map(method=>{const a=reconciliationTrace.filter(x=>x.method===method);return{method,inflow:sum(a.filter(x=>x.direction==='in'),x=>x.amount_usd),outflow:sum(a.filter(x=>x.direction==='out'),x=>x.amount_usd),records:a.length,missing_method:a.filter(x=>!x.raw_method).length}}),
        note:'Solo lectura. Refleja filas consultadas para la conciliación; no demuestra si sus cobros se duplicaron en otros canales.'
      },
      settlement_vs_support:settlementDiscrepancies.slice(0,250),settlement_discrepancy_count:settlementDiscrepancies.length,
      partial_store_orders:partialStoreOrders.slice(0,250),partial_store_count:partialStoreOrders.length,
      settlement_without_support:settlementWithoutSupport.slice(0,100),
      warning:'Información diagnóstica; no se han modificado cifras ni conciliado movimientos automáticamente.'
    },
    quality:{
      finance_tables_ready:Array.isArray(settings)&&settings.length>0,
      support_payment_events:weekSupportEvents.length>0||supportEvents.length>0,
      inventory_connected:invProductsRaw.length>0||invBridge.length>0,
      inventory_purchases_table:Array.isArray(invPurchasesRaw),inventory_cost_coverage_pct:costCoverage,
      support_parts_connected:supportParts.length>0||supportPartMoves.length>0,
      reconciliation_table:Array.isArray(reconciliations),
      mixed_payments_table:sourceHealth.store_payments,staff_cash_table:sourceHealth.staff_cash_sessions&&sourceHealth.staff_cash_movements,
      petty_cash_table:Array.isArray(pettyAccounts),staff_cash_unconverted_ves:unconvertedStaffVes.length,errors
    }
  };
}
async function insertEntry(mainUrl,mainKey,auth,body){
  const allowed=['expense','purchase','refund','fee','warranty_cost','other_income','receivable','receivable_collection','partner_advance','partner_repayment','technician_commission','technician_payment','seller_commission','seller_payment','cash_adjustment'];
  const type=clean(body.entry_type);
  if(!allowed.includes(type))throw Object.assign(new Error('Tipo de movimiento no permitido'),{status:400});
  let amount=money(body.amount_usd);if(amount<0)amount=Math.abs(amount);if(!(amount>0))throw Object.assign(new Error('Indica un monto mayor que cero'),{status:400});
  const row={
    occurred_at:body.occurred_at||new Date().toISOString(),entry_type:type,category:clean(body.category)||null,
    description:clean(body.description)||type,amount_usd:amount,
    original_amount:body.original_amount===undefined||body.original_amount===null?null:money(body.original_amount),
    currency:(clean(body.currency)||'USD').toUpperCase().slice(0,10),exchange_rate:body.exchange_rate?num(body.exchange_rate):null,
    payment_method:clean(body.payment_method)||null,reference:clean(body.reference)||null,counterparty:clean(body.counterparty)||null,
    partner_key:['freddy','nelson'].includes(clean(body.partner_key))?clean(body.partner_key):null,
    funded_by:['company','freddy','nelson'].includes(clean(body.funded_by))?clean(body.funded_by):'company',
    source_system:clean(body.source_system)||'manual',source_id:clean(body.source_id)||null,source_code:clean(body.source_code)||null,
    related_entry_id:clean(body.related_entry_id)||null,status:clean(body.status)||'posted',notes:clean(body.notes)||null,
    metadata:body.metadata&&typeof body.metadata==='object'?body.metadata:{},created_by_email:auth.user.email||null,created_by_name:actorName(auth)
  };
  const data=await req(mainUrl,mainKey,'enterprise_finance_entries',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});
  return data?.[0]||row;
}

exports.handler=async event=>{
  if(event.httpMethod==='OPTIONS')return{statusCode:204,headers:H,body:''};
  const mainUrl=mainConfig().url;
  const mainKey=mainConfig().service;
  const supportUrl=clean(process.env.SUPPORT_SUPABASE_URL).replace(/\/$/,'');
  const supportKey=clean(process.env.SUPPORT_SUPABASE_SECRET_KEY||process.env.SUPPORT_SUPABASE_SERVICE_ROLE_KEY);
  if(!mainUrl||!mainKey)return out(501,{ok:false,error:'Falta configurar el Supabase principal en Enterprise'});
  const auth=await authManager(event,mainUrl,mainKey);if(!auth.ok)return out(403,{ok:false,error:auth.error});
  const quarter=event.httpMethod==='GET'?event.queryStringParameters?.quarter:null;
  if(quarter&&!quarterRange(quarter))return out(400,{ok:false,error:'Trimestre inválido'});
  const range=quarter?quarterRange(quarter):weekRange(event.queryStringParameters?.week||event.queryStringParameters?.date);

  try{
    if(event.httpMethod==='GET')return out(200,await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range}));
    if(event.httpMethod!=='POST')return out(405,{ok:false,error:'Método no permitido'});
    let body={};try{body=JSON.parse(event.body||'{}')}catch{return out(400,{ok:false,error:'JSON inválido'})}
    const action=clean(body.action);

    const getPettyBankAccount=async id=>{
      if(!clean(id))return null;
      const rows=await optionalReq(mainUrl,mainKey,`enterprise_petty_cash_bank_accounts?select=*&id=eq.${encodeURIComponent(clean(id))}&active=eq.true&limit=1`);
      return rows?.[0]||null;
    };
    const insertPettyBankMovement=async payload=>{
      return req(mainUrl,mainKey,'enterprise_petty_cash_bank_movements',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(payload)});
    };

    if(action==='petty_bank_transfer'){
      const fromId=clean(body.from_account_id),toId=clean(body.to_account_id),amount=money(body.amount),currency=clean(body.currency).toUpperCase();
      if(!(amount>0))return out(400,{ok:false,error:'Indica un monto mayor que cero'});
      if(!fromId&&!toId)return out(400,{ok:false,error:'Selecciona una cuenta de origen o destino'});
      if(fromId&&toId&&fromId===toId)return out(400,{ok:false,error:'La cuenta de origen y destino deben ser distintas'});
      const from=fromId?await getPettyBankAccount(fromId):null,to=toId?await getPettyBankAccount(toId):null;
      if(fromId&&!from)return out(404,{ok:false,error:'La cuenta de origen no está disponible'});
      if(toId&&!to)return out(404,{ok:false,error:'La cuenta de destino no está disponible'});
      const curr=clean(from?.currency||to?.currency||currency).toUpperCase();
      if(from&&to&&clean(from.currency).toUpperCase()!==clean(to.currency).toUpperCase())return out(400,{ok:false,error:'Solo puedes transferir entre cuentas de la misma moneda'});
      if(currency&&curr!==currency)return out(400,{ok:false,error:'La moneda no coincide con la cuenta seleccionada'});
      const snap=await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range});
      const bank=snap?.petty_cash?.banking||{};
      if(from){const row=(bank.accounts||[]).find(a=>String(a.id)===String(from.id));if(num(row?.balance)+0.0001<amount)return out(400,{ok:false,error:'Saldo insuficiente en la cuenta de origen'});}
      else{const free=curr==='VES'?num(bank.unassigned_ves):num(bank.unassigned_usd);if(free+0.0001<amount)return out(400,{ok:false,error:'El saldo sin asignar no alcanza para esta distribución'});}
      const group=`pc-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
      const common={currency:curr,amount,movement_type:'transfer',transfer_group:group,description:clean(body.description)||'Transferencia entre cuentas',reference:clean(body.reference)||null,status:'posted',created_by_email:auth.user.email||'',created_by_name:actorName(auth),occurred_at:new Date().toISOString()};
      const rows=[];
      if(from)rows.push({...common,account_id:from.id,direction:'out',counterparty_account_id:to?.id||null});
      if(to)rows.push({...common,account_id:to.id,direction:'in',counterparty_account_id:from?.id||null});
      const data=await insertPettyBankMovement(rows.length===1?rows[0]:rows);
      return out(200,{ok:true,movements:data,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='petty_bank_account_update'){
      const id=clean(body.account_id);if(!id)return out(400,{ok:false,error:'Cuenta requerida'});
      const patch={alias:clean(body.alias)||null,account_last4:clean(body.account_last4).replace(/\D/g,'').slice(-4)||null,updated_at:new Date().toISOString()};
      const data=await req(mainUrl,mainKey,`enterprise_petty_cash_bank_accounts?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
      return out(200,{ok:true,account:data?.[0]||patch,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }

    if(action==='petty_cash_movement'){
      const payload={
        account_id:clean(body.account_id)||null,
        movement_type:clean(body.movement_type),
        direction:clean(body.direction),
        currency:clean(body.currency).toUpperCase(),
        amount:money(body.amount),
        usd_equivalent:money(body.usd_equivalent),
        bcv_rate:body.bcv_rate?num(body.bcv_rate):null,
        bcv_effective_date:clean(body.bcv_effective_date)||null,
        bcv_source:clean(body.bcv_source)||null,
        bcv_checked_at:clean(body.bcv_checked_at)||null,
        category:clean(body.category)||null,
        vendor:clean(body.vendor)||null,
        description:clean(body.description),
        source_payment_method:clean(body.source_payment_method)||null,
        reference:clean(body.reference)||null,
        receipt_url:clean(body.receipt_url)||null,
        funded_by:['company','freddy','nelson'].includes(clean(body.funded_by))?clean(body.funded_by):'company',
        occurred_at:clean(body.occurred_at)||null
      };
      if(!(payload.amount>0))return out(400,{ok:false,error:'Indica un monto de Caja Chica mayor que cero'});
      if(payload.currency==='USD'){payload.usd_equivalent=payload.amount;payload.bcv_rate=null;payload.bcv_effective_date=null;payload.bcv_source=null;payload.bcv_checked_at=null}
      if(payload.currency==='VES'&&(!(payload.bcv_rate>0)||!(payload.usd_equivalent>0)||!payload.bcv_effective_date))return out(400,{ok:false,error:'Caja Chica en bolívares requiere tasa BCV vigente e histórica'});
      const bankAccount=clean(body.bank_account_id)?await getPettyBankAccount(body.bank_account_id):null;
      if(clean(body.bank_account_id)&&!bankAccount)return out(404,{ok:false,error:'La cuenta seleccionada no está disponible'});
      if(bankAccount&&clean(bankAccount.currency).toUpperCase()!==payload.currency)return out(400,{ok:false,error:'La moneda del movimiento no coincide con la cuenta seleccionada'});
      if(bankAccount&&payload.direction==='out'){
        const snap=await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range});
        const row=(snap?.petty_cash?.banking?.accounts||[]).find(a=>String(a.id)===String(bankAccount.id));
        if(num(row?.balance)+0.0001<payload.amount)return out(400,{ok:false,error:`Saldo insuficiente en ${bankAccount.display_name||bankAccount.institution_name||'la cuenta seleccionada'}`});
      }
      const data=await req(mainUrl,mainKey,'rpc/ts_enterprise_petty_cash_action',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_actor:auth.user.id,p_actor_email:auth.user.email||'',p_action:'movement',p_data:payload})});
      let bank_warning=null;
      if(bankAccount){
        try{await insertPettyBankMovement({account_id:bankAccount.id,direction:payload.direction,currency:payload.currency,amount:payload.amount,movement_type:`petty_${payload.movement_type}`,related_petty_movement_id:clean(data?.id||data?.movement?.id||data?.[0]?.id||data?.[0]?.movement?.id)||null,description:payload.description||payload.movement_type,reference:payload.reference||null,status:'posted',created_by_email:auth.user.email||'',created_by_name:actorName(auth),occurred_at:payload.occurred_at||new Date().toISOString()})}catch(e){bank_warning='El movimiento se guardó en Caja Chica, pero quedó pendiente de asignar a la cuenta: '+e.message}
      }
      return out(200,{ok:true,movement:data,warning:bank_warning,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='petty_cash_void'){
      const id=clean(body.id),reason=clean(body.reason);
      if(!id||reason.length<5)return out(400,{ok:false,error:'Indica el movimiento y el motivo de anulación'});
      const data=await req(mainUrl,mainKey,'rpc/ts_enterprise_petty_cash_action',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_actor:auth.user.id,p_actor_email:auth.user.email||'',p_action:'void',p_data:{id,reason}})});
      try{await req(mainUrl,mainKey,`enterprise_petty_cash_bank_movements?related_petty_movement_id=eq.${encodeURIComponent(id)}&status=neq.void`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'void',void_reason:reason,updated_at:new Date().toISOString()})})}catch{}
      return out(200,{ok:true,movement:data,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='petty_cash_account'){
      const data=await req(mainUrl,mainKey,'rpc/ts_enterprise_petty_cash_action',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_actor:auth.user.id,p_actor_email:auth.user.email||'',p_action:'account',p_data:{account_id:clean(body.account_id)||null,custodian_name:clean(body.custodian_name),custodian_email:clean(body.custodian_email),target_usd:money(body.target_usd),target_ves:money(body.target_ves)}})});
      return out(200,{ok:true,account:data,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }

    if(action==='save_commission_settings'){
      const pct=v=>v===null||v===undefined||v===''?null:Math.max(0,Math.min(100,num(v)));
      const patch={seller_default_pct:pct(body.seller_default_pct),updated_at:new Date().toISOString()};
      const data=await req(mainUrl,mainKey,'enterprise_finance_settings?id=eq.default',{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
      return out(200,{ok:true,settings:data?.[0]||patch,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='create_entry'){
      const entry=await insertEntry(mainUrl,mainKey,auth,body);
      return out(200,{ok:true,entry,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='create_technician_commission'){
      const sourceCode=clean(body.source_code);
      if(sourceCode){const auto=await optionalReq(mainUrl,mainKey,`enterprise_finance_entries?select=id&source_system=eq.support_auto&source_code=eq.${encodeURIComponent(sourceCode)}&entry_type=eq.technician_commission&status=neq.void&limit=1`);if(auto?.[0])return out(409,{ok:false,error:'Esta reparación ya generó su comisión automáticamente al cobrar. Usa la liquidación automática para evitar duplicados.'})}
      const gross=money(body.gross_service_amount),parts=money(body.parts_cost),direct=money(body.direct_cost),rate=10;
      const base=gross,commission=money(base*rate/100);
      if(!(gross>0))return out(400,{ok:false,error:'Indica el valor cobrado del servicio'});
      if(!(commission>0))return out(400,{ok:false,error:'El total cobrado no genera comisión'});
      const entry=await insertEntry(mainUrl,mainKey,auth,{
        entry_type:'technician_commission',amount_usd:commission,description:clean(body.description)||`Comisión técnica ${clean(body.source_code)||''}`,
        category:'Servicio Técnico',counterparty:clean(body.technician_name||body.technician_email)||'Técnico',source_system:'support',source_id:clean(body.service_order_id),source_code:clean(body.source_code),funded_by:'company',status:'pending',
        metadata:{technician_email:clean(body.technician_email),technician_name:clean(body.technician_name),service_type:clean(body.service_type),gross_service_amount:gross,parts_cost:parts,direct_cost:direct,commission_base:base,rate_pct:rate,commission_model:'gross_total_10pct'}
      });
      return out(200,{ok:true,entry,calculation:{gross,parts,direct,base,rate,commission},summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='settle_technician_commission'){
      const id=clean(body.commission_id);if(!id)return out(400,{ok:false,error:'Comisión requerida'});
      const rows=await req(mainUrl,mainKey,`enterprise_finance_entries?select=*&id=eq.${encodeURIComponent(id)}&entry_type=eq.technician_commission&limit=1`);const c=rows?.[0];if(!c)return out(404,{ok:false,error:'Comisión no encontrada'});
      const paidRows=await req(mainUrl,mainKey,`enterprise_finance_entries?select=amount_usd&related_entry_id=eq.${encodeURIComponent(id)}&entry_type=eq.technician_payment&status=neq.void`);const already=sum(paidRows,e=>e.amount_usd);const due=Math.max(0,money(num(c.amount_usd)-already));const amount=Math.min(due,money(body.amount_usd||due));if(!(amount>0))return out(400,{ok:false,error:'La comisión ya está pagada'});
      const entry=await insertEntry(mainUrl,mainKey,auth,{entry_type:'technician_payment',amount_usd:amount,description:`Pago comisión · ${c.source_code||c.counterparty||'Servicio Técnico'}`,counterparty:c.counterparty,related_entry_id:id,payment_method:body.payment_method,reference:body.reference,funded_by:'company',status:'paid',metadata:{technician_email:c.metadata?.technician_email||null}});
      return out(200,{ok:true,entry,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='settle_seller_commission'){
      const id=clean(body.commission_id);if(!id)return out(400,{ok:false,error:'Comisión de vendedor requerida'});
      const rows=await req(mainUrl,mainKey,`enterprise_finance_entries?select=*&id=eq.${encodeURIComponent(id)}&entry_type=eq.seller_commission&limit=1`);const c=rows?.[0];if(!c)return out(404,{ok:false,error:'Comisión de vendedor no encontrada'});
      const paidRows=await req(mainUrl,mainKey,`enterprise_finance_entries?select=amount_usd&related_entry_id=eq.${encodeURIComponent(id)}&entry_type=eq.seller_payment&status=neq.void`);const already=sum(paidRows,e=>e.amount_usd);const due=Math.max(0,money(num(c.amount_usd)-already));const amount=Math.min(due,money(body.amount_usd||due));if(!(amount>0))return out(400,{ok:false,error:'La comisión del vendedor ya está pagada'});
      const entry=await insertEntry(mainUrl,mainKey,auth,{entry_type:'seller_payment',amount_usd:amount,description:`Pago comisión vendedor ${c.source_code||''}`,category:'Ventas',counterparty:c.counterparty||c.metadata?.seller_name||c.metadata?.seller_email||'Vendedor',related_entry_id:id,payment_method:clean(body.payment_method),reference:clean(body.reference),funded_by:'company',status:'posted',metadata:{seller_email:c.metadata?.seller_email||null}});
      return out(200,{ok:true,entry,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='collect_receivable'){
      const id=clean(body.receivable_id);if(!id)return out(400,{ok:false,error:'Cuenta por cobrar requerida'});
      const rows=await req(mainUrl,mainKey,`enterprise_finance_entries?select=*&id=eq.${encodeURIComponent(id)}&entry_type=eq.receivable&limit=1`);const r=rows?.[0];if(!r)return out(404,{ok:false,error:'Cuenta por cobrar no encontrada'});
      const cols=await req(mainUrl,mainKey,`enterprise_finance_entries?select=amount_usd&related_entry_id=eq.${encodeURIComponent(id)}&entry_type=eq.receivable_collection&status=neq.void`);const already=sum(cols,e=>e.amount_usd),due=Math.max(0,money(num(r.amount_usd)-already));const amount=Math.min(due,money(body.amount_usd||due));if(!(amount>0))return out(400,{ok:false,error:'La cuenta por cobrar ya está saldada'});
      const entry=await insertEntry(mainUrl,mainKey,auth,{entry_type:'receivable_collection',amount_usd:amount,description:`Cobro · ${r.description}`,counterparty:r.counterparty,related_entry_id:id,payment_method:body.payment_method,reference:body.reference,source_system:r.source_system||'manual',source_id:r.source_id,status:'paid'});
      return out(200,{ok:true,entry,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='void_entry'||action==='void_unpaid_sale'||action==='void_sale_document'){
      if(action==='void_sale_document'&&body.preserve_cash!==true&&body.preserve_cash!=='true')return out(400,{ok:false,error:'Confirma que se conservarán los pagos y la caja.'});
      const id=clean(body.id),reason=clean(body.reason||body.notes);if(!id||reason.length<5)return out(400,{ok:false,error:'Selecciona el registro e indica el motivo (mínimo 5 caracteres).'});
      const path=action==='void_entry'?'rpc/ts_enterprise_void_entry':action==='void_sale_document'?'rpc/ts_enterprise_void_sale_document':'rpc/ts_enterprise_void_order';
      const args={p_actor:auth.user.id,p_email:auth.user.email||'',p_reason:reason,[action==='void_entry'?'p_entry_id':'p_order_id']:id};
      let data;try{data=await req(mainUrl,mainKey,path,{method:'POST',body:JSON.stringify(args)})}catch(e){if(e.status===404||e.code==='PGRST202')return out(409,{ok:false,migration_required:true,error:'Falta activar la migración de anulaciones Enterprise en la base principal (V15.42 / V15.43).'});throw e}
      return out(200,{ok:true,operation:data,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='save_reconciliation'){
      const summary=await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range});
      const lines=Array.isArray(body.lines)?body.lines:[];
      const expectedByMethod={};const actualByMethod={};const diffByMethod={};
      for(const base of summary.reconciliation?.lines||[]){
        const method=normalizeMethod(base.method);const input=lines.find(x=>normalizeMethod(x.method)===method)||{};
        const opening=hasNum(input.opening_balance)?money(input.opening_balance):money(base.opening_balance);
        const actualClosing=hasNum(input.actual_closing)?money(input.actual_closing):null;
        const expectedClosing=money(opening+num(base.inflow)-num(base.outflow));
        expectedByMethod[method]={method,inflow:money(base.inflow),outflow:money(base.outflow),opening_balance:opening,expected_closing:expectedClosing,in_count:num(base.in_count),out_count:num(base.out_count),sources:base.sources||{}};
        actualByMethod[method]={opening_balance:opening,actual_closing:actualClosing,notes:clean(input.notes)};
        diffByMethod[method]={difference:actualClosing===null?null:money(actualClosing-expectedClosing)};
      }
      const expectedTotal=money(Object.values(expectedByMethod).reduce((n,x)=>n+num(x.expected_closing),0));
      const actualVals=Object.values(actualByMethod);const complete=actualVals.length>0&&actualVals.every(x=>x.actual_closing!==null);
      const actualTotal=money(actualVals.reduce((n,x)=>n+num(x.actual_closing),0));
      const differenceTotal=complete?money(actualTotal-expectedTotal):0;
      const status=body.close===true?'closed':'review';
      const row={period_type:'weekly',period_start:range.start,period_end:range.end,status,expected:expectedByMethod,actual:actualByMethod,differences:diffByMethod,total_expected:expectedTotal,total_actual:actualTotal,total_difference:differenceTotal,notes:clean(body.notes)||null,created_by_email:auth.user.email||null,created_by_name:actorName(auth),closed_at:status==='closed'?new Date().toISOString():null};
      const existing=await optionalReq(mainUrl,mainKey,`enterprise_reconciliations?select=*&period_type=eq.weekly&period_start=eq.${range.start}&period_end=eq.${range.end}&limit=1`);
      let reconciliation;
      if(existing?.[0]){
        if(existing[0].status==='closed'&&body.reopen!==true)return out(409,{ok:false,error:'La conciliación semanal ya está cerrada. Para modificarla debe reabrirse de forma explícita.'});
        const d=await req(mainUrl,mainKey,`enterprise_reconciliations?id=eq.${encodeURIComponent(existing[0].id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});reconciliation=d?.[0];
      }else{const d=await req(mainUrl,mainKey,'enterprise_reconciliations',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});reconciliation=d?.[0]}
      return out(200,{ok:true,reconciliation,summary:await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range})});
    }
    if(action==='close_week'){
      const summary=await buildSummary({mainUrl,mainKey,supportUrl,supportKey,range});
      const existing=await optionalReq(mainUrl,mainKey,`enterprise_weekly_audits?select=*&week_start=eq.${range.start}&week_end=eq.${range.end}&limit=1`);
      if(existing?.[0]?.status==='closed')return out(409,{ok:false,error:'Esta semana ya fue cerrada. No se sobreescribe una auditoría cerrada.',audit:existing[0]});
      const row={week_start:range.start,week_end:range.end,status:'closed',gross_collected:summary.collections.gross,total_outflows:summary.outflows.total,distributable_profit:summary.result.distributable,company_share:summary.result.company,freddy_share:summary.result.freddy,nelson_share:summary.result.nelson,snapshot:summary,notes:clean(body.notes)||null,created_by_email:auth.user.email||null,closed_at:new Date().toISOString()};
      let audit;
      if(existing?.[0]){
        const d=await req(mainUrl,mainKey,`enterprise_weekly_audits?id=eq.${encodeURIComponent(existing[0].id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});audit=d?.[0];
      }else{
        const d=await req(mainUrl,mainKey,'enterprise_weekly_audits',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});audit=d?.[0];
      }
      return out(200,{ok:true,audit,summary});
    }
    return out(400,{ok:false,error:'Acción no reconocida'});
  }catch(error){
    console.error('Enterprise finance',error);
    const status=error.status&&error.status>=400&&error.status<600?error.status:500;
    return out(status,{ok:false,error:error.message||'Error interno'});
  }
};

// Reuse the same Enterprise authorization for payment scheduling.
exports.authorizeManager=authManager;

exports.receivableModel={storeReceivable,servicePendingAmount};

exports.quarterRange=quarterRange;
