const H={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization, x-admin-secret','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const DEFAULT_CATEGORIES=[
  {name:'iPhone',description:'iPhone y sus variantes.',sort_order:10,active:true},
  {name:'iPad',description:'iPad y accesorios específicos.',sort_order:20,active:true},
  {name:'Mac',description:'Equipos Mac de escritorio y portátiles.',sort_order:30,active:true},
  {name:'MacBook',description:'MacBook Air, MacBook Pro y portátiles Apple.',sort_order:40,active:true},
  {name:'iMac',description:'Equipos iMac y configuraciones disponibles.',sort_order:50,active:true},
  {name:'Accesorios Apple',description:'Cables, cargadores, cases, vidrios y otros.',sort_order:60,active:true},
  {name:'Audio',description:'AirPods, audífonos y productos de audio.',sort_order:70,active:true},
  {name:'Otro',description:'Productos que no pertenecen a las categorías anteriores.',sort_order:999,active:true}
];
exports.handler=async(event)=>{
  if(event.httpMethod==='OPTIONS')return {statusCode:200,headers:H,body:''};
  if(event.httpMethod==='GET'&&event.queryStringParameters?.action==='official_specs'){
    try{return r(200,await osOfficialSpecs(event.queryStringParameters));}
    catch(error){return r(422,{ok:false,error:error.name==='AbortError'?'La fuente oficial tardó demasiado. Vuelve a intentarlo.':error.message||'No se pudo consultar la fuente oficial.'});}
  }
  const catalogClientId = process.env.CATALOG_ACCESS_CLIENT_ID;
  const catalogClientSecret = process.env.CATALOG_ACCESS_CLIENT_SECRET;
  const query = event.queryStringParameters || {};
  if (event.httpMethod === 'GET' && query.view === 'catalog' && !query.sku &&
      (catalogClientId || catalogClientSecret)) {
    return readPilotCatalog(catalogClientId, catalogClientSecret);
  }
  const url=String(process.env.SUPABASE_URL||'').replace(/\/$/,'');
  const service=String(process.env.SUPABASE_SERVICE_ROLE_KEY||'');
  if(!url||!service)return r(501,{ok:false,error:'Faltan variables de Supabase'});
  const sh={apikey:service,Authorization:`Bearer ${service}`,'Content-Type':'application/json'};
  if(event.httpMethod==='GET'){
    const q=event.queryStringParameters||{};
    const sku=q.sku?`&sku=eq.${encodeURIComponent(q.sku)}`:'';
    const compact=q.view==='variants'||q.view==='fresh';
    const shared=!sku&&(q.view==='catalog'||q.view==='variants');
    let complete=true;
    const baseSelect='id,sku,product_name,model,color,capacity,condition,chip,ram,stock_on_hand,stock_reserved,stock_sold,stock_min,price_usd,active';
    let rr=await fetch(`${url}/rest/v1/inventory_variants?select=${baseSelect},cosmetic_grade,battery_health_pct,cosmetic_note&active=eq.true${sku}&order=product_name.asc&limit=1000`,{headers:sh});
    let rows=await rr.json().catch(()=>[]);
    let cosmeticGradeReady=true,batteryHealthReady=true;
    if(!rr.ok&&/cosmetic_grade|battery_health_pct|cosmetic_note|schema cache|column/i.test(String(rows?.message||rows?.details||rows?.hint||''))){
      const detail=String(rows?.message||rows?.details||rows?.hint||'');
      if(/cosmetic_grade/i.test(detail))cosmeticGradeReady=false;
      if(/battery_health_pct|cosmetic_note/i.test(detail))batteryHealthReady=false;
      rr=await fetch(`${url}/rest/v1/inventory_variants?select=${baseSelect},cosmetic_grade&active=eq.true${sku}&order=product_name.asc&limit=1000`,{headers:sh});
      rows=await rr.json().catch(()=>[]);
      if(!rr.ok&&/cosmetic_grade|schema cache|column/i.test(String(rows?.message||rows?.details||rows?.hint||''))){
        cosmeticGradeReady=false;
        rr=await fetch(`${url}/rest/v1/inventory_variants?select=${baseSelect}&active=eq.true${sku}&order=product_name.asc&limit=1000`,{headers:sh});
        rows=await rr.json().catch(()=>[]);
      }
    }
    if(!rr.ok){const detail=String(rows?.message||rows?.details||rows?.hint||'').slice(0,240);return r(rr.status,{ok:false,error:'No se pudo consultar inventario'+(detail?': '+detail:'')});}
    let catalog=[],catalogImages=[],catalogCategories=DEFAULT_CATEGORIES.map((x,i)=>({id:`default-${i}`,...x,is_default:true})),inventoryProducts=[];
    try{
      // V15.30: productos seguros del Inventory Central para el catálogo público.
      // Solo exponemos campos comerciales; nunca costos internos, proveedores ni auditoría.
      const fields=compact?'sku,name,active,original_price,sale_price,discount_percent':"sku,name,product_group,category,subcategory,compatibility,model,capacity,color,condition,brand,case_style,case_family,variant_model,variant_color,original_price,sale_price,discount_percent,published,active,image_url,official_specifications,catalog_description,description,sort_order,tracking_mode,image_urls,video_url,catalog_card_image_url,media_replace_catalog,catalog_colors_managed,catalog_media_primary";
      const select=['id',...fields.split(',').map(field=>field+':data->'+field)].join(',');
      const ipr=await fetch(`${url}/rest/v1/thinkstore_inventory_products?select=${select}&workspace_key=eq.main&or=(data->>active.is.null,data->>active.neq.false)&limit=5000`,{headers:sh});
      complete=ipr.ok;
      if(ipr.ok){
        const raw=await ipr.json().catch(()=>[]);
        inventoryProducts=(Array.isArray(raw)?raw:[]).map(row=>{
          const d=row;
          return {
            id:String(row.id||''),sku:String(d.sku||''),name:String(d.name||''),product_group:String(d.product_group||''),
            category:String(d.category||''),subcategory:String(d.subcategory||''),compatibility:String(d.compatibility||''),model:String(d.model||''),
            capacity:String(d.capacity||''),color:String(d.color||''),condition:String(d.condition||'Nuevo'),brand:String(d.brand||'Apple'),
            case_style:String(d.case_style||''),case_family:String(d.case_family||''),variant_model:String(d.variant_model||''),variant_color:String(d.variant_color||''),
            original_price:Number(d.original_price??d.sale_price??0),discount_percent:Math.max(0,Math.min(100,Number(d.discount_percent)||0)),sale_price:Number(d.sale_price||0),published:d.published!==false,active:d.active!==false,image_url:String(d.image_url||''),
            official_specifications:osPublicSpecs(d.official_specifications),description:String(d.catalog_description||d.description||''),sort_order:Number(d.sort_order||1000),tracking_mode:String(d.tracking_mode||''),
            image_urls:Array.isArray(d.image_urls)?d.image_urls.filter(x=>typeof x==='string'&&/^https:\/\//i.test(x)).slice(0,8):[],video_url:/^https:\/\//i.test(String(d.video_url||''))?String(d.video_url):'',media_fit:'contain',catalog_card_image_url:/^https:\/\//i.test(String(d.catalog_card_image_url||''))?String(d.catalog_card_image_url):'',media_replace_catalog:d.media_replace_catalog===true,catalog_colors_managed:d.catalog_colors_managed===true,catalog_media_primary:d.catalog_media_primary===true
          };
        }).filter(p=>p.id&&p.name&&p.active!==false);
      }
      if(!compact){
      const cr=await fetch(`${url}/rest/v1/catalog_products?select=id,product_key,product_name,category,description,image_url,published,sort_order,created_at,updated_at&order=sort_order.asc,product_name.asc&limit=1000`,{headers:sh});
      if(cr.ok)catalog=await cr.json().catch(()=>[]);
      let imageColorReady=true;
      let ir=await fetch(`${url}/rest/v1/catalog_product_images?select=id,product_key,image_url,storage_path,color_name,sort_order,is_primary,created_at&order=product_key.asc,sort_order.asc&limit=1000`,{headers:sh});
      let imageRows=await ir.json().catch(()=>[]);
      if(!ir.ok&&/color_name|schema cache|column/i.test(String(imageRows?.message||imageRows?.details||imageRows?.hint||''))){
        imageColorReady=false;
        ir=await fetch(`${url}/rest/v1/catalog_product_images?select=id,product_key,image_url,storage_path,sort_order,is_primary,created_at&order=product_key.asc,sort_order.asc&limit=1000`,{headers:sh});
        imageRows=await ir.json().catch(()=>[]);
      }
      if(ir.ok)catalogImages=(Array.isArray(imageRows)?imageRows:[]).map(x=>({...x,color_name:x.color_name||null}));
      var catalogImageColorReady=imageColorReady;
      const catr=await fetch(`${url}/rest/v1/catalog_categories?select=id,name,description,sort_order,active,created_at,updated_at&order=sort_order.asc,name.asc&limit=1000`,{headers:sh});
      complete=complete&&cr.ok&&ir.ok&&catr.ok;
      if(catr.ok){
        const loaded=await catr.json().catch(()=>[]);
        if(Array.isArray(loaded)&&loaded.length)catalogCategories=loaded;
      }
      }
    }catch(_e){complete=false;}
    const specList=[];
    if(q.view==='catalog'){
      const indices=new Map();
      for(const product of inventoryProducts){
        const spec=product.official_specifications;if(!spec)continue;
        const key=JSON.stringify(spec);
        if(!indices.has(key)){indices.set(key,specList.length);specList.push(spec);}
        product.spec_index=indices.get(key);delete product.official_specifications;
      }
    }
    const response=r(200,{ok:true,cosmetic_grade_ready:cosmeticGradeReady,battery_health_ready:batteryHealthReady,catalog_image_color_ready:catalogImageColorReady!==false,variants:rows.map(v=>({...v,...(()=>{const p=inventoryProducts.find(p=>p.sku===v.sku);return p?{original_price:p.original_price,discount_percent:p.discount_percent}:{};})(),cosmetic_grade:v.cosmetic_grade||'',battery_health_pct:v.battery_health_pct??null,cosmetic_note:v.cosmetic_note||'',available:Math.max(0,Number(v.stock_on_hand||0)-Number(v.stock_reserved||0)),low_stock:Math.max(0,Number(v.stock_on_hand||0)-Number(v.stock_reserved||0))<=Number(v.stock_min||0)})),...(compact?{}:{inventory_products:inventoryProducts,catalog_products:catalog,catalog_images:catalogImages,catalog_categories:catalogCategories}),...(q.view==='catalog'?{specifications:specList}:{})});
    response.headers={...H,'Cache-Control':'no-store','Netlify-CDN-Cache-Control':shared&&complete?'public, s-maxage=60':'no-store','Netlify-Vary':'query'};
    return response;
  }
  if(event.httpMethod!=='POST')return r(405,{ok:false,error:'Método no permitido'});
  const auth=await authorizeAdmin(event,url,service);
  if(!auth.ok)return r(401,{ok:false,error:'Acceso administrador no autorizado'});
  let body={}; try{body=JSON.parse(event.body||'{}')}catch{return r(400,{ok:false,error:'JSON inválido'})}

  if(body.action==='adjust'){
    const id=body.variant_id,qty=Number(body.quantity||0);
    if(!id||!Number.isFinite(qty)||qty===0)return r(400,{ok:false,error:'Ajuste inválido'});
    const fr=await fetch(`${url}/rest/v1/inventory_variants?select=*&id=eq.${encodeURIComponent(id)}&limit=1`,{headers:sh});
    const rows=await fr.json().catch(()=>[]),v=rows[0];
    if(!v)return r(404,{ok:false,error:'Variante no encontrada'});
    const next=Math.max(0,Number(v.stock_on_hand||0)+qty);
    if(next<Number(v.stock_reserved||0))return r(409,{ok:false,error:'El ajuste dejaría el stock por debajo de lo reservado'});
    const ur=await fetch(`${url}/rest/v1/inventory_variants?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify({stock_on_hand:next})});
    const updated=await ur.json().catch(()=>[]);
    if(!ur.ok)return r(ur.status,{ok:false,error:'No se pudo ajustar inventario',details:updated});
    await fetch(`${url}/rest/v1/inventory_movements`,{method:'POST',headers:sh,body:JSON.stringify({variant_id:id,movement_type:'adjustment',quantity:qty,note:String(body.note||'Ajuste administrativo'),actor_user_id:auth.user_id||null,actor_email:auth.email||null,metadata:{sku:v.sku,product_name:v.product_name,before_stock:Number(v.stock_on_hand||0),after_stock:next}})});
    try{await fetch(`${url}/rest/v1/admin_audit_log`,{method:'POST',headers:sh,body:JSON.stringify({actor_email:auth.email||null,action:'inventory_adjusted',entity_type:'inventory_variant',entity_id:String(id),before_data:{stock_on_hand:Number(v.stock_on_hand||0)},after_data:{stock_on_hand:next,quantity:qty,sku:v.sku,product_name:v.product_name}})})}catch(_){}
    return r(200,{ok:true,variant:updated[0]||null});
  }

  if(body.action==='set'){
    const id=String(body.variant_id||'').trim();
    if(!id)return r(400,{ok:false,error:'Variante requerida'});
    const fr=await fetch(`${url}/rest/v1/inventory_variants?select=*&id=eq.${encodeURIComponent(id)}&limit=1`,{headers:sh});
    const rows=await fr.json().catch(()=>[]),v=rows[0];
    if(!v)return r(404,{ok:false,error:'Variante no encontrada'});
    const patch={};
    if(body.stock_on_hand!==undefined&&body.stock_on_hand!==null){const n=Number(body.stock_on_hand);if(!Number.isInteger(n)||n<0)return r(400,{ok:false,error:'Stock físico inválido'});if(n<Number(v.stock_reserved||0))return r(409,{ok:false,error:'Stock físico menor que el stock reservado'});patch.stock_on_hand=n;}
    if(body.stock_min!==undefined&&body.stock_min!==null){const n=Number(body.stock_min);if(!Number.isInteger(n)||n<0)return r(400,{ok:false,error:'Stock mínimo inválido'});patch.stock_min=n;}
    if(body.price_usd!==undefined&&body.price_usd!==null){const n=Number(body.price_usd);if(!Number.isFinite(n)||n<0)return r(400,{ok:false,error:'Precio inválido'});patch.price_usd=Math.round(n*100)/100;}
    if(body.cosmetic_grade!==undefined){
      const g=String(body.cosmetic_grade||'').trim();
      if(g&&!['Excelente','Bueno','Bien'].includes(g))return r(400,{ok:false,error:'Estado estético inválido'});
      patch.cosmetic_grade=g||null;
    }
    if(body.battery_health_pct!==undefined){
      const raw=body.battery_health_pct;
      if(raw===null||raw==='')patch.battery_health_pct=null;
      else{const n=Number(raw);if(!Number.isInteger(n)||n<0||n>100)return r(400,{ok:false,error:'La salud de batería debe estar entre 0 y 100'});patch.battery_health_pct=n;}
    }
    if(body.cosmetic_note!==undefined){
      const note=String(body.cosmetic_note||'').trim();
      patch.cosmetic_note=note?note.slice(0,240):null;
    }
    if(!Object.keys(patch).length)return r(400,{ok:false,error:'No hay cambios para guardar'});
    const ur=await fetch(`${url}/rest/v1/inventory_variants?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify(patch)});
    const updated=await ur.json().catch(()=>[]);if(!ur.ok){const msg=String(updated?.message||updated?.details||updated?.hint||JSON.stringify(updated||{}));if(/cosmetic_grade|battery_health_pct|cosmetic_note|schema cache|column/i.test(msg))return r(409,{ok:false,migration_required:true,error:'Ejecuta supabase_v13_59_editor_productos.sql para guardar el estado estético y la batería Pre-Owned.',details:updated});return r(ur.status,{ok:false,error:'No se pudo actualizar',details:updated});}
    const after=updated[0]||{...v,...patch};
    if(patch.stock_on_hand!==undefined&&Number(patch.stock_on_hand)!==Number(v.stock_on_hand||0)){
      const delta=Number(patch.stock_on_hand)-Number(v.stock_on_hand||0);
      try{await fetch(`${url}/rest/v1/inventory_movements`,{method:'POST',headers:sh,body:JSON.stringify({variant_id:id,movement_type:'manual_set',quantity:delta,note:String(body.note||'Edición manual de inventario'),actor_user_id:auth.user_id||null,actor_email:auth.email||null,metadata:{sku:v.sku,product_name:v.product_name,before_stock:Number(v.stock_on_hand||0),after_stock:Number(patch.stock_on_hand)}})})}catch(_){}
    }
    try{await fetch(`${url}/rest/v1/admin_audit_log`,{method:'POST',headers:sh,body:JSON.stringify({actor_email:auth.email||null,action:'inventory_variant_updated',entity_type:'inventory_variant',entity_id:String(id),before_data:{stock_on_hand:v.stock_on_hand,stock_min:v.stock_min,price_usd:v.price_usd,cosmetic_grade:v.cosmetic_grade||null,battery_health_pct:v.battery_health_pct??null,cosmetic_note:v.cosmetic_note||null,sku:v.sku,product_name:v.product_name},after_data:{stock_on_hand:after.stock_on_hand,stock_min:after.stock_min,price_usd:after.price_usd,cosmetic_grade:after.cosmetic_grade||null,battery_health_pct:after.battery_health_pct??null,cosmetic_note:after.cosmetic_note||null,sku:v.sku,product_name:v.product_name}})})}catch(_){}
    return r(200,{ok:true,variant:after});
  }

  if(body.action==='preview_import'){
    const incoming=normalizeRows(body.rows);
    if(!incoming.length)return r(400,{ok:false,error:'El Excel no contiene filas válidas'});
    const rr=await fetch(`${url}/rest/v1/inventory_variants?select=id,sku,product_name,stock_on_hand,stock_reserved,stock_min,price_usd&order=product_name.asc`,{headers:sh});
    const existing=await rr.json().catch(()=>[]);if(!rr.ok)return r(rr.status,{ok:false,error:'No se pudo validar inventario'});
    const map=new Map(existing.map(v=>[String(v.sku||'').toLowerCase(),v]));
    const preview=[];let creates=0,updates=0,unchanged=0,errors=0;
    for(const row of incoming){
      const old=map.get(row.sku.toLowerCase());
      if(row.stock_on_hand!=null&&row.stock_on_hand<0){errors++;preview.push({...row,status:'error',error:'Stock negativo'});continue}
      if(old&&row.stock_on_hand!=null&&row.stock_on_hand<Number(old.stock_reserved||0)){errors++;preview.push({...row,status:'error',error:`Stock ${row.stock_on_hand} menor que reservado ${old.stock_reserved||0}`});continue}
      if(!old){creates++;preview.push({...row,status:'crear',old_stock:null,old_price:null});continue}
      const changed=(row.stock_on_hand!=null&&row.stock_on_hand!==Number(old.stock_on_hand||0))||(row.stock_min!=null&&row.stock_min!==Number(old.stock_min||0))||(row.price_usd!=null&&Number(row.price_usd)!==Number(old.price_usd||0));
      if(changed){updates++;preview.push({...row,status:'actualizar',old_stock:Number(old.stock_on_hand||0),old_price:old.price_usd==null?null:Number(old.price_usd)});}else{unchanged++;}
    }
    return r(200,{ok:true,summary:{rows:incoming.length,creates,updates,unchanged,errors},preview:preview.slice(0,200)});
  }

  if(body.action==='save_catalog_product'){
    const product_name=String(body.product_name||'').trim();
    const product_key=slug(body.product_key||product_name);
    const category=String(body.category||'').trim();
    const description=String(body.description||'').trim()||null;
    const image_url=String(body.image_url||'').trim()||null;
    const published=body.published===true;
    const sort_order=Number.isFinite(Number(body.sort_order))?Math.trunc(Number(body.sort_order)):1000;
    if(!product_name||!product_key)return r(400,{ok:false,error:'Producto requerido'});
    if(!category)return r(400,{ok:false,error:'Categoría requerida'});
    if(category.length>80)return r(400,{ok:false,error:'Categoría demasiado larga'});
    if(published&&!image_url)return r(409,{ok:false,error:'Sube una imagen correcta antes de publicar el producto'});
    const payload={product_key,product_name,category,description,image_url,published,sort_order,updated_at:new Date().toISOString()};
    const ur=await fetch(`${url}/rest/v1/catalog_products?on_conflict=product_key`,{method:'POST',headers:{...sh,Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(payload)});
    const out=await ur.json().catch(()=>[]);
    if(!ur.ok)return r(ur.status,{ok:false,error:'No se pudo guardar la publicación',details:out});
    return r(200,{ok:true,catalog_product:out[0]||payload});
  }


  if(body.action==='save_category'){
    const name=String(body.name||'').trim(),original=String(body.original_name||'').trim(),description=String(body.description||'').trim()||null;
    const sort_order=Number.isFinite(Number(body.sort_order))?Math.trunc(Number(body.sort_order)):1000;
    const active=body.active!==false;
    if(!name)return r(400,{ok:false,error:'Nombre de categoría requerido'});
    if(name.length>80)return r(400,{ok:false,error:'Nombre de categoría demasiado largo'});
    const payload={name,description,sort_order,active,updated_at:new Date().toISOString()};
    let cr,out;
    if(original&&original!==name){
      const dup=await fetch(`${url}/rest/v1/catalog_categories?select=id&name=eq.${encodeURIComponent(name)}&limit=1`,{headers:sh});
      const dupRows=await dup.json().catch(()=>[]);
      if(dup.ok&&Array.isArray(dupRows)&&dupRows.length)return r(409,{ok:false,error:'Ya existe una categoría con ese nombre'});
      cr=await fetch(`${url}/rest/v1/catalog_categories?name=eq.${encodeURIComponent(original)}`,{method:'PATCH',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify(payload)});
      out=await cr.json().catch(()=>[]);
      if(cr.ok){
        await fetch(`${url}/rest/v1/catalog_products?category=eq.${encodeURIComponent(original)}`,{method:'PATCH',headers:sh,body:JSON.stringify({category:name,updated_at:new Date().toISOString()})});
      }
    }else{
      cr=await fetch(`${url}/rest/v1/catalog_categories?on_conflict=name`,{method:'POST',headers:{...sh,Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(payload)});
      out=await cr.json().catch(()=>[]);
    }
    if(!cr.ok){
      const msg=JSON.stringify(out||{});
      if(/catalog_categories|schema cache|relation/i.test(msg))return r(409,{ok:false,migration_required:true,error:'Falta ejecutar supabase_v13_48_catalogo_categorias.sql'});
      return r(cr.status,{ok:false,error:'No se pudo guardar la categoría',details:out});
    }
    return r(200,{ok:true,category:out[0]||payload});
  }

  if(body.action==='delete_category'){
    const name=String(body.name||'').trim();
    if(!name)return r(400,{ok:false,error:'Categoría requerida'});
    const used=await fetch(`${url}/rest/v1/catalog_products?select=id&category=eq.${encodeURIComponent(name)}&limit=1`,{headers:sh});
    const usedRows=await used.json().catch(()=>[]);
    if(used.ok&&Array.isArray(usedRows)&&usedRows.length)return r(409,{ok:false,error:'No puedes eliminar una categoría que todavía tiene productos. Mueve esos productos primero.'});
    const dr=await fetch(`${url}/rest/v1/catalog_categories?name=eq.${encodeURIComponent(name)}`,{method:'DELETE',headers:sh});
    if(!dr.ok)return r(dr.status,{ok:false,error:'No se pudo eliminar la categoría'});
    return r(200,{ok:true});
  }

  if(body.action==='set_product_price'){
    const product_name=String(body.product_name||'').trim();
    const price=Number(body.price_usd);
    if(!product_name||!Number.isFinite(price)||price<0)return r(400,{ok:false,error:'Producto o precio inválido'});
    const ur=await fetch(`${url}/rest/v1/inventory_variants?product_name=eq.${encodeURIComponent(product_name)}`,{method:'PATCH',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify({price_usd:Math.round(price*100)/100})});
    const out=await ur.json().catch(()=>[]);
    if(!ur.ok)return r(ur.status,{ok:false,error:'No se pudo actualizar el precio del producto',details:out});
    return r(200,{ok:true,updated:Array.isArray(out)?out.length:0,variants:out});
  }

  if(body.action==='create_variant'){
    const product_name=String(body.product_name||'').trim();
    const model=String(body.model||'').trim()||null;
    const color=String(body.color||'').trim()||null;
    const capacity=String(body.capacity||'').trim()||null;
    const condition=String(body.condition||'Nuevo').trim()||'Nuevo';
    const price=Number(body.price_usd||0),stock=Number(body.stock_on_hand||0),minimum=Number(body.stock_min||0);
    let sku=String(body.sku||'').trim();
    if(!product_name)return r(400,{ok:false,error:'Producto requerido'});
    if(!model&&!color&&!capacity)return r(400,{ok:false,error:'Indica al menos modelo, color o capacidad para identificar la variante'});
    if(!Number.isFinite(price)||price<0)return r(400,{ok:false,error:'Precio inválido'});
    if(!Number.isInteger(stock)||stock<0||!Number.isInteger(minimum)||minimum<0)return r(400,{ok:false,error:'Stock o mínimo inválido'});
    const parent=await fetch(`${url}/rest/v1/inventory_variants?select=id&product_name=eq.${encodeURIComponent(product_name)}&limit=1`,{headers:sh});
    const parentRows=await parent.json().catch(()=>[]);
    if(!parent.ok)return r(parent.status,{ok:false,error:'No se pudo verificar el producto'});
    if(!Array.isArray(parentRows)||!parentRows.length)return r(404,{ok:false,error:'No existe ese producto en el inventario. Créalo primero.'});
    if(!sku)sku=[product_name,model,color,capacity,condition].filter(Boolean).join('-').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,52)+'-'+Date.now().toString(36);
    const dup=await fetch(`${url}/rest/v1/inventory_variants?select=id&sku=eq.${encodeURIComponent(sku)}&limit=1`,{headers:sh});
    const dupRows=await dup.json().catch(()=>[]);
    if(dup.ok&&Array.isArray(dupRows)&&dupRows.length)return r(409,{ok:false,error:'Ese SKU ya existe. Usa otro código o déjalo vacío para generarlo.'});
    const variant={sku,product_name,model,color,capacity,condition,stock_on_hand:stock,stock_reserved:0,stock_sold:0,stock_min:minimum,price_usd:Math.round(price*100)/100,active:true};
    const vr=await fetch(`${url}/rest/v1/inventory_variants`,{method:'POST',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify(variant)});
    const out=await vr.json().catch(()=>[]);
    if(!vr.ok)return r(vr.status,{ok:false,error:'No se pudo añadir la variante al inventario',details:out});
    try{await fetch(`${url}/rest/v1/admin_audit_log`,{method:'POST',headers:sh,body:JSON.stringify({actor_email:auth.email||null,action:'inventory_variant_created',entity_type:'inventory_variant',entity_id:String(out[0]?.id||''),after_data:{sku,product_name,model,color,capacity,condition,stock_on_hand:stock,stock_min:minimum,price_usd:Math.round(price*100)/100}})})}catch(_){ }
    return r(200,{ok:true,variant:out[0]||variant});
  }

  if(body.action==='create_product'){
    const product_name=String(body.product_name||'').trim();
    const category=String(body.category||'').trim();
    const description=String(body.description||'').trim()||null;
    const price=Number(body.price_usd||0),stock=Number(body.stock_on_hand||0);
    const condition=String(body.condition||'Nuevo').trim()||'Nuevo';
    const image_url=String(body.image_url||'').trim()||null;
    const product_key=slug(body.product_key||product_name);
    let sku=String(body.sku||'').trim();
    if(!product_name||!category)return r(400,{ok:false,error:'Nombre y categoría son obligatorios'});
    if(!Number.isFinite(price)||price<0)return r(400,{ok:false,error:'Precio inválido'});
    if(!Number.isInteger(stock)||stock<0)return r(400,{ok:false,error:'Stock inválido'});
    if(!sku)sku=`${product_key}-${Date.now().toString(36)}`.slice(0,72);
    const dup=await fetch(`${url}/rest/v1/inventory_variants?select=id&sku=eq.${encodeURIComponent(sku)}&limit=1`,{headers:sh});
    const dupRows=await dup.json().catch(()=>[]);
    if(dup.ok&&Array.isArray(dupRows)&&dupRows.length)return r(409,{ok:false,error:'Ese SKU ya existe'});
    const variant={sku,product_name,condition,stock_on_hand:stock,stock_reserved:0,stock_sold:0,stock_min:0,price_usd:Math.round(price*100)/100,active:true};
    const vr=await fetch(`${url}/rest/v1/inventory_variants`,{method:'POST',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify(variant)});
    const vout=await vr.json().catch(()=>[]);
    if(!vr.ok)return r(vr.status,{ok:false,error:'No se pudo crear el producto en inventario',details:vout});
    const cp={product_key,product_name,category,description,image_url,published:false,sort_order:1000,updated_at:new Date().toISOString()};
    const cr=await fetch(`${url}/rest/v1/catalog_products?on_conflict=product_key`,{method:'POST',headers:{...sh,Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(cp)});
    const cout=await cr.json().catch(()=>[]);
    if(!cr.ok){
      try{await fetch(`${url}/rest/v1/inventory_variants?sku=eq.${encodeURIComponent(sku)}`,{method:'DELETE',headers:sh})}catch(_){}
      return r(cr.status,{ok:false,error:'No se pudo crear la ficha del catálogo',details:cout});
    }
    return r(200,{ok:true,variant:vout[0]||variant,catalog_product:cout[0]||cp});
  }

  if(body.action==='save_catalog_gallery'){
    const product_key=slug(body.product_key||'');
    const items=Array.isArray(body.images)?body.images:[];
    if(!product_key)return r(400,{ok:false,error:'Producto requerido'});
    if(items.length>12)return r(413,{ok:false,error:'Máximo 12 imágenes por producto'});
    const clean=items.map((x,i)=>({product_key,image_url:String(x.image_url||'').trim(),storage_path:String(x.storage_path||'').trim()||null,color_name:String(x.color_name||'').trim()||null,sort_order:i,is_primary:!!x.is_primary})).filter(x=>x.image_url);
    if(clean.length&&!clean.some(x=>x.is_primary))clean[0].is_primary=true;
    if(clean.filter(x=>x.is_primary).length>1){let seen=false;clean.forEach(x=>{if(x.is_primary&&!seen){seen=true}else if(x.is_primary)x.is_primary=false})}
    // V13.73: comprobar la migración ANTES de borrar la galería existente.
    if(clean.some(x=>x.color_name)){
      const sr=await fetch(`${url}/rest/v1/catalog_product_images?select=color_name&limit=1`,{headers:sh});
      const sd=await sr.json().catch(()=>[]);
      if(!sr.ok&&/color_name|schema cache|column/i.test(String(sd?.message||sd?.details||sd?.hint||'')))return r(409,{ok:false,migration_required:true,error:'Ejecuta supabase_v13_73_imagenes_por_color.sql antes de guardar imágenes por color. La galería actual no fue modificada.'});
      if(!sr.ok)return r(sr.status,{ok:false,error:'No se pudo validar el esquema de imágenes. La galería actual no fue modificada.',details:sd});
    }
    const oldr=await fetch(`${url}/rest/v1/catalog_product_images?select=storage_path&product_key=eq.${encodeURIComponent(product_key)}`,{headers:sh});
    const oldRows=await oldr.json().catch(()=>[]);
    const dr=await fetch(`${url}/rest/v1/catalog_product_images?product_key=eq.${encodeURIComponent(product_key)}`,{method:'DELETE',headers:sh});
    if(!dr.ok)return r(dr.status,{ok:false,error:'No se pudo actualizar la galería'});
    if(clean.length){
      const ar=await fetch(`${url}/rest/v1/catalog_product_images`,{method:'POST',headers:{...sh,Prefer:'return=representation'},body:JSON.stringify(clean)});
      const out=await ar.json().catch(()=>[]);
      if(!ar.ok&&/color_name|schema cache|column/i.test(String(out?.message||out?.details||out?.hint||'')))return r(409,{ok:false,migration_required:true,error:'Ejecuta supabase_v13_73_imagenes_por_color.sql para guardar imágenes por color sin reemplazar la portada.',details:out});
      if(!ar.ok)return r(ar.status,{ok:false,error:'No se pudo guardar la galería',details:out});
      const primary=clean.find(x=>x.is_primary)||clean[0];
      await fetch(`${url}/rest/v1/catalog_products?product_key=eq.${encodeURIComponent(product_key)}`,{method:'PATCH',headers:sh,body:JSON.stringify({image_url:primary.image_url,updated_at:new Date().toISOString()})});
      await cleanupCatalogMedia(oldRows,clean);
      return r(200,{ok:true,images:out});
    }
    await cleanupCatalogMedia(oldRows,clean);
    return r(200,{ok:true,images:[]});
  }

  if(body.action==='apply_import'){
    const rows=normalizeRows(body.rows);
    if(!rows.length)return r(400,{ok:false,error:'No hay filas válidas para importar'});
    if(rows.length>1000)return r(413,{ok:false,error:'Máximo 1000 filas por importación'});
    const rr=await fetch(`${url}/rest/v1/rpc/ts_admin_import_inventory`,{method:'POST',headers:sh,body:JSON.stringify({p_rows:rows})});
    const data=await rr.json().catch(()=>({}));if(!rr.ok)return r(rr.status,{ok:false,error:data?.message||data?.error||'No se pudo importar',details:data});
    // Todo producto nuevo importado se registra también como borrador editorial.
    // Nunca sobreescribe una ficha ya existente: imagen, descripción y publicación quedan intactas.
    const byProduct=new Map();
    for(const row of rows){
      const name=String(row.product_name||'').trim(); if(!name)continue;
      let category=String(row.category||'').trim();
      if(!category) category=inferCategory(name);
      const key=slug(name); if(!byProduct.has(key))byProduct.set(key,{product_key:key,product_name:name,category,description:null,image_url:null,published:false,sort_order:1000,updated_at:new Date().toISOString()});
    }
    let drafts_created=0;
    if(byProduct.size){
      const payload=[...byProduct.values()];
      const cr=await fetch(`${url}/rest/v1/catalog_products?on_conflict=product_key`,{method:'POST',headers:{...sh,Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify(payload)});
      const created=await cr.json().catch(()=>[]);
      if(cr.ok&&Array.isArray(created))drafts_created=created.length;
    }
    return r(200,{ok:true,result:data,drafts_created});
  }
  return r(400,{ok:false,error:'Acción no soportada'});
};
function normalizeRows(rows){
  if(!Array.isArray(rows))return [];
  const seen=new Set(),out=[];
  for(const x of rows){
    const sku=String(x?.sku||'').trim();if(!sku||seen.has(sku.toLowerCase()))continue;seen.add(sku.toLowerCase());
    const num=(v,integer=false)=>{if(v===null||v===undefined||String(v).trim()==='')return null;const n=Number(v);if(!Number.isFinite(n))return null;return integer?Math.trunc(n):Math.round(n*100)/100};
    out.push({sku,product_name:String(x.product_name||'').trim()||sku,category:String(x.category||'').trim()||null,model:String(x.model||'').trim()||null,color:String(x.color||'').trim()||null,capacity:String(x.capacity||'').trim()||null,condition:String(x.condition||'').trim()||null,chip:String(x.chip||'').trim()||null,ram:String(x.ram||'').trim()||null,stock_on_hand:num(x.stock_on_hand,true),stock_min:num(x.stock_min,true),price_usd:num(x.price_usd,false)});
  }
  return out;
}
function inferCategory(name){const n=String(name||'');return /iphone/i.test(n)?'iPhone':/ipad/i.test(n)?'iPad':/macbook/i.test(n)?'MacBook':/imac/i.test(n)?'iMac':/airpod|audio|audifono|audífono|beats/i.test(n)?'Audio':/cable|cargador|case|forro|vidrio|magsafe|pencil|mouse|keyboard|airtag/i.test(n)?'Accesorios Apple':/\bmac\b|mac mini|mac pro/i.test(n)?'Mac':'Otro'}
function slug(v){return String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90)||'producto'}
async function readPilotCatalog(clientId, clientSecret) {
  const headers = {...H, 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store'};
  try {
    if (!clientId || !clientSecret) throw new Error('Faltan credenciales del piloto');
    const upstream = await fetch('https://catalogo-api.thinkstore.com.ve/catalog', {
      headers: {'CF-Access-Client-Id': clientId, 'CF-Access-Client-Secret': clientSecret},
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) throw new Error('Catálogo piloto no disponible');
    const catalog = await upstream.json();
    if (catalog?.ok !== true || !Array.isArray(catalog.variants) ||
        !Array.isArray(catalog.inventory_products) || !Array.isArray(catalog.catalog_images)) {
      throw new Error('Respuesta incompleta del catálogo piloto');
    }
    return {...r(200, catalog), headers};
  } catch {
    return {...r(503, {ok: false, error: 'Catálogo piloto no disponible'}), headers};
  }
}

function r(statusCode,body){return{statusCode,headers:H,body:JSON.stringify(body)}}
async function authorizeAdmin(event,url,service){
  const legacy=String(event.headers['x-admin-secret']||event.headers['X-Admin-Secret']||'').trim();
  const allowed=[process.env.THINKSTORE_ADMIN_SECRET,process.env.THINKSTORE_ADMIN_CODE].filter(Boolean).map(String);
  if(legacy&&allowed.includes(legacy))return{ok:true,mode:'legacy',email:'admin'};
  const token=String(event.headers.authorization||event.headers.Authorization||'').replace(/^Bearer\s+/i,'');
  if(!token)return{ok:false};
  const ur=await fetch(`${url}/auth/v1/user`,{headers:{apikey:service,Authorization:`Bearer ${token}`}});
  const u=await ur.json().catch(()=>({}));if(!ur.ok||!u.id)return{ok:false};
  const pr=await fetch(`${url}/rest/v1/profiles?select=id,role,active&id=eq.${encodeURIComponent(u.id)}&limit=1`,{headers:{apikey:service,Authorization:`Bearer ${service}`}});
  const rows=await pr.json().catch(()=>[]),p=rows[0],role=String(p?.role||'').toLowerCase();
  if(!p||p.active===false||!['admin','super_admin','superadmin','administrator','gerente'].includes(role))return{ok:false};
  return{ok:true,user_id:u.id,role,email:u.email||null};
}

async function cleanupCatalogMedia(oldRows,clean){
  try{
    const keep=new Set((clean||[]).map(x=>String(x.storage_path||'')));
    const keys=(oldRows||[]).map(x=>String(x.storage_path||'')).filter(x=>x.startsWith('r2:')&&!keep.has(x)).map(x=>x.slice(3));
    const cfg=r2Config(); if(!cfg||!keys.length)return;
    for(const key of keys){try{await r2Delete(cfg,key)}catch(_e){}}
  }catch(_){/* limpieza multimedia no bloquea el guardado */}
}
function r2Config(){const accountId=String(process.env.R2_ACCOUNT_ID||'').trim(),accessKey=String(process.env.R2_ACCESS_KEY_ID||'').trim(),secretKey=String(process.env.R2_SECRET_ACCESS_KEY||'').trim(),bucket=String(process.env.R2_BUCKET_NAME||'').trim();return accountId&&accessKey&&secretKey&&bucket?{accountId,accessKey,secretKey,bucket}:null}
async function r2Delete(cfg,key){
  const crypto=require('crypto'),host=`${cfg.accountId}.r2.cloudflarestorage.com`,encodedKey=key.split('/').map(encodeURIComponent).join('/'),canonicalUri=`/${encodeURIComponent(cfg.bucket)}/${encodedKey}`;
  const now=new Date(),amzDate=now.toISOString().replace(/[:-]|\.\d{3}/g,''),dateStamp=amzDate.slice(0,8),payloadHash=crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'),contentType='application/octet-stream';
  const canonicalHeaders=`content-type:${contentType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`,signedHeaders='content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest=['DELETE',canonicalUri,'',canonicalHeaders,signedHeaders,payloadHash].join('\n'),scope=`${dateStamp}/auto/s3/aws4_request`,stringToSign=['AWS4-HMAC-SHA256',amzDate,scope,crypto.createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
  const hm=(k,d,e)=>crypto.createHmac('sha256',k).update(d).digest(e),kDate=hm(Buffer.from('AWS4'+cfg.secretKey),dateStamp),kRegion=hm(kDate,'auto'),kService=hm(kRegion,'s3'),kSigning=hm(kService,'aws4_request'),signature=hm(kSigning,stringToSign,'hex');
  return fetch(`https://${host}${canonicalUri}`,{method:'DELETE',headers:{'Content-Type':contentType,'Host':host,'x-amz-date':amzDate,'x-amz-content-sha256':payloadHash,'Authorization':`AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`}});
}
'use strict';
const osCache=new Map();
function osText(value){
 const entities={nbsp:' ',amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',aacute:'á',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',Aacute:'Á',Eacute:'É',Iacute:'Í',Oacute:'Ó',Uacute:'Ú',ntilde:'ñ',Ntilde:'Ñ',uuml:'ü',Uuml:'Ü',ordf:'ª',ordm:'º',ndash:'–',mdash:'—',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',times:'×',hellip:'…',copy:'©',reg:'®',deg:'°',fnof:'ƒ',shy:''};
 return String(value||'').replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<[^>]+>/g,' ').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,key)=>{if(key[0]==='#'){const code=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));return code>0&&code<=0x10ffff?String.fromCodePoint(code):'';}return entities[key]??all;}).replace(/[\u00a0\u200b\u202f]/g,' ').replace(/\s+/g,' ').trim();
}
function osNorm(value){return osText(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
function osSafeUrl(value){
 const url=new URL(String(value));
 if(!['support.apple.com','www.apple.com','apple.com'].includes(url.hostname))return manufacturerUrl(value);
 if(url.protocol!=='https:'||url.username||url.password||url.port||!['support.apple.com','www.apple.com','apple.com'].includes(url.hostname))throw new Error('Usa una página HTTPS oficial de Apple.');
 if(url.hostname!=='support.apple.com'&&!/\/specs\/?$/.test(url.pathname))throw new Error('La URL debe ser una ficha de especificaciones oficial.');
 return url;
}
async function osFetch(value){
 let url=osSafeUrl(value);
 for(let redirects=0;redirects<5;redirects++){
  const cached=osCache.get(url.href);if(cached&&Date.now()-cached.at<21600000)return cached;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  let response;try{response=await fetch(url.href,{redirect:'manual',signal:controller.signal,headers:{'Accept-Language':'es-ES,es;q=0.9','User-Agent':'ThinkStore-Catalog/1.0'}});
   if(response.status>=300&&response.status<400){url=osSafeUrl(new URL(response.headers.get('location'),url).href);continue;}
   if(!response.ok)throw new Error('La fuente oficial no respondió. Inténtalo de nuevo más tarde.');
   const type=response.headers.get('content-type')||'';if(!/html/i.test(type))throw new Error('La fuente oficial no es una ficha HTML.');
   const html=await response.text();if(html.length>2500000)throw new Error('La ficha oficial supera el tamaño admitido.');
   const item={html,url:url.href,at:Date.now()};if(osCache.size>=100)osCache.delete(osCache.keys().next().value);osCache.set(url.href,item);return item;
  }finally{clearTimeout(timer);}
 }
 throw new Error('La fuente oficial redirigió demasiadas veces.');
}
function osLinks(html,base){return [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m=>{try{return {url:new URL(osText(m[1]),base).href,title:osText(m[2]),raw:m[2]};}catch{return null;}}).filter(Boolean);}
function osPhoneName(value){return osNorm(value).match(/\biphone\s+(?:\d+(?:\s+(?:pro\s+max|pro|plus|mini|air|ultra))?|air|se(?:\s+\d+)?)/)?.[0]||'';}
function osCategory(name){const n=osNorm(name);return /iphone/.test(n)?'iPhone':/ipad/.test(n)?'iPad':/airpods/.test(n)?'AirPods':/watch/.test(n)?'Watch':/mac/.test(n)?'Mac':'Otros';}
function osMatchName(want,actual){
 const a=osNorm(want),b=osNorm(actual);
 if(osPhoneName(a))return osPhoneName(a)===osPhoneName(b);
 const tokens=a.replace(/\bapple\b/g,'').split(' ').filter(t=>!['de','con','pulgadas','inch','y','o','para'].includes(t));
 return tokens.length>0&&tokens.every(t=>b.split(' ').includes(t));
}
async function osDiscover(name,model){
 const category=osCategory(name),physical=String(model||'').toUpperCase().match(/\bA\d{4}\b/)?.[0];
 if(category==='iPhone'){
  const page=await osFetch('https://support.apple.com/es-es/108044'),heads=[...page.html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
  const items=heads.map((h,i)=>{const block=page.html.slice(h.index+h[0].length,heads[i+1]?.index||page.html.length),title=osText(h[1]);const link=osLinks(block,page.url).find(l=>/especificaciones tecnicas|tech specs|technical specifications/.test(osNorm(l.title)));return {title,modelMatch:physical?new RegExp('\\b'+physical+'\\b').test(osText(block)):true,url:link?.url};}).filter(x=>x.url&&osPhoneName(x.title));
  const found=items.filter(x=>osMatchName(name,x.title));
  if(found.length===1){if(physical&&!found[0].modelMatch)throw new Error('El número de modelo no coincide con el nombre en la fuente oficial. Revisa la ficha antes de importar.');return found[0];}
  const byModel=physical?items.filter(x=>x.modelMatch):[];if(byModel.length===1&&(name==='iPhone'||osMatchName(name,byModel[0].title)))return byModel[0];
  return {candidates:found.map(({title,url})=>({title,url}))};
 }
 const slug={Mac:'mac',iPad:'ipad',AirPods:'airpods',Watch:'watch'}[category];
 if(!slug)return {candidates:[]};
 const page=await osFetch('https://support.apple.com/es-es/docs/'+slug);
 const candidates=[...new Map(osLinks(page.html,page.url).filter(l=>/class=["']product-name["']/.test(l.raw)&&osMatchName(name,l.title)).map(l=>[l.url,l])).values()];
 if(candidates.length!==1)return {candidates:candidates.slice(0,15).map(({title,url})=>({title,url}))};
 const doc=await osFetch(candidates[0].url),spec=osLinks(doc.html,doc.url).find(l=>/especificaciones tecnicas|tech specs|technical specifications/.test(osNorm(l.title)));
 return spec?{title:candidates[0].title,url:spec.url}:{candidates:[]};
}
function osParse(html,url,name){
 const title=osText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');
 if(!title||!osMatchName(name,title))throw new Error('La ficha oficial encontrada no coincide con el equipo. Selecciona la fuente exacta.');
 const headings=[...html.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)],sections={};
 for(let i=0;i<headings.length;i++){
  const key=osText(headings[i][1]),normal=osNorm(key),body=html.slice(headings[i].index+headings[i][0].length,headings[i+1]?.index||html.length);
  let label='';
  if(/^pantalla|^display/.test(normal))label='Pantalla';
  else if(/^chip$|^procesador|^chip de/.test(normal))label='Procesador';
  else if(/^camara$|^camaras|^camera$/.test(normal))label='Cámaras';
  else if(/bateria|battery|alimentacion/.test(normal))label='Batería';
  else if(/redes moviles|inalambric|conectividad|wireless|comunicaciones/.test(normal))label='Conectividad';
  else if(/dimensiones|size and weight/.test(normal))label='Dimensiones y peso';
  else if(/^capacidad|^capacity|almacenamiento/.test(normal))label='Capacidades compatibles';
  else if(/^acabado|^finish|^colores/.test(normal))label='Colores oficiales';
  else if(/carga y ampliacion|carga y expansion|charging and expansion|puertos/.test(normal))label='Puertos y carga';
  else if(/resistencia a|water.*resistant/.test(normal))label='Resistencia';
  else if(/^sistema operativo|^operating system/.test(normal))label='Sistema operativo';
  if(!label||sections[label])continue;
  let values=[...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(m=>osText(m[1]));
  if(!values.length)values=[...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>osText(m[1]));
  values=[...new Set(values.filter(v=>v&&v.length<800&&!/mas informacion|comprar|obtener ayuda/.test(osNorm(v))))].slice(0,label==='Sistema operativo'?1:10);
  if(values.length)sections[label]=values;
 }
 if(Object.keys(sections).length<3)throw new Error('No pude extraer una ficha técnica suficiente de esta página. No se guardó ningún cambio.');
 const first=(label)=>{const values=sections[label]||[];let text=label==='Pantalla'?(values.find(t=>/pulgadas|inch/.test(t))||values[0]):values[0];if(!text)return '';if(label==='Cámaras')text=text.split(':')[0];return text.length>160?text.slice(0,157)+'…':text;};
 const features=['Pantalla','Procesador','Cámaras','Batería','Conectividad'].map(first).filter(x=>x&&x!=='undefined…').slice(0,3);
 const details=Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,v.join(' · ')]));
 return {product_name:name,category:osCategory(name),description:name+'. '+features.join('. ')+'.',features,details,sections,compatible_capacities:sections['Capacidades compatibles']||[],source_url:url,source_title:title,retrieved_at:new Date().toISOString(),manufacturer:'Apple'};
}
async function osOfficialSpecs(query){
 let name=String(query.product_name||'').trim().slice(0,140),model=String(query.model||'').trim().slice(0,100);
 if(!name)name=model;if(!name)throw Error('Indica el nombre o modelo.');
 if(/^A[0-9]{4}$/i.test(name)){const code=name.toUpperCase(),result=await osDiscover('iPhone',code);if(result.title)name=result.title;}
 const brand=String(query.brand||'Apple').toLowerCase();if(!/^(?:apple\s+)?(?:iphone|ipad|airpods|apple watch|watch|imac|macbook|mac )/i.test(name)||query.source_url&&!/^(?:https:\/\/)(?:support\.|www\.)?apple\.com\//i.test(query.source_url))return lookupManufacturer(name,model,String(query.category||'').slice(0,80),query.source_url);
 let source=String(query.source_url||'').trim();
 if(!source){const discovered=await osDiscover(name,model);if(!discovered.url)return {ok:false,needs_source:true,candidates:discovered.candidates||[],error:'No encontré una ficha oficial inequívoca. Selecciona una coincidencia o pega la URL oficial exacta.'};source=discovered.url;}
 if(/\/docs\//.test(source)){const doc=await osFetch(source),spec=osLinks(doc.html,doc.url).find(l=>/especificaciones tecnicas|tech specs|technical specifications/.test(osNorm(l.title)));if(!spec)throw new Error('Este documento no enlaza una ficha técnica oficial.');source=spec.url;}
 const page=await osFetch(source);return {ok:true,specifications:osParse(page.html,page.url,name)};
}
function osPublicSpecs(value){
 if(!value||typeof value!=='object')return null;
 try{osSafeUrl(value.source_url);}catch{return null;}
 const details=Object.fromEntries(Object.entries(value.details||{}).filter(([k,v])=>k.length<100&&typeof v==='string').slice(0,20).map(([k,v])=>[k,v.slice(0,6000)]));
 return {product_name:String(value.product_name||'').slice(0,140),category:String(value.category||'').slice(0,40),description:String(value.description||'').slice(0,1500),features:(Array.isArray(value.features)?value.features:[]).filter(x=>typeof x==='string').slice(0,3).map(x=>x.slice(0,160)),details,source_url:value.source_url,source_title:String(value.source_title||'').slice(0,300),retrieved_at:String(value.retrieved_at||'').slice(0,50),reviewed_at:String(value.reviewed_at||'').slice(0,50),manufacturer:String(value.manufacturer||'Apple').slice(0,100)};
}

const catalogDomains=['samsung.com','sony.com','playstation.com','xbox.com','microsoft.com','mi.com','motorola.com','lenovo.com','asus.com','dell.com','hp.com','store.google.com','nintendo.com','logitech.com','anker.com','huawei.com','oneplus.com','oppo.com','garmin.com','jbl.com','kingston.com','crucial.com'];
function manufacturerUrl(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.port||u.username||u.password||!catalogDomains.some(d=>u.hostname===d||u.hostname==='www.'+d))throw Error('La fuente debe ser una página de producto de un fabricante compatible.');
 return u;
}
async function lookupManufacturer(name,model,category,source){
 const norm=s=>osNorm(s).replace(/[^a-z0-9]+/g,' ').trim();
 const same=(s,t)=>norm(s)===norm(t);
 if(!source){
  const api=new URL('https://www.wikidata.org/w/api.php');
  const query=async params=>{api.search=new URLSearchParams({...params,format:'json'});const r=await fetch(api,{signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('El índice de modelos no respondió. Puedes introducir la URL oficial.');return r.json();};
  for(const term of [...new Set([model,name].filter(Boolean))]){
   const results=await query({action:'wbsearchentities',search:term,language:'en',limit:8});
   const ids=(results.search||[]).filter(x=>[x.label,x.match?.text,...(x.aliases||[])].some(a=>a&&same(a,term))).map(x=>x.id);
   if(!ids.length)continue;
   const items=await query({action:'wbgetentities',ids:ids.join('|'),props:'claims|labels',languages:'en'});
   const links=[];
   for(const item of Object.values(items.entities||{}))for(const c of item.claims?.P856||[]){
    try{const url=manufacturerUrl(c.mainsnak.datavalue.value);if(url.pathname.length>1&&!links.some(x=>x.url===url.href))links.push({url:url.href,title:item.labels?.en?.value||term});}catch{}
   }
   if(links.length>1)return {ok:false,needs_source:true,error:'Selecciona la ficha del modelo.',candidates:links};
   if(links.length){source=links[0].url;break;}
  }
 }
 if(!source)return {ok:false,needs_source:true,error:'No encontré una ficha oficial para esa referencia. Puedes pegar el enlace del fabricante.'};
 const page=await osFetch(source);
 const details={},entries=[];
 function visit(x){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(visit);return;}if([x['@type']].flat().some(t=>t==='Product'||t==='ProductModel'))entries.push(x);if(x['@graph'])visit(x['@graph']);}
 for(const m of page.html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{visit(JSON.parse(m[1]));}catch{}}
 const h=osText(page.html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');
 const fit=s=>[name,model].some(t=>t&&same(s,t));
 const entry=entries.find(x=>[x.name,x.model,x.mpn,x.sku].some(s=>typeof s==='string'&&fit(s)));
 if(!entry&&!fit(h))throw Error('No pude verificar que la página corresponde exactamente al nombre o modelo indicado.');
 const add=(k,v)=>{if(typeof k==='string'&&typeof v==='string'&&k.length<100&&!/precio|price|offer|stock|shipping|discount/i.test(k)&&Object.keys(details).length<20){k=osText(k);v=osText(v);if(k&&v)details[k]=v.slice(0,800);}};
 for(const p of [entry?.additionalProperty||[]].flat())add(p.name,String(p.value??'')+' '+(p.unitText||''));
 if(fit(h)||entries.length===1)for(const m of page.html.matchAll(/<tr\b[^>]*>\s*<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi))add(osText(m[1]),osText(m[2]));
 const features=Object.entries(details).slice(0,3).map(([k,v])=>(k+': '+v).slice(0,160));
 if(!features.length)throw Error('Encontré el producto, pero su página no ofrece especificaciones que se puedan importar.');
 return {ok:true,specifications:{product_name:entry?.name||h,category:category||'Otros',description:osText(entry?.description||features.join('. ')).slice(0,1500),features,details,source_url:page.url,source_title:entry?.name||h,manufacturer:manufacturerUrl(page.url).hostname,retrieved_at:new Date().toISOString()}};
}
