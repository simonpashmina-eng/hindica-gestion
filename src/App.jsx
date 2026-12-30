import React, { useState, useEffect, useRef } from "react";

const SUPABASE_URL = "https://cwjfxuelbzlxingxylfp.supabase.co";
const SUPABASE_KEY = "sb_publishable_4Mex1P359ZgUxk2VmS1iRA_oAVwjGmc";
const db = {
  async get(table, filters={}) {
    let url = `${SUPABASE_URL}/rest/v1/${table}?select=*`;
    Object.entries(filters).forEach(([k,v])=>url+=`&${k}=eq.${v}`);
    const res = await fetch(url,{headers:{apikey:SUPABASE_KEY,Authorization:`Bearer ${SUPABASE_KEY}`}});
    return res.json();
  },
  async insert(table, data) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`,{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:`Bearer ${SUPABASE_KEY}`,"Content-Type":"application/json",Prefer:"return=representation"},body:JSON.stringify(data)});
    return res.json();
  },
  async update(table, id, data) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`,{method:"PATCH",headers:{apikey:SUPABASE_KEY,Authorization:`Bearer ${SUPABASE_KEY}`,"Content-Type":"application/json",Prefer:"return=representation"},body:JSON.stringify(data)});
    return res.json();
  },
};

// ── Club Hindica: conexión segura (solo funciones controladas, nunca la tabla) ──
const CLUB_URL = "https://club-hindica.vercel.app";
async function clubRpc(fn, args){
  try{
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`,{method:"POST",headers:{apikey:SUPABASE_KEY,"Content-Type":"application/json"},body:JSON.stringify(args)});
    if(!r.ok) return {ok:false,error:"No pudimos conectar con el Club. Intenta de nuevo."};
    return await r.json();
  }catch(e){ return {ok:false,error:"Sin conexión. Intenta de nuevo."}; }
}
const clubClave = { get(){ try{return localStorage.getItem("club_clave_equipo")||"";}catch(e){return "";} }, set(v){ try{ v?localStorage.setItem("club_clave_equipo",v):localStorage.removeItem("club_clave_equipo"); }catch(e){} } };
const clubTienda = t => (t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");

// ── Stock guardado en la base de datos (tabla "stock") ──
const stockHeaders = {apikey:SUPABASE_KEY,Authorization:`Bearer ${SUPABASE_KEY}`,"Content-Type":"application/json"};
const stockDesdeFila = r => ({id:r.id,tipo:r.tipo,categoria:r.categoria,producto:r.producto,colorBase:r.color_base,estampado:r.estampado,colorAcento:r.color_acento,foto:r.foto,cantidad:r.cantidad,ubicacion:r.ubicacion,fechaIngreso:r.created_at,version:r.version||""});
const stockAFila = s => ({id:String(s.id),tipo:s.tipo||null,categoria:s.categoria||null,producto:s.producto||null,color_base:s.colorBase||null,estampado:s.estampado||null,color_acento:s.colorAcento||null,foto:s.foto||null,cantidad:Number(s.cantidad)||0,ubicacion:s.ubicacion||null,version:s.version||null,updated_at:new Date().toISOString()});
// La tabla stock usa ids tipo UUID
const nuevoIdStock = () => { try{ if(window.crypto&&crypto.randomUUID)return crypto.randomUUID(); }catch(e){} return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==="x"?r:(r&0x3|0x8)).toString(16);}); };
const esUUID = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||""));
let stockAvisado = false;
const stockDb = {
  async cargar(){
    // Solo filas con stock, y de a 1000 (la base entrega máximo 1000 por vez)
    try{ let todo=[]; for(let desde=0;desde<50000;desde+=1000){ const r=await fetch(`${SUPABASE_URL}/rest/v1/stock?select=*&cantidad=gt.0&order=id&limit=1000&offset=${desde}`,{headers:stockHeaders}); if(!r.ok)return null; const d=await r.json(); if(!Array.isArray(d))return null; todo=todo.concat(d); if(d.length<1000)break; } return todo.map(stockDesdeFila).filter(x=>(x.cantidad||0)>0); }catch(e){ return null; }
  },
  ultimoError: "", silencio: false,
  async sincronizar(prev,next){
    const antes=new Map(prev.map(s=>[s.id,s])); const ahora=new Set(next.map(s=>s.id));
    const cambiados=next.filter(s=>{const a=antes.get(s.id);return !a||a.cantidad!==s.cantidad||a.ubicacion!==s.ubicacion;});
    const borrados=prev.filter(s=>!ahora.has(s.id)).map(s=>String(s.id)).filter(esUUID);
    let ok=true; const errores=[];
    const H={...stockHeaders};
    // Si falta alguna columna en la tabla, se reintenta sin ella
    const limpiar=(filas,t)=>{ const m=t.match(/'([a-z_]+)' column/); if(!m)return null; return filas.map(f=>{const {[m[1]]:_,...r}=f;return r;}); };
    try{
      if(cambiados.length){
        cambiados.forEach(x=>{ if(!esUUID(x.id)) x.id=nuevoIdStock(); });   // ids viejos que la base no acepta
        let filas=cambiados.map(stockAFila); let r, t="";
        for(let i=0;i<4;i++){
          r=await fetch(`${SUPABASE_URL}/rest/v1/stock`,{method:"POST",headers:{...H,Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(filas)});
          if(r.ok)break; t=await r.text(); const f2=limpiar(filas,t); if(!f2)break; filas=f2;
        }
        if(!r.ok){
          // Plan B: fila por fila (actualizar; si no existe, crear)
          let okB=true;
          for(const f of filas){
            const u=await fetch(`${SUPABASE_URL}/rest/v1/stock?id=eq.${encodeURIComponent(f.id)}`,{method:"PATCH",headers:{...H,Prefer:"return=representation"},body:JSON.stringify(f)});
            let filasU=[]; if(u.ok){ try{filasU=await u.json();}catch(e){} }
            if(u.ok&&filasU.length)continue;
            const c=await fetch(`${SUPABASE_URL}/rest/v1/stock`,{method:"POST",headers:{...H,Prefer:"return=minimal"},body:JSON.stringify(f)});
            if(!c.ok){ okB=false; errores.push(`${c.status} ${(await c.text()).slice(0,160)}`); break; }
          }
          if(!okB){ ok=false; errores.unshift(`${r.status} ${t.slice(0,160)}`); }
        }
      }
      if(borrados.length){
        const r=await fetch(`${SUPABASE_URL}/rest/v1/stock?id=in.(${borrados.map(id=>`"${id}"`).join(",")})`,{method:"DELETE",headers:H});
        if(!r.ok){ // sin permiso para borrar: se deja en 0
          const r2=await fetch(`${SUPABASE_URL}/rest/v1/stock?id=in.(${borrados.map(id=>`"${id}"`).join(",")})`,{method:"PATCH",headers:{...H,Prefer:"return=minimal"},body:JSON.stringify({cantidad:0})});
          if(!r2.ok){ ok=false; errores.push(`borrar ${r.status} ${(await r.text()).slice(0,120)}`); }
        }
      }
    }catch(e){ ok=false; errores.push("sin conexión: "+(e&&e.message||"")); }
    stockDb.ultimoError=errores.join(" | ");
    if(!ok&&!stockDb.silencio&&!stockAvisado){ stockAvisado=true; alert("No se pudo guardar el stock en el sistema. Detalle: "+stockDb.ultimoError); setTimeout(()=>{stockAvisado=false;},60000); }
    return ok;
  }
};
// ── Configuración guardada: vendedoras, tiendas/ferias, PIN de la dueña ──
const cfgApi = {
  async leer(tabla,filtro=""){ try{ const r=await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?select=*${filtro}`,{headers:stockHeaders}); if(!r.ok)return null; const d=await r.json(); return Array.isArray(d)?d:null; }catch(e){ return null; } },
  async insertar(tabla,fila){ const r=await fetch(`${SUPABASE_URL}/rest/v1/${tabla}`,{method:"POST",headers:{...stockHeaders,Prefer:"return=representation"},body:JSON.stringify(fila)}); if(!r.ok)throw new Error(await r.text()); const d=await r.json(); return Array.isArray(d)?d[0]:d; },
  async actualizar(tabla,filtro,datos){ const r=await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?${filtro}`,{method:"PATCH",headers:{...stockHeaders,Prefer:"return=minimal"},body:JSON.stringify(datos)}); if(!r.ok)throw new Error(await r.text()); },
  async guardarClave(clave,valor){ const r=await fetch(`${SUPABASE_URL}/rest/v1/config_app`,{method:"POST",headers:{...stockHeaders,Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({clave,valor})}); if(!r.ok)throw new Error(await r.text()); },
};
// Fecha de una venta: usa "hora" si trae fecha completa; si no, la fecha en que se guardó (created_at)
// Fechas que vienen de la base: si una columna es "timestamp" sin zona, llega como "2026-12-29T01:10:00" (hora UTC sin la Z)
// y el teléfono la leería como hora de Chile (3 horas corrida → ventas de la noche caían en el día siguiente). Se lee como UTC.
const fechaDB = x => { if(x instanceof Date) return x; if(typeof x==="string"&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(x)) return new Date(x.replace(" ","T")+"Z"); return new Date(x); };
const fechaVenta = s => {
  const h = s && s.hora ? fechaDB(s.hora) : null;
  if (h && !isNaN(h) && String(s.hora).length > 10) return h;
  const c = s && s.created_at ? fechaDB(s.created_at) : null;
  if (c && !isNaN(c)) return c;
  return h && !isNaN(h) ? h : null;
};
// Ventas: se cargan SIN fotos (livianas). Las fotos solo se piden en "Reposición".
const COLS_VENTA="id,turno_id,vendedora,tienda,categoria,producto,color_base,estampado,color_acento,precio,medio_pago,hora,created_at,ticket,codigo_embajadora,descuento,version";
const COLS_OPCIONALES=["cliente_id","ticket","codigo_embajadora","descuento","numero_socia","nombre_socia","version"];
const ventaLocal = r => ({...r, colorBase:r.colorBase||r.color_base, colorAcento:r.colorAcento||r.color_acento, pago:r.pago||r.medio_pago});
const ventasApi = {
  async cargar(filtro=""){
    try{
      let r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=${COLS_VENTA}${filtro}`,{headers:stockHeaders});
      if(!r.ok) r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=*${filtro}`,{headers:stockHeaders});
      if(!r.ok) return null;
      const d=await r.json(); return Array.isArray(d)?d.map(x=>{const {foto,...resto}=x;return ventaLocal(resto);}):null;
    }catch(e){ return null; }
  },
  // Reposición: primero la lista liviana (sin fotos), después las fotos en grupos pequeños
  async ventasTienda(tienda,desde){
    const r=await ventasApi.cargar(tienda===TODAS?"":`&tienda=eq.${encodeURIComponent(tienda)}`);
    if(r===null)return null;
    return r.filter(v=>{const f=fechaVenta(v);return f&&f>=desde;}).sort((a,b)=>(b.id||0)-(a.id||0));
  },
  async fotosPorId(ids){
    try{ const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=id,foto&id=in.(${ids.join(",")})`,{headers:stockHeaders}); if(!r.ok)return null; const d=await r.json(); return Array.isArray(d)?d:null; }catch(e){ return null; }
  },
  async fotosRecientes(){
    try{ const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=id,foto,producto,color_base,tienda,vendedora,precio,hora,created_at&foto=not.is.null&order=id.desc&limit=40`,{headers:stockHeaders}); if(!r.ok)return []; const d=await r.json(); return Array.isArray(d)?d.map(ventaLocal):[]; }catch(e){ return []; }
  },
  async porTicket(t){
    try{ const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=*&ticket=eq.${encodeURIComponent(t)}&order=id.asc`,{headers:stockHeaders}); if(!r.ok)return null; const d=await r.json(); return Array.isArray(d)?d.map(ventaLocal):null; }catch(e){ return null; }
  },
  // Guarda una venta. Si falla (sin señal, app cerrada), queda pendiente y se reintenta sola.
  pendientes(){ try{ return JSON.parse(localStorage.getItem("hindica_ventas_pendientes")||"[]"); }catch(e){ return []; } },
  guardarPendientes(l){ try{ localStorage.setItem("hindica_ventas_pendientes",JSON.stringify(l)); }catch(e){} },
  async enviar(filaConT){
    const {_t,...fila}=filaConT;
    try{
      const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas`,{method:"POST",headers:{...stockHeaders,Prefer:"return=minimal"},body:JSON.stringify(fila)});
      if(r.ok||r.status===409) return true;
      const t=await r.text();
      // Si falta una columna opcional en la base, se quita solo esa y se reintenta (de a una)
      if(COLS_OPCIONALES.some(c=>t.includes(c))){ const sin={...fila}; let txt=t;
        for(let i=0;i<COLS_OPCIONALES.length;i++){ const falta=COLS_OPCIONALES.filter(c=>txt.includes(`'${c}'`)||txt.includes(`"${c}"`)||txt.includes(`.${c} `)||txt.includes(` ${c} `)); if(!falta.length){ COLS_OPCIONALES.forEach(c=>{ if(txt.includes(c)||c!=="cliente_id")delete sin[c]; }); } else falta.forEach(c=>delete sin[c]);
          const r2=await fetch(`${SUPABASE_URL}/rest/v1/ventas`,{method:"POST",headers:{...stockHeaders,Prefer:"return=minimal"},body:JSON.stringify(sin)}); if(r2.ok||r2.status===409)return true; txt=await r2.text(); if(!COLS_OPCIONALES.some(c=>txt.includes(c)&&c in sin))return false; }
        return false; }
      return false;
    }catch(e){ return false; }
  },
  async guardar(fila){
    const pend=ventasApi.pendientes(); ventasApi.guardarPendientes([...pend,{...fila,_t:Date.now()}]);
    const ok=await ventasApi.enviar(fila);
    if(ok) ventasApi.guardarPendientes(ventasApi.pendientes().filter(x=>x.cliente_id!==fila.cliente_id));
    return ok;
  },
  _enCurso:false,
  async reintentar(){
    if(ventasApi._enCurso)return; ventasApi._enCurso=true;
    try{
      const pend=ventasApi.pendientes(); if(!pend.length)return;
      const listos=[];
      for(const f of pend){ if(Date.now()-(f._t||0)<30000)continue; if(await ventasApi.enviar(f))listos.push(f.cliente_id); }
      ventasApi.guardarPendientes(ventasApi.pendientes().filter(x=>!listos.includes(x.cliente_id)));
    }finally{ ventasApi._enCurso=false; }
  },
};
// Turno en curso: se guarda en el teléfono para que no se pierda si la página se recarga (p. ej. al abrir la cámara)
const turnoGuardado = {
  leer(){ try{ return JSON.parse(localStorage.getItem("hindica_turno")||"null"); }catch(e){ return null; } },
  guardar(t){ try{ localStorage.setItem("hindica_turno",JSON.stringify(t)); }catch(e){} },
  borrar(){ try{ localStorage.removeItem("hindica_turno"); }catch(e){} },
};
// Ofertas exclusivas para socias del Club
const ofertaVigente = o => o.activa!==false && (!o.desde || o.desde<=hoyISO()) && (!o.hasta || o.hasta>=hoyISO());
const buscarOferta = (ofertas,categoria,producto,colorBase) =>
  (ofertas||[]).filter(ofertaVigente).find(o=>o.producto===producto&&(!o.categoria||o.categoria===categoria)&&(!o.color_base||o.color_base===colorBase));
const hoyISO = () => new Date().toLocaleDateString("en-CA",{timeZone:"America/Santiago"});
const localActivo = r => r.activa!==false && !(r.tipo==="feria" && r.fecha_fin && r.fecha_fin < hoyISO());
const fmtDia = d => d ? new Date(d+"T12:00:00").toLocaleDateString("es-CL",{day:"numeric",month:"short",year:"numeric"}) : "";

const mismoArticulo = (a,b) => a.tipo===b.tipo&&a.categoria===b.categoria&&a.producto===b.producto&&a.colorBase===b.colorBase&&(a.estampado||"")===(b.estampado||"")&&(a.colorAcento||"")===(b.colorAcento||"")&&(a.foto||"")===(b.foto||"")&&(a.version||"")===(b.version||"");
const descArticulo = s => `${s.producto}${sufV(s)}${s.colorBase&&s.colorBase!=="Surtido"?" "+s.colorBase:""}${s.estampado&&s.estampado!=="-"?` ${s.estampado}`:""}`;

const TIENDAS_DEFAULT   = ["Maitencillo","Papudo","Reñaca"];
const DUENA_PIN_DEFAULT = "1234";
const VENDEDORAS_DEFAULT= [{nombre:"Vendedora 1",pin:"1234"},{nombre:"Vendedora 2",pin:"1234"}];
const BODEGAS           = ["Bodega Parcela","Bodega Santiago"];
const SURTIDO = "Surtido";   // stock cargado sin color (carga rápida)
const JOYERIA_ITEMS     = ["Aros","Collar","Pulsera","Anillo","Tobillera"];
const ROPA_ITEMS = {
  "Faldas":["Falda larga envolvente","Falda gitana","Falda corta envolvente","Falda corta elástica"],
  "Tops":["Top cuello V manga larga","Top cuello V manga corta","Bolero manga larga","Bolero manga corta","Top elástico","Top reversible"],
  "Pantalones":["Pantalón"],
  "Vestidos":["Vestido largo envolvente","Vestido corto envolvente","Vestido Chile corto","Vestido Chile largo","Vestido Una corto","Vestido Una largo"],
  "Accesorios":["Scrunchie ⭐","Scrunchie sencillo","Pareo","Bolsa de seda"],
  "Outlet":["Falda corta elástica (outlet)","Falda corta envolvente (outlet)","Vestido San (outlet)","Vestido largo lazo (outlet)","Kimono largo (outlet)","Kimono corto (outlet)","Blusa manga larga (outlet)","Blusa manga corta (outlet)","Camisa de hombre (outlet)","Bolero manga larga (outlet)","Bolero manga corta (outlet)","Otra prenda (outlet)"],
};
const PRECIO_OUTLET = 10000;   // todas las prendas outlet a $10.000
// Productos sin descuento de socia (como el outlet) y su precio fijo si la dueña no puso otro en la lista
const SIN_DESCUENTO = {"Top reversible":10000};
// Descuentos del Club (20% bienvenida / 5% socia). Apagados desde dic 2026: en tienda se da 30% a todas. Poner true para volver a activarlos.
const CLUB_CON_DESCUENTO = false;
// Descuento de tienda que la vendedora aplica con un botón (a socias y a cualquier clienta). No aplica a outlet ni a productos sin descuento.
const REBAJA_PCT = 30;
// Dos versiones de precio para la ropa (según el material). Los nombres y precios se editan en ⚙️
const CON_VERSION = ["Faldas","Tops","Pantalones","Vestidos"];
const tieneVersion = cat => CON_VERSION.includes(cat);
// Tres grupos de ropa (cada uno con su precio): Estampado 2025 (""), Estampado 2026 ("p2026") y Sari reciclado ("unica")
const VERSIONES = [{id:"",k:"n"},{id:"p2026",k:"p"},{id:"unica",k:"u"}];
const VER_IDS = VERSIONES.map(x=>x.id);
const VERS_DEF = {n:"Estampado 2025",p:"Estampado 2026",u:"Sari reciclado"};
let VERS = {...VERS_DEF};
const keyV = v => (VERSIONES.find(x=>x.id===(v||""))||VERSIONES[0]).k;
const cortoV = v => { const k=keyV(v); const nom=VERS[k]||""; return nom===VERS_DEF[k]?{n:"2025",p:"2026",u:"Sari"}[k]:nom.slice(0,7); };
const sufV = it => (it&&(tieneVersion(it.categoria)||it.version))?` (${nombreVersion(it.version)})`:"";
let PRECIOS = {};   // producto -> {n: precio normal, u: precio única}
const nombreVersion = v => VERS[keyV(v)];
const precioDe = it => { const p=PRECIOS[it.producto]; if(it.categoria==="Outlet")return (p&&p.n)||PRECIO_OUTLET; if(SIN_DESCUENTO[it.producto])return (p&&p.n)||SIN_DESCUENTO[it.producto]; if(!p)return 0; return (p.n||p[keyV(it.version)])||0; };
// Ajusta el total de un producto en un lugar sin perder el reparto por grupo (2025 / 2026 / Sari) que lleva la dueña
const ajustarTotal = (lista,ubic,producto,nuevo,base) => {
  const u=lista.map(s=>({...s}));
  const filas=u.filter(s=>s.ubicacion===ubic&&s.producto===producto&&s.cantidad>0).sort((a,b)=>b.cantidad-a.cantidad);
  const total=filas.reduce((a,s)=>a+s.cantidad,0);
  if(nuevo<total){ let quitar=total-nuevo; for(const f of filas){ const q=Math.min(quitar,f.cantidad); f.cantidad-=q; quitar-=q; if(!quitar)break; } }
  else if(nuevo>total){ const d=filas.find(s=>(s.version||"")===""&&s.colorBase===SURTIDO); if(d)d.cantidad+=nuevo-total; else u.push({id:nuevoIdStock(),...base,producto,version:"",colorBase:SURTIDO,estampado:"-",colorAcento:"-",foto:null,cantidad:nuevo-total,ubicacion:ubic,fechaIngreso:new Date()}); }
  return u.filter(s=>s.cantidad>0);
};
const valorStock = items => items.reduce((a,s)=>a+precioDe(s)*(s.cantidad||0),0);
const COLORES    = ["Azul","Rojo","Verde","Morado","Naranja","Rosa","Amarillo","Negro","Blanco","Tierra","Turquesa","Café"];
const ESTAMPADOS = ["Indiana","Floral","Geométrico","Mandala","Abstracto","Tropical","Étnico","Boho","Liso"];
const MEDIOS_PAGO= [{id:"efectivo",label:"Efectivo",icon:"💵"},{id:"transferencia",label:"Transferencia",icon:"📱"},{id:"credito",label:"Crédito",icon:"💳"},{id:"debito",label:"Débito",icon:"💳"}];
const LISTA_APERTURA = [
  {id:"piso",label:"Limpié el piso de la tienda"},
  {id:"espejos",label:"Limpié los espejos"},
  {id:"tablero",label:"Tablero de accesorios: 1 de c/u, colores variados"},
  {id:"exhibicion",label:"Ropa bien exhibida y ordenada"},
  {id:"insumos",label:"Revisé insumos (bolsas, papel, etc.)"},
  {id:"stock",label:"Conté el stock y está correcto"},
];
const LISTA_HORARIA = [
  {id:"orden",label:"La tienda está ordenada"},
  {id:"exhibicion",label:"Artículos bien exhibidos"},
  {id:"tablero",label:"Tablero accesorios: 1 de c/u, colores variados"},
  {id:"estado",label:"Nada roto o en mal estado"},
];
const LISTA_CIERRE = [
  {id:"limpieza",label:"Limpié la tienda"},
  {id:"orden",label:"Dejé todo ordenado para mañana"},
  {id:"tablero",label:"Tablero de accesorios guardado correctamente"},
  {id:"stock",label:"Conté el stock de cierre"},
];

const PRINCIPIOS = [
  {numero:1,titulo:"Las personas están antes que las ventas",texto:"Nuestro trabajo no es vender vestidos. Nuestro trabajo es ayudar a las personas.\n\nCuando una clienta se siente escuchada, comprendida y valorada, la venta ocurre de manera natural.\n\nCada clienta debe sentirse bienvenida, respetada y apreciada."},
  {numero:2,titulo:"Una relación vale más que una venta",texto:"Una venta termina cuando la clienta paga. Una relación puede durar muchos años.\n\nNunca sacrifiques una relación por cerrar una venta. Sé siempre honesta.\n\nLa confianza es nuestro activo más importante."},
  {numero:3,titulo:"Cada clienta es una invitada",texto:"Imagina que cada persona que entra a Hindica está entrando a tu casa.\n\nRecíbela con una sonrisa. Hazla sentir cómoda. Dale espacio para mirar.\n\nAcércate con amabilidad, nunca con presión."},
  {numero:4,titulo:"No vendemos ropa. Vendemos cómo una mujer se siente.",texto:"Las mujeres no compran solamente un vestido.\n\nCompran la sensación de verse lindas. De sentirse seguras. De sentirse diferentes. De sentirse especiales.\n\nNuestro trabajo es ayudarlas a descubrir esa versión de ellas mismas."},
  {numero:5,titulo:"Cada prenda tiene una historia",texto:"Cada prenda de Hindica ha sido cuidadosamente seleccionada.\n\nEn muchos casos existen solo tres prendas iguales en todo Chile.\n\nCuando una clienta compra en Hindica, compra algo que muy pocas personas tendrán."},
  {numero:6,titulo:"Creamos experiencias, no solo ventas",texto:"Las personas olvidan los precios. Pero recuerdan cómo las hicieron sentir.\n\nQueremos que cada visita sea una experiencia agradable.\n\nAunque hoy no compre nada, queremos que tenga ganas de volver."},
  {numero:7,titulo:"Acompañamos. No presionamos.",texto:"Nunca insistimos. Nunca perseguimos. Nunca hacemos sentir incómoda a una clienta.\n\nEscuchamos. Aconsejamos. Guiamos.\n\nUna buena atención siempre vende más que la presión."},
  {numero:8,titulo:"Ayudamos a crear un look completo",texto:"Cuando una clienta encuentra un vestido que le encanta, nuestro trabajo no termina.\n\nPodemos sugerir unos aros, un collar, una pulsera, un scrunchie.\n\nSiempre pensando en ayudarla a verse aún mejor, nunca solo para vender más."},
  {numero:9,titulo:"Los pequeños detalles hacen la diferencia",texto:"Una prenda bien doblada. Una tienda ordenada. Una sonrisa sincera.\n\nRecordar el nombre de una clienta. Ofrecer un cumplido genuino.\n\nEl lujo se construye con pequeños detalles."},
  {numero:10,titulo:"Cada clienta debe salir mejor de cómo entró",texto:"Esa es nuestra promesa.\n\nNo importa si compra o no. No importa cuánto gaste.\n\nQueremos que salga sintiéndose feliz, valorada y con ganas de volver.\n\nSi logramos eso, hemos hecho bien nuestro trabajo."},
];

const PREGUNTAS = [
  {p:1,q:"¿Cuál es el trabajo principal de una vendedora Hindica?",ops:["Vender la mayor cantidad posible","Ayudar a las personas","Mantener la tienda limpia","Registrar todas las ventas"],c:1},
  {p:1,q:"Una clienta entra y solo está mirando. ¿Qué haces?",ops:["La presionas para que compre","La ignoras hasta que pida ayuda","La recibes con sonrisa y le das espacio","Le preguntas cuánto quiere gastar"],c:2},
  {p:2,q:"Una clienta quiere comprar algo que no le queda bien. ¿Qué haces?",ops:["Se lo vendes igual","Le dices honestamente que no le favorece","No dices nada","Le cobras un precio especial"],c:1},
  {p:3,q:"¿Cómo debe sentirse una clienta cuando entra a Hindica?",ops:["Presionada a comprar rápido","Bienvenida, cómoda y con espacio para mirar","Obligada a decidir pronto","Evaluada por su apariencia"],c:1},
  {p:4,q:"Cuando una mujer compra en Hindica, ¿qué busca principalmente?",ops:["El precio más bajo","La última moda","Sentirse linda, segura y especial","Ropa para el trabajo"],c:2},
  {p:5,q:"¿Cuántas prendas del mismo estampado pueden existir en Chile?",ops:["Miles","Cientos","En muchos casos solo tres","Tantas como se quieran"],c:2},
  {p:6,q:"Una clienta viene y no compra nada. ¿Qué es lo más importante?",ops:["Que compre la próxima vez","Que salga queriendo volver","Convencerla antes de que se vaya","Ofrecerle un descuento"],c:1},
  {p:7,q:"¿Cuál es la regla más importante al atender a una clienta?",ops:["Insistir hasta que compre","Seguirla por toda la tienda","Nunca presionar, siempre acompañar","Preguntarle varias veces si va a comprar"],c:2},
  {p:8,q:"Una clienta encuentra un vestido que le encanta. ¿Qué haces?",ops:["Cobras el vestido y listo","Le sugieres accesorios para completar el look","Le muestras vestidos más caros","No haces nada más"],c:1},
  {p:9,q:"¿Cuáles son pequeños detalles que hacen la diferencia?",ops:["Solo el precio bajo","Prenda bien doblada, sonrisa sincera, recordar el nombre","La velocidad de la venta","Tener muchos productos"],c:1},
  {p:10,q:"¿Cuál es la promesa Hindica con cada clienta?",ops:["Que siempre compre algo","Que gaste más cada visita","Que salga feliz, valorada y con ganas de volver","Que recomiende Hindica"],c:2},
  {p:2,q:"La confianza en Hindica se construye con...",ops:["Descuentos frecuentes","Honestidad y relaciones duraderas","Mucha publicidad","Muchos productos"],c:1},
  {p:6,q:"Las personas recuerdan principalmente...",ops:["Los precios","Cómo las hicieron sentir","Los productos disponibles","Las ofertas del día"],c:1},
  {p:9,q:"Recordar el nombre de una clienta es...",ops:["Innecesario","Un pequeño detalle que hace la diferencia","Imposible cuando hay mucha gente","Solo para clientas frecuentes"],c:1},
  {p:8,q:"Sugerir accesorios a una clienta se hace...",ops:["Para vender más a toda costa","Pensando en ayudarla a verse aún mejor","Solo si parece tener dinero","Solo si pregunta por accesorios"],c:1},
  {p:0,q:"Una clienta dice: Lo vi en Patronato más barato. ¿Qué respondes?",ops:["Pero el nuestro es de mejor calidad","Suena a muy buen precio. ¿Y lo compraste?","Los precios de Patronato son distintos","Puedo hacerte un descuento"],c:1},
  {p:0,q:"Una clienta dice: Lo voy a pensar. ¿Qué haces?",ops:["Le dices que aquí estarás","Le preguntas si hay algo en particular que la haga dudar","Le ofreces un descuento","La dejas ir sin decir nada"],c:1},
  {p:0,q:"Una clienta pide un descuento. ¿Qué haces?",ops:["Le das un 10% para cerrar la venta","Le dices que preguntarás a la dueña","Le ofreces inscribirse al Club Hindica","Le dices que no y punto"],c:2},
  {p:0,q:"Una clienta dice: Tengo que preguntarle a mi pareja. ¿Cuál es la mejor respuesta?",ops:["¿Él decide por ti?","¿Quieres que te tome una foto para mostrarle?","Bueno, aquí estaré","Es tu decisión, no la de él"],c:1},
  {p:0,q:"Una clienta dice que está muy caro. ¿Qué NO debes hacer?",ops:["Explicar que es hecho a mano en India","Mencionar que el estampado es único","Disculparte por el precio y ofrecer descuento","Ofrecerle el Club Hindica"],c:2},
  {p:0,q:"Una clienta se prueba algo que NO le queda bien. ¿Qué haces?",ops:["Le dices que le queda perfecto","Le dices honestamente que otro modelo la favorece más","No dices nada","Le dices que es cuestión de gustos"],c:1},
  {p:0,q:"¿Cuál es el principio al responder Lo vi más barato en otro lado?",ops:["Defender nuestro precio","Comparar calidades","Dejar que ella misma explique por qué no lo compró","Ofrecer igualar el precio"],c:2},
  {p:0,q:"Una clienta dice: Voy a dar una vuelta y vuelvo. ¿Qué haces?",ops:["Pones cara de decepción","Le ofreces apartárselo y le das tu nombre","Le dices que se va a ir rápido","La sigues hasta la puerta insistiendo"],c:1},
  {p:0,q:"Una clienta entra a la tienda. Después de saludarla, ¿qué le preguntas primero?",ops:["¿Qué andas buscando?","¿Eres socia del Club Hindica?","¿Te muestro las ofertas?","¿Quieres unirte al Club?"],c:1},
  {p:0,q:"Te dice que NO es socia. ¿Qué haces?",ops:["Le explicas el Club al tiro","Le muestras el QR","Le preguntas su nombre igual","Nada, la dejas mirar"],c:2},
  {p:0,q:"¿Cuándo le explicas el Club a una clienta?",ops:["Apenas entra","Si ella pregunta o al momento de pagar","Nunca","Solo si compra mucho"],c:1},
  {p:0,q:"¿Cuántas veces conviene usar el nombre de la clienta durante la visita?",ops:["Una vez","Al menos tres, de forma natural","En cada frase","No es necesario"],c:1},
  {p:0,q:"¿Qué recibe una socia del Club Hindica?",ops:["20% en su primera compra","Un regalo de cumpleaños y ofertas primero","5% en todo","Nada"],c:1},
  {p:0,q:"¿Cuántos mensajes al año recibe una socia como máximo?",ops:["Los que sean necesarios","Uno por mes","Máximo 5, incluido el de cumpleaños","Máximo 6"],c:2},
  {p:0,q:"Una socia olvidó su número. ¿Qué haces?",ops:["Le dices que vuelva otro día","La inscribes de nuevo","La buscas por su RUT en la app","Le aplicas el descuento sin buscarla"],c:2},
  {p:0,q:"Una socia viene por su regalo de cumpleaños sin comprar nada. ¿Qué haces?",ops:["Le pides que compre algo","Se lo entregas y lo anotas en la app","Solo si es el día exacto","Solo si compró este año"],c:1},
  {p:0,q:"¿Cuáles son los 5 momentos de la visita perfecta?",ops:["Saludo, ocasión, look, cierre, despedida","Saludo, precio, descuento, cobro, bolsa","Mirar, probar, pagar, envolver, salir","Club, nombre, talla, color, pago"],c:0},
  {p:0,q:"Una clienta entra apurada. ¿Qué haces?",ops:["Le explicas el Club completo","Saludo corto, le preguntas qué busca y le muestras 2 opciones","La dejas sola para no molestarla","Le muestras toda la colección"],c:1},
  {p:0,q:"Una clienta busca un regalo y no sabe la talla. ¿Qué le sugieres?",ops:["Que vuelva con la talla","Algo que no depende de talla: pareo, aros, collar, scrunchie","La talla más grande, por si acaso","Un vestido cualquiera"],c:1},
  {p:0,q:"Vendiste algo para regalo. ¿Qué no puede faltar?",ops:["Un descuento extra","Escribir el número de ticket en la tarjeta de cambio","Guardar el precio en la bolsa","Pedirle el RUT"],c:1},
  {p:0,q:"Una clienta dice: Solo estoy mirando. ¿Qué respondes?",ops:["¿Segura? Tenemos ofertas","¡Perfecto! Mira tranquila. Soy (tu nombre), cualquier cosa me dices","Bueno, y te sigues mirando","Le muestras igual todo lo nuevo"],c:1},
  {p:0,q:"¿En qué momento de la visita descubres para qué es la prenda?",ops:["En el saludo","En la ocasión","En el cierre","En la despedida"],c:1},
  {p:0,q:"Una clienta eligió un vestido. ¿Qué es armar el look?",ops:["Mostrarle vestidos más caros","Ponerle al lado unos aros o un collar que vayan con el vestido","Ofrecerle un descuento","Preguntarle si quiere algo más"],c:1},
  {p:0,q:"Una clienta lleva un vestido y unos aros. ¿Cómo se registra?",ops:["Dos ventas separadas, cada una con su ticket","Una compra: primer artículo y luego + Agregar otro artículo a esta compra","Solo el vestido","Como una sola venta con el precio total"],c:1},
  {p:0,q:"¿A quién invitas a ser Embajadora Hindica?",ops:["A cualquier clienta con Instagram","A quien pide cosas gratis","A una clienta que compró a precio completo, ama la marca y tiene Instagram activo","Solo a influencers famosas"],c:2},
  {p:0,q:"¿Cuánto cuesta inscribirse al Club Hindica?",ops:["$5.000 al año","Es gratis, para siempre","Depende de cuánto compre","Solo la primera compra"],c:1},
];

const C={bg:"#FAF7F2",dark:"#1C3A2E",orange:"#E8621F",purple:"#8B3A7E",gold:"#C9963E",text:"#1A1A1A",muted:"#7A7065",border:"#DDD5C8",green:"#2D7A45",red:"#C0392B",white:"#FFFFFF"};
const fmt=n=>new Intl.NumberFormat("es-CL",{style:"currency",currency:"CLP",maximumFractionDigits:0}).format(n||0);
const fmtTime=d=>new Date(d).toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit"});
const fmtDate=d=>new Date(d).toLocaleDateString("es-CL",{weekday:"long",day:"numeric",month:"long"});
const sInput={width:"100%",padding:"12px 16px",borderRadius:10,border:`1.5px solid ${C.border}`,fontSize:15,background:C.white,color:C.text,boxSizing:"border-box",outline:"none",fontFamily:"inherit"};
const sCard=(x={})=>({background:C.white,borderRadius:16,padding:20,marginBottom:16,boxShadow:"0 2px 12px rgba(0,0,0,0.06)",...x});
const sBtn=(color=C.orange,full=false,x={})=>({background:color,color:C.white,border:"none",borderRadius:12,padding:"14px 20px",fontSize:16,fontWeight:700,cursor:"pointer",width:full?"100%":"auto",fontFamily:"inherit",...x});

// Achica la foto (máx. 1000 px, JPEG) para que el teléfono no se quede sin memoria
function comprimirFoto(file){
  return new Promise(res=>{
    const leerOriginal=()=>{const r=new FileReader();r.onload=e=>res(e.target.result);r.readAsDataURL(file);};
    try{
      const url=URL.createObjectURL(file); const img=new Image();
      img.onload=()=>{
        try{
          const max=1000; let w=img.naturalWidth, h=img.naturalHeight;
          if(w>h&&w>max){h=Math.round(h*max/w);w=max;} else if(h>max){w=Math.round(w*max/h);h=max;}
          const cv=document.createElement("canvas"); cv.width=w; cv.height=h;
          cv.getContext("2d").drawImage(img,0,0,w,h);
          URL.revokeObjectURL(url); res(cv.toDataURL("image/jpeg",0.7));
        }catch(e){ URL.revokeObjectURL(url); leerOriginal(); }
      };
      img.onerror=()=>{URL.revokeObjectURL(url);leerOriginal();};
      img.src=url;
    }catch(e){ leerOriginal(); }
  });
}

function FotoInput({label,value,onChange,required=false,galeria=false}){   // galeria: deja elegir entre cámara y galería (fotos de productos). Sin galeria: solo cámara (aperturas, chequeos, cierres)
  const ref=useRef(); const refG=useRef();
  const handle=e=>{const file=e.target.files[0];if(!file)return;comprimirFoto(file).then(onChange);e.target.value="";};
  return(
    <div style={{marginBottom:16}}>
      <div style={{fontSize:12,fontWeight:700,color:C.muted,marginBottom:8,textTransform:"uppercase",letterSpacing:"0.5px"}}>{label}{required&&<span style={{color:C.red}}> *</span>}</div>
      <input ref={ref} type="file" accept="image/*" capture="environment" style={{display:"none"}} onChange={handle}/>
      {galeria&&<input ref={refG} type="file" accept="image/*" style={{display:"none"}} onChange={handle}/>}
      {value?(
        <div>
          <img src={value} alt="" style={{width:"100%",borderRadius:12,maxHeight:200,objectFit:"cover",display:"block"}}/>
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <button onClick={()=>ref.current.click()} style={{...sBtn(C.dark),padding:"8px 16px",fontSize:13,borderRadius:8,flex:1}}>📷 {galeria?"Cámara":"Cambiar"}</button>
            {galeria&&<button onClick={()=>refG.current.click()} style={{...sBtn(C.dark),padding:"8px 16px",fontSize:13,borderRadius:8,flex:1}}>🖼️ Galería</button>}
            <button onClick={()=>onChange(null)} style={{...sBtn(C.red),padding:"8px 16px",fontSize:13,borderRadius:8}}>✕</button>
          </div>
        </div>
      ):galeria?(
        <div style={{display:"flex",gap:10}}>
          {[["📷","Sacar foto",ref],["🖼️","Elegir de la galería",refG]].map(([ic,t,r])=>(
            <div key={t} onClick={()=>r.current.click()} style={{flex:1,border:`2px dashed ${C.orange}`,borderRadius:14,padding:"20px 10px",textAlign:"center",cursor:"pointer",background:"#FEF8F3"}}>
              <div style={{fontSize:34,marginBottom:6}}>{ic}</div>
              <div style={{fontSize:14,fontWeight:700,color:C.orange}}>{t}</div>
            </div>))}
        </div>
      ):(
        <div onClick={()=>ref.current.click()} style={{border:`2px dashed ${C.orange}`,borderRadius:14,padding:"28px 20px",textAlign:"center",cursor:"pointer",background:"#FEF8F3"}}>
          <div style={{fontSize:40,marginBottom:8}}>📷</div>
          <div style={{fontSize:15,fontWeight:700,color:C.orange}}>Toca para sacar la foto</div>
        </div>
      )}
    </div>
  );
}

function Header({title,subtitle,color=C.dark,onBack}){
  return(
    <div style={{background:color,padding:"20px 20px 24px"}}>
      {onBack&&<button onClick={onBack} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:14,cursor:"pointer",marginBottom:12,fontFamily:"inherit"}}>← Volver</button>}
      <div style={{fontSize:10,fontWeight:700,color:"rgba(255,255,255,0.45)",textTransform:"uppercase",letterSpacing:"3px",marginBottom:4}}>HINDICA</div>
      <div style={{fontSize:24,fontWeight:800,color:C.white,lineHeight:1.1}}>{title}</div>
      {subtitle&&<div style={{fontSize:13,color:"rgba(255,255,255,0.65)",marginTop:5}}>{subtitle}</div>}
    </div>
  );
}

function CheckItem({label,checked,onToggle}){
  return(
    <div onClick={onToggle} style={{display:"flex",alignItems:"center",gap:14,padding:"13px 0",borderBottom:`1px solid ${C.border}`,cursor:"pointer"}}>
      <div style={{width:26,height:26,borderRadius:8,flexShrink:0,background:checked?C.green:C.white,border:`2px solid ${checked?C.green:C.border}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
        {checked&&<span style={{color:C.white,fontSize:14,fontWeight:800}}>✓</span>}
      </div>
      <div style={{fontSize:15,color:checked?C.muted:C.text,textDecoration:checked?"line-through":"none"}}>{label}</div>
    </div>
  );
}

function TagBtn({label,active,color=C.orange,bgActive="#FEF0E8",onClick}){
  return(
    <button onClick={onClick} style={{padding:"8px 14px",borderRadius:20,fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:"inherit",border:`2px solid ${active?color:C.border}`,background:active?bgActive:C.white,color:active?color:C.text}}>
      {label}
    </button>
  );
}

function Badge({text,color=C.orange}){
  return <span style={{background:color,color:C.white,borderRadius:20,padding:"3px 10px",fontSize:11,fontWeight:700}}>{text}</span>;
}

function PinInput({onPin,error,title,subtitle,color=C.dark}){
  const [digits,setDigits]=useState([]);
  const add=d=>{
    if(digits.length>=4)return;
    const next=[...digits,d];
    setDigits(next);
    if(next.length===4){onPin(next.join(""));setDigits([]);}
  };
  const del=()=>setDigits(p=>p.slice(0,-1));
  const keys=[1,2,3,4,5,6,7,8,9,null,0,"⌫"];
  return(
    <div style={{minHeight:"100vh",background:color,fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32}}>
      <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"5px",textTransform:"uppercase",marginBottom:10}}>HINDICA</div>
      <div style={{fontSize:22,fontWeight:800,color:C.white,marginBottom:6,textAlign:"center"}}>{title}</div>
      {subtitle&&<div style={{fontSize:13,color:"rgba(255,255,255,0.5)",marginBottom:32,textAlign:"center",whiteSpace:"pre-line"}}>{subtitle}</div>}
      <div style={{display:"flex",gap:14,marginBottom:12}}>
        {[0,1,2,3].map(i=>(<div key={i} style={{width:18,height:18,borderRadius:"50%",background:digits.length>i?"rgba(255,255,255,0.9)":"rgba(255,255,255,0.2)",transition:"all 0.15s"}}/>))}
      </div>
      {error&&<div style={{color:"#FF8A7A",fontSize:14,fontWeight:700,marginBottom:12,textAlign:"center"}}>{error}</div>}
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,72px)",gap:12,marginTop:16}}>
        {keys.map((k,i)=>(
          k===null?<div key={i}/>:
          <button key={i} onClick={()=>k==="⌫"?del():add(k)} style={{width:72,height:72,borderRadius:"50%",border:"none",background:k==="⌫"?"rgba(255,255,255,0.08)":"rgba(255,255,255,0.12)",color:C.white,fontSize:k==="⌫"?22:26,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>{k}</button>
        ))}
      </div>
    </div>
  );
}

function PrincipiosDiarios({seller,onComplete}){
  const [current,setCurrent]=useState(0);
  const [checked,setChecked]=useState({});
  const [showAll,setShowAll]=useState(false);
  const p=PRINCIPIOS[current];
  const allDone=Object.keys(checked).length===PRINCIPIOS.length;
  if(showAll)return(
    <div style={{background:C.dark,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <div style={{background:"rgba(255,255,255,0.05)",padding:"20px 20px 16px"}}>
        <button onClick={()=>setShowAll(false)} style={{background:"rgba(255,255,255,0.1)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:14,cursor:"pointer",fontFamily:"inherit",marginBottom:12}}>← Volver</button>
        <div style={{fontSize:20,fontWeight:800,color:C.white}}>Los 10 Principios</div>
      </div>
      <div style={{padding:"16px 20px"}}>
        {PRINCIPIOS.map(p=>(
          <div key={p.numero} style={{marginBottom:24,paddingBottom:24,borderBottom:"1px solid rgba(255,255,255,0.08)"}}>
            <div style={{fontSize:11,color:C.orange,fontWeight:700,letterSpacing:"1px",textTransform:"uppercase",marginBottom:6}}>Principio {p.numero}</div>
            <div style={{fontSize:16,fontWeight:800,color:C.white,marginBottom:10}}>{p.titulo}</div>
            <div style={{fontSize:14,color:"rgba(255,255,255,0.65)",lineHeight:1.7,whiteSpace:"pre-line"}}>{p.texto}</div>
          </div>
        ))}
      </div>
    </div>
  );
  return(
    <div style={{background:C.dark,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column"}}>
      <div style={{padding:"28px 24px 20px"}}>
        <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"3px",textTransform:"uppercase",marginBottom:4}}>BUENOS DÍAS, {seller.toUpperCase()}</div>
        <div style={{fontSize:13,color:"rgba(255,255,255,0.4)",marginTop:4}}>Antes de comenzar, repasemos lo que nos define.</div>
        <div style={{display:"flex",gap:4,marginTop:16,flexWrap:"wrap"}}>
          {PRINCIPIOS.map((_,i)=>(<div key={i} style={{width:24,height:4,borderRadius:2,background:checked[i]?C.orange:i===current?"rgba(255,255,255,0.4)":"rgba(255,255,255,0.1)",transition:"all 0.2s"}}/>))}
        </div>
      </div>
      <div style={{flex:1,background:"rgba(255,255,255,0.04)",margin:"0 16px",borderRadius:20,padding:"28px 24px",display:"flex",flexDirection:"column"}}>
        <div style={{fontSize:11,color:C.orange,fontWeight:700,letterSpacing:"2px",textTransform:"uppercase",marginBottom:12}}>Principio {p.numero} de 10</div>
        <div style={{fontSize:22,fontWeight:800,color:C.white,lineHeight:1.3,marginBottom:20}}>{p.titulo}</div>
        <div style={{fontSize:15,color:"rgba(255,255,255,0.7)",lineHeight:1.8,whiteSpace:"pre-line",flex:1}}>{p.texto}</div>
        <div onClick={()=>{setChecked(prev=>({...prev,[current]:true}));if(current<PRINCIPIOS.length-1)setCurrent(c=>c+1);}} style={{marginTop:28,background:C.orange,borderRadius:14,padding:"16px",textAlign:"center",cursor:"pointer",fontWeight:800,fontSize:16,color:C.white}}>
          {current<PRINCIPIOS.length-1?"Entendido →":"✓ Completé los 10 principios"}
        </div>
      </div>
      <div style={{padding:"16px 24px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        {current>0?<button onClick={()=>setCurrent(c=>c-1)} style={{background:"transparent",border:"none",color:"rgba(255,255,255,0.4)",fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>← Anterior</button>:<div/>}
        <button onClick={()=>setShowAll(true)} style={{background:"transparent",border:"none",color:"rgba(255,255,255,0.3)",fontSize:12,cursor:"pointer",fontFamily:"inherit",textDecoration:"underline"}}>Ver todos</button>
      </div>
      {allDone&&(<div style={{padding:"0 16px 24px"}}><button onClick={onComplete} style={{width:"100%",background:C.green,border:"none",borderRadius:14,padding:"18px",fontSize:17,fontWeight:800,color:C.white,cursor:"pointer",fontFamily:"inherit"}}>✓ Continuar al quiz →</button></div>)}
    </div>
  );
}

function QuizDiario({seller,historial,onComplete}){
  const getPreguntas=()=>{
    const mezcladas=[...PREGUNTAS].sort(()=>Math.random()-0.5);
    const debiles=historial.filter(h=>!h.correcto).map(h=>h.pregunta);
    const prioritarias=mezcladas.filter(q=>debiles.includes(q.q));
    const resto=mezcladas.filter(q=>!debiles.includes(q.q));
    return [...prioritarias,...resto].slice(0,3);
  };
  const [preguntas]=useState(()=>getPreguntas());
  const [actual,setActual]=useState(0);
  const [seleccion,setSeleccion]=useState(null);
  const [mostrarRes,setMostrarRes]=useState(false);
  const [resultados,setResultados]=useState([]);
  const [terminado,setTerminado]=useState(false);
  if(preguntas.length===0)return <div style={{minHeight:"100vh",background:C.dark,display:"flex",alignItems:"center",justifyContent:"center",padding:24}}><button onClick={()=>onComplete([])} style={{...sBtn(C.orange,true),padding:"16px",fontSize:16,borderRadius:14}}>Comenzar turno →</button></div>;
  const q=preguntas[actual];
  const correctas=resultados.filter(r=>r.correcto).length;
  const responder=idx=>{
    if(mostrarRes)return;
    setSeleccion(idx);
    setMostrarRes(true);
    const correcto=idx===q.c;
    const nuevos=[...resultados,{pregunta:q.q,correcto,seleccion:idx,correcta:q.c,principio:q.p}];
    setResultados(nuevos);
    if(actual===preguntas.length-1){setTimeout(()=>setTerminado(true),1200);}
  };
  if(terminado)return(
    <div style={{background:C.dark,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32,textAlign:"center"}}>
      <div style={{fontSize:50,marginBottom:20}}>{correctas===preguntas.length?"🌟":correctas>=2?"👍":"💪"}</div>
      <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"3px",textTransform:"uppercase",marginBottom:8}}>QUIZ DIARIO</div>
      <div style={{fontSize:24,fontWeight:800,color:C.white,marginBottom:6}}>{correctas} de {preguntas.length} correctas</div>
      <div style={{fontSize:14,color:"rgba(255,255,255,0.5)",marginBottom:32}}>{correctas===preguntas.length?"¡Perfecto! Conoces los principios Hindica.":correctas>=2?"¡Bien! Sigue repasando cada día.":"Repasa los principios y mañana lo harás mejor."}</div>
      {resultados.map((r,i)=>(
        <div key={i} style={{background:"rgba(255,255,255,0.06)",borderRadius:12,padding:"14px 16px",marginBottom:10,textAlign:"left",width:"100%",maxWidth:380}}>
          <div style={{fontSize:12,color:r.correcto?C.green:"#FF8A7A",fontWeight:700,marginBottom:4}}>{r.correcto?"✓ Correcta":"✗ Incorrecta"}</div>
          <div style={{fontSize:13,color:"rgba(255,255,255,0.7)"}}>{r.pregunta}</div>
          {!r.correcto&&<div style={{fontSize:12,color:C.orange,marginTop:4}}>Respuesta: {preguntas[i]?.ops[r.correcta]}</div>}
        </div>
      ))}
      <button onClick={()=>onComplete(resultados)} style={{...sBtn(C.orange,true),borderRadius:14,padding:"16px",fontSize:16,marginTop:16}}>Comenzar turno →</button>
    </div>
  );
  return(
    <div style={{background:C.dark,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",padding:"32px 24px"}}>
      <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"3px",textTransform:"uppercase",marginBottom:8}}>QUIZ DIARIO · {seller.toUpperCase()}</div>
      <div style={{display:"flex",gap:8,marginBottom:28}}>
        {preguntas.map((_,i)=>(<div key={i} style={{flex:1,height:4,borderRadius:2,background:i<actual?C.orange:i===actual?"rgba(255,255,255,0.4)":"rgba(255,255,255,0.1)"}}/>))}
      </div>
      <div style={{fontSize:11,color:C.orange,fontWeight:700,letterSpacing:"1px",textTransform:"uppercase",marginBottom:12}}>Pregunta {actual+1} de {preguntas.length}</div>
      <div style={{fontSize:20,fontWeight:800,color:C.white,lineHeight:1.4,marginBottom:28}}>{q.q}</div>
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        {q.ops.map((op,i)=>{
          let bg="rgba(255,255,255,0.08)",border="transparent";
          if(mostrarRes){if(i===q.c){bg="rgba(45,122,69,0.4)";border=C.green;}else if(i===seleccion&&i!==q.c){bg="rgba(192,57,43,0.4)";border=C.red;}}
          else if(seleccion===i){bg="rgba(232,98,31,0.3)";border=C.orange;}
          return(<button key={i} onClick={()=>responder(i)} style={{background:bg,border:`2px solid ${border}`,borderRadius:14,padding:"16px 18px",textAlign:"left",color:C.white,fontSize:15,cursor:"pointer",fontFamily:"inherit"}}>{op}</button>);
        })}
      </div>
      {mostrarRes&&actual<preguntas.length-1&&(<button onClick={()=>{setActual(a=>a+1);setSeleccion(null);setMostrarRes(false);}} style={{...sBtn(C.orange,true),borderRadius:14,padding:"16px",fontSize:16,marginTop:24}}>Siguiente →</button>)}
    </div>
  );
}

function Selector({onVendedora,onDuena,onEntrenamiento}){
  return(
    <div style={{minHeight:"100vh",background:C.dark,fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column"}}>
      <div style={{padding:"50px 28px 32px",textAlign:"center"}}>
        <div style={{fontSize:11,color:"rgba(255,255,255,0.3)",letterSpacing:"6px",textTransform:"uppercase",marginBottom:12}}>BIENVENIDA A</div>
        <div style={{fontSize:48,fontWeight:900,color:C.white,letterSpacing:"8px"}}>HINDICA</div>
        <div style={{width:50,height:3,background:C.orange,margin:"18px auto"}}/>
      </div>
      <div style={{flex:1,background:C.bg,borderRadius:"32px 32px 0 0",padding:"32px 24px"}}>
        <div style={{fontSize:14,fontWeight:700,color:C.muted,textAlign:"center",marginBottom:24,textTransform:"uppercase",letterSpacing:"1px"}}>¿Cómo ingresas hoy?</div>
        <button onClick={onVendedora} style={{width:"100%",background:C.orange,border:"none",borderRadius:20,padding:"22px 20px",marginBottom:14,cursor:"pointer",fontFamily:"inherit",textAlign:"left",display:"flex",alignItems:"center",gap:18}}>
          <span style={{fontSize:34}}>🛍️</span>
          <div><div style={{fontSize:17,fontWeight:800,color:C.white}}>Soy vendedora</div><div style={{fontSize:13,color:"rgba(255,255,255,0.7)",marginTop:3}}>Apertura, ventas y cierre de turno</div></div>
        </button>
        <button onClick={onEntrenamiento} style={{width:"100%",background:C.green,border:"none",borderRadius:20,padding:"22px 20px",marginBottom:14,cursor:"pointer",fontFamily:"inherit",textAlign:"left",display:"flex",alignItems:"center",gap:18}}>
          <span style={{fontSize:34}}>📚</span>
          <div><div style={{fontSize:17,fontWeight:800,color:C.white}}>Estoy en entrenamiento</div><div style={{fontSize:13,color:"rgba(255,255,255,0.7)",marginTop:3}}>Principios, manual de ventas y quiz</div></div>
        </button>
        <button onClick={onDuena} style={{width:"100%",background:C.dark,border:"2px solid rgba(255,255,255,0.15)",borderRadius:20,padding:"22px 20px",cursor:"pointer",fontFamily:"inherit",textAlign:"left",display:"flex",alignItems:"center",gap:18}}>
          <span style={{fontSize:34}}>👑</span>
          <div><div style={{fontSize:17,fontWeight:800,color:C.white}}>Soy la dueña</div><div style={{fontSize:13,color:"rgba(255,255,255,0.55)",marginTop:3}}>Panel general, alertas y reportes</div></div>
        </button>
      </div>
    </div>
  );
}

// ─── MODO ENTRENAMIENTO ───────────────────────────────────────────────────────
const MANUAL_VENTAS = [
  { titulo:"Bienvenida a Hindica", icono:"🌿", contenido:"Bienvenida al equipo Hindica." + String.fromCharCode(10) + String.fromCharCode(10) + "Hindica nació para traer a Chile ropa hermosa, colorida y confeccionada artesanalmente en India. Vendemos prendas únicas — en muchos casos existen solo tres iguales en todo Chile." + String.fromCharCode(10) + String.fromCharCode(10) + "Este manual te prepara para el día a día. Tarda aproximadamente 15 minutos. Cuando termines, sabrás exactamente qué hacer en cada momento de tu turno." },
  { titulo:"Tu día completo — De principio a fin", icono:"📅", contenido:"Así es un día típico en Hindica:" + String.fromCharCode(10) + String.fromCharCode(10) + "1. Llegas a la tienda a la hora acordada" + String.fromCharCode(10) + "2. Abres la app y seleccionas tu tienda y nombre" + String.fromCharCode(10) + "3. Completas la apertura: checklist + fotos + fondo de caja" + String.fromCharCode(10) + "4. Abres la tienda y comienzas a atender" + String.fromCharCode(10) + "5. Cada hora: revisas y ordenas la tienda + foto" + String.fromCharCode(10) + "6. Cada venta: la registras en la app inmediatamente" + String.fromCharCode(10) + "7. Al cierre: conteo de stock + arqueo de caja + foto" + String.fromCharCode(10) + String.fromCharCode(10) + "La app es tu compañera durante todo el día. No es opcional — es parte del trabajo." },
  { titulo:"Cómo abrir la app", icono:"📱", contenido:"1. Abre Safari o Chrome en tu teléfono" + String.fromCharCode(10) + "2. Ve a: hindica-gestion.vercel.app" + String.fromCharCode(10) + "3. Toca Soy vendedora" + String.fromCharCode(10) + "4. Selecciona tu tienda" + String.fromCharCode(10) + "5. Selecciona tu nombre" + String.fromCharCode(10) + "6. Ingresa tu PIN de 4 dígitos" + String.fromCharCode(10) + String.fromCharCode(10) + "Después del PIN pasas directo a la apertura: la lista, las fotos y el fondo de caja." },
  { titulo:"La apertura — Cómo abrir bien la tienda", icono:"🔓", contenido:"Pasos obligatorios en orden:" + String.fromCharCode(10) + String.fromCharCode(10) + "✓ Limpiar el piso de la tienda" + String.fromCharCode(10) + "✓ Limpiar los espejos" + String.fromCharCode(10) + "✓ Tablero de accesorios: 1 de cada modelo, colores variados" + String.fromCharCode(10) + "✓ Ropa bien exhibida y ordenada" + String.fromCharCode(10) + "✓ Revisar insumos: bolsas, papel, perchas" + String.fromCharCode(10) + "✓ Contar el stock" + String.fromCharCode(10) + String.fromCharCode(10) + "Fotos obligatorias:" + String.fromCharCode(10) + "📸 Foto de la tienda abierta, limpia y ordenada" + String.fromCharCode(10) + "📸 Foto del tablero de accesorios" + String.fromCharCode(10) + String.fromCharCode(10) + "Fondo de caja: anota cuánto efectivo hay al abrir." },
  { titulo:"El tablero de accesorios", icono:"💍", contenido:"Reglas obligatorias:" + String.fromCharCode(10) + "• Solo 1 de cada modelo en exhibición" + String.fromCharCode(10) + "• Colores lo más variados posible — nunca dos iguales juntos" + String.fromCharCode(10) + "• Si se vende algo, reemplázalo inmediatamente" + String.fromCharCode(10) + "• Siempre debe verse lleno y ordenado" + String.fromCharCode(10) + String.fromCharCode(10) + "Esto se verifica en la apertura y en cada chequeo horario con foto." + String.fromCharCode(10) + String.fromCharCode(10) + "Un tablero bien organizado vende solo. Uno desordenado hace que las clientas pasen de largo." },
  { titulo:"Cómo registrar una venta", icono:"🛍️", contenido:"Registra CADA venta en la app inmediatamente después de cobrar." + String.fromCharCode(10) + String.fromCharCode(10) + "Pasos:" + String.fromCharCode(10) + "1. Toca Registrar venta" + String.fromCharCode(10) + "2. Selecciona categoría y producto" + String.fromCharCode(10) + "3. Elige el color base" + String.fromCharCode(10) + "4. Para ropa: elige el color acento" + String.fromCharCode(10) + "5. Toma una foto del artículo vendido (obligatorio)" + String.fromCharCode(10) + "6. Ingresa el precio" + String.fromCharCode(10) + "7. Selecciona el medio de pago" + String.fromCharCode(10) + String.fromCharCode(10) + "Nunca registres sin foto ni sin el medio de pago correcto." },
  { titulo:"El chequeo horario", icono:"⏰", contenido:"La app te avisa cuando es hora de revisar la tienda." + String.fromCharCode(10) + String.fromCharCode(10) + "Lógica inteligente:" + String.fromCharCode(10) + "• Si vendiste algo en la última hora → 20 minutos extra de gracia" + String.fromCharCode(10) + "• Sin ventas → aviso a los 120 minutos" + String.fromCharCode(10) + "• Si ignoras dos avisos → la dueña recibe una alerta" + String.fromCharCode(10) + String.fromCharCode(10) + "Qué hacer:" + String.fromCharCode(10) + "✓ Verificar que la tienda está ordenada" + String.fromCharCode(10) + "✓ Artículos bien exhibidos" + String.fromCharCode(10) + "✓ Tablero: 1 de cada modelo, colores variados" + String.fromCharCode(10) + "✓ Nada roto o en mal estado" + String.fromCharCode(10) + "📸 Foto de la tienda" + String.fromCharCode(10) + "📸 Foto del tablero" },
  { titulo:"Manejo de caja", icono:"💵", contenido:"La caja es tu responsabilidad directa." + String.fromCharCode(10) + String.fromCharCode(10) + "Al abrir: anota el fondo inicial." + String.fromCharCode(10) + String.fromCharCode(10) + "Durante el día:" + String.fromCharCode(10) + "• Registra CADA venta con el medio de pago correcto" + String.fromCharCode(10) + "• Si sale efectivo → registra Salida de caja con monto y motivo" + String.fromCharCode(10) + String.fromCharCode(10) + "Al cerrar:" + String.fromCharCode(10) + "• Cuenta el efectivo físico" + String.fromCharCode(10) + "• La app calcula cuánto debería haber" + String.fromCharCode(10) + "• Ingresa el monto real — siempre sé honesta" + String.fromCharCode(10) + String.fromCharCode(10) + "Los errores que se reportan tienen solución. Los que se esconden no." },
  { titulo:"Cómo cerrar la tienda", icono:"🔒", contenido:"Al finalizar el día:" + String.fromCharCode(10) + String.fromCharCode(10) + "1. Conteo final del stock" + String.fromCharCode(10) + "2. Cierre en la app" + String.fromCharCode(10) + "3. Resumen de ventas por medio de pago" + String.fromCharCode(10) + "4. Cuenta el efectivo e ingrésalo" + String.fromCharCode(10) + "5. Checklist de cierre:" + String.fromCharCode(10) + "   ✓ Limpié la tienda" + String.fromCharCode(10) + "   ✓ Todo ordenado para mañana" + String.fromCharCode(10) + "   ✓ Tablero guardado" + String.fromCharCode(10) + "   ✓ Stock contado" + String.fromCharCode(10) + "6. Foto de la tienda cerrada y ordenada" + String.fromCharCode(10) + String.fromCharCode(10) + "La tienda debe quedar como quieres encontrarla mañana." },
  { titulo:"El Método Hindica — Los 5 Pasos", icono:"🌟", contenido:"En Hindica no vendemos ropa. Acompañamos a una mujer a descubrir cómo quiere sentirse." + String.fromCharCode(10) + String.fromCharCode(10) + "Los 5 pasos:" + String.fromCharCode(10) + "1. OBSERVAR — antes de acercarte, mira qué hace" + String.fromCharCode(10) + "2. ESCUCHAR — una pregunta abierta, luego cállate" + String.fromCharCode(10) + "3. COMPRENDER — entiende qué necesita realmente" + String.fromCharCode(10) + "4. ASESORAR — ofrece 2-3 opciones, sé honesta" + String.fromCharCode(10) + "5. INSPIRAR — ayúdala a verse bien, deja que decida" + String.fromCharCode(10) + String.fromCharCode(10) + "No hay guión. Hay actitud: curiosidad, calidez y honestidad." },
  { titulo:"Paso 1 — OBSERVAR", icono:"👁️", contenido:"Antes de acercarte, observa." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Qué está mirando? ¿Va rápido o despacio? ¿Toca las prendas?" + String.fromCharCode(10) + String.fromCharCode(10) + "Una clienta que toca las telas → está interesada, acércate" + String.fromCharCode(10) + "Una que mira desde lejos → necesita tiempo, dale espacio" + String.fromCharCode(10) + "Una que entra apurada → salúdala y déjala explorar" + String.fromCharCode(10) + String.fromCharCode(10) + "Nunca te lances a hablar apenas entra. Ese primer momento de tranquilidad es valioso." },
  { titulo:"Paso 2 — ESCUCHAR", icono:"👂", contenido:"Cuando te acerques, usa esta pregunta:" + String.fromCharCode(10) + String.fromCharCode(10) + "¿Estás buscando algo en particular o estás viendo qué te llama la atención?" + String.fromCharCode(10) + String.fromCharCode(10) + "Luego CALLA. No interrumpas. No ofrezcas opciones todavía." + String.fromCharCode(10) + String.fromCharCode(10) + "Si dice solo estoy mirando → Perfecto, cualquier cosa me avisas. Y te alejas." + String.fromCharCode(10) + String.fromCharCode(10) + "El error más común: hablar demasiado rápido antes de entender qué quiere ella." },
  { titulo:"Paso 3 — COMPRENDER", icono:"🧠", contenido:"Comprende qué está buscando realmente." + String.fromCharCode(10) + String.fromCharCode(10) + "Busco algo cómodo para la playa puede significar:" + String.fromCharCode(10) + "→ Quiere verse bien sin esfuerzo" + String.fromCharCode(10) + "→ Va a estar mucho tiempo al sol" + String.fromCharCode(10) + "→ No quiere gastar mucho" + String.fromCharCode(10) + String.fromCharCode(10) + "Haz una pregunta más si necesitas claridad:" + String.fromCharCode(10) + "¿Es para salir a cenar o para estar en la playa?" + String.fromCharCode(10) + "¿Tienes algún color favorito o algo que quieras evitar?" },
  { titulo:"Paso 4 — ASESORAR", icono:"💡", contenido:"Ahora sí hablas. Pero solo de las 2 o 3 opciones que le sirven." + String.fromCharCode(10) + String.fromCharCode(10) + "Sé honesta. Si algo no le queda bien, dilo con amabilidad:" + String.fromCharCode(10) + "Este modelo es muy lindo pero creo que este otro te favorece más." + String.fromCharCode(10) + String.fromCharCode(10) + "Nunca digas te queda perfecto si no es verdad. Ella lo sabe." + String.fromCharCode(10) + String.fromCharCode(10) + "La honestidad construye confianza. Una clienta que confía en tu opinión compra más y vuelve más." },
  { titulo:"Paso 5 — INSPIRAR", icono:"✨", contenido:"El cierre no es presionar. Es inspirar." + String.fromCharCode(10) + String.fromCharCode(10) + "Cuando ella se ve bien, refléjalo:" + String.fromCharCode(10) + "Te queda increíble — ese color con tu tono de piel es perfecto." + String.fromCharCode(10) + String.fromCharCode(10) + "Sugiere un accesorio:" + String.fromCharCode(10) + "¿Viste que tenemos unos aretes que irían ideales con eso?" + String.fromCharCode(10) + String.fromCharCode(10) + "No preguntes ¿lo llevas? — di ¿te lo envuelvo?" + String.fromCharCode(10) + String.fromCharCode(10) + "Si no quiere comprar: que se vaya bien y con ganas de volver." },
  { titulo:"La visita perfecta — Los 5 momentos", icono:"💫", contenido:"Cada visita tiene 5 momentos. Si cuidas los 5, la clienta sale feliz, compre o no." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "1. SALUDO — Sonrisa y contacto visual: ¡Hola, bienvenida a Hindica! ¿Eres socia del Club? ¿Cómo te llamas? Yo soy (tu nombre). Después, dale espacio." + String.fromCharCode(10) + "2. OCASIÓN — Descubre para qué es: ¿Es para algo en especial o estás viendo qué te gusta? Playa, un matrimonio, un viaje, un regalo… La ocasión te dice qué mostrar." + String.fromCharCode(10) + "3. LOOK — Muestra 2 o 3 opciones para esa ocasión, no 10. Cuando algo le guste, ponle al lado unos aros, un collar o un scrunchie. Que vea el look completo." + String.fromCharCode(10) + "4. CIERRE — Refleja cómo se ve, con detalles reales. No preguntes ¿lo llevas?: di ¿te lo envuelvo? En caja: Club, nombre, y si es regalo, el ticket de cambio." + String.fromCharCode(10) + "5. DESPEDIDA — Por su nombre: ¡Gracias, Camila, que lo disfrutes! Invítala a volver. Si le encanta la marca y compró a precio completo, cuéntale de Embajadoras." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Aunque no compre nada, los momentos 1 y 5 nunca se saltan." },
  { titulo:"Situaciones reales", icono:"🎭", contenido:"APURADA: saludo corto y directo: ¿Buscas algo en particular? Te ayudo rápido. Muéstrale 2 opciones, cobra rápido y no la retengas. El nombre igual se pregunta, en 2 segundos." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "REGALO: pregunta para quién es, qué estilo tiene y qué colores usa. Si no sabe la talla, sugiere algo que no depende de talla: pareo, aros, collar, scrunchie. Envuélvelo bonito y escribe el número de ticket en la tarjeta de cambio." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "SOLO ESTOY MIRANDO: ¡Perfecto! Mira tranquila. Soy (tu nombre), cualquier cosa me dices. Aléjate. Vuelve solo si toca una prenda o se la prueba frente al espejo, con un dato: Ese estampado es único, hay solo tres en Chile." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "LO VOY A PENSAR: Claro, tómate tu tiempo. ¿Hay algo que te haga dudar? Escucha la duda real. Ofrece tomarle una foto o apartárselo hasta mañana. Nunca presiones." },
  { titulo:"Compras con varios artículos y ticket de cambio", icono:"🧾", contenido:"Cuando una clienta lleva más de una cosa, es UNA compra con un solo ticket:" + String.fromCharCode(10) + "" + String.fromCharCode(10) + "1. Registra el primer artículo como siempre." + String.fromCharCode(10) + "2. En la pantalla Venta guardada toca + Agregar otro artículo a esta compra." + String.fromCharCode(10) + "3. Repite hasta terminar y toca Listo." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Así el descuento del Club se aplica a toda la compra, y la app cuenta las ventas look (ropa + joyería o accesorio)." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "TICKET DE CAMBIO: si es para regalo, escribe el número de ticket (ej: M2511-4321) en la tarjeta de cambio. Cuando vengan a cambiar, toca Cambios (ticket) en tu turno y búscalo: verás qué se compró y cuánto se pagó." },
  { titulo:"Embajadoras Hindica", icono:"⭐", contenido:"Buscamos clientas a las que de verdad les encanta Hindica, para que muestren la ropa en Instagram." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "A QUIÉN INVITAR: clientas que compraron a precio completo, con Instagram activo (1.000 seguidores o más) y que se nota que aman la marca. No a quien solo quiere cosas gratis." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "CÓMO: al final de una buena conversación, entrégale la tarjeta de invitación y regístrala en la app (⭐ Embajadoras, o el botón dorado al guardar la venta)." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "SEGUIMIENTO: escríbele, pregúntale cómo le quedó la ropa y anota en la app que hiciste seguimiento. Cuando publique su video, agrégalo con el link, los likes y las vistas." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "TU BONO: ganas un bono cuando una embajadora que invitaste publica su primer video. Lo ves en tu pantalla de Embajadoras." },
  { titulo:"Upselling", icono:"🎁", contenido:"Upselling es ayudar a la clienta a llevarse una experiencia completa." + String.fromCharCode(10) + String.fromCharCode(10) + "Reglas de oro:" + String.fromCharCode(10) + "• Solo sugiere si realmente complementa lo que compró" + String.fromCharCode(10) + "• Muéstralo físicamente — pon el collar con el vestido" + String.fromCharCode(10) + "• Una sola sugerencia, no tres" + String.fromCharCode(10) + "• Si dice que no, acéptalo sin insistir" + String.fromCharCode(10) + String.fromCharCode(10) + "Ejemplo: vendiste falda gitana azul → sugiere scrunchie en tono tierra" },
  { titulo:"Comportamiento en la tienda", icono:"⭐", contenido:"Presentación:" + String.fromCharCode(10) + "• Llega siempre a la hora acordada" + String.fromCharCode(10) + "• Vístete acorde al estilo Hindica" + String.fromCharCode(10) + "• Sin teléfono en la mano mientras hay clientas" + String.fromCharCode(10) + String.fromCharCode(10) + "Actitud:" + String.fromCharCode(10) + "• Saluda a CADA persona que entra" + String.fromCharCode(10) + "• Si tienes un mal día, déjalo afuera" + String.fromCharCode(10) + "• Trata a la dueña con honestidad siempre" + String.fromCharCode(10) + String.fromCharCode(10) + "Con compañeras:" + String.fromCharCode(10) + "• No dos encima de la misma clienta" + String.fromCharCode(10) + "• Diferencias: háblalo entre ustedes, nunca delante de clientas" },
  { titulo:"Qué hacer y qué NO hacer", icono:"📋", contenido:"✅ SÍ hacer:" + String.fromCharCode(10) + "• Registrar cada venta inmediatamente" + String.fromCharCode(10) + "• Saludar a todas las clientas" + String.fromCharCode(10) + "• Ser honesta con la caja siempre" + String.fromCharCode(10) + "• Avisar si falta algo antes de que sea problema" + String.fromCharCode(10) + "• Dejar la tienda ordenada siempre" + String.fromCharCode(10) + String.fromCharCode(10) + "❌ NO hacer:" + String.fromCharCode(10) + "• Cobrar sin registrar en la app" + String.fromCharCode(10) + "• Guardar efectivo fuera de la caja" + String.fromCharCode(10) + "• Decir te queda perfecto si no es verdad" + String.fromCharCode(10) + "• Ignorar los avisos de la app" + String.fromCharCode(10) + "• Salir sin completar el cierre" },
  { titulo:"Primer contacto: ¿Eres socia?", icono:"👋", contenido:"Cuando una clienta entra a la tienda:" + String.fromCharCode(10) + "" + String.fromCharCode(10) + "1. Salúdala con calidez y mírala a los ojos: ¡Hola, bienvenida a Hindica!" + String.fromCharCode(10) + "2. Dale un momento para mirar y pregunta: ¿Eres socia del Club Hindica?" + String.fromCharCode(10) + "3. Responda lo que responda, pregúntale su nombre:" + String.fromCharCode(10) + "   • Si dice sí: ¡Qué bueno verte! ¿Cómo te llamas?" + String.fromCharCode(10) + "   • Si dice no: ¡No te preocupes! ¿Cómo te llamas?" + String.fromCharCode(10) + "4. Preséntate: Yo soy [tu nombre]. Cualquier cosa, me dices." + String.fromCharCode(10) + "5. NO le expliques el Club en ese momento. Solo si ella pregunta, o al momento de pagar." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Por qué funciona: la pregunta hace que el Club exista en su cabeza sin venderle nada. Y saber su nombre cambia toda la conversación." },
  { titulo:"Usa su nombre", icono:"💛", contenido:"Úsalo al menos tres veces durante la visita:" + String.fromCharCode(10) + "• Al saludar" + String.fromCharCode(10) + "• Al recomendar: Camila, este turquesa te va a quedar precioso" + String.fromCharCode(10) + "• En caja" + String.fromCharCode(10) + "• Al despedirte: ¡Gracias, Camila, que lo disfrutes!" + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Para recordarlo: repítelo en voz alta apenas te lo dice y asócialo con algo que lleva puesto." + String.fromCharCode(10) + "Natural, nunca forzado: no en cada frase." + String.fromCharCode(10) + "Si se te olvida, pide perdón con humor y pregúntale de nuevo. Es mejor que evitarlo." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Si es socia, la app te muestra su nombre y su color favorito al registrar la venta. Úsalos." },
  { titulo:"El Club en caja", icono:"🧾", contenido:"Al registrar la venta, la app te pregunta: ¿Es socia del Club?" + String.fromCharCode(10) + "" + String.fromCharCode(10) + "SI ES SOCIA:" + String.fromCharCode(10) + "• Pídele su número de socia (o su RUT, si lo olvidó) y búscala en la app." + String.fromCharCode(10) + "• Anota su nombre (y su número si lo sabe). El Club ya no tiene descuento en caja: en tienda todas tienen 30%." + String.fromCharCode(10) + "• Escribe el precio normal: la app calcula cuánto cobrar." + String.fromCharCode(10) + "• Si aparece regalo de cumpleaños disponible, cuéntale. Si está de cumpleaños, ¡salúdala!" + String.fromCharCode(10) + "" + String.fromCharCode(10) + "SI NO ES SOCIA:" + String.fromCharCode(10) + "Antes de pagar: ¿Te quieres unir al Club Hindica? Es gratis, toma un minuto: te llega un regalo en tu cumpleaños y te avisamos primero de colecciones nuevas y ofertas." + String.fromCharCode(10) + "Muéstrale el QR del mesón. Cuando termine te muestra su número: anótalo en la venta." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Si no quiere: ¡Perfecto! Cuando quieras, el QR está aquí. Nunca insistas." + String.fromCharCode(10) + "Si no puede escanear: inscríbela tú desde club-hindica.vercel.app, con ella al lado." },
  { titulo:"Beneficios y reglas del Club", icono:"🌿", contenido:"El Club Hindica es gratis, para siempre. Cada socia tiene un número desde el 1001." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "• Regalo de cumpleaños, sin necesidad de comprar." + String.fromCharCode(10) + "• Ofertas exclusivas y acceso primero a colecciones nuevas." + String.fromCharCode(10) + "• Regalo de cumpleaños sin comprar nada: lo retira cuando quiera desde su mes de cumpleaños. Uno por año." + String.fromCharCode(10) + "• Ofertas exclusivas y acceso antes que nadie a ediciones especiales y colecciones nuevas." + String.fromCharCode(10) + "• Invitaciones a los eventos VIP del Club." + String.fromCharCode(10) + "• Máximo 5 mensajes de WhatsApp al año, incluido el saludo de cumpleaños." + String.fromCharCode(10) + "• Sus datos no se comparten con nadie." },
  { titulo:"Preguntas sobre el Club", icono:"🛡️", contenido:"¿Me van a llenar de mensajes?" + String.fromCharCode(10) + "Para nada: máximo 5 al año, incluido tu saludo de cumpleaños. El sistema no nos deja mandar más." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "¿Tengo que pagar algo?" + String.fromCharCode(10) + "Nada. Es gratis, para siempre." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "¿Para qué quieren mi RUT?" + String.fromCharCode(10) + "Para que el descuento de bienvenida sea uno por persona. Se guarda cifrado: nadie del equipo puede verlo." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "¿Para qué quieren mis datos?" + String.fromCharCode(10) + "Para reconocerte como socia, darte tu regalo de cumpleaños e invitarte a eventos. No los compartimos con nadie." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "¿Tengo que comprar algo ahora?" + String.fromCharCode(10) + "No. Te unes gratis ahora y tus beneficios te esperan cuando quieras." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Olvidé mi número." + String.fromCharCode(10) + "Lo busco con tu RUT, o lo tienes en tu chat de WhatsApp con Hindica." + String.fromCharCode(10) + "" + String.fromCharCode(10) + "Quiero salir del Club." + String.fromCharCode(10) + "Escribe BAJA a nuestro WhatsApp o dímelo, y lo anotamos." },
  { titulo:"Preguntas frecuentes", icono:"❓", contenido:"¿Y si no sé el precio de algo?" + String.fromCharCode(10) + "Pregunta o busca en la app. Nunca inventes un precio." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Y si una clienta se enoja?" + String.fromCharCode(10) + "Calmada y amable. Si se complica, avisa a la dueña." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Y si me equivoco en una venta?" + String.fromCharCode(10) + "Avisa a la dueña de inmediato. Siempre hay solución." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Y si la caja no cuadra?" + String.fromCharCode(10) + "Sé honesta. Anota la diferencia real." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Y si llego tarde?" + String.fromCharCode(10) + "Avisa ANTES. Siempre." },
];
const OBJECIONES = [
  {
    objecion: "Lo vi en Patronato más barato",
    icono: "🏷️",
    principio: "Nunca discutas el precio. Deja que ella misma se explique por qué el nuestro vale más.",
    respuesta: "Suena a muy buen precio. ¿Y lo compraste?" + String.fromCharCode(10) + String.fromCharCode(10) + "(Casi siempre dirá que no)" + String.fromCharCode(10) + String.fromCharCode(10) + "¿Y por qué no?" + String.fromCharCode(10) + String.fromCharCode(10) + "Aquí ella sola te explicará: la tela era distinta, no le gustó tanto, no era igual. Ella misma justifica por qué el nuestro es mejor.",
    noHacer: "No digas: pero el nuestro es de mejor calidad. No compares directamente. No te pongas a la defensiva."
  },
  {
    objecion: "Lo voy a pensar",
    icono: "🤔",
    principio: "Normalmente significa que hay una duda concreta sin resolver. Tu trabajo es descubrir cuál.",
    respuesta: "Claro, tómate tu tiempo. ¿Hay algo en particular que te haga dudar?" + String.fromCharCode(10) + String.fromCharCode(10) + "(Escucha la respuesta real)" + String.fromCharCode(10) + String.fromCharCode(10) + "Si dice el precio: Te entiendo. Fíjate que este estampado es único, en Chile hay solo tres iguales." + String.fromCharCode(10) + String.fromCharCode(10) + "Si dice no sé si me queda: ¿Quieres probártelo de nuevo? A veces la segunda vez se ve distinto.",
    noHacer: "No digas: bueno, aquí estaré. No la dejes ir sin entender la duda real."
  },
  {
    objecion: "Tengo que preguntarle a mi pareja",
    icono: "💬",
    principio: "Respeta la decisión, pero facilita el sí.",
    respuesta: "Por supuesto. ¿Quieres que te tome una foto con él puesto para mostrárselo?" + String.fromCharCode(10) + String.fromCharCode(10) + "(Le tomas la foto)" + String.fromCharCode(10) + String.fromCharCode(10) + "Si quieres te lo guardo hasta mañana, sin compromiso. Así no lo pierdes mientras decides." + String.fromCharCode(10) + String.fromCharCode(10) + "Esto elimina el riesgo de perder la prenda y le da una razón concreta para volver.",
    noHacer: "No preguntes si su pareja decide por ella. No la hagas sentir mal por consultar."
  },
  {
    objecion: "Está muy caro",
    icono: "💰",
    principio: "El precio no se defiende. Se explica el valor.",
    respuesta: "Te entiendo. Fíjate que cada prenda es hecha a mano en India, y de este estampado en particular llegan solo tres a todo Chile." + String.fromCharCode(10) + String.fromCharCode(10) + "No es ropa que vas a ver en otra persona." + String.fromCharCode(10) + String.fromCharCode(10) + "Si sigue dudando: ¿Sabías que tenemos el Club Hindica? Es gratis: regalo de cumpleaños y te avisamos primero de las colecciones nuevas.",
    noHacer: "No te disculpes por el precio. No ofrezcas descuento inmediatamente."
  },
  {
    objecion: "¿Me haces un descuento?",
    icono: "🎁",
    principio: "Nunca improvises descuentos. Redirige al Club.",
    respuesta: "No manejamos descuentos, pero tenemos algo mejor: el Club Hindica." + String.fromCharCode(10) + String.fromCharCode(10) + "Te inscribes gratis: un regalo en tu cumpleaños, ofertas exclusivas y te enteras primero de las colecciones nuevas." + String.fromCharCode(10) + String.fromCharCode(10) + "¿Te inscribo ahora? Toma un minuto y el beneficio aplica hoy mismo.",
    noHacer: "Nunca inventes un descuento por tu cuenta. Nunca digas déjame preguntar a la dueña."
  },
  {
    objecion: "No estoy segura si me queda bien",
    icono: "🪞",
    principio: "Sé honesta. Si le queda bien, díselo con especificidad. Si no, ofrece otra opción.",
    respuesta: "Si le queda bien:" + String.fromCharCode(10) + "Te queda increíble. Fíjate cómo ese azul te ilumina la cara. Y el largo con tu altura queda perfecto." + String.fromCharCode(10) + String.fromCharCode(10) + "Si no le queda bien:" + String.fromCharCode(10) + "Te soy honesta, creo que este otro modelo te va a favorecer más. ¿Te lo traigo para que lo compares?" + String.fromCharCode(10) + String.fromCharCode(10) + "La honestidad aquí construye una clienta de por vida.",
    noHacer: "Nunca digas te queda perfecto si no es verdad. Ella lo sabe y pierdes su confianza para siempre."
  },
  {
    objecion: "Voy a dar una vuelta y vuelvo",
    icono: "🚶",
    principio: "Déjala ir bien, pero dale una razón para volver.",
    respuesta: "Dale, tranquila. ¿Quieres que te lo deje apartado mientras tanto?" + String.fromCharCode(10) + String.fromCharCode(10) + "Es que de este estampado tenemos solo este, y a veces se van rápido." + String.fromCharCode(10) + String.fromCharCode(10) + "Si dice que no: Perfecto, aquí estaré. Me llamo (tu nombre), pregunta por mí cuando vuelvas.",
    noHacer: "No la presiones. No pongas cara de decepción. No digas bueno, ya."
  },
  {
    objecion: "Ya tengo algo parecido",
    icono: "👗",
    principio: "Reconoce su gusto y muestra la diferencia.",
    respuesta: "¡Qué bueno, entonces sabes que te queda bien ese estilo!" + String.fromCharCode(10) + String.fromCharCode(10) + "¿De qué color es el que tienes?" + String.fromCharCode(10) + String.fromCharCode(10) + "(Escucha)" + String.fromCharCode(10) + String.fromCharCode(10) + "Este es totalmente distinto en estampado. Y como cada uno es único, nunca se van a ver iguales aunque sean el mismo modelo.",
    noHacer: "No digas pero este es diferente sin preguntar primero qué tiene."
  },
  {
    objecion: "No sé si lo voy a usar",
    icono: "📅",
    principio: "Ayúdala a visualizar una ocasión concreta.",
    respuesta: "¿Tienes algún panorama pronto? ¿Un asado, un cumpleaños, vacaciones?" + String.fromCharCode(10) + String.fromCharCode(10) + "(Escucha)" + String.fromCharCode(10) + String.fromCharCode(10) + "Para eso quedaría ideal. Y además es de esas prendas que sirven tanto para el día como para salir en la noche con unas sandalias." + String.fromCharCode(10) + String.fromCharCode(10) + "Le das permiso mental para justificar la compra.",
    noHacer: "No digas seguro la vas a usar. Ayúdala a encontrar la ocasión ella misma."
  },
  {
    objecion: "Está lindo pero no ahora",
    icono: "⏳",
    principio: "Entiende si es tema de plata o de momento.",
    respuesta: "Te entiendo perfecto. ¿Te lo aparto para más adelante?" + String.fromCharCode(10) + String.fromCharCode(10) + "O si prefieres, inscríbete al Club Hindica ahora (es gratis) y te avisamos de las novedades." + String.fromCharCode(10) + String.fromCharCode(10) + "Y te avisamos cuando lleguen cosas nuevas que te puedan gustar.",
    noHacer: "No insistas. Convierte la visita en un dato para el Club."
  },
];

function ModoEntrenamiento({onBack}){
  const [tab,setTab]=useState("principios");
  const [manualIdx,setManualIdx]=useState(0);
  const [quizMode,setQuizMode]=useState(false);
  const [objIdx,setObjIdx]=useState(null);
  const [nuevaObj,setNuevaObj]=useState("");
  const [objEnviada,setObjEnviada]=useState(false);

  if(quizMode) return <QuizDiario seller="Entrenamiento" historial={[]} onComplete={()=>setQuizMode(false)}/>;

  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <div style={{background:C.green,padding:"20px 20px 0"}}>
        <button onClick={onBack} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:14,cursor:"pointer",marginBottom:14,fontFamily:"inherit"}}>← Salir</button>
        <div style={{fontSize:10,color:"rgba(255,255,255,0.45)",letterSpacing:"3px",textTransform:"uppercase"}}>HINDICA</div>
        <div style={{fontSize:22,fontWeight:800,color:C.white,marginTop:4,marginBottom:16}}>📚 Centro de Entrenamiento</div>
        <div style={{display:"flex",gap:4}}>
          {[{id:"principios",label:"Principios"},{id:"manual",label:"Manual"},{id:"objeciones",label:"Objeciones"},{id:"quiz",label:"Quiz"}].map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)} style={{padding:"10px 14px",borderRadius:"10px 10px 0 0",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:700,whiteSpace:"nowrap",background:tab===t.id?C.bg:"rgba(255,255,255,0.1)",color:tab===t.id?C.green:"rgba(255,255,255,0.7)"}}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div style={{padding:"20px 20px 0"}}>
        {tab==="principios"&&<>
          <div style={{...sCard({background:"#E8F5EE",border:`1.5px solid ${C.green}`}),marginBottom:16}}>
            <div style={{fontSize:14,fontWeight:800,color:C.green,marginBottom:4}}>Los 10 Principios Hindica</div>
            <div style={{fontSize:13,color:C.muted}}>Lee y estudia estos principios. Los verás cada día al iniciar tu turno.</div>
          </div>
          {PRINCIPIOS.map((p,i)=>(
            <div key={i} style={sCard()}>
              <div style={{fontSize:11,color:C.orange,fontWeight:700,letterSpacing:"1px",textTransform:"uppercase",marginBottom:6}}>Principio {p.numero}</div>
              <div style={{fontSize:16,fontWeight:800,color:C.dark,marginBottom:12}}>{p.titulo}</div>
              <div style={{fontSize:14,color:C.text,lineHeight:1.7,whiteSpace:"pre-line"}}>{p.texto}</div>
            </div>
          ))}
        </>}

        {tab==="manual"&&<>
          <div style={{display:"flex",gap:6,marginBottom:16,overflowX:"auto",paddingBottom:4}}>
            {MANUAL_VENTAS.map((m,i)=>(
              <button key={i} onClick={()=>setManualIdx(i)} style={{flexShrink:0,padding:"8px 14px",borderRadius:20,border:`2px solid ${manualIdx===i?C.green:C.border}`,background:manualIdx===i?C.green:C.white,color:manualIdx===i?C.white:C.text,fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>
                {i+1}
              </button>
            ))}
          </div>
          <div style={sCard()}>
            <div style={{fontSize:28,marginBottom:12}}>{MANUAL_VENTAS[manualIdx].icono}</div>
            <div style={{fontSize:18,fontWeight:800,color:C.dark,marginBottom:16}}>{MANUAL_VENTAS[manualIdx].titulo}</div>
            <div style={{fontSize:15,color:C.text,lineHeight:1.8,whiteSpace:"pre-line"}}>{MANUAL_VENTAS[manualIdx].contenido}</div>
            <div style={{display:"flex",gap:12,marginTop:24}}>
              {manualIdx>0&&<button onClick={()=>setManualIdx(i=>i-1)} style={{...sBtn(C.border),color:C.text,flex:1,borderRadius:12,padding:"14px"}}>← Anterior</button>}
              {manualIdx<MANUAL_VENTAS.length-1&&<button onClick={()=>setManualIdx(i=>i+1)} style={{...sBtn(C.green,false),flex:1,borderRadius:12,padding:"14px"}}>Siguiente →</button>}
            </div>
          </div>
          <div style={{...sCard({background:"#E8F5EE",border:`1.5px solid ${C.green}`})}}>
            <div style={{fontSize:13,color:C.green,fontWeight:700}}>{manualIdx+1} de {MANUAL_VENTAS.length} capítulos</div>
            <div style={{background:"rgba(0,0,0,0.08)",borderRadius:8,height:6,marginTop:8}}><div style={{background:C.green,height:6,borderRadius:8,width:`${((manualIdx+1)/MANUAL_VENTAS.length)*100}%`,transition:"width 0.3s"}}/></div>
          </div>
        </>}

        {tab==="objeciones"&&<>
          <div style={{...sCard({background:"#FEF8F3",border:`1.5px solid ${C.orange}`}),marginBottom:16}}>
            <div style={{fontSize:14,fontWeight:800,color:C.orange,marginBottom:6}}>🛡️ Cómo responder objeciones</div>
            <div style={{fontSize:13,color:C.muted,lineHeight:1.6}}>Las objeciones no son un rechazo. Son una duda sin resolver. Aquí aprendes a responder cada una sin presionar y sin discutir.</div>
          </div>

          {objIdx===null ? (
            <>
              {OBJECIONES.map((o,i)=>(
                <div key={i} onClick={()=>setObjIdx(i)} style={{...sCard({padding:16}),cursor:"pointer",display:"flex",alignItems:"center",gap:14}}>
                  <span style={{fontSize:26,flexShrink:0}}>{o.icono}</span>
                  <div style={{flex:1}}>
                    <div style={{fontSize:11,color:C.muted,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.5px",marginBottom:3}}>La clienta dice</div>
                    <div style={{fontSize:15,fontWeight:700,color:C.dark}}>"{o.objecion}"</div>
                  </div>
                  <span style={{fontSize:20,color:C.muted}}>→</span>
                </div>
              ))}

              <div style={{...sCard({background:"#EEF4F1",border:`1.5px solid ${C.dark}`}),marginTop:20}}>
                <div style={{fontSize:15,fontWeight:800,color:C.dark,marginBottom:6}}>💡 ¿Escuchaste una objeción nueva?</div>
                <div style={{fontSize:13,color:C.muted,marginBottom:14,lineHeight:1.6}}>Si una clienta te dijo algo para lo que no tenías respuesta, cuéntanoslo. Lo agregaremos al entrenamiento de todas.</div>
                {objEnviada ? (
                  <div style={{background:"#E8F5EE",borderRadius:10,padding:14,fontSize:14,color:C.green,fontWeight:700}}>
                    ✓ ¡Gracias! La dueña lo revisará y agregará una respuesta al entrenamiento.
                  </div>
                ) : (
                  <>
                    <textarea style={{...sInput,height:90,resize:"none",marginBottom:10}} placeholder="Ej: Una clienta me dijo que prefiere comprar por Instagram..." value={nuevaObj} onChange={e=>setNuevaObj(e.target.value)}/>
                    <button disabled={!nuevaObj.trim()} onClick={()=>{setObjEnviada(true);setNuevaObj("");setTimeout(()=>setObjEnviada(false),4000);}} style={{...sBtn(nuevaObj.trim()?C.dark:C.border,true),borderRadius:10,padding:"13px",fontSize:15,opacity:nuevaObj.trim()?1:0.5}}>
                      Enviar objeción a la dueña
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <button onClick={()=>setObjIdx(null)} style={{...sBtn(C.border),color:C.text,borderRadius:10,padding:"10px 16px",fontSize:14,marginBottom:16}}>← Todas las objeciones</button>
              <div style={sCard()}>
                <div style={{fontSize:32,marginBottom:10}}>{OBJECIONES[objIdx].icono}</div>
                <div style={{fontSize:11,color:C.muted,fontWeight:700,textTransform:"uppercase",letterSpacing:"1px",marginBottom:6}}>La clienta dice</div>
                <div style={{fontSize:20,fontWeight:800,color:C.dark,marginBottom:20,lineHeight:1.3}}>"{OBJECIONES[objIdx].objecion}"</div>

                <div style={{background:"#FEF8F3",borderRadius:12,padding:16,marginBottom:16}}>
                  <div style={{fontSize:11,color:C.orange,fontWeight:700,textTransform:"uppercase",letterSpacing:"1px",marginBottom:6}}>El principio</div>
                  <div style={{fontSize:14,color:C.text,lineHeight:1.6}}>{OBJECIONES[objIdx].principio}</div>
                </div>

                <div style={{background:"#E8F5EE",borderRadius:12,padding:16,marginBottom:16}}>
                  <div style={{fontSize:11,color:C.green,fontWeight:700,textTransform:"uppercase",letterSpacing:"1px",marginBottom:8}}>✓ Qué decir</div>
                  <div style={{fontSize:15,color:C.text,lineHeight:1.8,whiteSpace:"pre-line"}}>{OBJECIONES[objIdx].respuesta}</div>
                </div>

                <div style={{background:"#FDECEA",borderRadius:12,padding:16}}>
                  <div style={{fontSize:11,color:C.red,fontWeight:700,textTransform:"uppercase",letterSpacing:"1px",marginBottom:6}}>✗ Qué NO hacer</div>
                  <div style={{fontSize:14,color:C.text,lineHeight:1.6}}>{OBJECIONES[objIdx].noHacer}</div>
                </div>
              </div>
              <div style={{display:"flex",gap:12}}>
                {objIdx>0&&<button onClick={()=>setObjIdx(i=>i-1)} style={{...sBtn(C.border),color:C.text,flex:1,borderRadius:12,padding:"14px"}}>← Anterior</button>}
                {objIdx<OBJECIONES.length-1&&<button onClick={()=>setObjIdx(i=>i+1)} style={{...sBtn(C.orange),flex:1,borderRadius:12,padding:"14px"}}>Siguiente →</button>}
              </div>
            </>
          )}
        </>}

        {tab==="quiz"&&<>
          <div style={{...sCard({background:"#E8F5EE",border:`1.5px solid ${C.green}`}),marginBottom:16}}>
            <div style={{fontSize:14,fontWeight:800,color:C.green,marginBottom:4}}>🎯 Practica con el quiz</div>
            <div style={{fontSize:13,color:C.muted,lineHeight:1.6}}>Pon a prueba lo que sabes sobre los principios Hindica. El quiz tiene 3 preguntas aleatorias. Puedes hacerlo las veces que quieras.</div>
          </div>
          <button onClick={()=>setQuizMode(true)} style={{...sBtn(C.green,true),padding:"20px",fontSize:18,borderRadius:16,marginBottom:20,display:"flex",alignItems:"center",justifyContent:"center",gap:12}}>
            🎮 Empezar quiz
          </button>
          <div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Todos los principios en resumen</div>
            {PRINCIPIOS.map((p,i)=>(<div key={i} style={{padding:"10px 0",borderBottom:i<PRINCIPIOS.length-1?`1px solid ${C.border}`:"none"}}><div style={{fontSize:12,color:C.orange,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.5px"}}>Principio {p.numero}</div><div style={{fontSize:14,fontWeight:700,color:C.dark,marginTop:2}}>{p.titulo}</div></div>))}
          </div>
        </>}
      </div>
    </div>
  );
}

function LoginVendedora({vendedoras,tiendas,onStart}){
  const [step,setStep]=useState("tienda");
  const [tienda,setTienda]=useState("");
  const [nombre,setNombre]=useState("");
  const [error,setError]=useState("");
  const handlePin=async pin=>{
    const v=vendedoras.find(v=>v.nombre===nombre);
    if(v&&v.pin===pin)return onStart(tienda,nombre);
    const r=await cfgApi.leer("vendedoras",`&nombre=eq.${encodeURIComponent(nombre)}`);
    if(r&&r.some(x=>x.pin===pin&&x.activa!==false))return onStart(tienda,nombre);
    setError("PIN incorrecto. Intenta de nuevo.");
  };
  if(step==="tienda")return(
    <div style={{background:C.bg,borderRadius:"28px 28px 0 0",padding:"32px 24px",minHeight:"55vh"}}>
      <div style={{fontSize:14,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:"1px",marginBottom:20}}>¿En qué tienda trabajas hoy?</div>
      {tiendas.map(t=>(<button key={t} onClick={()=>{setTienda(t);setStep("nombre");}} style={{width:"100%",background:C.white,border:`2px solid ${C.border}`,borderRadius:16,padding:"18px 20px",marginBottom:12,cursor:"pointer",fontFamily:"inherit",textAlign:"left",fontSize:16,fontWeight:700,color:C.dark}}>📍 {t}</button>))}
    </div>
  );
  if(step==="nombre")return(
    <div style={{background:C.bg,borderRadius:"28px 28px 0 0",padding:"32px 24px",minHeight:"70vh"}}>
      <button onClick={()=>setStep("tienda")} style={{background:"transparent",border:"none",color:C.muted,fontSize:14,cursor:"pointer",fontFamily:"inherit",marginBottom:20}}>← Cambiar tienda</button>
      <div style={{fontSize:14,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:"1px",marginBottom:8}}>¿Quién eres?</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:20}}>Tienda: <strong>{tienda}</strong></div>
      {vendedoras.filter(v=>!v.tiendas||v.tiendas.length===0||v.tiendas.includes(tienda)).map(v=>(<button key={v.nombre} onClick={()=>{setNombre(v.nombre);setStep("pin");setError("");}} style={{width:"100%",background:C.white,border:`2px solid ${C.border}`,borderRadius:16,padding:"18px 20px",marginBottom:12,cursor:"pointer",fontFamily:"inherit",textAlign:"left",fontSize:16,fontWeight:700,color:C.dark}}>👤 {v.nombre}</button>))}
    </div>
  );
  if(step==="pin")return(<PinInput title={`Hola, ${nombre}`} subtitle={`Ingresa tu PIN de 4 dígitos${vendedoras.find(v=>v.nombre===nombre)?.pin==="1234"?"\nPIN por defecto: 1234":""}`} color={C.dark} error={error} onPin={handlePin}/>);
}

function Puerta({onEntrar}){
  const [codigo,setCodigo]=useState("");
  const [error,setError]=useState("");
  const [cargando,setCargando]=useState(false);
  const entrar=async()=>{
    if(!codigo.trim())return;
    setCargando(true);setError("");
    const r=await cfgApi.leer("config_app","&clave=eq.codigo_acceso");
    setCargando(false);
    if(r===null)return setError("Sin conexión. Revisa el internet e intenta de nuevo.");
    const real=r[0]&&r[0].valor;
    if(!real||codigo.trim().toLowerCase()===real.toLowerCase())return onEntrar(real||"");
    setError("Código incorrecto.");
  };
  return(
    <div style={{minHeight:"100vh",background:C.dark,fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column",justifyContent:"center",padding:"0 28px"}}>
      <div style={{textAlign:"center",marginBottom:36}}>
        <div style={{fontSize:11,color:"rgba(255,255,255,0.4)",letterSpacing:"5px",textTransform:"uppercase",marginBottom:10}}>Bienvenida a la app</div>
        <div style={{fontSize:44,fontWeight:900,color:C.white,letterSpacing:"8px"}}>HINDICA</div>
        <div style={{width:40,height:3,background:C.orange,margin:"14px auto"}}/>
        <div style={{fontSize:14,color:"rgba(255,255,255,0.55)"}}>Solo para el equipo Hindica</div>
      </div>
      <input type="password" value={codigo} onChange={e=>setCodigo(e.target.value)} onKeyDown={e=>e.key==="Enter"&&entrar()} placeholder="Código de entrada" autoComplete="off"
        style={{...sInput,textAlign:"center",fontSize:18,padding:"16px",marginBottom:12}}/>
      <button onClick={entrar} disabled={cargando||!codigo.trim()} style={{...sBtn(C.orange,true),padding:"16px",fontSize:17,borderRadius:14,opacity:codigo.trim()?1:0.5}}>{cargando?"Revisando…":"Entrar"}</button>
      {error&&<div style={{marginTop:14,textAlign:"center",color:"#FFB4A8",fontSize:14,fontWeight:600}}>{error}</div>}
      <div style={{marginTop:24,textAlign:"center",fontSize:12,color:"rgba(255,255,255,0.35)"}}>Este teléfono lo recordará: solo se ingresa una vez.</div>
    </div>
  );
}

function LoginDuena({duenaPin,onSuccess,onBack,onPinGuardado}){
  const [error,setError]=useState("");
  const handlePin=async pin=>{
    if(pin===duenaPin)return onSuccess();
    const r=await cfgApi.leer("config_app","&clave=eq.duena_pin");
    const guardado=r&&r[0]&&r[0].valor;
    if(guardado&&onPinGuardado)onPinGuardado(guardado);
    if(guardado?pin===guardado:pin===DUENA_PIN_DEFAULT)return onSuccess();
    setError("PIN incorrecto.");
  };
  return(<div style={{position:"relative"}}><button onClick={onBack} style={{position:"absolute",top:20,left:20,zIndex:10,background:"rgba(255,255,255,0.1)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:14,cursor:"pointer",fontFamily:"inherit"}}>← Volver</button><PinInput title="Panel Dueña" subtitle="Ingresa tu código secreto" color={C.purple} error={error} onPin={handlePin}/></div>);
}

function AgregarStock({onSave,onBack,tiendas,destino}){
  const [tipo,setTipo]=useState("");
  const [bodega,setBodega]=useState(destino||"");
  const [categoria,setCategoria]=useState("");
  const [producto,setProducto]=useState("");
  const [colorBase,setColorBase]=useState("");
  const [estampado,setEstampado]=useState("");
  const [colorAcento,setColorAcento]=useState("");
  const [foto,setFoto]=useState(null);
  const [cantidad,setCantidad]=useState(1);
  const todosProductos=tipo==="joyeria"?JOYERIA_ITEMS:(categoria?(ROPA_ITEMS[categoria]||[]):[]);
  const canSave=tipo&&bodega&&producto&&colorBase&&cantidad&&(tipo==="ropa"||(tipo==="joyeria"&&foto));
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title={destino?`Artículo nuevo · ${destino}`:"Agregar Stock"} color={C.purple} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>¿Qué tipo de artículo?</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
            {[{id:"ropa",label:"👗 Ropa & Accesorios",sub:"Faldas, tops, scrunchies…"},{id:"joyeria",label:"💍 Joyería",sub:"Aros, collares, pulseras…"}].map(t=>(
              <button key={t.id} onClick={()=>{setTipo(t.id);setCategoria("");setProducto("");setFoto(null);}} style={{padding:"16px 12px",borderRadius:14,border:`2px solid ${tipo===t.id?C.purple:C.border}`,background:tipo===t.id?"#F5ECF5":C.white,cursor:"pointer",fontFamily:"inherit",textAlign:"left"}}>
                <div style={{fontSize:14,fontWeight:800,color:tipo===t.id?C.purple:C.text}}>{t.label}</div>
                <div style={{fontSize:11,color:C.muted,marginTop:4}}>{t.sub}</div>
              </button>
            ))}
          </div>
        </div>
        {tipo&&<>
          {!destino&&<div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>¿Dónde entra?</div>
            <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{BODEGAS.map(b=><TagBtn key={b} label={b} active={bodega===b} color={C.purple} bgActive="#F5ECF5" onClick={()=>setBodega(b)}/>)}</div>
          </div>}
          {tipo==="ropa"&&<div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Categoría</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{Object.keys(ROPA_ITEMS).map(cat=><TagBtn key={cat} label={cat} active={categoria===cat} onClick={()=>{setCategoria(cat);setProducto("");}}/>)}</div>
          </div>}
          {(tipo==="joyeria"||(tipo==="ropa"&&categoria))&&<div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Producto</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{todosProductos.map(p=><TagBtn key={p} label={p} active={producto===p} color={C.dark} bgActive="#EEF4F1" onClick={()=>setProducto(p)}/>)}</div>
          </div>}
          {tipo==="joyeria"&&producto&&<div style={sCard()}><FotoInput galeria label="Foto del modelo (obligatoria para joyería)" value={foto} onChange={setFoto} required/></div>}
          {producto&&<div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Color base</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:tipo==="ropa"?16:0}}>{COLORES.map(c=><TagBtn key={c} label={c} active={colorBase===c} onClick={()=>setColorBase(c)}/>)}</div>
            {tipo==="ropa"&&<>
              <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Color acento</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{COLORES.map(c=><TagBtn key={c} label={c} active={colorAcento===c} color={C.gold} bgActive="#FDF5E0" onClick={()=>setColorAcento(c)}/>)}</div>
            </>}
          </div>}
          {producto&&colorBase&&<div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Cantidad</div>
            <div style={{display:"flex",alignItems:"center",gap:20}}>
              <button onClick={()=>setCantidad(q=>Math.max(1,q-1))} style={{...sBtn(C.border),color:C.text,width:48,height:48,borderRadius:12,fontSize:24,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>−</button>
              <div style={{fontSize:36,fontWeight:900,minWidth:60,textAlign:"center"}}>{cantidad}</div>
              <button onClick={()=>setCantidad(q=>q+1)} style={{...sBtn(C.dark),width:48,height:48,borderRadius:12,fontSize:24,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>+</button>
            </div>
          </div>}
          {canSave&&<button onClick={()=>onSave({id:nuevoIdStock(),tipo,bodega,categoria:tipo==="joyeria"?"Joyería":categoria,producto,colorBase,estampado:"-",colorAcento:tipo==="joyeria"?"-":colorAcento,foto,cantidad,ubicacion:bodega,fechaIngreso:new Date()})} style={{...sBtn(C.purple,true),padding:"18px",fontSize:17,borderRadius:16}}>
            ✓ Guardar en {bodega||"bodega"}
          </button>}
        </>}
      </div>
    </div>
  );
}

function EnviarATienda({allStock,tiendas,onSend,onBack}){
  const [tienda,setTienda]=useState("");
  const [bodega,setBodega]=useState("");
  const [cantidades,setCantidades]=useState({});
  const stockBodega=allStock.filter(s=>s.ubicacion===bodega&&s.cantidad>0);
  const total=Object.values(cantidades).reduce((a,b)=>a+b,0);
  const setCant=(id,val)=>{const max=stockBodega.find(s=>s.id===id)?.cantidad||0;setCantidades(p=>({...p,[id]:Math.max(0,Math.min(max,val))}));};
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Enviar a Tienda" color={C.green} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Desde bodega</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{BODEGAS.map(b=><TagBtn key={b} label={b} active={bodega===b} color={C.dark} bgActive="#EEF4F1" onClick={()=>{setBodega(b);setCantidades({});}}/>)}</div>
        </div>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Hacia tienda</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{tiendas.map(t=><TagBtn key={t} label={t} active={tienda===t} color={C.orange} bgActive="#FEF0E8" onClick={()=>setTienda(t)}/>)}</div>
        </div>
        {bodega&&stockBodega.length===0&&<div style={{...sCard(),textAlign:"center",padding:32}}><div style={{fontSize:13,color:C.muted}}>No hay stock en {bodega}.</div></div>}
        {bodega&&stockBodega.length>0&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>¿Qué envías?</div>
          {stockBodega.map(item=>(
            <div key={item.id} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 0",borderBottom:`1px solid ${C.border}`}}>
              {item.foto?<img src={item.foto} alt="" style={{width:48,height:48,borderRadius:10,objectFit:"cover",flexShrink:0}}/>:<div style={{width:48,height:48,borderRadius:10,background:"#F0EDE8",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>{item.tipo==="joyeria"?"💍":"👗"}</div>}
              <div style={{flex:1}}>
                <div style={{fontSize:14,fontWeight:700}}>{item.producto}</div>
                <div style={{fontSize:11,color:C.muted}}>{item.colorBase}{item.estampado&&item.estampado!=="-"?` · ${item.estampado}`:""} · Disp: {item.cantidad}</div>
              </div>
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <button onClick={()=>setCant(item.id,(cantidades[item.id]||0)-1)} style={{...sBtn(C.border),color:C.text,width:32,height:32,borderRadius:8,fontSize:18,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>−</button>
                <div style={{fontSize:18,fontWeight:800,minWidth:28,textAlign:"center"}}>{cantidades[item.id]||0}</div>
                <button onClick={()=>setCant(item.id,(cantidades[item.id]||0)+1)} style={{...sBtn(C.dark),width:32,height:32,borderRadius:8,fontSize:18,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>+</button>
              </div>
            </div>
          ))}
        </div>}
        {tienda&&bodega&&total>0&&<button onClick={()=>onSend(tienda,bodega,cantidades)} style={{...sBtn(C.green,true),padding:"18px",fontSize:17,borderRadius:16}}>✓ Enviar {total} artículo{total!==1?"s":""} a {tienda}</button>}
      </div>
    </div>
  );
}

function TransferirBodega({allStock,onTransfer,onBack}){
  const [desde,setDesde]=useState("");
  const [hacia,setHacia]=useState("");
  const [cantidades,setCantidades]=useState({});
  const stockDesde=allStock.filter(s=>s.ubicacion===desde&&s.cantidad>0);
  const total=Object.values(cantidades).reduce((a,b)=>a+b,0);
  const setCant=(id,val)=>{const max=stockDesde.find(s=>s.id===id)?.cantidad||0;setCantidades(p=>({...p,[id]:Math.max(0,Math.min(max,val))}));};
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Mover entre Bodegas" color={C.purple} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Desde</div>
          <div style={{display:"flex",gap:8}}>{BODEGAS.map(b=><TagBtn key={b} label={b} active={desde===b} color={C.dark} bgActive="#EEF4F1" onClick={()=>{setDesde(b);setCantidades({});}}/>)}</div>
        </div>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Hacia</div>
          <div style={{display:"flex",gap:8}}>{BODEGAS.filter(b=>b!==desde).map(b=><TagBtn key={b} label={b} active={hacia===b} color={C.purple} bgActive="#F5ECF5" onClick={()=>setHacia(b)}/>)}</div>
        </div>
        {desde&&stockDesde.length>0&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>¿Qué transfiero?</div>
          {stockDesde.map(item=>(
            <div key={item.id} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 0",borderBottom:`1px solid ${C.border}`}}>
              {item.foto?<img src={item.foto} alt="" style={{width:44,height:44,borderRadius:8,objectFit:"cover",flexShrink:0}}/>:<div style={{width:44,height:44,borderRadius:8,background:"#F0EDE8",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>{item.tipo==="joyeria"?"💍":"👗"}</div>}
              <div style={{flex:1}}><div style={{fontSize:14,fontWeight:700}}>{item.producto}</div><div style={{fontSize:11,color:C.muted}}>{item.colorBase} · Disp: {item.cantidad}</div></div>
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <button onClick={()=>setCant(item.id,(cantidades[item.id]||0)-1)} style={{...sBtn(C.border),color:C.text,width:30,height:30,borderRadius:8,fontSize:16,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>−</button>
                <div style={{fontSize:16,fontWeight:800,minWidth:24,textAlign:"center"}}>{cantidades[item.id]||0}</div>
                <button onClick={()=>setCant(item.id,(cantidades[item.id]||0)+1)} style={{...sBtn(C.dark),width:30,height:30,borderRadius:8,fontSize:16,padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}>+</button>
              </div>
            </div>
          ))}
        </div>}
        {desde&&hacia&&total>0&&<button onClick={()=>onTransfer(desde,hacia,cantidades)} style={{...sBtn(C.purple,true),padding:"18px",fontSize:17,borderRadius:16}}>✓ Mover {total} artículo{total!==1?"s":""} a {hacia}</button>}
      </div>
    </div>
  );
}

function Contador({valor,onChange,max}){
  const btn={width:40,height:40,borderRadius:10,fontSize:22,padding:0,display:"flex",alignItems:"center",justifyContent:"center",border:"none",cursor:"pointer",fontFamily:"inherit"};
  return(
    <div style={{display:"flex",alignItems:"center",gap:8}}>
      <button onClick={()=>onChange(Math.max(0,valor-1))} style={{...btn,background:C.border,color:C.text}}>−</button>
      <div style={{fontSize:22,fontWeight:900,minWidth:34,textAlign:"center"}}>{valor}</div>
      <button onClick={()=>onChange(max!=null?Math.min(max,valor+1):valor+1)} style={{...btn,background:C.dark,color:C.white}}>+</button>
    </div>
  );
}

function FilaArticulo({item,derecha}){
  return(
    <div style={sCard({padding:14})}><div style={{display:"flex",gap:12,alignItems:"center"}}>
      {item.foto?<img src={item.foto} alt="" style={{width:50,height:50,borderRadius:10,objectFit:"cover",flexShrink:0}}/>:<div style={{width:50,height:50,borderRadius:10,background:"#F0EDE8",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>{item.tipo==="joyeria"?"💍":"👗"}</div>}
      <div style={{flex:1,minWidth:0}}><div style={{fontSize:14,fontWeight:800}}>{item.producto}{(tieneVersion(item.categoria)||item.version)&&<span style={{color:C.purple}}> · {nombreVersion(item.version)}</span>}</div><div style={{fontSize:12,color:C.muted}}>{item.colorBase}{item.estampado&&item.estampado!=="-"?` · ${item.estampado}`:""}{item.colorAcento&&item.colorAcento!=="-"?` · ${item.colorAcento}`:""}</div></div>
      {derecha}
    </div></div>
  );
}

// ─── PLANILLA DE STOCK: ver y corregir todo de una vez, como una hoja de Excel ───
function PlanillaStock({ubicaciones,inicial,quien,allStock,setAllStock,addFlag,onBack,simple=false}){   // simple = vendedoras: un número por producto
  const [ubic,setUbic]=useState(inicial||ubicaciones[0]);
  const base=allStock.filter(s=>s.ubicacion===ubic);
  const [draft,setDraft]=useState({});      // id -> cantidad nueva
  const [nuevos,setNuevos]=useState([]);    // filas agregadas
  const [busca,setBusca]=useState("");
  const [cat,setCat]=useState(""); const [prod,setProd]=useState(""); const [color,setColor]=useState(""); const [acento,setAcento]=useState(""); const [cant,setCant]=useState("1");
  const [estado,setEstado]=useState(null);  // null | "guardando" | {ok,msg}
  const [pendiente,setPendiente]=useState(null); // guardado que falló: se reintenta con el botón
  const reintentar=async()=>{ if(!pendiente)return; setEstado("guardando"); stockDb.silencio=true; const ok=await stockDb.sincronizar(pendiente.prev,allStock); stockDb.silencio=false;
    if(!ok){ setEstado({ok:false,msg:`⚠️ Sigue sin guardarse. Saca una foto de este mensaje y mándasela a Claude. Detalle: ${stockDb.ultimoError||"sin detalle"}`}); return; }
    if(addFlag) addFlag({titulo:`Planilla de stock: ${ubic}`,detalle:`${quien} actualizó ${pendiente.resumen.length} líneas: `+pendiente.resumen.join(" · "),tienda:ubic,nivel:"amarillo"});
    setPendiente(null); setEstado({ok:true,msg:"✓ Ahora sí quedó guardado en el sistema."}); };
  const [modoP,setModoP]=useState("rapido");
  const [verC,setVerC]=useState(""); // "rapido" (producto + cantidad) | "colores"
  const [rapido,setRapido]=useState({});     // "producto|version" -> cantidad sin color
  const catalogo=[...Object.entries(ROPA_ITEMS).flatMap(([c,ps])=>ps.map(p=>({categoria:c,producto:p,tipo:"ropa"}))),...JOYERIA_ITEMS.map(p=>({categoria:"Joyería",producto:p,tipo:"joyeria"}))];
  const kR=(p,v)=>`${p}|${v||""}`;
  const totalProd=p=>base.filter(s=>s.producto===p).reduce((a,s)=>a+s.cantidad,0);
  const filaSurt=(p,v="")=>simple?{cantidad:totalProd(p)}:base.find(s=>s.producto===p&&s.colorBase===SURTIDO&&(s.version||"")===(v||""));
  const valR=(p,v="")=>rapido[kR(p,v)]!==undefined?rapido[kR(p,v)]:(filaSurt(p,v)?.cantidad||0);
  const conColor=p=>simple?0:base.filter(s=>s.producto===p&&s.colorBase!==SURTIDO).reduce((a,s)=>a+(draft[s.id]!==undefined?draft[s.id]:s.cantidad),0);
  const celdasR=catalogo.flatMap(c=>(!simple&&tieneVersion(c.categoria)?VER_IDS:[""]).map(v=>({...c,version:v})));
  const cambiosR=celdasR.filter(c=>rapido[kR(c.producto,c.version)]!==undefined&&rapido[kR(c.producto,c.version)]!==(filaSurt(c.producto,c.version)?.cantidad||0));
  const cambiarUbic=u=>{ if(Object.keys(draft).length||nuevos.length||Object.keys(rapido).length){ if(!window.confirm("Tienes cambios sin guardar. ¿Descartarlos?"))return; } setDraft({});setNuevos([]);setRapido({});setEstado(null);setUbic(u); };
  const esJoy=cat==="Joyería";
  const productos=cat?(esJoy?JOYERIA_ITEMS:(ROPA_ITEMS[cat]||[])):[];
  const val=s=>draft[s.id]!==undefined?draft[s.id]:s.cantidad;
  const setVal=(id,v)=>setDraft(p=>({...p,[id]:Math.max(0,Number.isFinite(v)?v:0)}));
  const filas=[...base].sort((a,b)=>(a.categoria||"Joyería").localeCompare(b.categoria||"Joyería")||(a.producto||"").localeCompare(b.producto||"")||(a.colorBase||"").localeCompare(b.colorBase||""))
    .filter(s=>!busca||`${s.producto} ${s.colorBase} ${s.colorAcento||""} ${s.categoria||""}`.toLowerCase().includes(busca.toLowerCase()));
  const cambios=base.filter(s=>draft[s.id]!==undefined&&draft[s.id]!==s.cantidad);
  const nCambios=cambios.length+nuevos.length+cambiosR.length;
  const agregar=()=>{
    const n=Number(cant)||0; if(!cat||!prod||!color||n<=0)return;
    const item={tipo:esJoy?"joyeria":"ropa",categoria:esJoy?"":cat,producto:prod,colorBase:color,estampado:"-",colorAcento:esJoy?"-":(acento||"-"),foto:null,version:tieneVersion(cat)?verC:""};
    const existe=base.find(s=>mismoArticulo(s,item))||base.find(s=>s.producto===prod&&s.colorBase===color&&(s.colorAcento||"-")===item.colorAcento&&(s.version||"")===item.version);
    if(existe){ setVal(existe.id,val(existe)+n); }
    else{ const ya=nuevos.findIndex(x=>mismoArticulo(x,item)); if(ya>=0)setNuevos(p=>p.map((x,i)=>i===ya?{...x,cantidad:x.cantidad+n}:x)); else setNuevos(p=>[...p,{...item,id:nuevoIdStock(),cantidad:n,ubicacion:ubic,fechaIngreso:new Date()}]); }
    setColor(""); setAcento(""); setCant("1"); setEstado(null);
  };
  const guardar=async()=>{
    if(!nCambios)return;
    setEstado("guardando");
    const resumen=[...cambios.map(s=>`${descArticulo(s)}: ${s.cantidad} → ${draft[s.id]}`),...nuevos.map(s=>`${descArticulo(s)}: nuevo ${s.cantidad}`),...cambiosR.map(c=>`${c.producto}${sufV(c)}: ${filaSurt(c.producto,c.version)?.cantidad||0} → ${rapido[kR(c.producto,c.version)]}`)];
    const nuevosR=cambiosR.filter(c=>!filaSurt(c.producto,c.version)).map((c,k)=>({id:nuevoIdStock(),tipo:c.tipo,categoria:c.tipo==="joyeria"?"":c.categoria,producto:c.producto,version:c.version,colorBase:SURTIDO,estampado:"-",colorAcento:"-",foto:null,cantidad:rapido[kR(c.producto,c.version)],ubicacion:ubic,fechaIngreso:new Date()}));
    // Lo que bajó sin venta (para avisar a la dueña con su valor)
    const bajas=[...cambios.filter(s=>draft[s.id]<s.cantidad).map(s=>({it:s,n:s.cantidad-draft[s.id]})),...cambiosR.filter(c=>rapido[kR(c.producto,c.version)]<(filaSurt(c.producto,c.version)?.cantidad||0)).map(c=>({it:c,n:(filaSurt(c.producto,c.version)?.cantidad||0)-rapido[kR(c.producto,c.version)]}))];
    const nBajas=bajas.reduce((a,b)=>a+b.n,0), valorBajas=bajas.reduce((a,b)=>a+b.n*precioDe(b.it),0);
    const snap=allStock; stockDb.silencio=true;
    const ok=await setAllStock(prev=>{ const u=[...prev.map(s=>{ if(s.ubicacion!==ubic)return s; if(draft[s.id]!==undefined)return {...s,cantidad:draft[s.id]}; if(!simple&&s.colorBase===SURTIDO&&rapido[kR(s.producto,s.version)]!==undefined)return {...s,cantidad:rapido[kR(s.producto,s.version)]}; return s; }),...nuevos,...(simple?[]:nuevosR)].filter(s=>s.cantidad>0); if(!simple)return u; let w=u; cambiosR.forEach(c=>{ w=ajustarTotal(w,ubic,c.producto,rapido[kR(c.producto,"")],{tipo:c.tipo,categoria:c.tipo==="joyeria"?"":c.categoria}); }); return w; });
    stockDb.silencio=false;
    if(ok===false){ setPendiente({prev:snap,resumen}); setDraft({}); setNuevos([]); setRapido({}); setEstado({ok:false,msg:`⚠️ El sistema no aceptó los cambios. Saca una foto de este mensaje y mándasela a Claude. Detalle: ${stockDb.ultimoError||"sin detalle"}`}); return; }
    if(addFlag) addFlag({titulo:nBajas>0?`Planilla de stock: ${ubic} · bajaron ${nBajas} sin venta${valorBajas?` (${fmt(valorBajas)})`:""}`:`Planilla de stock: ${ubic}`,detalle:`${quien} actualizó ${resumen.length} ${resumen.length===1?"línea":"líneas"}: `+resumen.join(" · "),tienda:ubic,nivel:nBajas>0?"rojo":"amarillo"});
    setDraft({}); setNuevos([]); setRapido({});
    setEstado({ok:true,msg:`✓ Guardado: ${resumen.length} ${resumen.length===1?"cambio":"cambios"} en ${ubic}.`});
  };
  const sel={...sInput,padding:"10px 8px",fontSize:14,minWidth:0};
  const total=filas.reduce((a,s)=>a+val(s),0)+nuevos.reduce((a,s)=>a+s.cantidad,0);
  const cel={width:34,height:34,borderRadius:8,border:"none",fontSize:18,cursor:"pointer",fontFamily:"inherit",padding:0};
  const Fila=({s,nuevo})=>{ const v=nuevo?s.cantidad:val(s); const cambio=!nuevo&&v!==s.cantidad; return(
    <div style={{display:"flex",alignItems:"center",gap:6,padding:"7px 10px",borderBottom:`1px solid ${C.border}`,background:nuevo?"#E8F5EE":cambio?"#FFF4E5":C.white}}>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:13,fontWeight:700,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{s.producto}</div>
        <div style={{fontSize:11,color:C.muted}}>{s.colorBase}{s.colorAcento&&s.colorAcento!=="-"?` / ${s.colorAcento}`:""}{nuevo?" · nuevo":cambio?` · antes ${s.cantidad}`:""}</div>
      </div>
      {nuevo?<><div style={{fontSize:17,fontWeight:900,width:44,textAlign:"center"}}>{v}</div><button onClick={()=>setNuevos(p=>p.filter(x=>x.id!==s.id))} style={{...cel,background:C.border,fontSize:13}}>✕</button></>
      :<><button onClick={()=>setVal(s.id,v-1)} style={{...cel,background:C.border}}>−</button>
        <input type="number" inputMode="numeric" value={v} onChange={e=>setVal(s.id,parseInt(e.target.value||"0",10))} onFocus={e=>e.target.select()} style={{width:46,height:34,textAlign:"center",fontSize:17,fontWeight:900,border:`1.5px solid ${cambio?C.orange:C.border}`,borderRadius:8,fontFamily:"inherit",padding:0,background:C.white,color:C.text}}/>
        <button onClick={()=>setVal(s.id,v+1)} style={{...cel,background:C.dark,color:C.white}}>+</button></>}
    </div>);};
  let ultCat=null;
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:110}}>
      <Header title="📝 Planilla de stock" subtitle={ubic} color={C.dark} onBack={()=>{ if(nCambios&&!window.confirm("Tienes cambios sin guardar. ¿Salir sin guardar?"))return; onBack(); }}/>
      <div style={{padding:"16px 14px 0"}}>
        {ubicaciones.length>1&&<div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:12}}>{ubicaciones.map(u=><TagBtn key={u} label={u} active={ubic===u} color={C.dark} bgActive="#EEF4F1" onClick={()=>cambiarUbic(u)}/>)}</div>}
        {!simple&&<div style={{display:"flex",gap:6,marginBottom:12}}>
          {[["rapido","⚡ Rápido: producto y cantidad"],["colores","🎨 Con colores"]].map(([id,l])=>(<button key={id} onClick={()=>setModoP(id)} style={{flex:1,padding:"10px 6px",borderRadius:10,border:`2px solid ${modoP===id?C.orange:C.border}`,background:modoP===id?C.orange:C.white,color:modoP===id?C.white:C.text,fontFamily:"inherit",fontSize:13,fontWeight:700,cursor:"pointer"}}>{l}</button>))}
        </div>}
        {(()=>{ const items=allStock.filter(x=>x.ubicacion===ubic&&x.cantidad>0); const v=valorStock(items); const sinPrecio=items.filter(x=>!precioDe(x)).length; return(<div style={{...sCard({padding:12,background:C.dark}),color:C.white}}>
          <div style={{fontSize:11,opacity:0.6,textTransform:"uppercase",fontWeight:700}}>Valor del stock en {ubic}</div>
          <div style={{fontSize:22,fontWeight:900,color:C.gold}}>{fmt(v)}</div>
          <div style={{fontSize:11,opacity:0.7}}>{items.reduce((a,x)=>a+x.cantidad,0)} unidades{sinPrecio?` · ${sinPrecio} líneas sin precio en la lista`:""}</div>
        </div>); })()}
        {modoP==="rapido"&&<>
          <div style={{fontSize:12,color:C.muted,marginBottom:8,lineHeight:1.5}}>Escribe cuántas hay de cada producto, sin separar por color.{!simple&&<> La ropa tiene tres columnas: {VER_IDS.map(nombreVersion).join(", ")}.</>} Deja en 0 lo que no hay.</div>
          <input style={{...sInput,marginBottom:10}} placeholder="🔍 Buscar producto…" value={busca} onChange={e=>setBusca(e.target.value)}/>
          <div style={{borderRadius:12,overflow:"hidden",border:`1px solid ${C.border}`,marginBottom:12}}>
            {(()=>{ let uc=null; return catalogo.filter(c=>!busca||c.producto.toLowerCase().includes(busca.toLowerCase())).map(c=>{ const h=c.categoria!==uc; uc=c.categoria; const vers=!simple&&tieneVersion(c.categoria)?VER_IDS:[""]; const cc=conColor(c.producto);
              const camb=vers.some(v=>rapido[kR(c.producto,v)]!==undefined&&valR(c.producto,v)!==(filaSurt(c.producto,v)?.cantidad||0));
              const caja=v=>{ const val=valR(c.producto,v); const antes=filaSurt(c.producto,v)?.cantidad||0; const ch=rapido[kR(c.producto,v)]!==undefined&&val!==antes; return(
                <input type="number" inputMode="numeric" value={val} onChange={e=>{const n=parseInt(e.target.value||"0",10);setRapido(p=>({...p,[kR(c.producto,v)]:Math.max(0,Number.isFinite(n)?n:0)}));}} onFocus={e=>e.target.select()} title={ch?`antes ${antes}`:""} style={{width:50,height:34,textAlign:"center",fontSize:17,fontWeight:900,border:`1.5px solid ${ch?C.orange:C.border}`,borderRadius:8,fontFamily:"inherit",padding:0,background:C.white,color:C.text}}/>); };
              return(<div key={c.producto}>
              {h&&<div style={{background:"#F0EDE8",padding:"5px 10px",fontSize:11,fontWeight:800,color:C.muted,textTransform:"uppercase",letterSpacing:"1px",display:"flex",justifyContent:"space-between"}}><span>{c.categoria}</span>{!simple&&tieneVersion(c.categoria)&&<span style={{display:"flex",gap:6}}>{VER_IDS.map(v=><span key={v||"n"} style={{width:50,textAlign:"center",color:v==="unica"?C.purple:undefined}}>{cortoV(v)}</span>)}</span>}</div>}
              <div style={{display:"flex",alignItems:"center",gap:6,padding:"7px 10px",borderBottom:`1px solid ${C.border}`,background:camb?"#FFF4E5":C.white}}>
                <div style={{flex:1,minWidth:0}}><div style={{fontSize:13,fontWeight:700}}>{c.producto}</div>{cc>0&&<div style={{fontSize:11,color:C.muted}}>+ {cc} cargados con color</div>}</div>
                {vers.length>1?<>{vers.map(v=><span key={v||"n"}>{caja(v)}</span>)}</>:<>
                  <button onClick={()=>setRapido(p=>({...p,[kR(c.producto,"")]:Math.max(0,valR(c.producto)-1)}))} style={{...cel,background:C.border}}>−</button>
                  {caja("")}
                  <button onClick={()=>setRapido(p=>({...p,[kR(c.producto,"")]:valR(c.producto)+1}))} style={{...cel,background:C.dark,color:C.white}}>+</button></>}
              </div>
            </div>);}); })()}
          </div>
        </>}
        {modoP==="colores"&&<>
        <div style={sCard({padding:12})}>
          <div style={{fontSize:14,fontWeight:800,marginBottom:8}}>➕ Agregar artículo</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
            <select style={sel} value={cat} onChange={e=>{setCat(e.target.value);setProd("");}}><option value="">Categoría…</option>{[...Object.keys(ROPA_ITEMS),"Joyería"].map(c=><option key={c}>{c}</option>)}</select>
            <select style={sel} value={prod} onChange={e=>setProd(e.target.value)} disabled={!cat}><option value="">Producto…</option>{productos.map(p=><option key={p}>{p}</option>)}</select>
            <select style={sel} value={color} onChange={e=>setColor(e.target.value)}><option value="">Color…</option>{COLORES.map(c=><option key={c}>{c}</option>)}</select>
            {!esJoy?<select style={sel} value={acento} onChange={e=>setAcento(e.target.value)}><option value="">Acento (opcional)</option>{COLORES.map(c=><option key={c}>{c}</option>)}</select>:<div/>}
          </div>
          {tieneVersion(cat)&&<div style={{display:"flex",gap:6,marginTop:6}}>{VER_IDS.map(v=>[v,nombreVersion(v)]).map(([v,l])=><TagBtn key={v||"n"} label={l} active={verC===v} color={C.purple} bgActive="#F3EEF8" onClick={()=>setVerC(v)}/>)}</div>}
          <div style={{display:"flex",gap:6,marginTop:6}}>
            <input type="number" inputMode="numeric" style={{...sel,width:80,flex:"none",textAlign:"center"}} value={cant} onChange={e=>setCant(e.target.value)} onFocus={e=>e.target.select()}/>
            <button onClick={agregar} disabled={!cat||!prod||!color} style={{...sBtn(cat&&prod&&color?C.green:C.border),flex:1,padding:"10px",fontSize:15,opacity:cat&&prod&&color?1:0.6}}>+ Agregar</button>
          </div>
          <div style={{fontSize:11,color:C.muted,marginTop:6}}>La categoría y el producto quedan elegidos: así cargas varios colores seguidos.</div>
        </div>
        <input style={{...sInput,marginBottom:10}} placeholder="🔍 Buscar en la planilla…" value={busca} onChange={e=>setBusca(e.target.value)}/>
        <div style={{fontSize:12,color:C.muted,marginBottom:6,fontWeight:600}}>{total} unidades · {filas.length+nuevos.length} líneas · toca el número para escribirlo</div>
        <div style={{borderRadius:12,overflow:"hidden",border:`1px solid ${C.border}`,marginBottom:12}}>
          {nuevos.map(s=><div key={s.id}>{Fila({s,nuevo:true})}</div>)}
          {filas.map(s=>{ const c=s.categoria||(s.tipo==="joyeria"?"Joyería":"Otros"); const h=c!==ultCat; ultCat=c; return(<div key={s.id}>{h&&<div style={{background:"#F0EDE8",padding:"5px 10px",fontSize:11,fontWeight:800,color:C.muted,textTransform:"uppercase",letterSpacing:"1px"}}>{c}</div>}{Fila({s})}</div>);})}
          {filas.length+nuevos.length===0&&<div style={{padding:24,textAlign:"center",fontSize:13,color:C.muted,background:C.white}}>{busca?"Nada coincide con la búsqueda.":`No hay stock en ${ubic}. Agrega artículos arriba.`}</div>}
        </div>
        </>}
        {estado&&estado!=="guardando"&&<div style={{background:estado.ok?"#E8F5EE":"#FDECEA",color:estado.ok?C.green:C.red,borderRadius:12,padding:"12px 14px",fontSize:14,fontWeight:600}}>{estado.msg}</div>}
      </div>
      <div style={{position:"fixed",left:0,right:0,bottom:0,padding:"12px 14px 18px",background:"rgba(247,243,238,0.96)",borderTop:`1px solid ${C.border}`,maxWidth:480,margin:"0 auto"}}>
        {pendiente?<button onClick={reintentar} disabled={estado==="guardando"} style={{...sBtn(C.red,true),padding:"16px",fontSize:16,borderRadius:14}}>{estado==="guardando"?"Guardando…":"↻ Reintentar guardar"}</button>:
        <button onClick={guardar} disabled={!nCambios||estado==="guardando"} style={{...sBtn(nCambios?C.green:C.border,true),padding:"16px",fontSize:16,borderRadius:14,opacity:nCambios?1:0.7}}>{estado==="guardando"?"Guardando…":nCambios?`✓ Guardar ${nCambios} ${nCambios===1?"cambio":"cambios"}`:"Sin cambios"}</button>}
      </div>
    </div>
  );
}

function StockTienda({tienda,seller,allStock,setAllStock,addFlag,onBack}){
  const [modo,setModo]=useState("ver");
  const [filtro,setFiltro]=useState("todo");
  const [bodega,setBodega]=useState("");
  const [recibir,setRecibir]=useState({});
  const [conteo,setConteo]=useState({});
  const [msg,setMsg]=useState("");
  const enTienda=allStock.filter(s=>s.ubicacion===tienda&&s.cantidad>0);
  const esOutlet=s=>s.categoria==="Outlet";
  const stock=enTienda.filter(s=>filtro==="todo"||(filtro==="outlet"?esOutlet(s):(s.tipo===filtro&&!esOutlet(s))));
  const enBodega=allStock.filter(s=>s.ubicacion===bodega&&s.cantidad>0);
  const totalRecibir=Object.values(recibir).reduce((a,b)=>a+b,0);
  const volver=()=>{setModo("ver");setBodega("");setRecibir({});setConteo({});};

  const guardarRecepcion=()=>{
    setAllStock(prev=>{
      let u=prev.map(s=>({...s}));
      Object.entries(recibir).forEach(([id,cant],k)=>{
        if(cant<=0)return;
        const orig=u.find(s=>s.id===id); if(!orig)return;
        orig.cantidad-=cant;
        const dest=u.find(s=>s.ubicacion===tienda&&mismoArticulo(s,orig));
        if(dest)dest.cantidad+=cant;
        else u.push({...orig,id:nuevoIdStock(),cantidad:cant,ubicacion:tienda,fechaIngreso:new Date()});
      });
      return u.filter(s=>s.cantidad>0);
    });
    setMsg(`✓ ${totalRecibir} artículo${totalRecibir===1?"":"s"} recibido${totalRecibir===1?"":"s"} y descontado${totalRecibir===1?"":"s"} de ${bodega}.`);
    volver();
  };

  // Conteo a ciegas: la vendedora no ve el número del sistema; la app compara con lo que debería haber (stock − ventas + recibido)
  const empezarConteo=()=>{setConteo({});setMsg("");setModo("contar");};
  const guardarConteo=()=>{
    const vacios=enTienda.filter(s=>conteo[s.id]===undefined||conteo[s.id]==="");
    if(vacios.length&&!window.confirm(`Te faltan ${vacios.length} ${vacios.length===1?"línea":"líneas"} por contar. ¿Las guardo como 0 (no hay ninguna)?`))return;
    const cnt=s=>Number(conteo[s.id]||0);
    const difs=enTienda.filter(s=>cnt(s)!==s.cantidad);
    const faltan=difs.filter(s=>cnt(s)<s.cantidad), sobran=difs.filter(s=>cnt(s)>s.cantidad);
    const nFaltan=faltan.reduce((a,s)=>a+s.cantidad-cnt(s),0), valorFaltan=faltan.reduce((a,s)=>a+(s.cantidad-cnt(s))*precioDe(s),0);
    const nSobran=sobran.reduce((a,s)=>a+cnt(s)-s.cantidad,0);
    if(difs.length){
      setAllStock(prev=>prev.map(s=>s.ubicacion===tienda&&enTienda.some(e=>e.id===s.id)?{...s,cantidad:cnt(s)}:s).filter(s=>s.cantidad>0));
      const linea=s=>`${descArticulo(s)}: debería haber ${s.cantidad}, contó ${cnt(s)} (${cnt(s)-s.cantidad>0?"+":""}${cnt(s)-s.cantidad})`;
      addFlag({titulo:nFaltan?`Faltan ${nFaltan} ${nFaltan===1?"prenda":"prendas"} en ${tienda}${valorFaltan?` · ${fmt(valorFaltan)}`:""}`:`Sobran ${nSobran} en ${tienda} (conteo)`,
        detalle:`Conteo de ${seller}. `+(faltan.length?"FALTAN: "+faltan.map(linea).join(" · ")+". ":"")+(sobran.length?"SOBRAN: "+sobran.map(linea).join(" · "):""),tienda,nivel:nFaltan?"rojo":"amarillo"});
      setMsg(`Conteo guardado. ${nFaltan?`Faltan ${nFaltan}`:""}${nFaltan&&nSobran?" y ":""}${nSobran?`sobran ${nSobran}`:""} respecto a las ventas registradas: se avisó a la dueña. Si olvidaste registrar una venta, regístrala ahora.`);
    }else setMsg("✓ Conteo guardado: todo cuadra con las ventas.");
    volver();
  };

  if(modo==="contar")return <ConteoRapido tienda={tienda} seller={seller} allStock={allStock} setAllStock={setAllStock} addFlag={addFlag} onBack={m=>{setModo("ver");setMsg(m||"");}}/>;
  if(modo==="planilla")return <PlanillaStock ubicaciones={[tienda]} inicial={tienda} quien={seller} allStock={allStock} setAllStock={setAllStock} addFlag={addFlag} simple onBack={()=>setModo("ver")}/>;
  if(modo==="nuevo")return <AgregarStock destino={tienda} onBack={()=>setModo("recibir")} onSave={item=>{
    setAllStock(prev=>[...prev,{...item,ubicacion:tienda}]);
    addFlag({titulo:"Artículo nuevo ingresado en tienda",detalle:`${seller} ingresó ${item.cantidad} × ${descArticulo(item)} directo en ${tienda} (no venía de bodega en el sistema). Revisa el stock de bodega.`,tienda,nivel:"amarillo"});
    setMsg(`✓ ${item.cantidad} × ${item.producto} agregado a ${tienda}.`);volver();
  }}/>;

  if(modo==="recibir")return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Recibir stock" subtitle={tienda} onBack={volver}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>¿De qué bodega viene?</div>
          <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Lo que marques se suma a {tienda} y se descuenta de la bodega.</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{BODEGAS.map(b=><TagBtn key={b} label={b} active={bodega===b} color={C.dark} bgActive="#EEF4F1" onClick={()=>{setBodega(b);setRecibir({});}}/>)}</div>
        </div>
        {bodega&&enBodega.length===0&&<div style={{...sCard(),textAlign:"center",padding:28}}><div style={{fontSize:13,color:C.muted}}>No hay stock registrado en {bodega}.</div></div>}
        {bodega&&enBodega.map(item=><FilaArticulo key={item.id} item={item} derecha={<div style={{textAlign:"right"}}><div style={{fontSize:11,color:C.muted,marginBottom:4}}>hay {item.cantidad}</div><Contador valor={recibir[item.id]||0} max={item.cantidad} onChange={v=>setRecibir(p=>({...p,[item.id]:v}))}/></div>}/>)}
        {totalRecibir>0&&<button onClick={guardarRecepcion} style={{...sBtn(C.green,true),padding:"18px",fontSize:17,borderRadius:16,marginBottom:14}}>✓ Recibí {totalRecibir} artículo{totalRecibir===1?"":"s"}</button>}
        <button onClick={()=>setModo("nuevo")} style={{...sBtn(C.white,true),color:C.purple,border:`2px dashed ${C.purple}`,fontSize:14}}>¿No está en la lista? Agregar artículo nuevo</button>
        <div style={{fontSize:12,color:C.muted,marginTop:8,textAlign:"center"}}>Si agregas un artículo nuevo, la dueña recibe un aviso.</div>
      </div>
    </div>
  );

  if(modo==="contar")return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Contar stock" subtitle={tienda} onBack={volver}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={{...sCard(),background:"#FEF8F3"}}><div style={{fontSize:13,lineHeight:1.5}}>Cuenta cada artículo y escribe cuántos hay de verdad. La app lo compara con lo que debería haber según las ventas registradas, y la dueña recibe un aviso si algo no cuadra.</div></div>
        {enTienda.length===0&&<div style={{...sCard(),textAlign:"center",padding:28}}><div style={{fontSize:13,color:C.muted}}>No hay stock registrado. Usa "Recibir stock" primero.</div></div>}
        {enTienda.map(item=><FilaArticulo key={item.id} item={item} derecha={<input type="number" inputMode="numeric" placeholder="?" value={conteo[item.id]??""} onChange={e=>{const v=e.target.value;setConteo(p=>({...p,[item.id]:v===""?"":Math.max(0,parseInt(v,10)||0)}));}} style={{width:64,height:44,textAlign:"center",fontSize:20,fontWeight:900,border:`2px solid ${conteo[item.id]===undefined||conteo[item.id]===""?C.border:C.green}`,borderRadius:10,fontFamily:"inherit",padding:0,background:C.white,color:C.text}}/>}/>)}
        {enTienda.length>0&&<button onClick={guardarConteo} style={{...sBtn(C.green,true),padding:"18px",fontSize:17,borderRadius:16}}>✓ Guardar conteo</button>}
      </div>
    </div>
  );

  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title={`Stock · ${tienda}`} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <button onClick={()=>{setMsg("");setModo("planilla");}} style={{...sBtn(C.orange,true),borderRadius:14,padding:"16px",fontSize:16,marginBottom:10}}>📝 Abrir planilla de stock</button>
        <div style={{fontSize:12,color:C.muted,textAlign:"center",marginBottom:12}}>Ve todo tu stock y corrige o agrega lo que quieras, como en Excel.</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:16}}>
          <button onClick={()=>{setMsg("");setModo("recibir");}} style={{...sBtn(C.green,true),borderRadius:12,padding:"14px 8px",fontSize:13,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}><span style={{fontSize:20}}>📥</span>Recibir stock</button>
          <button onClick={empezarConteo} style={{...sBtn(C.dark,true),borderRadius:12,padding:"14px 8px",fontSize:13,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}><span style={{fontSize:20}}>🔢</span>Contar stock</button>
        </div>
        {msg&&<div style={{background:"#E8F5EE",color:C.green,borderRadius:12,padding:"12px 14px",fontSize:14,fontWeight:600,marginBottom:14}}>{msg}</div>}
        <div style={{display:"flex",gap:8,marginBottom:16,flexWrap:"wrap"}}>
          {[{id:"todo",label:"Todo"},{id:"ropa",label:"👗 Ropa"},{id:"joyeria",label:"💍 Joyería"},{id:"outlet",label:"🏷️ Outlet"}].map(f=>(<TagBtn key={f.id} label={f.label} active={filtro===f.id} onClick={()=>setFiltro(f.id)}/>))}
        </div>
        <div style={{fontSize:13,color:C.muted,marginBottom:12,fontWeight:600}}>{stock.reduce((a,i)=>a+i.cantidad,0)} unidades · {stock.length} modelos</div>
        {stock.length===0?<div style={{...sCard(),textAlign:"center",padding:40}}><div style={{fontSize:13,color:C.muted}}>No hay stock registrado para esta tienda.</div></div>
          :stock.map(item=><FilaArticulo key={item.id} item={item} derecha={<div style={{fontSize:22,fontWeight:900,color:C.dark}}>{item.cantidad}</div>}/>)}
      </div>
    </div>
  );
}

// ─── REPOSICIÓN: qué llevar a cada tienda, con las fotos de los estampados vendidos ───
const TODAS="Todas las tiendas";
function Reposicion({tiendas,allStock}){
  const [tienda,setTienda]=useState(tiendas[0]||"");
  const [dias,setDias]=useState(7);
  const [desdeTxt,setDesdeTxt]=useState("");
  const [ventas,setVentas]=useState(null);
  const [error,setError]=useState("");
  const [grande,setGrande]=useState(null);
  const todas=tienda===TODAS;
  const desde=(()=>{ if(desdeTxt)return new Date(desdeTxt+"T00:00:00"); if(dias>=9999)return new Date(2020,0,1); const d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()-(dias-1)); return d; })();
  const desdeKey=desde.getTime();
  const [fotos,setFotos]=useState({});
  const [faltanFotos,setFaltanFotos]=useState(0);
  useEffect(()=>{
    if(!tienda)return; let vivo=true;
    setVentas(null); setError(""); setFotos({});
    (async()=>{
      const r=await ventasApi.ventasTienda(tienda,desde);
      if(!vivo)return;
      if(r===null){ setError("No se pudo cargar la lista. Revisa la conexión y vuelve a tocar la tienda."); setVentas([]); return; }
      setVentas(r);
      const ids=r.map(v=>v.id).filter(Boolean); let fallidas=0;
      for(let i=0;i<ids.length;i+=6){
        const lote=ids.slice(i,i+6);
        let f=await ventasApi.fotosPorId(lote);
        if(f===null) f=await ventasApi.fotosPorId(lote);
        if(!vivo)return;
        if(f===null){ fallidas+=lote.length; continue; }
        setFotos(p=>{const n={...p}; lote.forEach(id=>{n[id]=null;}); f.forEach(x=>{n[x.id]=x.foto||null;}); return n;});
      }
      setFaltanFotos(fallidas);
    })();
    return ()=>{vivo=false;};
  },[tienda,desdeKey]); // eslint-disable-line
  const grupos=(()=>{ const m=new Map(); (ventas||[]).forEach(v=>{ const k=`${v.categoria||""}|${v.producto}|${v.version||""}|${v.colorBase||""}`; if(!m.has(k))m.set(k,{categoria:v.categoria,producto:v.producto,version:v.version||"",colorBase:v.colorBase,ventas:[]}); m.get(k).ventas.push(v); }); return [...m.values()].sort((a,b)=>b.ventas.length-a.ventas.length||(a.producto||"").localeCompare(b.producto||"")); })();
  const enBodega=g=>allStock.filter(i=>BODEGAS.includes(i.ubicacion)&&i.producto===g.producto&&(i.colorBase===g.colorBase||i.colorBase===SURTIDO)).reduce((a,i)=>a+(i.cantidad||0),0);
  const enTienda=g=>allStock.filter(i=>i.ubicacion===tienda&&i.producto===g.producto&&(i.colorBase===g.colorBase||i.colorBase===SURTIDO)).reduce((a,i)=>a+(i.cantidad||0),0);
  const total=(ventas||[]).length;
  return(<>
    {grande&&<div onClick={()=>setGrande(null)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.88)",zIndex:50,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:16}}>
      <img src={grande.foto} alt="" style={{maxWidth:"100%",maxHeight:"80vh",borderRadius:12}}/>
      <div style={{color:C.white,marginTop:12,fontSize:14,textAlign:"center"}}>{grande.producto} · {grande.colorBase}{grande.colorAcento&&grande.colorAcento!=="-"?` / ${grande.colorAcento}`:""}<br/><span style={{opacity:0.7}}>{fechaVenta(grande)?fmtDate(fechaVenta(grande)):""} · {grande.vendedora} · {fmt(grande.precio)}</span></div>
      <div style={{color:"rgba(255,255,255,0.6)",fontSize:12,marginTop:10}}>Toca para cerrar</div>
    </div>}
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🚚 ¿Qué llevar a la tienda?</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Todo lo que se vendió en la tienda, con la foto de cada estampado, para reponer.</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:10}}>{[...tiendas,TODAS].map(t=><TagBtn key={t} label={t===TODAS?"🌎 Todas (para análisis)":t} active={tienda===t} color={C.dark} bgActive="#EEF4F1" onClick={()=>setTienda(t)}/>)}</div>
      {todas&&<div style={{fontSize:12,color:C.muted,marginBottom:10,lineHeight:1.5}}>📸 Informe de estampados: todo lo vendido en todas las tiendas. Guárdalo como PDF y súbelo a Claude para analizar qué estampados y colores se venden más.</div>}
      <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6}}>Vendido en</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:10}}>{[[1,"Hoy"],[3,"Últimos 3 días"],[7,"Última semana"],[14,"2 semanas"],[30,"Último mes"],[9999,"Toda la temporada"]].map(([d,l])=><TagBtn key={d} label={l} active={!desdeTxt&&dias===d} onClick={()=>{setDesdeTxt("");setDias(d);}}/>)}</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:4}}>…o desde mi última visita:</div>
      <input type="date" style={{...sInput,padding:"10px 12px"}} value={desdeTxt} onChange={e=>setDesdeTxt(e.target.value)}/>
    </div>
    {ventas===null?<div style={{...sCard(),textAlign:"center",padding:30,color:C.muted,fontSize:13}}>Cargando…</div>
    :<>
      {error&&<div style={{...sCard(),color:C.red,fontSize:14}}>{error}</div>}
      {faltanFotos>0&&<div style={{...sCard(),color:C.gold,fontSize:13}}>No se pudieron cargar {faltanFotos} fotos (señal débil). Vuelve a tocar la tienda para reintentar.</div>}
      <div style={sCard({background:C.dark})}>
        <div style={{fontSize:12,color:"rgba(255,255,255,0.6)",textTransform:"uppercase",fontWeight:700}}>{todas?"Vendido en todas las tiendas":`Para llevar a ${tienda}`}</div>
        <div style={{fontSize:26,fontWeight:900,color:C.white}}>{total} {total===1?"artículo":"artículos"}</div>
        <div style={{fontSize:13,color:"rgba(255,255,255,0.7)"}}>{dias>=9999&&!desdeTxt?"Toda la temporada":`Vendidos desde el ${desde.toLocaleDateString("es-CL",{day:"numeric",month:"long"})}`} · {grupos.length} modelos</div>
        {total>0&&<button onClick={()=>window.print()} style={{...sBtn(C.gold),marginTop:12,padding:"10px 14px",fontSize:14}}>🖨️ Imprimir o guardar PDF</button>}
      </div>
      {total===0&&!error&&<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:14}}>No hay ventas en {tienda} en ese período.</div>}
      {grupos.map((g,i)=>{ const b=enBodega(g); const t=enTienda(g); return(
        <div key={i} style={sCard({padding:14})}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:10}}>
            <div style={{minWidth:0}}><div style={{fontSize:15,fontWeight:800}}>{g.producto}{(tieneVersion(g.categoria)||g.version)&&<span style={{color:C.purple}}> · {nombreVersion(g.version)}</span>}</div><div style={{fontSize:13,color:C.muted}}>{g.colorBase} · {g.categoria}</div></div>
            <div style={{textAlign:"right",flexShrink:0}}><div style={{fontSize:22,fontWeight:900,color:C.orange}}>{g.ventas.length}</div><div style={{fontSize:10,color:C.muted,textTransform:"uppercase",fontWeight:700}}>vendidos</div></div>
          </div>
          {!todas&&<div style={{fontSize:12,marginBottom:10,color:C.muted}}>Quedan en {tienda}: <b style={{color:C.text}}>{t}</b> · En bodega: <b style={{color:b>0?C.green:C.red}}>{b}</b>{b===0?" (hay que comprar)":""}</div>}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            {g.ventas.map((v0,j)=>{ const cargada=v0.id in fotos; const v={...v0,foto:fotos[v0.id]||v0.foto}; return v.foto
              ?<div key={j} onClick={()=>setGrande(v)} style={{cursor:"pointer"}}><img src={v.foto} alt="" style={{width:"100%",aspectRatio:"1",objectFit:"cover",borderRadius:10,display:"block"}}/><div style={{fontSize:10,color:C.muted,marginTop:2,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{todas?v.tienda+" · ":""}{v.colorAcento&&v.colorAcento!=="-"?v.colorAcento+" · ":""}{fechaVenta(v)?fechaVenta(v).toLocaleDateString("es-CL",{day:"numeric",month:"short"}):""}</div></div>
              :<div key={j} style={{aspectRatio:"1",borderRadius:10,background:"#F0EDE8",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:C.muted,textAlign:"center",padding:4}}>{cargada||faltanFotos?"Sin foto":"Cargando…"}</div>;})}
          </div>
        </div>
      );})}
    </>}
  </>);
}

// ─── CONTEO RÁPIDO (a ciegas): producto + cantidad, como la planilla rápida ───
function ConteoRapido({tienda,seller,allStock,setAllStock,addFlag,onBack}){
  const [cnt,setCnt]=useState({});
  const [busca,setBusca]=useState("");
  const [guardando,setGuardando]=useState(false);
  const [error,setError]=useState("");
  const [aviso,setAviso]=useState(0);   // productos sin contar: se pregunta en pantalla (algunos navegadores bloquean los avisos emergentes)
  const k=(p,v)=>`${p}|${v||""}`;
  const catalogo=[...Object.entries(ROPA_ITEMS).flatMap(([c,ps])=>ps.map(p=>({categoria:c,producto:p,tipo:"ropa"}))),...JOYERIA_ITEMS.map(p=>({categoria:"Joyería",producto:p,tipo:"joyeria"}))];
  const enTienda=allStock.filter(s=>s.ubicacion===tienda&&s.cantidad>0);
  const esperado=p=>enTienda.filter(s=>s.producto===p).reduce((a,s)=>a+s.cantidad,0);   // vendedoras: un número por producto (todos los grupos juntos)
  const otros=[...new Set(enTienda.filter(s=>!catalogo.some(c=>c.producto===s.producto)).map(s=>s.producto))].map(p=>{const s0=enTienda.find(s=>s.producto===p);return {categoria:"Otros",catOrig:s0.categoria||"",producto:p,tipo:s0.tipo,version:""};});
  const filas=[...catalogo.map(c=>({...c,versiones:[""]})),...otros.map(o=>({...o,versiones:[""]}))];
  const celdas=filas.flatMap(f=>f.versiones.map(v=>({...f,version:v})));
  const val=(p,v)=>cnt[k(p,v)]??"";
  const contadas=celdas.filter(c=>val(c.producto,c.version)!=="").length;
  const guardar=async(forzar=false)=>{
    const sinContar=celdas.filter(c=>val(c.producto,c.version)===""&&esperado(c.producto)>0).length;
    if(sinContar&&forzar!==true){ setAviso(sinContar); return; }
    setAviso(0);
    const lineas=celdas.map(c=>{const e=esperado(c.producto);const r=val(c.producto,c.version);const n=r===""?0:Number(r)||0;return {...c,esperado:e,contado:n,dif:n-e,precio:precioDe({...c,categoria:c.catOrig!==undefined?c.catOrig:c.categoria})};}).filter(l=>l.esperado>0||l.contado>0);
    const difs=lineas.filter(l=>l.dif!==0);
    const faltan=difs.filter(l=>l.dif<0), sobran=difs.filter(l=>l.dif>0);
    const nF=faltan.reduce((a,l)=>a-l.dif,0), vF=faltan.reduce((a,l)=>a-l.dif*l.precio,0);
    const nS=sobran.reduce((a,l)=>a+l.dif,0), vS=sobran.reduce((a,l)=>a+l.dif*l.precio,0);
    const vE=lineas.reduce((a,l)=>a+l.esperado*l.precio,0), vC=lineas.reduce((a,l)=>a+l.contado*l.precio,0);
    setGuardando(true); setError("");
    if(difs.length){
      stockDb.silencio=true;
      const ok=await setAllStock(prev=>{
        let u=prev; difs.forEach(l=>{ u=ajustarTotal(u,tienda,l.producto,l.contado,{tipo:l.tipo,categoria:l.tipo==="joyeria"?"":(l.catOrig!==undefined?l.catOrig:l.categoria)}); });
        return u;
      });
      stockDb.silencio=false;
      if(ok===false){ setGuardando(false); setError(`No se pudo guardar el conteo en el sistema. Vuelve a tocar Guardar. Detalle: ${stockDb.ultimoError||""}`); return; }
      const nom=l=>l.producto;
      const linea=l=>`${nom(l)}: debería ${l.esperado}, contó ${l.contado} (${l.dif>0?"+":""}${l.dif}${l.precio?` · ${fmt(Math.abs(l.dif)*l.precio)}`:""})`;
      addFlag({titulo:nF?`Conteo ${tienda}: faltan ${nF}${vF?` (${fmt(vF)})`:""}`:`Conteo ${tienda}: sobran ${nS}`,detalle:`Conteo de ${seller}. `+(faltan.length?"FALTAN: "+faltan.map(linea).join(" · ")+". ":"")+(sobran.length?"SOBRAN: "+sobran.map(linea).join(" · "):""),tienda,nivel:nF?"rojo":"amarillo"});
    }
    try{ await cfgApi.insertar("conteos",{tienda,vendedora:seller,lineas:lineas.map(({producto,version,esperado,contado,precio})=>({producto,version,esperado,contado,precio})),faltan:nF,valor_faltan:vF,sobran:nS,valor_sobran:vS,valor_esperado:vE,valor_contado:vC}); }catch(e){}
    setGuardando(false);
    onBack(difs.length?`Conteo guardado. ${nF?`Faltan ${nF}`:""}${nF&&nS?" y ":""}${nS?`sobran ${nS}`:""} según las ventas registradas: se avisó a la dueña. Si olvidaste registrar una venta, regístrala ahora.`:"✓ Conteo guardado: todo cuadra con las ventas.");
  };
  const inp=ch=>({width:50,height:36,textAlign:"center",fontSize:17,fontWeight:900,border:`2px solid ${ch?C.green:C.border}`,borderRadius:8,fontFamily:"inherit",padding:0,background:C.white,color:C.text});
  const caja=(p,v)=>{const x=val(p,v);return <input type="number" inputMode="numeric" placeholder="?" value={x} onChange={e=>{const t=e.target.value;setCnt(q=>({...q,[k(p,v)]:t===""?"":String(Math.max(0,parseInt(t,10)||0))}));}} style={inp(x!=="")}/>;};
  let uc=null;
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:110}}>
      <Header title="🔢 Contar stock" subtitle={`${seller} · ${tienda}`} color={C.dark} onBack={()=>{ if(contadas&&!window.confirm("¿Salir sin guardar el conteo?"))return; onBack(""); }}/>
      <div style={{padding:"16px 14px 0"}}>
        <div style={{...sCard({padding:12}),background:"#FEF8F3"}}><div style={{fontSize:13,lineHeight:1.5}}>Cuenta lo que hay en la tienda y escribe cuántos hay de cada producto. Deja vacío lo que no hay. La app lo compara con lo que debería haber según las ventas.</div></div>
        <input style={{...sInput,marginBottom:10}} placeholder="🔍 Buscar producto…" value={busca} onChange={e=>setBusca(e.target.value)}/>
        <div style={{fontSize:12,color:C.muted,marginBottom:6,fontWeight:600}}>{contadas} contados</div>
        <div style={{borderRadius:12,overflow:"hidden",border:`1px solid ${C.border}`,marginBottom:12}}>
          {filas.filter(f=>!busca||f.producto.toLowerCase().includes(busca.toLowerCase())).map(f=>{ const h=f.categoria!==uc; uc=f.categoria; const dos=f.versiones.length>1; return(
            <div key={f.categoria+f.producto+f.versiones.join()}>
              {h&&<div style={{background:"#F0EDE8",padding:"5px 10px",fontSize:11,fontWeight:800,color:C.muted,textTransform:"uppercase",letterSpacing:"1px",display:"flex",justifyContent:"space-between"}}><span>{f.categoria}</span>{dos&&<span style={{display:"flex",gap:6}}>{VER_IDS.map(v=><span key={v||"n"} style={{width:50,textAlign:"center",color:v==="unica"?C.purple:undefined}}>{cortoV(v)}</span>)}</span>}</div>}
              <div style={{display:"flex",alignItems:"center",gap:6,padding:"7px 10px",borderBottom:`1px solid ${C.border}`,background:C.white}}>
                <div style={{flex:1,minWidth:0,fontSize:13,fontWeight:700}}>{f.producto}{!dos&&f.versiones[0]?<span style={{color:C.purple}}> · {nombreVersion(f.versiones[0])}</span>:null}</div>
                {f.versiones.map(v=><span key={v||"n"}>{caja(f.producto,v)}</span>)}
              </div>
            </div>);})}
        </div>
        {error&&<div style={{background:"#FDECEA",color:C.red,borderRadius:12,padding:"12px 14px",fontSize:14,fontWeight:600}}>{error}</div>}
      </div>
      <div style={{position:"fixed",left:0,right:0,bottom:0,padding:"12px 14px 18px",background:"rgba(247,243,238,0.96)",borderTop:`1px solid ${C.border}`,maxWidth:480,margin:"0 auto"}}>
        {aviso>0&&<div style={{background:"#FFF6E0",border:`1.5px solid ${C.orange}`,borderRadius:12,padding:12,marginBottom:10}}>
          <div style={{fontSize:14,fontWeight:700,marginBottom:10}}>Hay {aviso} {aviso===1?"producto que debería":"productos que deberían"} estar en la tienda y no {aviso===1?"lo":"los"} contaste. ¿Se guardan como 0 (no hay ninguno)?</div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={()=>setAviso(0)} style={{...sBtn(C.border,true),color:C.text,padding:"12px",fontSize:14}}>Seguir contando</button>
            <button onClick={()=>guardar(true)} style={{...sBtn(C.orange,true),padding:"12px",fontSize:14}}>Sí, guardar</button>
          </div>
        </div>}
        <button onClick={()=>guardar(false)} disabled={guardando} style={{...sBtn(C.green,true),padding:"16px",fontSize:16,borderRadius:14}}>{guardando?"Guardando…":"✓ Guardar conteo"}</button>
      </div>
    </div>
  );
}

// ─── CONTEOS: historial de conteos de stock, con diferencias y su valor ───
function Conteos({tiendas}){
  const [lista,setLista]=useState(null);
  const [tienda,setTienda]=useState("");
  const [abierto,setAbierto]=useState(null);
  useEffect(()=>{ cfgApi.leer("conteos","&order=id.desc&limit=80").then(r=>setLista(r||[])).catch(()=>setLista([])); },[]);
  const vis=(lista||[]).filter(c=>!tienda||c.tienda===tienda);
  return(<>
    <div style={sCard({padding:12})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🔢 Conteos de stock</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:10}}>Cada conteo compara lo que contó la vendedora con lo que debería haber (stock − ventas registradas). Toca uno para ver el detalle.</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{["",...tiendas].map(t=><TagBtn key={t||"todas"} label={t||"Todas"} active={tienda===t} color={C.dark} bgActive="#EEF4F1" onClick={()=>setTienda(t)}/>)}</div>
    </div>
    {lista===null?<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:13,padding:30}}>Cargando…</div>
    :vis.length===0?<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:14,padding:30}}>Aún no hay conteos{tienda?` en ${tienda}`:""}.</div>
    :vis.map(c=>{ const f=c.created_at?fechaDB(c.created_at):null; const ls=Array.isArray(c.lineas)?c.lineas:[]; const difs=ls.filter(l=>l.contado!==l.esperado); const open=abierto===c.id; return(
      <div key={c.id} style={sCard({borderLeft:`4px solid ${c.faltan?C.red:c.sobran?C.gold:C.green}`})}>
        <div onClick={()=>setAbierto(open?null:c.id)} style={{cursor:"pointer"}}>
          <div style={{display:"flex",justifyContent:"space-between",gap:8}}>
            <div><div style={{fontSize:15,fontWeight:800}}>{c.tienda}</div><div style={{fontSize:12,color:C.muted}}>{c.vendedora}{f?` · ${fmtDate(f)} ${fmtTime(f)}`:""}</div></div>
            <div style={{textAlign:"right",fontSize:13,fontWeight:800,color:c.faltan?C.red:c.sobran?C.gold:C.green}}>{c.faltan?`Faltan ${c.faltan}`:c.sobran?`Sobran ${c.sobran}`:"✓ Cuadra"}{c.valor_faltan?<div>{fmt(c.valor_faltan)}</div>:null}</div>
          </div>
          <div style={{fontSize:12,color:C.muted,marginTop:6}}>Debería haber {fmt(c.valor_esperado||0)} · contado {fmt(c.valor_contado||0)}</div>
        </div>
        {open&&<div style={{marginTop:10,borderTop:`1px solid ${C.border}`,paddingTop:8}}>
          <div style={{display:"flex",fontSize:11,fontWeight:800,color:C.muted,textTransform:"uppercase",padding:"4px 0"}}><div style={{flex:1}}>Producto</div><div style={{width:56,textAlign:"center"}}>Debería</div><div style={{width:50,textAlign:"center"}}>Contó</div><div style={{width:72,textAlign:"right"}}>Dif.</div></div>
          {[...difs,...ls.filter(l=>l.contado===l.esperado)].map((l,i)=>{ const d=l.contado-l.esperado; return(
            <div key={i} style={{display:"flex",fontSize:13,padding:"5px 0",borderBottom:`1px solid ${C.border}`,color:d<0?C.red:d>0?C.gold:C.text}}>
              <div style={{flex:1,minWidth:0}}>{l.producto}{l.version?` (${nombreVersion(l.version)})`:""}</div><div style={{width:56,textAlign:"center"}}>{l.esperado}</div><div style={{width:50,textAlign:"center",fontWeight:700}}>{l.contado}</div><div style={{width:72,textAlign:"right",fontWeight:700}}>{d?`${d>0?"+":""}${d}`:"✓"}{d&&l.precio?<div style={{fontSize:11,fontWeight:400}}>{fmt(Math.abs(d)*l.precio)}</div>:null}</div>
            </div>);})}
        </div>}
      </div>);})}
  </>);
}

// ─── APERTURAS: fotos de la tienda abierta y del tablero, por día ───
function Aperturas({tiendas}){
  const [dia,setDia]=useState(hoyISO());
  const [tienda,setTienda]=useState("");
  const [turnos,setTurnos]=useState(null);
  const [error,setError]=useState("");
  const [grande,setGrande]=useState(null);
  useEffect(()=>{ let vivo=true; setTurnos(null); setError("");
    (async()=>{ try{
      const ini=new Date(dia+"T00:00:00"); const fin=new Date(ini); fin.setDate(fin.getDate()+1);
      const r=await fetch(`${SUPABASE_URL}/rest/v1/turnos?select=*&hora_apertura=gte.${encodeURIComponent(ini.toISOString())}&hora_apertura=lt.${encodeURIComponent(fin.toISOString())}&order=id.desc`,{headers:stockHeaders});
      if(!r.ok)throw new Error(); const d=await r.json(); if(vivo)setTurnos(Array.isArray(d)?d:[]);
    }catch(e){ if(vivo){ setError("No se pudo cargar. Revisa la conexión."); setTurnos([]); } } })();
    return ()=>{vivo=false;}; },[dia]);
  const lista=(turnos||[]).filter(t=>!tienda||t.tienda===tienda);
  const cambiarDia=n=>{ const d=new Date(dia+"T12:00:00"); d.setDate(d.getDate()+n); setDia(d.toLocaleDateString("en-CA")); };
  const Foto=({src,titulo})=>src?<div onClick={()=>setGrande({src,titulo})} style={{flex:1,cursor:"pointer"}}><img src={src} alt="" style={{width:"100%",aspectRatio:"1",objectFit:"cover",borderRadius:10,display:"block"}}/><div style={{fontSize:11,color:C.muted,marginTop:3}}>{titulo}</div></div>
    :<div style={{flex:1}}><div style={{aspectRatio:"1",borderRadius:10,background:"#F0EDE8",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:C.muted,textAlign:"center",padding:6}}>Sin foto (o ya se borró)</div><div style={{fontSize:11,color:C.muted,marginTop:3}}>{titulo}</div></div>;
  return(<>
    {grande&&<div onClick={()=>setGrande(null)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.9)",zIndex:50,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:16}}>
      <img src={grande.src} alt="" style={{maxWidth:"100%",maxHeight:"82vh",borderRadius:12}}/><div style={{color:C.white,marginTop:10,fontSize:14}}>{grande.titulo}</div><div style={{color:"rgba(255,255,255,0.6)",fontSize:12,marginTop:6}}>Toca para cerrar</div>
    </div>}
    <div style={sCard({padding:12})}>
      <div style={{display:"flex",alignItems:"center",gap:8}}>
        <button onClick={()=>cambiarDia(-1)} style={{...sBtn(C.border),color:C.text,padding:"10px 14px"}}>‹</button>
        <input type="date" value={dia} onChange={e=>e.target.value&&setDia(e.target.value)} style={{...sInput,textAlign:"center",padding:"10px"}}/>
        <button onClick={()=>cambiarDia(1)} disabled={dia>=hoyISO()} style={{...sBtn(C.border),color:C.text,padding:"10px 14px",opacity:dia>=hoyISO()?0.4:1}}>›</button>
      </div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:10}}>{["",...tiendas].map(t=><TagBtn key={t||"todas"} label={t||"Todas"} active={tienda===t} color={C.dark} bgActive="#EEF4F1" onClick={()=>setTienda(t)}/>)}</div>
    </div>
    {turnos===null?<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:13,padding:30}}>Cargando fotos…</div>
    :<>
      {error&&<div style={{...sCard(),color:C.red,fontSize:14}}>{error}</div>}
      {!error&&lista.length===0&&<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:14,padding:30}}>Nadie abrió {tienda?`en ${tienda} `:""}ese día.</div>}
      {lista.map(t=>{ const h=t.hora_apertura?fechaDB(t.hora_apertura):null; return(
        <div key={t.id} style={sCard()}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10,gap:8}}>
            <div><div style={{fontSize:16,fontWeight:800}}>{t.tienda}</div><div style={{fontSize:13,color:C.muted}}>{t.vendedora} · abrió {h?fmtTime(h):""}{t.cerrado?" · turno cerrado":""}</div></div>
            <div style={{textAlign:"right"}}><div style={{fontSize:11,color:C.muted}}>Fondo de caja</div><div style={{fontSize:15,fontWeight:800}}>{fmt(Number(t.fondo_caja)||0)}</div></div>
          </div>
          <div style={{display:"flex",gap:8}}><Foto src={t.foto_apertura} titulo="Tienda abierta"/><Foto src={t.foto_tablero_apertura} titulo="Tablero de accesorios"/></div>
          {t.insumos_faltantes&&<div style={{fontSize:13,marginTop:10,color:C.gold,fontWeight:600}}>📋 Faltan insumos: {t.insumos_faltantes}</div>}
          {t.notas_apertura&&<div style={{fontSize:13,marginTop:6,color:C.muted}}>📝 {t.notas_apertura}</div>}
        </div>);})}
    </>}
  </>);
}

function PanelDuena({cfg,recargar,marcarAlertas,embajadoras=[],setEmbajadoras,params=PARAMS_DEFAULT,guardarParams,allSales,setAllSales,allFlags,allStock,setAllStock,vendedoras,setVendedoras,duenaPin,setDuenaPin,tiendas,setTiendas,ferias,setFerias,quizStats,onBack}){
  const [tab,setTab]=useState("hoy");
  const [subScreen,setSubScreen]=useState("");
  const [newNombre,setNewNombre]=useState("");
  const [newPin,setNewPin]=useState("");
  const [editDuenaPin,setEditDuenaPin]=useState("");
  const [pinMsg,setPinMsg]=useState("");
  const [newTienda,setNewTienda]=useState("");
  const [newFeria,setNewFeria]=useState("");
  const [newFeriaFecha,setNewFeriaFecha]=useState("");
  const [filtroUbicacion,setFiltroUbicacion]=useState("todo");
  const [filtroTipo,setFiltroTipo]=useState("todo");
  const [busqueda,setBusqueda]=useState("");


  const [periodo,setPeriodo]=useState("hoy");
  const [tiendaF,setTiendaF]=useState("");
  const [verDia,setVerDia]=useState(null);
  const [pantallaFin,setPantallaFin]=useState(null);   // "finanzas" | "pedidos"   // {k:"2026-12-23", c:"Papudo"|null}: lista de ventas de ese día
  const [diasVer,setDiasVer]=useState(14);   // ventas por día: cuántos días hacia atrás   // filtro de tienda del panel (vacío = todas)
  const [actualizando,setActualizando]=useState(false);
  const inicioPeriodo=(()=>{const d=new Date();d.setHours(0,0,0,0);if(periodo==="semana")d.setDate(d.getDate()-((d.getDay()+6)%7));if(periodo==="mes")d.setDate(1);return d;})();
  const nombrePeriodo={hoy:"hoy",semana:"esta semana",mes:"este mes"}[periodo]+(tiendaF?` · ${tiendaF}`:"");
  const ventasP=allSales.filter(s=>{const f=fechaVenta(s);return f&&f>=inicioPeriodo&&(!tiendaF||s.tienda===tiendaF);}).sort((a,b)=>(fechaVenta(b)||0)-(fechaVenta(a)||0));
  const pagoDe=s=>s.pago||s.medio_pago;
  const totalHoy=ventasP.reduce((a,s)=>a+(s.precio||0),0);
  const byTienda=tiendas.map(t=>({tienda:t,ventas:ventasP.filter(s=>s.tienda===t),total:ventasP.filter(s=>s.tienda===t).reduce((a,s)=>a+(s.precio||0),0)}));
  const byPago=MEDIOS_PAGO.map(p=>({...p,total:ventasP.filter(s=>pagoDe(s)===p.id).reduce((a,s)=>a+(s.precio||0),0),count:ventasP.filter(s=>pagoDe(s)===p.id).length})).filter(p=>p.count>0);

  const inventarioFiltrado=allStock.filter(item=>{
    const ubOk=filtroUbicacion==="todo"||item.ubicacion===filtroUbicacion;
    const tipoOk=filtroTipo==="todo"||(filtroTipo==="outlet"?item.categoria==="Outlet":(item.tipo===filtroTipo&&item.categoria!=="Outlet"));
    const busOk=!busqueda||item.producto?.toLowerCase().includes(busqueda.toLowerCase())||item.colorBase?.toLowerCase().includes(busqueda.toLowerCase());
    return ubOk&&tipoOk&&busOk&&item.cantidad>0;
  });

  const handleAddStock=item=>{setAllStock(p=>[...p,item]);setSubScreen("");};
  const handleEnviar=(tienda,bodega,cantidades)=>{
    setAllStock(prev=>{
      let updated=[...prev];
      Object.entries(cantidades).forEach(([id,cant])=>{
        if(cant<=0)return;
        const idx=updated.findIndex(s=>s.id===id);
        if(idx>=0){
          const orig=updated[idx];
          updated[idx]={...orig,cantidad:orig.cantidad-cant};
          if(cant>0)updated.push({...orig,id:nuevoIdStock(),cantidad:cant,ubicacion:tienda});
        }
      });
      return updated.filter(s=>s.cantidad>0);
    });
    setSubScreen("");
  };
  const handleTransferir=(desde,hacia,cantidades)=>{
    setAllStock(prev=>{
      let updated=[...prev];
      Object.entries(cantidades).forEach(([id,cant])=>{
        if(cant<=0)return;
        const idx=updated.findIndex(s=>s.id===id);
        if(idx>=0){
          const orig=updated[idx];
          updated[idx]={...orig,cantidad:orig.cantidad-cant};
          if(cant>0)updated.push({...orig,id:nuevoIdStock(),cantidad:cant,ubicacion:hacia});
        }
      });
      return updated.filter(s=>s.cantidad>0);
    });
    setSubScreen("");
  };

  const tabs=[{id:"hoy",label:"Resumen"},{id:"alertas",label:`Alertas${allFlags.length>0?` (${allFlags.length})`:""}`},{id:"aperturas",label:"📸 Aperturas"},{id:"conteos",label:"🔢 Conteos"},{id:"ventas",label:"Ventas"},{id:"inventario",label:"Inventario"},{id:"socias",label:"Socias"},{id:"formacion",label:"Formación"},{id:"embajadoras",label:"Embajadoras"},{id:"sueldos",label:"Sueldos"},{id:"reposicion",label:"Reposición"},{id:"config",label:"⚙️"}];
  const resP=resumenVentas(ventasP);
  const porVendedora=[...new Set(ventasP.map(s=>s.vendedora).filter(Boolean))].map(n=>({n,...resumenVentas(ventasP.filter(s=>s.vendedora===n))})).sort((a,b)=>b.total-a.total);

  if(subScreen==="planilla")return<PlanillaStock ubicaciones={[...BODEGAS,...tiendas]} inicial={BODEGAS[0]} quien="La dueña" allStock={allStock} setAllStock={setAllStock} onBack={()=>setSubScreen("")}/>;
  if(subScreen==="addStock")return<AgregarStock onSave={handleAddStock} onBack={()=>setSubScreen("")} tiendas={tiendas}/>;
  if(subScreen==="enviar")return<EnviarATienda allStock={allStock} tiendas={tiendas} onSend={handleEnviar} onBack={()=>setSubScreen("")}/>;
  if(pantallaFin==="finanzas"||pantallaFin==="sueldos")return <Finanzas key={pantallaFin} tabInicial={pantallaFin==="sueldos"?"sueldos":"resumen"} equipo={cfg.equipo||[]} comisionPct={params.comision_pct} tiendas={tiendas} onBack={()=>setPantallaFin(null)} irPedidos={()=>setPantallaFin("pedidos")}/>;
  if(pantallaFin==="pedidos")return <Pedidos setAllStock={setAllStock} onBack={()=>setPantallaFin(null)} irFinanzas={()=>setPantallaFin("finanzas")}/>;
  if(subScreen==="transferir")return<TransferirBodega allStock={allStock} onTransfer={handleTransferir} onBack={()=>setSubScreen("")}/>;

  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <div style={{background:C.purple,padding:"20px 20px 0"}}>
        <button onClick={onBack} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:13,cursor:"pointer",marginBottom:14,fontFamily:"inherit"}}>← Salir</button>
        <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"3px",textTransform:"uppercase"}}>PANEL DUEÑA</div>
        <div style={{fontSize:22,fontWeight:800,color:C.white,marginTop:4,marginBottom:16}}>👑 Hindica</div>
        <div style={{display:"flex",gap:10,marginBottom:16}}>
          <div style={{flex:1,background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"14px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.45)",textTransform:"uppercase"}}>Ventas {nombrePeriodo}</div><div style={{fontSize:26,fontWeight:900,color:C.white,marginTop:4}}>{ventasP.length}</div></div>
          <div style={{flex:2,background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"14px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.45)",textTransform:"uppercase"}}>Total {nombrePeriodo}</div><div style={{fontSize:22,fontWeight:800,color:C.gold,marginTop:4}}>{fmt(totalHoy)}</div></div>
          <div onClick={()=>setTab("alertas")} style={{background:allFlags.length>0?C.red:"rgba(255,255,255,0.1)",borderRadius:14,padding:"14px 16px",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",cursor:"pointer"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.6)",textTransform:"uppercase"}}>Alertas</div><div style={{fontSize:26,fontWeight:900,color:C.white}}>{allFlags.length}</div></div>
        </div>
        <div style={{display:"flex",gap:8,marginBottom:10}}>
          <button onClick={()=>setPantallaFin("finanzas")} style={{flex:1,padding:"12px 8px",borderRadius:12,border:"none",background:C.gold,color:C.white,fontSize:15,fontWeight:800,cursor:"pointer",fontFamily:"inherit"}}>💰 Finanzas</button>
          <button onClick={()=>setPantallaFin("pedidos")} style={{flex:1,padding:"12px 8px",borderRadius:12,border:"none",background:C.dark,color:C.white,fontSize:15,fontWeight:800,cursor:"pointer",fontFamily:"inherit"}}>📦 Pedidos</button>
        </div>
        <button onClick={async()=>{setActualizando(true);await recargar();setActualizando(false);}} style={{width:"100%",marginBottom:8,padding:"8px",borderRadius:10,border:"1px solid rgba(255,255,255,0.25)",background:"transparent",color:"rgba(255,255,255,0.85)",fontFamily:"inherit",fontSize:13,fontWeight:600,cursor:"pointer"}}>{actualizando?"Actualizando…":"↻ Actualizar ventas"}</button>
        <div style={{display:"flex",gap:6,marginBottom:14}}>
          {[["hoy","Hoy"],["semana","Esta semana"],["mes","Este mes"]].map(([id,l])=>(<button key={id} onClick={()=>setPeriodo(id)} style={{flex:1,padding:"8px 6px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:13,fontWeight:700,background:periodo===id?C.white:"rgba(255,255,255,0.12)",color:periodo===id?C.purple:"rgba(255,255,255,0.75)"}}>{l}</button>))}
        </div>
        <div style={{display:"flex",gap:6,marginBottom:14,overflowX:"auto"}}>
          {["",...new Set([...tiendas,...allSales.map(s=>s.tienda).filter(Boolean)])].map(t=>(<button key={t||"todas"} onClick={()=>setTiendaF(t)} style={{padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:700,whiteSpace:"nowrap",background:tiendaF===t?C.gold:"rgba(255,255,255,0.12)",color:tiendaF===t?C.white:"rgba(255,255,255,0.75)"}}>{t||"🏪 Todas las tiendas"}</button>))}
        </div>
        <div style={{display:"flex",gap:3,overflowX:"auto"}}>
          {tabs.map(t=>(<button key={t.id} onClick={()=>setTab(t.id)} style={{padding:"10px 12px",borderRadius:"10px 10px 0 0",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:700,whiteSpace:"nowrap",background:tab===t.id?C.bg:"rgba(255,255,255,0.08)",color:tab===t.id?C.purple:"rgba(255,255,255,0.6)"}}>{t.label}</button>))}
        </div>
      </div>

      <div style={{padding:"20px 20px 0"}}>
        {tab==="hoy"&&<>
          {(()=>{ const ini=new Date(); ini.setHours(0,0,0,0); ini.setDate(ini.getDate()-(diasVer-1));
            const m=new Map(); allSales.forEach(s=>{ const f=fechaVenta(s); if(!f||f<ini)return; if(tiendaF&&s.tienda!==tiendaF)return; const k=f.toLocaleDateString("en-CA"); if(!m.has(k))m.set(k,{}); const o=m.get(k); o[s.tienda||"—"]=(o[s.tienda||"—"]||0)+(s.precio||0); });
            const dias=[...m.entries()].sort((a,b)=>b[0].localeCompare(a[0]));
            const cols=[...new Set(dias.flatMap(([,o])=>Object.keys(o)))].sort((a,b)=>tiendas.indexOf(a)-tiendas.indexOf(b));
            const totCol=c=>dias.reduce((a,[,o])=>a+(o[c]||0),0); const totDia=o=>Object.values(o).reduce((a,b)=>a+b,0);
            const corto=t=>t.length>12?t.slice(0,11)+"…":t;
            const th={padding:"6px 6px",fontSize:10,fontWeight:800,color:C.muted,textTransform:"uppercase",textAlign:"right",whiteSpace:"nowrap"};
            const td={padding:"7px 6px",fontSize:12,textAlign:"right",whiteSpace:"nowrap",borderTop:`1px solid ${C.border}`};
            return(<div style={sCard()}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10,gap:8}}>
                <div style={{fontSize:16,fontWeight:800}}>📅 Ventas por día{tiendaF?` · ${tiendaF}`:""}</div>
                <div style={{display:"flex",gap:4}}>{[[7,"7 días"],[14,"14"],[31,"31"]].map(([d,l])=><button key={d} onClick={()=>setDiasVer(d)} style={{padding:"4px 8px",borderRadius:8,border:"none",fontSize:11,fontWeight:700,cursor:"pointer",fontFamily:"inherit",background:diasVer===d?C.purple:"#EEE8F3",color:diasVer===d?C.white:C.purple}}>{l}</button>)}</div>
              </div>
              {dias.length===0?<div style={{fontSize:13,color:C.muted}}>No hay ventas en esos días.</div>:
              <div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",width:"100%",fontFamily:"inherit"}}>
                <thead><tr><th style={{...th,textAlign:"left"}}>Día</th>{cols.map(c=><th key={c} style={th}>{corto(c)}</th>)}{cols.length>1&&<th style={{...th,color:C.text}}>Total</th>}</tr></thead>
                <tbody>
                  {dias.map(([k,o])=>{ const d=new Date(k+"T12:00:00"); const hoy=k===new Date().toLocaleDateString("en-CA"); return(<tr key={k} style={{background:hoy?"#FFF6E5":"transparent"}}>
                    <td onClick={()=>setVerDia({k,c:tiendaF||null})} style={{...td,textAlign:"left",fontWeight:hoy?800:600,cursor:"pointer",color:C.purple}}>{d.toLocaleDateString("es-CL",{weekday:"short",day:"numeric",month:"short"})}</td>
                    {cols.map(c=><td key={c} onClick={()=>o[c]&&setVerDia({k,c})} style={{...td,color:o[c]?C.purple:C.muted,cursor:o[c]?"pointer":"default",textDecoration:o[c]?"underline":"none",background:verDia&&verDia.k===k&&verDia.c===c?"#EEE8F3":"transparent"}}>{o[c]?fmt(o[c]):"–"}</td>)}
                    {cols.length>1&&<td onClick={()=>setVerDia({k,c:null})} style={{...td,fontWeight:800,cursor:"pointer"}}>{fmt(totDia(o))}</td>}
                  </tr>);})}
                  <tr><td style={{...td,textAlign:"left",fontWeight:800,borderTop:`2px solid ${C.text}`}}>Total</td>{cols.map(c=><td key={c} style={{...td,fontWeight:800,borderTop:`2px solid ${C.text}`}}>{fmt(totCol(c))}</td>)}{cols.length>1&&<td style={{...td,fontWeight:900,color:C.green,borderTop:`2px solid ${C.text}`}}>{fmt(dias.reduce((a,[,o])=>a+totDia(o),0))}</td>}</tr>
                </tbody>
              </table></div>}
              {dias.length>0&&!verDia&&<div style={{fontSize:12,color:C.muted,marginTop:8}}>Toca un monto para ver cada venta (y eliminar una si quedó repetida).</div>}
              {verDia&&<VentasDelDia k={verDia.k} tienda={verDia.c} allSales={allSales} setAllSales={setAllSales} setAllStock={setAllStock} onClose={()=>setVerDia(null)}/>}
            </div>); })()}
          <div style={sCard()}>
            <div style={{display:"flex",gap:10}}>
              <div style={{flex:1}}><div style={{fontSize:11,color:C.muted,fontWeight:700,textTransform:"uppercase"}}>Ticket promedio</div><div style={{fontSize:20,fontWeight:900}}>{fmt(resP.promedio)}</div><div style={{fontSize:12,color:C.muted}}>{resP.compras} compras</div></div>
              <div style={{flex:1}}><div style={{fontSize:11,color:C.muted,fontWeight:700,textTransform:"uppercase"}}>Ventas look</div><div style={{fontSize:20,fontWeight:900}}>✨ {resP.looks}</div><div style={{fontSize:12,color:C.muted}}>ropa + accesorio</div></div>
            </div>
          </div>
          {porVendedora.length>0&&<div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:10}}>Por vendedora</div>{porVendedora.map(v=>(<div key={v.n} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`,gap:8}}><div><div style={{fontSize:14,fontWeight:700}}>{v.n}</div><div style={{fontSize:12,color:C.muted}}>{v.compras} compras · prom. {fmt(v.promedio)} · ✨{v.looks} looks</div></div><div style={{fontWeight:800}}>{fmt(v.total)}</div></div>))}</div>}
          {byTienda.map(({tienda,ventas,total})=>(<div key={tienda} style={sCard()}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}><div style={{fontSize:16,fontWeight:800}}>📍 {tienda}</div><Badge text={`${ventas.length} ventas`} color={ventas.length===0?C.muted:C.green}/></div><div style={{fontSize:22,fontWeight:800,color:C.dark}}>{fmt(total)}</div></div>))}
          {byPago.length>0&&<div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Por medio de pago</div>{byPago.map(p=>(<div key={p.id} style={{display:"flex",justifyContent:"space-between",padding:"10px 0",borderBottom:`1px solid ${C.border}`}}><div>{p.icon} {p.label} <span style={{color:C.muted,fontSize:12}}>({p.count})</span></div><div style={{fontWeight:700}}>{fmt(p.total)}</div></div>))}</div>}
        </>}

        {tab==="alertas"&&<>{allFlags.length===0?<div style={{...sCard(),textAlign:"center",padding:40}}><div style={{fontSize:40,marginBottom:12}}>✅</div><div style={{fontSize:16,fontWeight:700,color:C.green}}>¡Todo en orden!</div></div>:<>
          <button onClick={()=>marcarAlertas(allFlags)} style={{...sBtn(C.dark,true),padding:"12px",fontSize:14,marginBottom:12}}>✓ Marcar todas como vistas ({allFlags.length})</button>
          {[...allFlags].reverse().map((flag,i)=>{ const h=flag.hora||flag.created_at; return(<div key={flag.id||i} style={{...sCard(),borderLeft:`4px solid ${flag.nivel==="rojo"?C.red:C.gold}`}}>
            <div style={{fontSize:14,fontWeight:800,color:flag.nivel==="rojo"?C.red:C.gold}}>{flag.nivel==="rojo"?"🔴":"🟡"} {flag.titulo}</div>
            <div style={{fontSize:13,color:C.muted,marginTop:4,lineHeight:1.5}}>{flag.detalle}</div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:8,gap:8}}>
              <div style={{fontSize:11,color:C.muted}}>{flag.tienda}{h?` · ${fmtDate(new Date(h))} ${fmtTime(new Date(h))}`:""}</div>
              <button onClick={()=>marcarAlertas([flag])} style={{...btnMini(C.green),flexShrink:0}}>✓ Visto</button>
            </div>
          </div>);})}
        </>}</>}

        {tab==="ventas"&&<><BuscarTicket/>{ventasP.length===0?<div style={{...sCard(),textAlign:"center",padding:40}}><div style={{fontSize:13,color:C.muted}}>Aún no hay ventas {nombrePeriodo}.</div></div>:ventasP.map((sale,i)=>(<div key={i} style={sCard({padding:14})}><div style={{display:"flex",gap:12,alignItems:"center"}}>{sale.foto&&<img src={sale.foto} alt="" style={{width:60,height:60,borderRadius:10,objectFit:"cover",flexShrink:0}}/>}<div style={{flex:1}}><div style={{fontSize:14,fontWeight:800}}>{sale.producto}</div><div style={{fontSize:12,color:C.muted}}>{(sale.colorBase||sale.color_base)}{sale.estampado&&sale.estampado!=="-"?` · ${sale.estampado}`:""}</div><div style={{fontSize:11,color:C.muted}}>{sale.tienda} · {sale.vendedora} · {fechaVenta(sale)?fmtTime(fechaVenta(sale)):""}{sale.ticket?` · ${sale.ticket}`:""}{(sale.codigo_embajadora||sale.codigoEmbajadora)?` · 💎${sale.codigo_embajadora||sale.codigoEmbajadora}`:""}</div></div><div style={{textAlign:"right",flexShrink:0}}><div style={{fontSize:15,fontWeight:800}}>{fmt(sale.precio)}</div><div style={{fontSize:11,color:C.muted}}>{MEDIOS_PAGO.find(p=>p.id===(sale.pago||sale.medio_pago))?.label}</div></div></div></div>))}</>}

        {tab==="inventario"&&<>
          <button onClick={()=>setSubScreen("planilla")} style={{...sBtn(C.orange,true),borderRadius:14,padding:"14px",fontSize:15,marginBottom:10}}>📝 Planilla de stock (bodegas y tiendas)</button>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:16}}>
            <button onClick={()=>setSubScreen("addStock")} style={{...sBtn(C.purple,true),borderRadius:12,padding:"14px 8px",fontSize:12,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}><span style={{fontSize:20}}>📦</span>Agregar</button>
            <button onClick={()=>setSubScreen("enviar")} style={{...sBtn(C.green,true),borderRadius:12,padding:"14px 8px",fontSize:12,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}><span style={{fontSize:20}}>🚚</span>Enviar</button>
            <button onClick={()=>setSubScreen("transferir")} style={{...sBtn(C.dark,true),borderRadius:12,padding:"14px 8px",fontSize:12,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}><span style={{fontSize:20}}>🔄</span>Mover</button>
          </div>
          <div style={sCard()}>
            <input style={{...sInput,marginBottom:12}} placeholder="🔍 Buscar producto o color..." value={busqueda} onChange={e=>setBusqueda(e.target.value)}/>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
              {["todo",...BODEGAS,...tiendas].map(u=>(<TagBtn key={u} label={u==="todo"?"Todas":u} active={filtroUbicacion===u} color={C.dark} bgActive="#EEF4F1" onClick={()=>setFiltroUbicacion(u)}/>))}
            </div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:8}}>
              {[{id:"todo",label:"Todo"},{id:"ropa",label:"👗 Ropa"},{id:"joyeria",label:"💍 Joyería"},{id:"outlet",label:"🏷️ Outlet"}].map(t=>(<TagBtn key={t.id} label={t.label} active={filtroTipo===t.id} onClick={()=>setFiltroTipo(t.id)}/>))}
            </div>
          </div>
          <div style={{fontSize:13,color:C.muted,marginBottom:12,fontWeight:600}}>{inventarioFiltrado.length} modelos · {inventarioFiltrado.reduce((a,i)=>a+i.cantidad,0)} unidades</div>
          {inventarioFiltrado.length===0?<div style={{...sCard(),textAlign:"center",padding:40}}><div style={{fontSize:13,color:C.muted}}>No hay artículos con ese filtro.</div></div>
            :inventarioFiltrado.map((item,i)=>(<div key={i} style={sCard({padding:14})}><div style={{display:"flex",gap:12,alignItems:"center"}}>{item.foto?<img src={item.foto} alt="" style={{width:52,height:52,borderRadius:10,objectFit:"cover",flexShrink:0}}/>:<div style={{width:52,height:52,borderRadius:10,background:"#F0EDE8",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:22}}>{item.tipo==="joyeria"?"💍":"👗"}</div>}<div style={{flex:1,minWidth:0}}><div style={{fontSize:14,fontWeight:800,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.producto}</div><div style={{fontSize:12,color:C.muted}}>{item.colorBase}{item.estampado&&item.estampado!=="-"?` · ${item.estampado}`:""}</div><div style={{fontSize:11,color:C.purple,fontWeight:600,marginTop:2}}>📍 {item.ubicacion}</div></div><div style={{textAlign:"right",flexShrink:0}}><div style={{fontSize:22,fontWeight:900,color:C.dark}}>{item.cantidad}</div><div style={{fontSize:10,color:C.muted,textTransform:"uppercase"}}>uds</div></div></div></div>))
          }
        </>}

        {tab==="socias"&&<>
          <div style={sCard()}>
            <div style={{fontSize:17,fontWeight:800,marginBottom:6}}>🌿 Club Hindica</div>
            <div style={{fontSize:14,color:C.muted,lineHeight:1.5,marginBottom:16}}>Por seguridad, los datos de las socias (teléfonos, cumpleaños) ya no se leen desde esta app. Están en el panel protegido del Club, con tu clave de dueña.</div>
            <a href={CLUB_URL+"/#duena"} target="_blank" rel="noreferrer" style={{...sBtn(C.purple,true),display:"block",textAlign:"center",textDecoration:"none",boxSizing:"border-box",marginBottom:10}}>Abrir panel de socias</a>
            <div style={{fontSize:13,color:C.muted}}>Ahí tienes: cumpleaños del mes y saludos por WhatsApp, mensajes del Club (máx. 5 al año), lista de socias y resumen por comuna, edad y color.</div>
          </div>
          <div style={sCard()}>
            <div style={{fontSize:15,fontWeight:800,marginBottom:6}}>Clave del Club en este equipo</div>
            <div style={{fontSize:13,color:C.muted,marginBottom:10}}>Las vendedoras <b>no</b> necesitan la clave: al vender a una socia anotan su nombre (el Club no tiene descuento en caja por ahora). Solo en el teléfono donde guardes la clave se puede buscar a la socia con sus datos.</div>
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <input id="claveClubDuena" type="password" style={sInput} placeholder={clubClave.get()?"Guardada en este equipo ✓":"Clave del Club"}/>
              <button onClick={async()=>{ const el=document.getElementById("claveClubDuena"); const v=(el&&el.value||"").trim(); if(!v)return; const r=await clubRpc("club_buscar",{p_clave:v,p_numero:0}); if(r.error&&r.error.startsWith("Clave"))return alert(r.error); clubClave.set(v); el.value=""; alert("Clave guardada en este equipo ✓"); }} style={{...sBtn(C.purple),padding:"12px 16px"}}>Guardar</button>
            </div>
            <button onClick={()=>{clubClave.set("");alert("Clave del Club borrada en este equipo.");}} style={{...sBtn(C.dark),fontSize:14,padding:"10px 16px"}}>Borrar clave de este equipo</button>
          </div>
        </>}

        {tab==="formacion"&&<>
          <div style={{...sCard({background:"#FEF8F3",border:`1.5px solid ${C.orange}`}),marginBottom:16}}>
            <div style={{fontSize:14,fontWeight:800,color:C.orange,marginBottom:6}}>📚 Sistema de Formación Diaria</div>
            <div style={{fontSize:13,color:C.muted,lineHeight:1.6}}>La apertura de turno ya no tiene preguntas: solo la lista y las fotos. La formación se hace aparte, en "Estoy en entrenamiento" (principios, manual, objeciones y quiz).</div>
          </div>
          {vendedoras.map((v,i)=>{
            const stats=quizStats.filter(s=>s.vendedora===v.nombre);
            const total=stats.length;
            const correctas=stats.filter(s=>s.correcto).length;
            const pct=total>0?Math.round((correctas/total)*100):null;
            const debiles=[...new Set(stats.filter(s=>!s.correcto).map(s=>s.principio))];
            return(
              <div key={i} style={sCard()}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div style={{fontSize:16,fontWeight:800}}>👤 {v.nombre}</div>
                  {pct!==null?<Badge text={`${pct}% correctas`} color={pct>=80?C.green:pct>=60?C.gold:C.red}/>:<Badge text="Sin datos aún" color={C.muted}/>}
                </div>
                <div style={{fontSize:13,color:C.muted,marginBottom:8}}>{total} preguntas respondidas · {correctas} correctas</div>
                {debiles.length>0&&<><div style={{fontSize:12,fontWeight:700,color:C.muted,marginBottom:4}}>TEMAS A REFORZAR:</div>{debiles.map(p=>(<div key={p} style={{fontSize:13,color:C.red,marginBottom:2}}>• {p?`Principio ${p}: ${PRINCIPIOS.find(pr=>pr.numero===p)?.titulo}`:"Situaciones de venta (objeciones, Club, la visita perfecta)"}</div>))}</>}
                {total>0&&debiles.length===0&&<div style={{fontSize:13,color:C.green}}>✓ Sin temas débiles detectados</div>}
              </div>
            );
          })}
        </>}

        {tab==="aperturas"&&<Aperturas tiendas={tiendas}/>}
        {tab==="conteos"&&<Conteos tiendas={tiendas}/>}

        {tab==="embajadoras"&&<PanelEmbajadoras embajadoras={embajadoras} setEmbajadoras={setEmbajadoras} allSales={allSales} params={params}/>}

        {tab==="sueldos"&&<button onClick={()=>setPantallaFin("sueldos")} style={{...sBtn(C.green,true),marginBottom:14,fontSize:15}}>💵 Pagar sueldos (días + comisión) →</button>}
        {tab==="sueldos"&&<PanelSueldos allSales={allSales} embajadoras={embajadoras} params={params} guardarParams={guardarParams} equipo={cfg.equipo||[]}/>}

        {tab==="reposicion"&&<Reposicion tiendas={tiendas} allStock={allStock}/>}

        {tab==="config"&&<>
          <ListaPrecios onCambio={cfg.recargarPrecios}/>
          <ConfigEquipo cfg={cfg} allSales={allSales}/>
          <OfertasSocias cfg={cfg}/>
          <CodigoEntrada cfg={cfg}/>
          <div style={sCard()}>
            <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>🔐 Cambiar mi PIN</div>
            <input style={{...sInput,marginBottom:10}} placeholder="Nuevo PIN de 4 dígitos" maxLength={4} type="password" value={editDuenaPin} onChange={e=>setEditDuenaPin(e.target.value.replace(/\D/g,""))}/>
            <button disabled={editDuenaPin.length!==4} onClick={()=>{setDuenaPin(editDuenaPin);cfg.guardarPinDuena(editDuenaPin);setEditDuenaPin("");setPinMsg("✓ PIN actualizado");setTimeout(()=>setPinMsg(""),2000);}} style={{...sBtn(editDuenaPin.length===4?C.purple:C.border,true),opacity:editDuenaPin.length===4?1:0.5,borderRadius:10,padding:"12px"}}>Guardar nuevo PIN</button>
            {pinMsg&&<div style={{color:C.green,fontWeight:700,marginTop:10}}>{pinMsg}</div>}
          </div>
          <ConfigLocales cfg={cfg} allSales={allSales}/>
        </>}
      </div>
    </div>
  );
}

function OfertasSocias({cfg}){
  const [cat,setCat]=useState("");
  const [prod,setProd]=useState("");
  const [color,setColor]=useState("");
  const [precio,setPrecio]=useState("");
  const [desde,setDesde]=useState("");
  const [hasta,setHasta]=useState("");
  const [msg,setMsg]=useState(null);
  const lista=cfg.ofertas||[];
  const prods=cat?(cat==="Joyería"?JOYERIA_ITEMS:(ROPA_ITEMS[cat]||[])):[];
  const listo=cat&&prod&&Number(precio)>0;
  const crear=async()=>{const r=await cfg.agregarOferta({categoria:cat,producto:prod,color_base:color||null,precio:Number(precio),desde:desde||null,hasta:hasta||null});setMsg(r);if(r.ok){setCat("");setProd("");setColor("");setPrecio("");setDesde("");setHasta("");}};
  const estado=o=>o.activa===false?"Desactivada":ofertaVigente(o)?"Activa":(o.desde&&o.desde>hoyISO()?`Empieza ${fmtDia(o.desde)}`:"Terminada");
  return(
    <div style={sCard({border:`2px solid ${C.gold}`})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>⭐ Ofertas exclusivas socias</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Precio especial solo para socias. Si la clienta no es socia, la app le sugiere a la vendedora ofrecerle el Club.</div>
      {lista.length===0&&<div style={{fontSize:13,color:C.muted,marginBottom:8}}>Aún no hay ofertas.</div>}
      {lista.map(o=>(
        <div key={o.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,padding:"10px 0",borderBottom:`1px solid ${C.border}`}}>
          <div style={{minWidth:0}}><div style={{fontSize:15,fontWeight:700,color:ofertaVigente(o)?C.text:C.muted}}>{o.producto}{o.color_base?` · ${o.color_base}`:""} · {fmt(o.precio)}</div>
            <div style={{fontSize:12,color:ofertaVigente(o)?C.green:C.muted,fontWeight:600}}>{estado(o)}{o.hasta?` · hasta ${fmtDia(o.hasta)}`:" · sin fecha de término"}</div></div>
          <button onClick={async()=>setMsg(await cfg.activarOferta(o,o.activa===false))} style={{...btnMini(o.activa===false?C.green:C.border),color:o.activa===false?C.white:C.text,flexShrink:0}}>{o.activa===false?"Activar":"Desactivar"}</button>
        </div>
      ))}
      <div style={{marginTop:14,background:C.bg,borderRadius:12,padding:12}}>
        <div style={{fontSize:14,fontWeight:800,marginBottom:8}}>Nueva oferta</div>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{[...Object.keys(ROPA_ITEMS),"Joyería"].map(x=><TagBtn key={x} label={x} active={cat===x} onClick={()=>{setCat(x);setProd("");}}/>)}</div>
        {cat&&<div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{prods.map(x=><TagBtn key={x} label={x} active={prod===x} color={C.gold} bgActive="#FFF6E5" onClick={()=>setProd(x)}/>)}</div>}
        {prod&&<>
          <div style={{fontSize:12,color:C.muted,margin:"4px 0 6px"}}>Color (opcional: si no eliges, vale para todos los colores)</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:10}}>{COLORES.map(x=><TagBtn key={x} label={x} active={color===x} onClick={()=>setColor(color===x?"":x)}/>)}</div>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><span style={{fontSize:16,fontWeight:700,color:C.muted}}>$</span><input type="number" style={sInput} placeholder="Precio para socias" value={precio} onChange={e=>setPrecio(e.target.value)}/></div>
          <div style={{display:"flex",gap:8,marginBottom:8}}>
            <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted,marginBottom:4}}>Desde (opcional)</div><input style={{...sInput,minWidth:0,padding:"12px 8px"}} type="date" value={desde} onChange={e=>setDesde(e.target.value)}/></div>
            <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted,marginBottom:4}}>Hasta (opcional)</div><input style={{...sInput,minWidth:0,padding:"12px 8px"}} type="date" value={hasta} onChange={e=>setHasta(e.target.value)}/></div>
          </div>
        </>}
        <button disabled={!listo} onClick={crear} style={{...sBtn(listo?C.gold:C.border,true),borderRadius:10,padding:"12px",opacity:listo?1:0.5}}>+ Crear oferta</button>
      </div>
      <MsgLinea msg={msg}/>
    </div>
  );
}

function CodigoEntrada({cfg}){
  const [v,setV]=useState("");
  const [msg,setMsg]=useState(null);
  const guardar=async()=>{
    try{ await cfg.guardarCodigoAcceso(v.trim()); setMsg({ok:true,msg:"✓ Código guardado. Los teléfonos que tenían el código anterior lo pedirán de nuevo."}); setV(""); }
    catch(e){ setMsg({ok:false,msg:"No se pudo guardar. Revisa la conexión."}); }
  };
  return(
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🚪 Código de entrada a la app</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:10}}>Se pide una vez en cada teléfono. Quien no lo sepa no puede pasar de la pantalla de bienvenida.</div>
      <input style={{...sInput,marginBottom:10}} placeholder="Nuevo código (mínimo 4 letras o números)" value={v} onChange={e=>setV(e.target.value)} autoComplete="off"/>
      <button disabled={v.trim().length<4} onClick={guardar} style={{...sBtn(v.trim().length>=4?C.dark:C.border,true),borderRadius:10,padding:"12px",opacity:v.trim().length>=4?1:0.5}}>Guardar código</button>
      <MsgLinea msg={msg}/>
    </div>
  );
}

function MsgLinea({msg}){
  if(!msg)return null;
  return <div style={{marginTop:10,fontSize:13,fontWeight:600,color:msg.ok?C.green:C.red}}>{msg.msg}</div>;
}
const btnMini=(color)=>({...sBtn(color),padding:"6px 12px",fontSize:12,borderRadius:8});

function ElegirTiendas({opciones,valor,onChange}){
  return(
    <div style={{marginBottom:8}}>
      <div style={{fontSize:12,color:C.muted,marginBottom:6}}>¿En qué tienda(s) trabaja?</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
        {opciones.map(t=>{const on=valor.includes(t);return(<button key={t} onClick={()=>onChange(on?valor.filter(x=>x!==t):[...valor,t])} style={{padding:"7px 12px",borderRadius:999,fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:"inherit",border:`1.5px solid ${on?C.purple:C.border}`,background:on?C.purple:C.white,color:on?C.white:C.text}}>{on?"✓ ":""}{t}</button>);})}
      </div>
    </div>
  );
}

// ─── LISTA DE PRECIOS (dos versiones para la ropa) ───
function ListaPrecios({onCambio}){
  const [p,setP]=useState(()=>JSON.parse(JSON.stringify(PRECIOS)));
  const [nombres,setNombres]=useState({...VERS});
  const [msg,setMsg]=useState(null);
  const [abierta,setAbierta]=useState(false);
  const set=(prod,k,v)=>setP(x=>({...x,[prod]:{...(x[prod]||{}),[k]:v===""?undefined:Math.max(0,parseInt(v,10)||0)}}));
  const guardar=async()=>{ try{ await cfgApi.guardarClave("precios",JSON.stringify(p)); await cfgApi.guardarClave("nombres_grupos",JSON.stringify(nombres)); PRECIOS=JSON.parse(JSON.stringify(p)); VERS={n:nombres.n||VERS_DEF.n,p:nombres.p||VERS_DEF.p,u:nombres.u||VERS_DEF.u}; onCambio&&onCambio(); setMsg({ok:true,msg:"✓ Precios guardados."}); }catch(e){ setMsg({ok:false,msg:"No se pudo guardar. Revisa la conexión."}); } };
  const cats=[...Object.keys(ROPA_ITEMS),"Joyería"];
  const faltan=Object.entries(ROPA_ITEMS).flatMap(([c,ps])=>ps.filter(pr=>c!=="Outlet"&&!SIN_DESCUENTO[pr]&&(!p[pr]||!p[pr].n))).length;
  const inp={width:70,height:36,textAlign:"right",fontSize:14,fontWeight:700,border:`1.5px solid ${C.border}`,borderRadius:8,padding:"0 8px",fontFamily:"inherit",background:C.white,color:C.text};
  return(
    <div style={sCard({border:`2px solid ${C.gold}`})}>
      <div onClick={()=>setAbierta(!abierta)} style={{display:"flex",justifyContent:"space-between",alignItems:"center",cursor:"pointer"}}>
        <div><div style={{fontSize:16,fontWeight:800}}>💲 Lista de precios</div><div style={{fontSize:12,color:faltan?C.red:C.green}}>{faltan?`Faltan ${faltan} precios`:"✓ Todos los precios están"}</div></div>
        <div style={{fontSize:18}}>{abierta?"▲":"▼"}</div>
      </div>
      {abierta&&<>
        <div style={{fontSize:13,color:C.muted,margin:"10px 0"}}>Un precio por producto, igual para los tres grupos (2025, 2026 y sari). Si haces un descuento a una clienta, la vendedora puede cambiar el precio en la venta. Con esto la venta pone el precio sola y la app calcula cuánto vale el stock y cuánto falta en un conteo.</div>
        <div style={{display:"flex",gap:6,marginBottom:12}}>
          {VERSIONES.map(({k})=><div key={k} style={{flex:1,minWidth:0}}><div style={{fontSize:10,color:C.muted,fontWeight:700}}>NOMBRE GRUPO</div><input style={{...sInput,padding:"10px 8px",fontSize:13}} value={nombres[k]||""} onChange={e=>setNombres(x=>({...x,[k]:e.target.value}))}/></div>)}
        </div>
        <div style={{borderRadius:12,overflow:"hidden",border:`1px solid ${C.border}`}}>
          {cats.map(c=>{ const prods=c==="Joyería"?JOYERIA_ITEMS:ROPA_ITEMS[c]; const dos=tieneVersion(c); return(<div key={c}>
            <div style={{background:"#F0EDE8",padding:"5px 10px",fontSize:11,fontWeight:800,color:C.muted,textTransform:"uppercase",display:"flex",justifyContent:"space-between"}}><span>{c}</span><span style={{width:70,textAlign:"center"}}>Precio</span></div>
            {prods.map(pr=>(<div key={pr} style={{display:"flex",alignItems:"center",gap:6,padding:"6px 10px",borderBottom:`1px solid ${C.border}`,background:C.white}}>
              <div style={{flex:1,minWidth:0,fontSize:13,fontWeight:600}}>{pr}{SIN_DESCUENTO[pr]&&<span style={{fontSize:11,color:C.muted,fontWeight:500}}> · sin descuento</span>}</div>
              {[VERSIONES[0]].map(({id,k})=><input key={k} type="number" inputMode="numeric" placeholder={c==="Outlet"?String(PRECIO_OUTLET):SIN_DESCUENTO[pr]?String(SIN_DESCUENTO[pr]):"$"} value={p[pr]?.[k]??""} onChange={e=>set(pr,k,e.target.value)} style={{...inp,borderColor:id==="unica"?"#D9CDE8":C.border}}/>)}
            </div>))}
          </div>);})}
        </div>
        <div style={{fontSize:11,color:C.muted,marginTop:6}}>Joyería y accesorios: si cada pieza tiene un precio distinto, pon el más común. La vendedora igual puede cambiarlo en la venta.</div>
        <button onClick={guardar} style={{...sBtn(C.gold,true),marginTop:12,padding:"12px"}}>Guardar precios</button>
        <MsgLinea msg={msg}/>
      </>}
    </div>
  );
}

// Lista de ventas de un día (y tienda) en el panel de la dueña, con opción de eliminar una venta
function VentasDelDia({k,tienda,allSales,setAllSales,setAllStock,onClose}){
  const [confirmar,setConfirmar]=useState(null);
  const [borrando,setBorrando]=useState(false);
  const [msg,setMsg]=useState("");
  const lista=allSales.filter(s=>{ const f=fechaVenta(s); return f&&f.toLocaleDateString("en-CA")===k&&(!tienda||s.tienda===tienda); }).sort((a,b)=>(fechaVenta(a)||0)-(fechaVenta(b)||0));
  const total=lista.reduce((a,s)=>a+(s.precio||0),0);
  const hora=s=>{ const f=fechaVenta(s); return f?f.toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit"}):""; };
  const pagoTxt=s=>{ const m=MEDIOS_PAGO.find(p=>p.id===(s.pago||s.medio_pago)); return m?`${m.icon} ${m.label}`:(s.pago||""); };
  const d=new Date(k+"T12:00:00");
  const eliminar=async s=>{
    setBorrando(true); setMsg("");
    try{
      if(s.id===undefined||s.id===null)throw new Error("sin id");
      const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?id=eq.${s.id}`,{method:"DELETE",headers:{...stockHeaders,Prefer:"return=representation"}});
      const borradas=r.ok?await r.json().catch(()=>[]):null;
      if(!r.ok||!Array.isArray(borradas)||borradas.length===0){ setBorrando(false); setConfirmar(null); return setMsg("⚠️ La base no dejó eliminar la venta. Avísale a Claude para activar el permiso de borrar en Supabase."); }
      setAllSales(p=>p.filter(x=>x.id!==s.id));
      // devolver la prenda al stock de esa tienda
      if(s.tienda&&s.producto&&s.categoria!=="Cambio") setAllStock(prev=>{ const tot=prev.filter(x=>x.ubicacion===s.tienda&&x.producto===s.producto&&x.cantidad>0).reduce((a,x)=>a+x.cantidad,0); const joy=s.categoria==="Joyería"; return ajustarTotal(prev,s.tienda,s.producto,tot+1,{tipo:joy?"joyeria":"ropa",categoria:joy?"":s.categoria}); });
      setMsg(`✓ Venta eliminada: ${s.producto} ${fmt(s.precio)}. Se devolvió 1 al stock de ${s.tienda}.`);
    }catch(e){ setMsg("⚠️ No se pudo eliminar. Revisa la conexión e intenta de nuevo."); }
    setBorrando(false); setConfirmar(null);
  };
  return(<div style={{marginTop:14,borderTop:`2px solid ${C.purple}`,paddingTop:12}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8,gap:8}}>
      <div><div style={{fontSize:15,fontWeight:800}}>{d.toLocaleDateString("es-CL",{weekday:"long",day:"numeric",month:"long"})}{tienda?` · ${tienda}`:" · todas las tiendas"}</div>
        <div style={{fontSize:12,color:C.muted}}>{agruparCompras(lista).length} {agruparCompras(lista).length===1?"compra":"compras"} · {lista.length} {lista.length===1?"artículo":"artículos"} · {fmt(total)}</div></div>
      <button onClick={onClose} style={{border:"none",background:"#EEE8F3",color:C.purple,borderRadius:8,padding:"6px 10px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>Cerrar</button>
    </div>
    {msg&&<div style={{fontSize:13,fontWeight:700,color:msg.startsWith("✓")?C.green:C.red,margin:"6px 0 10px"}}>{msg}</div>}
    {lista.length===0&&<div style={{fontSize:13,color:C.muted}}>No hay ventas.</div>}
    {agruparCompras(lista).map((items,gi)=>{ const s0=items[0]; const totC=items.reduce((a,x)=>a+(x.precio||0),0); const multi=items.length>1;
      return(<div key={s0.ticket||s0.id||gi} style={{padding:"10px 0",borderTop:`1px solid ${C.border}`}}>
        <div style={{display:"flex",gap:8,alignItems:"flex-start",marginBottom:4}}>
          <div style={{fontSize:12,color:C.muted,width:42,flexShrink:0,paddingTop:2}}>{hora(s0)}</div>
          <div style={{flex:1,minWidth:0,fontSize:12,color:C.muted}}><b style={{color:C.text}}>{s0.vendedora}</b>{!tienda?` · ${s0.tienda}`:""} · {pagoTxt(s0)}{s0.nombre_socia?` · socia ${s0.nombre_socia}`:""}{s0.ticket?` · ${s0.ticket}`:""}</div>
          {multi&&<div style={{fontSize:15,fontWeight:900,whiteSpace:"nowrap"}}>{fmt(totC)}</div>}
        </div>
        {items.map((s,i)=>{ const idx=lista.indexOf(s); const previa=lista[idx-1]; const repetida=previa&&(!s.ticket||previa.ticket!==s.ticket)&&previa.producto===s.producto&&previa.precio===s.precio&&previa.vendedora===s.vendedora&&previa.tienda===s.tienda&&Math.abs((fechaVenta(s)||0)-(fechaVenta(previa)||0))<10*60*1000;
          return(<div key={s.id??i} style={{marginLeft:50}}>
          <div style={{display:"flex",gap:8,alignItems:"center",padding:"3px 0"}}>
            <div style={{flex:1,minWidth:0,fontSize:14,fontWeight:multi?600:700}}>{multi?"• ":""}{s.producto}{s.descuento&&s.descuento!=="0"?<span style={{fontSize:11,color:C.green,fontWeight:700}}> −{String(s.descuento).replace(/%$/,"")}%</span>:null}{repetida&&<span style={{fontSize:11,color:C.orange,fontWeight:800}}> · ¿repetida?</span>}</div>
            <div style={{fontSize:14,fontWeight:multi?600:800,whiteSpace:"nowrap"}}>{fmt(s.precio)}</div>
            <button onClick={()=>{setConfirmar(confirmar===s.id?null:s.id);setMsg("");}} aria-label={`Eliminar ${s.producto}`} style={{border:"none",background:"transparent",fontSize:15,cursor:"pointer",padding:"0 2px"}}>🗑️</button>
          </div>
          {confirmar===s.id&&<div style={{background:"#FDECEC",borderRadius:10,padding:10,margin:"6px 0"}}>
            <div style={{fontSize:13,fontWeight:700,marginBottom:8}}>¿Eliminar {s.producto} ({fmt(s.precio)}){multi?" de esta compra":""}?{s.categoria!=="Cambio"?` Se devuelve 1 al stock de ${s.tienda}.`:""} No se puede deshacer.</div>
            <div style={{display:"flex",gap:8}}>
              <button onClick={()=>setConfirmar(null)} style={{...sBtn(C.border,true),color:C.text,padding:"10px",fontSize:13}}>No</button>
              <button disabled={borrando} onClick={()=>eliminar(s)} style={{...sBtn(C.red,true),padding:"10px",fontSize:13,opacity:borrando?0.6:1}}>{borrando?"Eliminando…":"Sí, eliminar"}</button>
            </div>
          </div>}
        </div>);})}
        {multi&&<div style={{marginLeft:50,fontSize:12,color:C.muted,borderTop:`1px dashed ${C.border}`,marginTop:4,paddingTop:4,display:"flex",justifyContent:"space-between"}}><span>{items.length} artículos</span><b style={{color:C.text}}>Total {fmt(totC)}</b></div>}
      </div>);})}
  </div>);
}


// ════════════ FINANZAS Y PEDIDOS (solo dueña, protegido con clave propia) ════════════
async function finRpc(fn,args){
  try{
    const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`,{method:"POST",headers:{apikey:SUPABASE_KEY,"Content-Type":"application/json"},body:JSON.stringify(args)});
    const t=await r.text(); let d=null; try{ d=JSON.parse(t); }catch(e){}
    if(!r.ok){ const m=(d&&d.message)||t||""; if(/Clave incorrecta/.test(m))return {error:"Clave incorrecta",clave:true}; if(/al menos 6/.test(m))return {error:"La clave debe tener al menos 6 caracteres."}; if(/fin_|function|schema cache/.test(m))return {error:"Falta preparar Supabase: corre el código de Finanzas en el SQL Editor."}; return {error:"No se pudo guardar. Intenta de nuevo."}; }
    return {data:d};
  }catch(e){ return {error:"Sin conexión. Intenta de nuevo."}; }
}
const finClave={ get(){ try{return localStorage.getItem("hindica_fin_clave")||"";}catch(e){return "";} }, set(v){ try{ v?localStorage.setItem("hindica_fin_clave",v):localStorage.removeItem("hindica_fin_clave"); }catch(e){} } };

const FIN_CATS=[
  {id:"Stock",icon:"📦",subs:["Mercadería","Envío / flete","Impuestos / aduana","Otros"],proveedor:true,pedido:true},
  {id:"Camioneta",icon:"🛻",subs:["Diésel","Mantención","Otros"]},
  {id:"Decoración tiendas",icon:"🎨",tienda:true},
  {id:"Mantención tiendas",icon:"🔧",tienda:true},
  {id:"Arriendo y cuentas",icon:"🏠",subs:["Arriendo","Luz","Agua","Internet / teléfono","Otros"],tienda:true},
  {id:"Sueldos",icon:"👥"},
  {id:"Marketing",icon:"📣"},
  {id:"Otros",icon:"📋"},
];
const FIN_DOCS=["Factura","Boleta","Sin documento"];
const finCat=id=>FIN_CATS.find(c=>c.id===id)||FIN_CATS[FIN_CATS.length-1];
const finHoy=()=>new Date().toLocaleDateString("en-CA",{timeZone:"America/Santiago"});
const finFecha=f=>f?new Date(f+"T12:00:00").toLocaleDateString("es-CL",{day:"numeric",month:"short"}):"";
const MESES=["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

function FinClave({onOk,onBack}){
  const [hay,setHay]=useState(null); const [c1,setC1]=useState(""); const [c2,setC2]=useState(""); const [msg,setMsg]=useState(""); const [cargando,setCargando]=useState(false);
  useEffect(()=>{ finRpc("fin_hay_clave",{}).then(r=>{ if(r.error)setMsg(r.error); else setHay(!!r.data); }); },[]);
  const entrar=async()=>{ setMsg(""); setCargando(true);
    if(hay===false){ if(c1.length<6){setCargando(false);return setMsg("La clave debe tener al menos 6 caracteres.");} if(c1!==c2){setCargando(false);return setMsg("Las dos claves no son iguales.");}
      const r=await finRpc("fin_set_clave",{p_nueva:c1,p_actual:null}); if(r.error){setCargando(false);return setMsg(r.error);} }
    const d=new Date(); const r=await finRpc("fin_leer",{p_clave:c1,p_desde:"2000-01-01",p_hasta:"2000-01-02"}); setCargando(false);
    if(r.error)return setMsg(r.error); finClave.set(c1); onOk(c1); };
  return(<div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif"}}>
    <Header title="Finanzas y pedidos" subtitle="Solo para la dueña" color={C.dark} onBack={onBack}/>
    <div style={{padding:20}}><div style={sCard()}>
      {hay===null&&!msg&&<div style={{color:C.muted}}>Cargando…</div>}
      {hay===false&&<><div style={{fontSize:17,fontWeight:800,marginBottom:6}}>🔐 Crea tu clave de finanzas</div>
        <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Solo con esta clave se pueden ver y anotar gastos y pedidos. No se la des a nadie; se guarda en este teléfono.</div>
        <input type="password" style={{...sInput,marginBottom:8}} placeholder="Clave nueva (mínimo 6)" value={c1} onChange={e=>setC1(e.target.value)}/>
        <input type="password" style={{...sInput,marginBottom:12}} placeholder="Repite la clave" value={c2} onChange={e=>setC2(e.target.value)}/></>}
      {hay===true&&<><div style={{fontSize:17,fontWeight:800,marginBottom:6}}>🔐 Clave de finanzas</div>
        <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Se pide una vez en cada teléfono.</div>
        <input type="password" style={{...sInput,marginBottom:12}} placeholder="Tu clave" value={c1} onChange={e=>setC1(e.target.value)} onKeyDown={e=>e.key==="Enter"&&entrar()}/></>}
      {msg&&<div style={{color:C.red,fontSize:13,fontWeight:700,marginBottom:10}}>{msg}</div>}
      {hay!==null&&<button onClick={entrar} disabled={cargando} style={{...sBtn(C.dark,true),opacity:cargando?0.6:1}}>{cargando?"…":hay?"Entrar":"Crear clave y entrar"}</button>}
    </div></div>
  </div>);
}

function FinGastoForm({inicial,clave,pedidos,tiendas,onDone,onCancel}){
  const [g,setG]=useState(()=>({fecha:finHoy(),categoria:"",subcategoria:"",proveedor:"",descripcion:"",tienda:"",documento:"",pedido_id:"",...inicial,monto:inicial&&inicial.monto?String(inicial.monto):""}));
  const [foto,setFoto]=useState(undefined);   // undefined = sin cambio
  const [fotoVieja,setFotoVieja]=useState(null);
  const [guardando,setGuardando]=useState(false); const [msg,setMsg]=useState(""); const [borrar,setBorrar]=useState(false);
  const set=(k,v)=>setG(p=>({...p,[k]:v}));
  const cat=g.categoria?finCat(g.categoria):null;
  useEffect(()=>{ if(g.id&&g.tiene_foto)finRpc("fin_foto",{p_clave:clave,p_id:g.id}).then(r=>{ if(r.data)setFotoVieja(r.data); }); },[]);
  const monto=Number(String(g.monto).replace(/\D/g,""))||0;
  const ok=g.categoria&&monto>0&&g.documento&&(!cat||!cat.subs||g.subcategoria);
  const guardar=async()=>{ if(!ok)return; setGuardando(true); setMsg("");
    const fila={...g,monto,pedido_id:g.pedido_id||null,tienda:g.tienda||null,proveedor:g.proveedor.trim()||null,descripcion:g.descripcion.trim()||null,subcategoria:g.subcategoria||null};
    delete fila.tiene_foto; delete fila.creado;
    if(foto!==undefined)fila.foto=foto; else if(!g.id)fila.foto=null;
    if(g.documento==="Factura"&&foto===undefined&&!g.id)fila.foto=null;
    const r=await finRpc("fin_gasto_guardar",{p_clave:clave,g:fila}); setGuardando(false);
    if(r.error)return setMsg(r.error); onDone(`✓ Gasto guardado: ${g.categoria}${g.subcategoria?" · "+g.subcategoria:""} ${fmt(monto)}`); };
  const eliminar=async()=>{ setGuardando(true); const r=await finRpc("fin_gasto_borrar",{p_clave:clave,p_id:g.id}); setGuardando(false); if(r.error)return setMsg(r.error); onDone("✓ Gasto eliminado."); };
  const lbl={fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6,marginTop:14};
  const chip=(sel)=>({padding:"10px 12px",borderRadius:10,border:`2px solid ${sel?C.dark:C.border}`,background:sel?C.dark:C.white,color:sel?C.white:C.text,fontSize:14,fontWeight:700,cursor:"pointer",fontFamily:"inherit"});
  const abiertos=pedidos.filter(p=>!(p.fechas&&p.fechas.cargado)||String(p.id)===String(g.pedido_id));
  return(<div style={sCard()}>
    <div style={{fontSize:17,fontWeight:800}}>{g.id?"Editar gasto":"Nuevo gasto"}</div>
    <div style={lbl}>Categoría</div>
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
      {FIN_CATS.map(c=><button key={c.id} onClick={()=>setG(p=>({...p,categoria:c.id,subcategoria:c.subs&&c.subs.includes(p.subcategoria)?p.subcategoria:""}))} style={{...chip(g.categoria===c.id),textAlign:"left"}}>{c.icon} {c.id}</button>)}
    </div>
    {cat&&cat.subs&&<><div style={lbl}>Tipo</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{cat.subs.map(s=><button key={s} onClick={()=>set("subcategoria",s)} style={chip(g.subcategoria===s)}>{s}</button>)}</div></>}
    {cat&&<>
      <div style={lbl}>Monto ($)</div>
      <input inputMode="numeric" style={{...sInput,fontSize:20,fontWeight:800}} placeholder="0" value={g.monto?Number(String(g.monto).replace(/\D/g,"")||0).toLocaleString("es-CL"):""} onChange={e=>set("monto",e.target.value.replace(/\D/g,""))}/>
      <div style={lbl}>Fecha</div>
      <input type="date" style={sInput} value={g.fecha} onChange={e=>set("fecha",e.target.value)}/>
      {cat.proveedor?<><div style={lbl}>Nombre del proveedor</div><input style={sInput} placeholder={g.subcategoria==="Envío / flete"?"Ej: DHL, agencia de aduana…":"Ej: Jaipur Prints"} value={g.proveedor} onChange={e=>set("proveedor",e.target.value)}/></>
        :<><div style={lbl}>Dónde / a quién (opcional)</div><input style={sInput} placeholder="Ej: Copec, Sodimac…" value={g.proveedor} onChange={e=>set("proveedor",e.target.value)}/></>}
      {cat.pedido&&abiertos.length>0&&<><div style={lbl}>¿De qué pedido? (opcional)</div>
        <select style={sInput} value={g.pedido_id||""} onChange={e=>set("pedido_id",e.target.value)}><option value="">— Ninguno —</option>{abiertos.map(p=><option key={p.id} value={p.id}>{p.proveedor}{p.nombre?` · ${p.nombre}`:""}</option>)}</select></>}
      {cat.tienda&&<><div style={lbl}>Tienda (opcional)</div>
        <select style={sInput} value={g.tienda||""} onChange={e=>set("tienda",e.target.value)}><option value="">— General / varias —</option>{tiendas.map(t=><option key={t} value={t}>{t}</option>)}</select></>}
      <div style={lbl}>Detalle (opcional)</div>
      <input style={sInput} placeholder="Ej: pintura vitrina, 2 mangueras…" value={g.descripcion} onChange={e=>set("descripcion",e.target.value)}/>
      <div style={lbl}>Documento</div>
      <div style={{display:"flex",gap:8}}>{FIN_DOCS.map(d=><button key={d} onClick={()=>set("documento",d)} style={{...chip(g.documento===d),flex:1,padding:"10px 6px",fontSize:13}}>{d}</button>)}</div>
      {g.documento&&g.documento!=="Factura"&&<div style={{marginTop:12}}>
        {foto===undefined&&fotoVieja?<div><img src={fotoVieja} alt="Comprobante" style={{width:"100%",borderRadius:10,maxHeight:260,objectFit:"contain",background:"#F0EDE8"}}/><button onClick={()=>{setFotoVieja(null);setFoto(null);}} style={{...sBtn(C.dark),fontSize:13,padding:"8px 14px",marginTop:8}}>Cambiar foto</button></div>
        :<FotoInput galeria label="Foto del comprobante (opcional)" value={foto||null} onChange={v=>setFoto(v)}/>}
      </div>}
    </>}
    {msg&&<div style={{color:C.red,fontSize:13,fontWeight:700,marginTop:12}}>{msg}</div>}
    <div style={{display:"flex",gap:8,marginTop:16}}>
      <button onClick={onCancel} style={{...sBtn(C.border,true),color:C.text,flex:1}}>Cancelar</button>
      <button onClick={guardar} disabled={!ok||guardando} style={{...sBtn(C.green,true),flex:2,opacity:(!ok||guardando)?0.5:1}}>{guardando?"Guardando…":"✓ Guardar gasto"}</button>
    </div>
    {g.id&&!borrar&&<button onClick={()=>setBorrar(true)} style={{background:"none",border:"none",color:C.red,fontSize:13,fontWeight:700,marginTop:12,cursor:"pointer",fontFamily:"inherit"}}>🗑️ Eliminar este gasto</button>}
    {g.id&&borrar&&<div style={{background:"#FDECEC",borderRadius:10,padding:10,marginTop:12}}><div style={{fontSize:13,fontWeight:700,marginBottom:8}}>¿Eliminar este gasto? No se puede deshacer.</div>
      <div style={{display:"flex",gap:8}}><button onClick={()=>setBorrar(false)} style={{...sBtn(C.border,true),color:C.text,padding:"10px",fontSize:13}}>No</button><button onClick={eliminar} style={{...sBtn(C.red,true),padding:"10px",fontSize:13}}>Sí, eliminar</button></div></div>}
  </div>);
}

async function finVentasMes(desde,hasta){
  try{ let tot=0,n=0; for(let off=0;off<50000;off+=1000){
      const r=await fetch(`${SUPABASE_URL}/rest/v1/ventas?select=precio&created_at=gte.${encodeURIComponent(desde)}&created_at=lt.${encodeURIComponent(hasta)}&order=id&limit=1000&offset=${off}`,{headers:stockHeaders});
      if(!r.ok)return null; const d=await r.json(); if(!Array.isArray(d))return null; d.forEach(x=>{tot+=x.precio||0;n++;}); if(d.length<1000)break; }
    return {total:tot,n}; }catch(e){ return null; }
}

function Finanzas({tiendas=[],onBack,irPedidos,equipo=[],comisionPct=3,tabInicial="resumen"}){
  const [clave,setClave]=useState(finClave.get());
  const [tab,setTab]=useState(tabInicial);
  const hoy=new Date(); const [mes,setMes]=useState({y:hoy.getFullYear(),m:hoy.getMonth()});
  const [datos,setDatos]=useState(null); const [ventas,setVentas]=useState(undefined);
  const [cargando,setCargando]=useState(false); const [msg,setMsg]=useState(""); const [error,setError]=useState("");
  const [form,setForm]=useState(null);   // {tipo:"gasto"|"pedido", inicial}
  const pad=n=>String(n).padStart(2,"0");
  const desde=`${mes.y}-${pad(mes.m+1)}-01`; const sig=mes.m===11?{y:mes.y+1,m:0}:{y:mes.y,m:mes.m+1}; const hasta=`${sig.y}-${pad(sig.m+1)}-01`;
  const cargar=async()=>{ setCargando(true); setError("");
    const r=await finRpc("fin_leer",{p_clave:clave,p_desde:desde,p_hasta:hasta});
    if(r.clave){ finClave.set(""); setClave(""); setCargando(false); return; }
    if(r.error){ setError(r.error); setCargando(false); return; }
    setDatos(r.data); setCargando(false);
    setVentas(undefined); const ini=new Date(mes.y,mes.m,1), fin=new Date(sig.y,sig.m,1); finVentasMes(ini.toISOString(),fin.toISOString()).then(setVentas); };
  useEffect(()=>{ if(clave&&tab!=="sueldos")cargar(); },[clave,desde,tab==="sueldos"]);
  if(!clave)return <FinClave onOk={setClave} onBack={onBack}/>;
  const gastos=(datos&&datos.gastos)||[]; const pedidos=(datos&&datos.pedidos)||[];
  const totalG=gastos.reduce((a,g)=>a+(Number(g.monto)||0),0);
  const porCat=FIN_CATS.map(c=>{ const gs=gastos.filter(g=>g.categoria===c.id); const subs={}; gs.forEach(g=>{ const k=g.subcategoria||g.tienda||""; if(k)subs[k]=(subs[k]||0)+Number(g.monto); }); return {...c,total:gs.reduce((a,g)=>a+Number(g.monto),0),n:gs.length,subs}; }).filter(c=>c.n>0).sort((a,b)=>b.total-a.total);
  const terminado=m=>{ setForm(null); setMsg(m); cargar(); window.scrollTo(0,0); };
  const nombreMes=`${MESES[mes.m]} ${mes.y}`;
  const tabBtn=(id,l)=><button key={id} onClick={()=>{setTab(id);setForm(null);setMsg("");}} style={{flex:1,padding:"10px 6px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:14,fontWeight:700,background:tab===id?C.white:"rgba(255,255,255,0.12)",color:tab===id?C.dark:C.white}}>{l}</button>;
  return(<div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
    <div style={{background:C.dark,padding:"20px 20px 14px"}}>
      <button onClick={onBack} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:13,cursor:"pointer",marginBottom:12,fontFamily:"inherit"}}>← Panel</button>
      <div style={{fontSize:22,fontWeight:800,color:C.white,marginBottom:12}}>💰 Finanzas</div>
      <div style={{display:"flex",gap:6}}>{tabBtn("resumen","Resumen")}{tabBtn("gastos","Gastos")}{tabBtn("sueldos","Sueldos")}</div>
    </div>
    <div style={{padding:"16px 20px 0"}}>
      {tab==="sueldos"&&<FinSueldos clave={clave} equipo={equipo} comisionPct={comisionPct}/>}
      {tab!=="sueldos"&&<div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
        <button onClick={()=>setMes(mes.m===0?{y:mes.y-1,m:11}:{y:mes.y,m:mes.m-1})} style={{...sBtn(C.white),color:C.dark,border:`1px solid ${C.border}`,padding:"8px 14px"}} aria-label="Mes anterior">‹</button>
        <div style={{fontSize:17,fontWeight:800,textTransform:"capitalize"}}>{nombreMes}</div>
        <button onClick={()=>setMes(sig)} style={{...sBtn(C.white),color:C.dark,border:`1px solid ${C.border}`,padding:"8px 14px"}} aria-label="Mes siguiente">›</button>
      </div>}
      {msg&&tab!=="sueldos"&&<div style={{background:"#E8F4EC",color:C.green,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px",marginBottom:12}}>{msg}</div>}
      {error&&tab!=="sueldos"&&<div style={{background:"#FDECEC",color:C.red,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px",marginBottom:12}}>{error}</div>}
      {cargando&&!datos&&<div style={{color:C.muted}}>Cargando…</div>}

      {form&&form.tipo==="gasto"&&<FinGastoForm key={form.k} inicial={form.inicial} clave={clave} pedidos={pedidos} tiendas={tiendas} onDone={terminado} onCancel={()=>setForm(null)}/>}

      {!form&&tab==="resumen"&&datos&&<>
        <div style={sCard()}>
          <div style={{display:"flex",justifyContent:"space-between",padding:"6px 0"}}><span>Ventas del mes</span><b>{ventas===undefined?"…":ventas===null?"—":fmt(ventas.total)}</b></div>
          <div style={{display:"flex",justifyContent:"space-between",padding:"6px 0"}}><span>Gastos del mes</span><b style={{color:C.red}}>− {fmt(totalG)}</b></div>
          <div style={{display:"flex",justifyContent:"space-between",padding:"10px 0 0",marginTop:6,borderTop:`2px solid ${C.text}`,fontSize:18}}><b>Resultado</b><b style={{color:ventas&&ventas.total-totalG<0?C.red:C.green}}>{ventas?fmt(ventas.total-totalG):"…"}</b></div>
          <div style={{fontSize:12,color:C.muted,marginTop:8}}>Solo cuenta los gastos que anotes aquí. Si no anotas sueldos o arriendos, el resultado sale más alto de lo real.</div>
        </div>
        <button onClick={()=>{setTab("gastos");setForm({tipo:"gasto",k:Date.now()});}} style={{...sBtn(C.orange,true),marginBottom:16}}>＋ Anotar un gasto</button>
        {porCat.length===0?<div style={sCard()}><div style={{color:C.muted,fontSize:14}}>Todavía no hay gastos anotados en {nombreMes}.</div></div>:
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:10}}>Gastos por categoría</div>
          {porCat.map(c=><div key={c.id} style={{padding:"8px 0",borderTop:`1px solid ${C.border}`}}>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:15}}><span>{c.icon} {c.id}</span><b>{fmt(c.total)}</b></div>
            <div style={{height:6,background:"#F0EDE8",borderRadius:3,margin:"6px 0"}}><div style={{height:6,width:`${Math.max(3,Math.round(c.total/totalG*100))}%`,background:C.orange,borderRadius:3}}/></div>
            {Object.keys(c.subs).length>0&&<div style={{fontSize:12,color:C.muted}}>{Object.entries(c.subs).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k} ${fmt(v)}`).join(" · ")}</div>}
          </div>)}
        </div>}
        {irPedidos&&<button onClick={irPedidos} style={{...sBtn(C.white,true),color:C.dark,border:`1.5px solid ${C.dark}`,marginBottom:16}}>📦 Ver pedidos a proveedores</button>}
      </>}

      {!form&&tab==="gastos"&&datos&&<>
        <button onClick={()=>setForm({tipo:"gasto",k:Date.now()})} style={{...sBtn(C.orange,true),marginBottom:16}}>＋ Anotar un gasto</button>
        <div style={sCard({padding:"12px 16px"})}>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:15,marginBottom:4}}><b>{gastos.length} {gastos.length===1?"gasto":"gastos"}</b><b>{fmt(totalG)}</b></div>
          {gastos.length===0&&<div style={{color:C.muted,fontSize:14,padding:"8px 0"}}>No hay gastos en {nombreMes}.</div>}
          {gastos.map(g=>{ const c=finCat(g.categoria); return <div key={g.id} onClick={()=>{setMsg("");setForm({tipo:"gasto",k:g.id,inicial:{...g,proveedor:g.proveedor||"",descripcion:g.descripcion||"",tienda:g.tienda||"",subcategoria:g.subcategoria||"",pedido_id:g.pedido_id?String(g.pedido_id):""}});}} style={{display:"flex",gap:10,padding:"10px 0",borderTop:`1px solid ${C.border}`,cursor:"pointer",alignItems:"center"}}>
            <div style={{fontSize:22}}>{c.icon}</div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:14,fontWeight:700}}>{g.categoria}{g.subcategoria?` · ${g.subcategoria}`:""}</div>
              <div style={{fontSize:12,color:C.muted,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{finFecha(g.fecha)}{g.proveedor?` · ${g.proveedor}`:""}{g.tienda?` · ${g.tienda}`:""}{g.descripcion?` · ${g.descripcion}`:""}</div>
              <div style={{fontSize:11,color:g.documento==="Sin documento"&&!g.tiene_foto?C.orange:C.muted}}>{g.documento}{g.tiene_foto?" · 📎 foto":g.documento!=="Factura"?" · sin foto":""}</div>
            </div>
            <div style={{fontSize:15,fontWeight:800,whiteSpace:"nowrap"}}>{fmt(Number(g.monto))}</div>
          </div>; })}
        </div>
      </>}

      {!form&&<button onClick={()=>{ finClave.set(""); setClave(""); setDatos(null); }} style={{background:"none",border:"none",color:C.muted,fontSize:12,marginTop:8,cursor:"pointer",fontFamily:"inherit"}}>🔒 Cerrar finanzas en este teléfono</button>}
    </div>
  </div>);
}

// ════════════ PEDIDOS A PROVEEDORES ════════════
const PED_PASOS=[["prints","🎨 Prints elegidos"],["telas","🧵 Telas recicladas elegidas"],["items","👗 Artículos elegidos"],["confirmado","🤝 Confirmado con el proveedor"],["pagado","💳 Pagado"],["llego","🚚 Llegó"],["cargado","📦 Cargado a bodega"]];
const pedPaso=p=>{ const f=p.fechas||{}; let ult=null; PED_PASOS.forEach(([k,l])=>{ if(f[k])ult=[k,l]; }); return ult; };
const PED_CATALOGO=[...Object.entries(ROPA_ITEMS).map(([c,ps])=>[c,ps]),["Joyería",JOYERIA_ITEMS]];
const catDeProducto=pr=>{ const e=PED_CATALOGO.find(([c,ps])=>ps.includes(pr)); return e?e[0]:""; };
const pedTotales=p=>{
  const tc=Number(p.tipo_cambio)||0; const ls=(p.lineas||[]).filter(l=>l.producto);
  const unidades=ls.reduce((a,l)=>a+(Number(l.cantidad)||0),0);
  const costoInr=ls.reduce((a,l)=>a+(Number(l.cantidad)||0)*(Number(l.costo_inr)||0),0);
  const costoClp=Math.round(costoInr*tc);
  const extras=Number(p.gastado)||0;   // envío, impuestos, etc. anotados en Finanzas con este pedido
  const venta=ls.reduce((a,l)=>a+(Number(l.cantidad)||0)*precioDe({categoria:catDeProducto(l.producto),producto:l.producto,version:p.grupo||""}),0);
  const sinPrecio=ls.filter(l=>!precioDe({categoria:catDeProducto(l.producto),producto:l.producto,version:p.grupo||""})).map(l=>l.producto);
  const venta30=Math.round(venta*0.7);
  const costoTotal=costoClp+extras;
  return {tc,unidades,costoInr,costoClp,extras,costoTotal,venta,venta30,sinPrecio,porUnidad:unidades?Math.round(costoTotal/unidades):0};
};
const inr=n=>`₹${Math.round(Number(n)||0).toLocaleString("es-CL")}`;

function ListaNombres({titulo,items,onChange,placeholder}){
  const [nuevo,setNuevo]=useState("");
  const agregar=()=>{ const t=nuevo.trim(); if(!t)return; onChange([...(items||[]),t]); setNuevo(""); };
  return(<div style={{marginTop:12}}>
    <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6}}>{titulo} ({(items||[]).length})</div>
    <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{(items||[]).map((t,i)=><span key={i} style={{background:"#F0EDE8",borderRadius:16,padding:"6px 10px",fontSize:13,display:"inline-flex",gap:6,alignItems:"center"}}>{t}<button onClick={()=>onChange(items.filter((_,j)=>j!==i))} aria-label={`Quitar ${t}`} style={{border:"none",background:"none",cursor:"pointer",color:C.muted,fontSize:14,padding:0}}>✕</button></span>)}</div>
    <div style={{display:"flex",gap:8}}><input style={sInput} placeholder={placeholder} value={nuevo} onChange={e=>setNuevo(e.target.value)} onKeyDown={e=>e.key==="Enter"&&agregar()}/><button onClick={agregar} style={{...sBtn(C.dark),padding:"10px 16px"}}>＋</button></div>
  </div>);
}

function PedidoForm({inicial,clave,setAllStock,onDone,onCancel}){
  const [p,setP]=useState(()=>({proveedor:"",nombre:"",grupo:"p2026",tipo_cambio:"",fechas:{},prints:[],telas:[],lineas:[],pagado_inr:"",bodega:BODEGAS[0],notas:"",...inicial}));
  const [guardando,setGuardando]=useState(false); const [msg,setMsg]=useState(""); const [borrar,setBorrar]=useState(false); const [cargar,setCargar]=useState(false);
  const set=(k,v)=>setP(x=>({...x,[k]:v}));
  const setFecha=(k,v)=>setP(x=>({...x,fechas:{...x.fechas,[k]:v||undefined}}));
  const setLinea=(i,k,v)=>setP(x=>({...x,lineas:x.lineas.map((l,j)=>j===i?{...l,[k]:v}:l)}));
  const t=pedTotales(p);
  const lbl={fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6,marginTop:14};
  const sec={...sCard(),padding:16};
  const yaCargado=!!(p.fechas&&p.fechas.cargado);
  const recibidas=p.lineas.reduce((a,l)=>a+(l.recibido===""||l.recibido===undefined?0:Number(l.recibido)||0),0);
  const contadas=p.lineas.filter(l=>l.producto).every(l=>l.recibido!==""&&l.recibido!==undefined);
  const guardar=async(extra={},texto)=>{ if(!p.proveedor.trim()){setMsg("Falta el nombre del proveedor.");return false;} setGuardando(true); setMsg("");
    const fila={...p,...extra,proveedor:p.proveedor.trim(),lineas:p.lineas.filter(l=>l.producto),tipo_cambio:p.tipo_cambio===""?null:String(p.tipo_cambio).replace(",","."),pagado_inr:p.pagado_inr===""?null:String(p.pagado_inr).replace(/\D/g,"")};
    delete fila.gastado; delete fila.creado;
    const r=await finRpc("fin_pedido_guardar",{p_clave:clave,p:fila}); setGuardando(false);
    if(r.error){ setMsg(r.error); return false; } onDone(texto||`✓ Pedido guardado: ${fila.proveedor}${fila.nombre?" · "+fila.nombre:""}`); return true; };
  const cargarABodega=async()=>{
    const ls=p.lineas.filter(l=>l.producto&&Number(l.recibido)>0); if(!ls.length)return;
    setGuardando(true);
    const ok=await setAllStock(prev=>{ let u=prev.map(s=>({...s}));
      ls.forEach(l=>{ const cat=catDeProducto(l.producto); const joy=cat==="Joyería"; const v=tieneVersion(cat)?(p.grupo||""):"";
        const fila=u.find(s=>s.ubicacion===p.bodega&&s.producto===l.producto&&(s.version||"")===v&&s.colorBase===SURTIDO);
        if(fila)fila.cantidad+=Number(l.recibido);
        else u.push({id:nuevoIdStock(),tipo:joy?"joyeria":"ropa",categoria:joy?"":cat,producto:l.producto,version:v,colorBase:SURTIDO,estampado:"-",colorAcento:"-",foto:null,cantidad:Number(l.recibido),ubicacion:p.bodega,fechaIngreso:new Date()}); });
      return u; });
    setGuardando(false);
    if(ok===false){ setMsg("⚠️ No se pudo guardar el stock. Intenta de nuevo."); return; }
    await guardar({fechas:{...p.fechas,cargado:finHoy(),llego:p.fechas.llego||finHoy()}},`✓ ${recibidas} unidades cargadas a ${p.bodega}.`);
  };
  return(<div>
    <div style={sec}>
      <div style={{fontSize:17,fontWeight:800}}>{p.id?"Pedido":"Nuevo pedido a proveedor"}</div>
      <div style={lbl}>Proveedor</div><input style={sInput} placeholder="Ej: Jaipur Prints" value={p.proveedor} onChange={e=>set("proveedor",e.target.value)}/>
      <div style={lbl}>Nombre del pedido</div><input style={sInput} placeholder="Ej: Temporada verano 2027" value={p.nombre||""} onChange={e=>set("nombre",e.target.value)}/>
      <div style={{display:"flex",gap:8}}>
        <div style={{flex:1}}><div style={lbl}>1 rupia = $ pesos</div><input inputMode="decimal" style={sInput} placeholder="Ej: 11" value={p.tipo_cambio??""} onChange={e=>set("tipo_cambio",e.target.value)}/></div>
        <div style={{flex:1}}><div style={lbl}>Grupo de la ropa</div><select style={sInput} value={p.grupo||""} onChange={e=>set("grupo",e.target.value)}>{VER_IDS.map(v=><option key={v} value={v}>{nombreVersion(v)}</option>)}</select></div>
      </div>
    </div>

    <div style={sec}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>Pasos y fechas</div>
      {PED_PASOS.filter(([k])=>k!=="cargado").map(([k,l])=>(<div key={k} style={{display:"flex",alignItems:"center",gap:8,padding:"8px 0",borderTop:`1px solid ${C.border}`}}>
        <div style={{flex:1,fontSize:14,fontWeight:700,color:p.fechas[k]?C.text:C.muted}}>{p.fechas[k]?"✓ ":""}{l}</div>
        <input type="date" style={{...sInput,width:150,padding:"8px 10px",fontSize:14}} value={p.fechas[k]||""} onChange={e=>setFecha(k,e.target.value)} aria-label={l}/>
        {!p.fechas[k]&&<button onClick={()=>setFecha(k,finHoy())} style={{...sBtn(C.dark),padding:"8px 10px",fontSize:12}}>Hoy</button>}
      </div>))}
      {p.fechas.pagado&&<div style={{display:"flex",alignItems:"center",gap:8,paddingTop:6}}><div style={{flex:1,fontSize:13,color:C.muted}}>Monto pagado (rupias)</div><input inputMode="numeric" style={{...sInput,width:150,padding:"8px 10px"}} placeholder="₹" value={p.pagado_inr??""} onChange={e=>set("pagado_inr",e.target.value.replace(/\D/g,""))}/></div>}
      {yaCargado&&<div style={{fontSize:13,color:C.green,fontWeight:700,marginTop:8}}>📦 Cargado a {p.bodega} el {finFecha(p.fechas.cargado)}</div>}
    </div>

    <div style={sec}>
      <div style={{fontSize:16,fontWeight:800}}>Prints y telas</div>
      <ListaNombres titulo="Prints elegidos" items={p.prints} onChange={v=>set("prints",v)} placeholder="Nombre o código del print"/>
      <ListaNombres titulo="Telas recicladas" items={p.telas} onChange={v=>set("telas",v)} placeholder="Nombre o código de la tela"/>
    </div>

    <div style={sec}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>Artículos pedidos</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:6}}>Precio de costo en rupias, por unidad.</div>
      {p.lineas.map((l,i)=>{ const pv=l.producto?precioDe({categoria:catDeProducto(l.producto),producto:l.producto,version:p.grupo||""}):0; return(<div key={i} style={{borderTop:`1px solid ${C.border}`,padding:"10px 0"}}>
        <div style={{display:"flex",gap:8}}>
          <select style={{...sInput,flex:1,padding:"10px"}} value={l.producto||""} onChange={e=>setLinea(i,"producto",e.target.value)}><option value="">— Producto —</option>{PED_CATALOGO.map(([c,ps])=><optgroup key={c} label={c}>{ps.map(pr=><option key={pr} value={pr}>{pr}</option>)}</optgroup>)}</select>
          <button onClick={()=>set("lineas",p.lineas.filter((_,j)=>j!==i))} aria-label="Quitar artículo" style={{border:"none",background:"none",fontSize:16,cursor:"pointer"}}>🗑️</button>
        </div>
        <div style={{display:"flex",gap:8,marginTop:8}}>
          <div style={{flex:1}}><div style={{fontSize:11,color:C.muted}}>Cantidad</div><input inputMode="numeric" style={{...sInput,padding:"10px"}} value={l.cantidad??""} onChange={e=>setLinea(i,"cantidad",e.target.value.replace(/\D/g,""))}/></div>
          <div style={{flex:1}}><div style={{fontSize:11,color:C.muted}}>Costo c/u (₹)</div><input inputMode="numeric" style={{...sInput,padding:"10px"}} value={l.costo_inr??""} onChange={e=>setLinea(i,"costo_inr",e.target.value.replace(/[^\d.]/g,""))}/></div>
        </div>
        <input style={{...sInput,padding:"10px",marginTop:8,fontSize:14}} placeholder="Print / tela de esta línea (opcional)" value={l.nota||""} onChange={e=>setLinea(i,"nota",e.target.value)}/>
        {l.producto&&<div style={{fontSize:12,color:C.muted,marginTop:6}}>Costo {inr((Number(l.cantidad)||0)*(Number(l.costo_inr)||0))}{t.tc?` ≈ ${fmt(Math.round((Number(l.cantidad)||0)*(Number(l.costo_inr)||0)*t.tc))}`:""} · Venta {pv?fmt((Number(l.cantidad)||0)*pv):"sin precio en la lista"}</div>}
      </div>);})}
      <button onClick={()=>set("lineas",[...p.lineas,{producto:"",cantidad:"",costo_inr:"",nota:""}])} style={{...sBtn(C.white,true),color:C.dark,border:`1.5px dashed ${C.dark}`,marginTop:8,fontSize:14}}>＋ Agregar artículo</button>
    </div>

    <div style={{...sec,background:"#1C3A2E",color:C.white}}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:8}}>Números del pedido</div>
      {[["Unidades",t.unidades.toLocaleString("es-CL")],["Costo al proveedor",`${inr(t.costoInr)}${t.tc?` ≈ ${fmt(t.costoClp)}`:""}`],["Envío, impuestos y otros (Finanzas)",fmt(t.extras)],["Costo total en Chile",t.tc?fmt(t.costoTotal):"falta el tipo de cambio"],["Costo por unidad",t.tc&&t.unidades?fmt(t.porUnidad):"—"]].map(([a,b])=><div key={a} style={{display:"flex",justifyContent:"space-between",padding:"5px 0",fontSize:14,gap:8}}><span style={{opacity:0.8}}>{a}</span><b style={{textAlign:"right"}}>{b}</b></div>)}
      <div style={{borderTop:"1px solid rgba(255,255,255,0.25)",margin:"8px 0"}}/>
      {[["Valor de venta a precio lleno",fmt(t.venta),t.venta-t.costoTotal],["Valor de venta con 30% de descuento",fmt(t.venta30),t.venta30-t.costoTotal]].map(([a,b,g])=><div key={a} style={{padding:"5px 0"}}><div style={{display:"flex",justifyContent:"space-between",fontSize:14,gap:8}}><span style={{opacity:0.8}}>{a}</span><b>{b}</b></div>{t.tc&&t.costoTotal?<div style={{fontSize:12,opacity:0.7,textAlign:"right"}}>ganancia bruta {fmt(g)} · {((g+t.costoTotal)/t.costoTotal).toFixed(1)}× el costo</div>:null}</div>)}
      {t.sinPrecio.length>0&&<div style={{fontSize:12,color:"#FFD9A0",marginTop:6}}>⚠️ Sin precio en la lista de precios: {[...new Set(t.sinPrecio)].join(", ")}</div>}
    </div>

    {p.id&&p.lineas.some(l=>l.producto)&&<div style={sec}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>📦 Llegada: contar y cargar a bodega</div>
      {yaCargado?<div style={{fontSize:14,color:C.green,fontWeight:700}}>Ya se cargó a {p.bodega} el {finFecha(p.fechas.cargado)}.</div>:<>
        <div style={{fontSize:13,color:C.muted,marginBottom:8}}>Cuando llegue, cuenta cuántos llegaron de cada artículo. Después se cargan a la bodega con un botón.</div>
        {p.lineas.filter(l=>l.producto).map((l,i0)=>{ const i=p.lineas.indexOf(l); const dif=l.recibido!==""&&l.recibido!==undefined?Number(l.recibido)-(Number(l.cantidad)||0):null; return(<div key={i} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 0",borderTop:`1px solid ${C.border}`}}>
          <div style={{flex:1,fontSize:14}}><b>{l.producto}</b><div style={{fontSize:12,color:C.muted}}>pedidos {l.cantidad||0}{dif!==null&&dif!==0?<span style={{color:dif<0?C.red:C.orange,fontWeight:700}}> · {dif<0?`faltan ${-dif}`:`sobran ${dif}`}</span>:""}</div></div>
          <input inputMode="numeric" style={{...sInput,width:90,padding:"8px 10px"}} placeholder="Llegaron" value={l.recibido??""} onChange={e=>setLinea(i,"recibido",e.target.value.replace(/\D/g,""))} aria-label={`Llegaron de ${l.producto}`}/>
        </div>);})}
        <div style={lbl}>Cargar a</div>
        <div style={{display:"flex",gap:8}}>{BODEGAS.map(b=><button key={b} onClick={()=>set("bodega",b)} style={{flex:1,padding:"10px",borderRadius:10,border:`2px solid ${p.bodega===b?C.dark:C.border}`,background:p.bodega===b?C.dark:C.white,color:p.bodega===b?C.white:C.text,fontWeight:700,fontSize:14,cursor:"pointer",fontFamily:"inherit"}}>{b}</button>)}</div>
        {!cargar?<button disabled={!contadas||!recibidas||guardando} onClick={()=>setCargar(true)} style={{...sBtn(C.green,true),marginTop:12,opacity:(!contadas||!recibidas)?0.5:1}}>Cargar {recibidas} unidades a {p.bodega}</button>
        :<div style={{background:"#E8F4EC",borderRadius:10,padding:10,marginTop:12}}><div style={{fontSize:13,fontWeight:700,marginBottom:8}}>¿Cargar {recibidas} unidades a {p.bodega} como {nombreVersion(p.grupo||"")}? Se hace una sola vez.</div>
          <div style={{display:"flex",gap:8}}><button onClick={()=>setCargar(false)} style={{...sBtn(C.border,true),color:C.text,padding:"10px",fontSize:13}}>No</button><button disabled={guardando} onClick={cargarABodega} style={{...sBtn(C.green,true),padding:"10px",fontSize:13}}>{guardando?"Cargando…":"Sí, cargar"}</button></div></div>}
        {!contadas&&<div style={{fontSize:12,color:C.muted,marginTop:6}}>Escribe cuántos llegaron de cada artículo (0 si no llegó ninguno).</div>}
      </>}
    </div>}

    <div style={sec}><div style={lbl}>Notas</div><textarea style={{...sInput,minHeight:60,resize:"vertical"}} placeholder="Contacto, tracking, condiciones…" value={p.notas||""} onChange={e=>set("notas",e.target.value)}/></div>
    {msg&&<div style={{color:C.red,fontSize:13,fontWeight:700,marginBottom:12}}>{msg}</div>}
    <div style={{display:"flex",gap:8,position:"sticky",bottom:10,zIndex:5}}>
      <button onClick={onCancel} style={{...sBtn(C.white,true),color:C.text,border:`1px solid ${C.border}`,flex:1}}>Volver</button>
      <button onClick={()=>guardar()} disabled={guardando} style={{...sBtn(C.green,true),flex:2,opacity:guardando?0.6:1,boxShadow:"0 4px 14px rgba(0,0,0,0.15)"}}>{guardando?"Guardando…":"✓ Guardar pedido"}</button>
    </div>
    {p.id&&!borrar&&<button onClick={()=>setBorrar(true)} style={{background:"none",border:"none",color:C.red,fontSize:13,fontWeight:700,marginTop:14,cursor:"pointer",fontFamily:"inherit"}}>🗑️ Eliminar este pedido</button>}
    {p.id&&borrar&&<div style={{background:"#FDECEC",borderRadius:10,padding:10,marginTop:12}}><div style={{fontSize:13,fontWeight:700,marginBottom:8}}>¿Eliminar este pedido? Sus gastos en Finanzas se mantienen. No se puede deshacer.</div>
      <div style={{display:"flex",gap:8}}><button onClick={()=>setBorrar(false)} style={{...sBtn(C.border,true),color:C.text,padding:"10px",fontSize:13}}>No</button><button onClick={async()=>{ setGuardando(true); const r=await finRpc("fin_pedido_borrar",{p_clave:clave,p_id:p.id}); setGuardando(false); if(r.error)return setMsg(r.error); onDone("✓ Pedido eliminado."); }} style={{...sBtn(C.red,true),padding:"10px",fontSize:13}}>Sí, eliminar</button></div></div>}
  </div>);
}

function Pedidos({onBack,setAllStock,irFinanzas}){
  const [clave,setClave]=useState(finClave.get());
  const [pedidos,setPedidos]=useState(null); const [error,setError]=useState(""); const [msg,setMsg]=useState("");
  const [form,setForm]=useState(null); const [ver,setVer]=useState("abiertos");
  const cargar=async()=>{ setError(""); const r=await finRpc("fin_leer",{p_clave:clave,p_desde:"2000-01-01",p_hasta:"2000-01-02"});
    if(r.clave){ finClave.set(""); setClave(""); return; } if(r.error)return setError(r.error); setPedidos(r.data.pedidos||[]); };
  useEffect(()=>{ if(clave)cargar(); },[clave]);
  if(!clave)return <FinClave onOk={setClave} onBack={onBack}/>;
  const terminado=m=>{ setForm(null); setMsg(m); cargar(); window.scrollTo(0,0); };
  const lista=(pedidos||[]).filter(p=>ver==="todos"||!(p.fechas&&p.fechas.cargado));
  return(<div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
    <div style={{background:C.dark,padding:"20px 20px 16px"}}>
      <button onClick={form?()=>setForm(null):onBack} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:13,cursor:"pointer",marginBottom:12,fontFamily:"inherit"}}>← {form?"Pedidos":"Panel"}</button>
      <div style={{fontSize:22,fontWeight:800,color:C.white}}>📦 Pedidos a proveedores</div>
    </div>
    <div style={{padding:"16px 20px 0"}}>
      {msg&&!form&&<div style={{background:"#E8F4EC",color:C.green,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px",marginBottom:12}}>{msg}</div>}
      {error&&<div style={{background:"#FDECEC",color:C.red,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px",marginBottom:12}}>{error}</div>}
      {form?<PedidoForm key={form.k} inicial={form.inicial} clave={clave} setAllStock={setAllStock} onDone={terminado} onCancel={()=>setForm(null)}/>:<>
        <button onClick={()=>{setMsg("");setForm({k:Date.now()});}} style={{...sBtn(C.orange,true),marginBottom:12}}>＋ Nuevo pedido</button>
        <div style={{display:"flex",gap:6,marginBottom:12}}>{[["abiertos","En curso"],["todos","Todos"]].map(([id,l])=><button key={id} onClick={()=>setVer(id)} style={{padding:"6px 14px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:13,fontWeight:700,background:ver===id?C.dark:"#E8E3DC",color:ver===id?C.white:C.text}}>{l}</button>)}</div>
        {pedidos===null&&!error&&<div style={{color:C.muted}}>Cargando…</div>}
        {pedidos&&lista.length===0&&<div style={sCard()}><div style={{color:C.muted,fontSize:14}}>{ver==="abiertos"?"No hay pedidos en curso.":"Todavía no hay pedidos."}</div></div>}
        {lista.map(p=>{ const t=pedTotales(p); const paso=pedPaso(p); const f=p.fechas||{};
          return <div key={p.id} onClick={()=>{setMsg("");setForm({k:p.id,inicial:{...p,nombre:p.nombre||"",notas:p.notas||"",tipo_cambio:p.tipo_cambio??"",pagado_inr:p.pagado_inr??"",bodega:p.bodega||BODEGAS[0],fechas:p.fechas||{},prints:p.prints||[],telas:p.telas||[],lineas:p.lineas||[]}});}} style={sCard({padding:16,cursor:"pointer",borderLeft:`4px solid ${f.cargado?C.green:C.orange}`})}>
            <div style={{display:"flex",justifyContent:"space-between",gap:8}}><div style={{fontSize:16,fontWeight:800}}>{p.proveedor}{p.nombre?<span style={{fontWeight:600,color:C.muted}}> · {p.nombre}</span>:null}</div></div>
            <div style={{display:"flex",gap:4,flexWrap:"wrap",margin:"8px 0"}}>{PED_PASOS.map(([k,l])=><span key={k} title={l} style={{fontSize:11,padding:"3px 7px",borderRadius:10,background:f[k]?"#E8F4EC":"#F0EDE8",color:f[k]?C.green:C.muted,fontWeight:700}}>{l.split(" ")[0]} {f[k]?finFecha(f[k]):"—"}</span>)}</div>
            <div style={{fontSize:13,color:C.muted}}>{paso?`Último paso: ${paso[1].slice(2)}`:"Sin pasos todavía"}</div>
            <div style={{fontSize:13,marginTop:6}}>{t.unidades} unidades · costo {inr(t.costoInr)}{t.tc?` (${fmt(t.costoTotal)} con envío)`:""}</div>
            <div style={{fontSize:13}}>Venta: <b>{fmt(t.venta)}</b> lleno · <b>{fmt(t.venta30)}</b> con 30%</div>
          </div>; })}
        {irFinanzas&&<button onClick={irFinanzas} style={{...sBtn(C.white,true),color:C.dark,border:`1.5px solid ${C.dark}`,marginTop:4}}>💰 Ir a Finanzas (envíos e impuestos)</button>}
      </>}
    </div>
  </div>);
}

// ════════════ SUELDOS (dentro de Finanzas, con la misma clave) ════════════
const sumarDias=(iso,n)=>{ const d=new Date(iso+"T12:00:00"); d.setDate(d.getDate()+n); return d.toLocaleDateString("en-CA"); };
async function finTraerTodo(url){ let out=[]; for(let off=0;off<50000;off+=1000){ const r=await fetch(`${url}&order=id&limit=1000&offset=${off}`,{headers:stockHeaders}); if(!r.ok)return null; const d=await r.json(); if(!Array.isArray(d))return null; out=out.concat(d); if(d.length<1000)break; } return out; }
async function calcularPeriodo(nombre,desde,hasta){
  const ini=new Date(desde+"T00:00:00").toISOString(), fin=new Date(sumarDias(hasta,1)+"T00:00:00").toISOString();
  const q=`vendedora=eq.${encodeURIComponent(nombre)}`;
  const [turnos,ventas]=await Promise.all([
    finTraerTodo(`${SUPABASE_URL}/rest/v1/turnos?select=hora_apertura,tienda&${q}&hora_apertura=gte.${encodeURIComponent(ini)}&hora_apertura=lt.${encodeURIComponent(fin)}`),
    finTraerTodo(`${SUPABASE_URL}/rest/v1/ventas?select=precio,hora,created_at&${q}&created_at=gte.${encodeURIComponent(sumarDias(desde,-1)+"T00:00:00")}&created_at=lt.${encodeURIComponent(sumarDias(hasta,2)+"T00:00:00")}`)]);
  if(turnos===null||ventas===null)return null;
  const diaCL=d=>fechaDB(d).toLocaleDateString("en-CA",{timeZone:"America/Santiago"});
  const horaCL=d=>Number(fechaDB(d).toLocaleTimeString("en-GB",{timeZone:"America/Santiago",hour:"2-digit",hour12:false}).slice(0,2));
  // ventas por día según la hora real de la venta
  const vs=ventas.map(v=>({precio:v.precio||0,dia:diaCL(fechaVenta(v)||v.created_at)})).filter(v=>v.dia>=desde&&v.dia<=hasta);
  const porDia={}; turnos.forEach(t=>{ const k=diaCL(t.hora_apertura); const h=horaCL(t.hora_apertura); const x=porDia[k]||(porDia[k]={dia:k,aperturas:[],tiendas:new Set()}); x.aperturas.push(h); if(t.tienda)x.tiendas.add(t.tienda); });
  const dias=Object.values(porDia).sort((a,b)=>a.dia<b.dia?-1:1).map(x=>{ const vd=vs.filter(v=>v.dia===x.dia); const hNormal=x.aperturas.some(h=>h>=6&&h<22);
    // Un día cuenta solo si vendió algo ese día. Un turno sin ventas (abrió la app en la casa para revisar algo, o el teléfono se recargó de madrugada) queda sin marcar; la dueña lo marca si de verdad trabajó.
    return {dia:x.dia,hora:Math.min(...x.aperturas),tiendas:[...x.tiendas].join(", "),nVentas:vd.length,monto:vd.reduce((a,v)=>a+v.precio,0),cuenta:vd.length>0,raro:!hNormal}; });
  return {dias,ventas:vs.reduce((a,v)=>a+v.precio,0),nVentas:vs.length};
}

function FinSueldos({clave,equipo=[],comisionPct=3}){
  const [datos,setDatos]=useState(null); const [error,setError]=useState(""); const [msg,setMsg]=useState("");
  const [tarifaEdit,setTarifaEdit]=useState({}); const [calc,setCalc]=useState(null);
  const [adel,setAdel]=useState(null);   // {n, monto, fecha, nota} formulario de adelanto
  const adelantosDe=n=>((datos&&datos.adelantos)||[]).filter(a=>a.vendedora===n);
  const pendientesDe=n=>adelantosDe(n).filter(a=>!a.sueldo_id);
  const guardarAdelanto=async()=>{ const monto=Number(String(adel.monto).replace(/\D/g,"")); if(!monto)return;
    const r=await finRpc("fin_adelanto_guardar",{p_clave:clave,a:{vendedora:adel.n,monto,fecha:adel.fecha,nota:adel.nota.trim()}});
    if(r.error)return setMsg("⚠️ "+(/function|schema/.test(r.error)?"Falta correr el código nuevo de Sueldos en Supabase.":r.error));
    setMsg(`✓ Adelanto a ${adel.n}: ${fmt(monto)}. Se descontará en su próximo pago.`); setAdel(null); cargar(); };
  const borrarAdelanto=async id=>{ const r=await finRpc("fin_adelanto_borrar",{p_clave:clave,p_id:id}); if(r.error)return setMsg("⚠️ "+r.error); setMsg("✓ Adelanto eliminado."); cargar(); }; const [verHist,setVerHist]=useState(null); const [borrar,setBorrar]=useState(null);
  const cargar=async()=>{ const r=await finRpc("fin_sueldos_leer",{p_clave:clave}); if(r.error)return setError(r.error); setError(""); setDatos(r.data); };
  useEffect(()=>{ cargar(); },[]);
  const nombres=[...new Set([...equipo.filter(v=>v.activa!==false).map(v=>v.nombre),...((datos&&datos.pagos)||[]).map(p=>p.vendedora)].filter(Boolean))];
  const pagosDe=n=>((datos&&datos.pagos)||[]).filter(p=>p.vendedora===n);
  const tarifaDe=n=>Number((datos&&datos.tarifas&&datos.tarifas[n])||0);
  const guardarTarifa=async n=>{ const v=Number(String(tarifaEdit[n]||"").replace(/\D/g,"")); const r=await finRpc("fin_tarifa_guardar",{p_clave:clave,p_vendedora:n,p_tarifa:v}); if(r.error)return setMsg("⚠️ "+r.error); setTarifaEdit(t=>{const x={...t};delete x[n];return x;}); setMsg(`✓ Tarifa de ${n}: ${fmt(v)} por día.`); cargar(); };
  const abrirCalc=async n=>{ const ult=pagosDe(n)[0]; const hoy=finHoy(); const desde=ult?sumarDias(ult.hasta,1):sumarDias(hoy,-13); const hasta=sumarDias(desde,13);
    setMsg(""); setCalc({n,desde,hasta,cargando:true}); };
  useEffect(()=>{ if(!calc||!calc.cargando)return; let vivo=true;
    calcularPeriodo(calc.n,calc.desde,calc.hasta).then(r=>{ if(!vivo)return; if(!r)return setCalc(c=>({...c,cargando:false,error:"No se pudieron leer los turnos y ventas. Revisa la conexión."})); setCalc(c=>({...c,cargando:false,error:"",listaDias:r.dias,dias:String(r.dias.filter(d=>d.cuenta).length),ventas:r.ventas,nVentas:r.nVentas})); });
    return ()=>{vivo=false;}; },[calc&&calc.cargando,calc&&calc.desde,calc&&calc.hasta]);
  const pagar=async()=>{ const t=tarifaDe(calc.n); const dias=Number(calc.dias)||0; const comision=Math.round((calc.ventas||0)*comisionPct/100); const total=dias*t+comision;
    const r=await finRpc("fin_sueldo_pagar",{p_clave:clave,s:{vendedora:calc.n,desde:calc.desde,hasta:calc.hasta,dias,tarifa_dia:t,ventas:calc.ventas||0,comision_pct:comisionPct,comision,total,pagado_el:finHoy()}});
    const ad=pendientesDe(calc.n).reduce((a,x)=>a+Number(x.monto),0);
    if(r.error)return setCalc(c=>({...c,error:r.error})); setMsg(`✓ Pagado a ${calc.n}: ${fmt(Math.max(0,total-ad))}${ad?` (sueldo ${fmt(total)} − adelantos ${fmt(ad)})`:""}, del ${finFecha(calc.desde)} al ${finFecha(calc.hasta)}. También quedó como gasto en Finanzas.`); setCalc(null); cargar(); window.scrollTo(0,0); };
  const borrarPago=async id=>{ const r=await finRpc("fin_sueldo_borrar",{p_clave:clave,p_id:id}); setBorrar(null); if(r.error)return setMsg("⚠️ "+r.error); setMsg("✓ Pago eliminado (y su gasto)."); cargar(); };
  if(error)return <div style={{background:"#FDECEC",color:C.red,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px"}}>{/Falta preparar/.test(error)?"Falta preparar Sueldos en Supabase: corre el código de Sueldos en el SQL Editor.":error}</div>;
  if(!datos)return <div style={{color:C.muted}}>Cargando…</div>;
  return(<>
    {msg&&<div style={{background:msg.startsWith("✓")?"#E8F4EC":"#FDECEC",color:msg.startsWith("✓")?C.green:C.red,fontWeight:700,fontSize:14,borderRadius:10,padding:"10px 12px",marginBottom:12}}>{msg}</div>}
    <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Sueldo = días trabajados × tarifa por día + {comisionPct}% de sus ventas. Los días salen de los turnos abiertos en la app: se marcan solos los días con ventas; un día con turno pero sin ventas (p. ej. abrió la app en la casa) queda sin marcar, márcalo tú si trabajó. Se paga cada 2 semanas.</div>
    {nombres.length===0&&<div style={sCard()}><div style={{color:C.muted}}>No hay vendedoras activas en Configuración.</div></div>}
    {nombres.map(n=>{ const ps=pagosDe(n); const ult=ps[0]; const t=tarifaDe(n); const enCalc=calc&&calc.n===n;
      const atrasado=ult&&sumarDias(ult.hasta,14)<finHoy();
      return(<div key={n} style={sCard({padding:16})}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
          <div><div style={{fontSize:16,fontWeight:800}}>👤 {n}</div>
            <div style={{fontSize:13,color:ult?(atrasado?C.orange:C.green):C.muted,fontWeight:700,marginTop:2}}>{ult?`Pagado hasta el ${finFecha(ult.hasta)}${atrasado?" · ¡toca pagar!":""}`:"Todavía sin pagos registrados"}</div></div>
          {ult&&<div style={{textAlign:"right",fontSize:12,color:C.muted}}>último pago<br/><b style={{color:C.text,fontSize:14}}>{fmt(Number(ult.total))}</b></div>}
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center",marginTop:10}}>
          <div style={{fontSize:13,color:C.muted,whiteSpace:"nowrap"}}>Tarifa por día</div>
          <input inputMode="numeric" style={{...sInput,padding:"8px 10px"}} placeholder={t?fmt(t):"$"} value={tarifaEdit[n]!==undefined?(tarifaEdit[n]?Number(tarifaEdit[n]).toLocaleString("es-CL"):""):(t?t.toLocaleString("es-CL"):"")} onChange={e=>setTarifaEdit(x=>({...x,[n]:e.target.value.replace(/\D/g,"")}))} aria-label={`Tarifa por día de ${n}`}/>
          {tarifaEdit[n]!==undefined&&<button onClick={()=>guardarTarifa(n)} style={{...sBtn(C.dark),padding:"8px 12px",fontSize:13}}>Guardar</button>}
        </div>
        {(()=>{ const pend=pendientesDe(n); const totP=pend.reduce((a,x)=>a+Number(x.monto),0); const enAdel=adel&&adel.n===n;
          return(<div style={{marginTop:10}}>
            {pend.length>0&&<div style={{background:"#FFF6E0",borderRadius:10,padding:"8px 10px",fontSize:13}}>
              <div style={{fontWeight:800,marginBottom:4}}>Adelantos pendientes: {fmt(totP)}</div>
              {pend.map(a=><div key={a.id} style={{display:"flex",justifyContent:"space-between",gap:8,color:C.muted,padding:"2px 0"}}><span>{finFecha(a.fecha)}{a.nota?` · ${a.nota}`:""}</span><span><b style={{color:C.text}}>{fmt(Number(a.monto))}</b> <button onClick={()=>borrarAdelanto(a.id)} aria-label="Eliminar adelanto" style={{background:"none",border:"none",cursor:"pointer",fontSize:13}}>✕</button></span></div>)}
              <div style={{fontSize:11,color:C.muted,marginTop:4}}>Se descuentan solos en el próximo pago.</div>
            </div>}
            {!enAdel?<button onClick={()=>{setMsg("");setAdel({n,monto:"",fecha:finHoy(),nota:""});}} style={{background:"none",border:"none",color:C.orange,fontSize:14,fontWeight:800,cursor:"pointer",fontFamily:"inherit",padding:"8px 0 0"}}>＋ Dar un adelanto</button>
            :<div style={{background:"#F7F4EF",borderRadius:10,padding:10,marginTop:8}}>
              <div style={{fontSize:14,fontWeight:800,marginBottom:8}}>Adelanto para {n}</div>
              <div style={{display:"flex",gap:8}}>
                <input inputMode="numeric" autoFocus style={{...sInput,flex:1,padding:"10px"}} placeholder="Monto $" value={adel.monto?Number(adel.monto).toLocaleString("es-CL"):""} onChange={e=>setAdel(x=>({...x,monto:e.target.value.replace(/\D/g,"")}))} aria-label="Monto del adelanto"/>
                <input type="date" style={{...sInput,flex:1,padding:"10px"}} value={adel.fecha} onChange={e=>setAdel(x=>({...x,fecha:e.target.value}))} aria-label="Fecha del adelanto"/>
              </div>
              <input style={{...sInput,padding:"10px",marginTop:8}} placeholder="Nota (opcional)" value={adel.nota} onChange={e=>setAdel(x=>({...x,nota:e.target.value}))}/>
              <div style={{display:"flex",gap:8,marginTop:8}}>
                <button onClick={()=>setAdel(null)} style={{...sBtn(C.white,true),color:C.text,border:`1px solid ${C.border}`,flex:1,fontSize:14,padding:"10px"}}>Cancelar</button>
                <button onClick={guardarAdelanto} disabled={!adel.monto} style={{...sBtn(C.orange,true),flex:2,fontSize:14,padding:"10px",opacity:adel.monto?1:0.5}}>✓ Guardar adelanto</button>
              </div>
            </div>}
          </div>); })()}
        {!enCalc&&<button onClick={()=>abrirCalc(n)} disabled={!t} style={{...sBtn(C.green,true),marginTop:12,fontSize:15,opacity:t?1:0.5}}>{t?"💵 Calcular próximo pago":"Pon la tarifa por día para calcular"}</button>}
        {enCalc&&<div style={{background:"#F7F4EF",borderRadius:12,padding:12,marginTop:12}}>
          <div style={{display:"flex",gap:8}}>
            <div style={{flex:1}}><div style={{fontSize:11,color:C.muted}}>Desde</div><input type="date" style={{...sInput,padding:"8px"}} value={calc.desde} onChange={e=>setCalc(c=>({...c,desde:e.target.value,cargando:true}))}/></div>
            <div style={{flex:1}}><div style={{fontSize:11,color:C.muted}}>Hasta</div><input type="date" style={{...sInput,padding:"8px"}} value={calc.hasta} onChange={e=>setCalc(c=>({...c,hasta:e.target.value,cargando:true}))}/></div>
          </div>
          {calc.cargando?<div style={{color:C.muted,marginTop:10}}>Calculando…</div>:calc.error&&!calc.listaDias?<div style={{color:C.red,marginTop:10,fontSize:13}}>{calc.error}</div>:<>
            <div style={{marginTop:12}}>
              {calc.listaDias.length===0&&<div style={{fontSize:13,color:C.muted}}>Sin turnos en la app en estas fechas.</div>}
              {calc.listaDias.map((d,i)=>(<label key={d.dia} style={{display:"flex",gap:8,alignItems:"center",padding:"6px 0",borderBottom:`1px solid ${C.border}`,fontSize:13,cursor:"pointer",background:!d.nVentas?"#FFF6E0":"transparent"}}>
                <input type="checkbox" checked={d.cuenta} onChange={e=>setCalc(c=>{ const l=c.listaDias.map((x,j)=>j===i?{...x,cuenta:e.target.checked}:x); return {...c,listaDias:l,dias:String(l.filter(x=>x.cuenta).length)}; })}/>
                <span style={{flex:1}}><b>{new Date(d.dia+"T12:00:00").toLocaleDateString("es-CL",{weekday:"short",day:"numeric",month:"short"})}</b> · abrió {String(d.hora).padStart(2,"0")}:00{d.tiendas?` · ${d.tiendas}`:""}{!d.nVentas?<span style={{color:C.orange,fontWeight:700}}> · {d.raro?"de madrugada y ":""}sin ventas</span>:""}</span>
                <span style={{color:C.muted,whiteSpace:"nowrap"}}>{d.nVentas} vtas · {fmt(d.monto)}</span>
              </label>))}
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:12,gap:8}}>
              <div style={{fontSize:14}}>Días a pagar<div style={{fontSize:11,color:C.muted}}>los marcados arriba (puedes cambiar el número)</div></div>
              <input inputMode="numeric" style={{...sInput,width:70,padding:"8px",textAlign:"center",fontWeight:800}} value={calc.dias} onChange={e=>setCalc(c=>({...c,dias:e.target.value.replace(/\D/g,"")}))} aria-label="Días trabajados"/>
            </div>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"6px 0"}}><span>{Number(calc.dias)||0} días × {fmt(t)}</span><b>{fmt((Number(calc.dias)||0)*t)}</b></div>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"6px 0"}}><span>Comisión {comisionPct}% de {fmt(calc.ventas)} ({calc.nVentas} ventas)</span><b>{fmt(Math.round(calc.ventas*comisionPct/100))}</b></div>
            {(()=>{ const tot=(Number(calc.dias)||0)*t+Math.round(calc.ventas*comisionPct/100); const ad=pendientesDe(calc.n).reduce((a,x)=>a+Number(x.monto),0);
              return ad>0?<>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"6px 0",borderTop:`1px solid ${C.border}`,marginTop:4}}><span>Sueldo del período</span><b>{fmt(tot)}</b></div>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"6px 0",color:C.orange}}><span>− Adelantos ya entregados</span><b>− {fmt(ad)}</b></div>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:18,padding:"8px 0 0",borderTop:`2px solid ${C.text}`}}><b>A pagar ahora</b><b style={{color:tot-ad<0?C.red:C.green}}>{fmt(Math.max(0,tot-ad))}</b></div>
                {tot-ad<0&&<div style={{fontSize:12,color:C.red,marginTop:4}}>Los adelantos superan el sueldo por {fmt(ad-tot)}.</div>}</>
              :<div style={{display:"flex",justifyContent:"space-between",fontSize:18,padding:"8px 0 0",borderTop:`2px solid ${C.text}`,marginTop:4}}><b>Total a pagar</b><b style={{color:C.green}}>{fmt(tot)}</b></div>; })()}
            <div style={{fontSize:11,color:C.muted,marginTop:4}}>Las ventas se cuentan por la hora real de cada venta. Si trabajó un día sin abrir turno en la app, súmalo al número de días.</div>
            {calc.error&&<div style={{color:C.red,marginTop:8,fontSize:13}}>{calc.error}</div>}
            <div style={{display:"flex",gap:8,marginTop:12}}>
              <button onClick={()=>setCalc(null)} style={{...sBtn(C.white,true),color:C.text,border:`1px solid ${C.border}`,flex:1,fontSize:14}}>Cancelar</button>
              <button onClick={pagar} style={{...sBtn(C.green,true),flex:2,fontSize:14}}>✓ Marcar como pagado</button>
            </div></>}
        </div>}
        {ps.length>0&&<button onClick={()=>setVerHist(verHist===n?null:n)} style={{background:"none",border:"none",color:C.purple,fontSize:13,fontWeight:700,marginTop:10,cursor:"pointer",fontFamily:"inherit",padding:0}}>{verHist===n?"Ocultar pagos":`Ver pagos (${ps.length})`}</button>}
        {verHist===n&&ps.map(p=>(<div key={p.id} style={{borderTop:`1px solid ${C.border}`,padding:"8px 0",fontSize:13}}>
          <div style={{display:"flex",justifyContent:"space-between"}}><span>{finFecha(p.desde)} – {finFecha(p.hasta)} · pagado {finFecha(p.pagado_el)}</span><b>{fmt(Number(p.total))}</b></div>
          <div style={{color:C.muted,fontSize:12}}>{p.dias} días × {fmt(Number(p.tarifa_dia))} + comisión {fmt(Number(p.comision))} (ventas {fmt(Number(p.ventas))}){Number(p.adelantos)>0?` − adelantos ${fmt(Number(p.adelantos))} = pagado ${fmt(Number(p.a_pagar))}`:""}
            {borrar!==p.id?<button onClick={()=>setBorrar(p.id)} style={{background:"none",border:"none",color:C.red,fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>eliminar</button>
            :<span> · ¿Eliminar? <button onClick={()=>borrarPago(p.id)} style={{background:"none",border:"none",color:C.red,fontWeight:800,fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>Sí</button><button onClick={()=>setBorrar(null)} style={{background:"none",border:"none",fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>No</button></span>}</div>
        </div>))}
      </div>); })}
  </>);
}

function ConfigEquipo({cfg,allSales}){
  const opcionesTienda=cfg.locales.filter(localActivo).map(l=>l.nombre);
  const [eTiendas,setETiendas]=useState([]);
  const [nTiendas,setNTiendas]=useState([]);
  const [editId,setEditId]=useState(null);
  const [eNombre,setENombre]=useState("");
  const [ePin,setEPin]=useState("");
  const [nNombre,setNNombre]=useState("");
  const [nPin,setNPin]=useState("");
  const [verEx,setVerEx]=useState(false);
  const [msg,setMsg]=useState(null);
  const activas=cfg.equipo.filter(v=>v.activa!==false);
  const ex=cfg.equipo.filter(v=>v.activa===false);
  const resumen=n=>{const v=allSales.filter(s=>s.vendedora===n);return `${v.length} venta${v.length===1?"":"s"} · ${fmt(v.reduce((a,s)=>a+(s.precio||0),0))}`;};
  const correr=async p=>{const r=await p;setMsg(r);if(r.ok){setEditId(null);setNNombre("");setNPin("");setNTiendas([]);}};
  return(
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>👤 Vendedoras</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:10}}>Usa el nombre real de cada una y marca en qué tienda(s) trabaja: al iniciar turno, cada tienda solo muestra a su equipo.</div>
      {cfg.equipo.length===0&&<div style={{fontSize:13,color:C.muted}}>Cargando…</div>}
      {activas.map(v=>(
        <div key={v.id} style={{padding:"12px 0",borderBottom:`1px solid ${C.border}`}}>
          {editId===v.id?(
            <div>
              <input style={{...sInput,marginBottom:8}} value={eNombre} onChange={e=>setENombre(e.target.value)} placeholder="Nombre"/>
              <input style={{...sInput,marginBottom:8}} value={ePin} onChange={e=>setEPin(e.target.value.replace(/\D/g,""))} maxLength={4} type="password" placeholder="Nuevo PIN (opcional, 4 dígitos)"/>
              <ElegirTiendas opciones={opcionesTienda} valor={eTiendas} onChange={setETiendas}/>
              <div style={{display:"flex",gap:8}}>
                <button disabled={!eNombre.trim()||(ePin&&ePin.length!==4)} onClick={()=>correr(cfg.editarVendedora(v,eNombre.trim(),ePin,eTiendas))} style={{...btnMini(C.green),opacity:!eNombre.trim()||(ePin&&ePin.length!==4)?0.5:1}}>Guardar</button>
                <button onClick={()=>setEditId(null)} style={{...btnMini(C.border),color:C.text}}>Cancelar</button>
              </div>
            </div>
          ):(
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}>
              <div><div style={{fontSize:15,fontWeight:700}}>{v.nombre}</div><div style={{fontSize:12,color:C.purple,fontWeight:600}}>📍 {v.tiendas&&v.tiendas.length?v.tiendas.join(", "):"Todas las tiendas"}</div><div style={{fontSize:12,color:C.muted}}>PIN ●●●● · {resumen(v.nombre)}</div></div>
              <div style={{display:"flex",gap:6,flexShrink:0}}>
                <button onClick={()=>{setEditId(v.id);setENombre(v.nombre);setEPin("");setETiendas(v.tiendas||[]);setMsg(null);}} style={btnMini(C.dark)}>Editar</button>
                <button onClick={()=>{if(window.confirm(`¿${v.nombre} ya no trabaja en Hindica? Dejará de aparecer al iniciar turno, pero su historial se guarda.`))correr(cfg.activarVendedora(v,false));}} style={{...btnMini(C.border),color:C.text}}>Desactivar</button>
              </div>
            </div>
          )}
        </div>
      ))}
      <div style={{marginTop:14}}>
        <input style={{...sInput,marginBottom:8}} placeholder="Nombre de la nueva vendedora" value={nNombre} onChange={e=>setNNombre(e.target.value)}/>
        <input style={{...sInput,marginBottom:8}} placeholder="PIN de 4 dígitos" maxLength={4} type="password" value={nPin} onChange={e=>setNPin(e.target.value.replace(/\D/g,""))}/>
        <ElegirTiendas opciones={opcionesTienda} valor={nTiendas} onChange={setNTiendas}/>
        <button disabled={!nNombre.trim()||nPin.length!==4} onClick={()=>correr(cfg.agregarVendedora(nNombre.trim(),nPin,nTiendas))} style={{...sBtn(nNombre.trim()&&nPin.length===4?C.green:C.border,true),opacity:nNombre.trim()&&nPin.length===4?1:0.5,borderRadius:10,padding:"12px"}}>+ Agregar vendedora</button>
      </div>
      <MsgLinea msg={msg}/>
      {ex.length>0&&<div style={{marginTop:14}}>
        <button onClick={()=>setVerEx(!verEx)} style={{background:"none",border:"none",color:C.muted,fontSize:13,cursor:"pointer",padding:0,fontFamily:"inherit",textDecoration:"underline"}}>{verEx?"Ocultar":"Ver"} ex vendedoras ({ex.length})</button>
        {verEx&&ex.map(v=>(<div key={v.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"10px 0",borderBottom:`1px solid ${C.border}`}}><div><div style={{fontSize:14,fontWeight:600,color:C.muted}}>{v.nombre}</div><div style={{fontSize:12,color:C.muted}}>{resumen(v.nombre)}</div></div><button onClick={()=>correr(cfg.activarVendedora(v,true))} style={btnMini(C.green)}>Reactivar</button></div>))}
      </div>}
    </div>
  );
}

function HistorialLocal({local,allSales,onClose}){
  const ventas=allSales.filter(s=>s.tienda===local.nombre);
  const total=ventas.reduce((a,s)=>a+(s.precio||0),0);
  const porVend={}; ventas.forEach(s=>{const k=s.vendedora||"—";porVend[k]=porVend[k]||{n:0,t:0};porVend[k].n++;porVend[k].t+=s.precio||0;});
  const filas=Object.entries(porVend).sort((a,b)=>b[1].t-a[1].t);
  const fechas=ventas.map(fechaVenta).filter(Boolean).sort((a,b)=>a-b);
  return(
    <div style={{...sCard(),border:`2px solid ${C.dark}`}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
        <div><div style={{fontSize:12,color:C.muted,fontWeight:700,textTransform:"uppercase"}}>Historial</div><div style={{fontSize:18,fontWeight:900}}>{local.tipo==="feria"?"🎪":"📍"} {local.nombre}</div>
        {local.tipo==="feria"&&<div style={{fontSize:12,color:C.muted}}>{fmtDia(local.fecha_inicio)}{local.fecha_fin?` → ${fmtDia(local.fecha_fin)}`:""}</div>}</div>
        <button onClick={onClose} style={{...btnMini(C.border),color:C.text}}>Cerrar</button>
      </div>
      <div style={{display:"flex",gap:10,margin:"14px 0"}}>
        <div style={{flex:1,background:C.bg,borderRadius:12,padding:12}}><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>Ventas</div><div style={{fontSize:22,fontWeight:900}}>{ventas.length}</div></div>
        <div style={{flex:2,background:C.bg,borderRadius:12,padding:12}}><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>Total</div><div style={{fontSize:22,fontWeight:900,color:C.green}}>{fmt(total)}</div></div>
      </div>
      {fechas.length>0&&<div style={{fontSize:12,color:C.muted,marginBottom:10}}>Primera venta: {fechas[0].toLocaleDateString("es-CL")} · Última: {fechas[fechas.length-1].toLocaleDateString("es-CL")}</div>}
      <div style={{fontSize:14,fontWeight:800,marginBottom:6}}>Por vendedora</div>
      {filas.length===0?<div style={{fontSize:13,color:C.muted}}>Aún no hay ventas registradas aquí.</div>
        :filas.map(([n,d])=>(<div key={n} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`,fontSize:14}}><div style={{fontWeight:700}}>{n}</div><div style={{color:C.muted}}>{d.n} venta{d.n===1?"":"s"} · <b style={{color:C.text}}>{fmt(d.t)}</b></div></div>))}
    </div>
  );
}

function ConfigLocales({cfg,allSales}){
  const [nTienda,setNTienda]=useState("");
  const [fNombre,setFNombre]=useState("");
  const [fDesde,setFDesde]=useState("");
  const [fHasta,setFHasta]=useState("");
  const [hist,setHist]=useState(null);
  const [verCerradas,setVerCerradas]=useState(false);
  const [msg,setMsg]=useState(null);
  const tiendas=cfg.locales.filter(l=>l.tipo!=="feria");
  const ferias=cfg.locales.filter(l=>l.tipo==="feria");
  const feriasActivas=ferias.filter(localActivo).sort((a,b)=>(a.fecha_inicio||"").localeCompare(b.fecha_inicio||""));
  const feriasPasadas=ferias.filter(f=>!localActivo(f)).sort((a,b)=>(b.fecha_inicio||"").localeCompare(a.fecha_inicio||""));
  const ventasDe=n=>{const v=allSales.filter(s=>s.tienda===n);return `${v.length} venta${v.length===1?"":"s"} · ${fmt(v.reduce((a,s)=>a+(s.precio||0),0))}`;};
  const correr=async p=>{const r=await p;setMsg(r);return r;};
  const anioDe=d=>(d||hoyISO()).slice(0,4);
  const nombreFeria=()=>{const n=fNombre.trim();return /\b(19|20)\d{2}\b/.test(n)?n:`${n} ${anioDe(fDesde)}`;};
  const agregarFeria=async()=>{const r=await correr(cfg.agregarLocal({nombre:nombreFeria(),tipo:"feria",fecha_inicio:fDesde||null,fecha_fin:fHasta||null}));if(r.ok){setFNombre("");setFDesde("");setFHasta("");}};
  const repetir=f=>{const base=f.nombre.replace(/\s*\b(19|20)\d{2}\b\s*/g," ").trim();setFNombre(base);setFDesde("");setFHasta("");setMsg({ok:true,msg:`Elige las nuevas fechas para "${base}" y toca Agregar feria.`});window.scrollTo(0,document.body.scrollHeight);};
  const filaLocal=(l,acciones)=>(
    <div key={l.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,padding:"10px 0",borderBottom:`1px solid ${C.border}`}}>
      <div style={{minWidth:0}}><div style={{fontSize:15,fontWeight:700,color:localActivo(l)?C.text:C.muted}}>{l.tipo==="feria"?"🎪":"📍"} {l.nombre}</div>
        <div style={{fontSize:12,color:C.muted}}>{l.tipo==="feria"&&(l.fecha_inicio||l.fecha_fin)?`${fmtDia(l.fecha_inicio)}${l.fecha_fin?` → ${fmtDia(l.fecha_fin)}`:""} · `:""}{ventasDe(l.nombre)}</div></div>
      <div style={{display:"flex",gap:6,flexShrink:0}}>{acciones}</div>
    </div>
  );
  return(<>
    {hist&&<HistorialLocal local={hist} allSales={allSales} onClose={()=>setHist(null)}/>}
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>🏪 Tiendas permanentes</div>
      {tiendas.filter(l=>l.activa!==false).map(l=>filaLocal(l,<>
        <button onClick={()=>setHist(l)} style={btnMini(C.dark)}>Historial</button>
        <button onClick={()=>{if(window.confirm(`¿Cerrar ${l.nombre}? Dejará de aparecer al iniciar turno. Su historial se guarda.`))correr(cfg.activarLocal(l,false));}} style={{...btnMini(C.border),color:C.text}}>Cerrar</button>
      </>))}
      <div style={{marginTop:14,display:"flex",gap:8}}>
        <input style={{...sInput,flex:1}} placeholder="Nueva tienda..." value={nTienda} onChange={e=>setNTienda(e.target.value)}/>
        <button disabled={!nTienda.trim()} onClick={async()=>{const r=await correr(cfg.agregarLocal({nombre:nTienda.trim(),tipo:"tienda"}));if(r.ok)setNTienda("");}} style={{...sBtn(nTienda.trim()?C.green:C.border),borderRadius:10,padding:"12px 16px",opacity:nTienda.trim()?1:0.5}}>+</button>
      </div>
      {tiendas.some(l=>l.activa===false)&&<div style={{marginTop:12}}>
        <button onClick={()=>setVerCerradas(!verCerradas)} style={{background:"none",border:"none",color:C.muted,fontSize:13,cursor:"pointer",padding:0,fontFamily:"inherit",textDecoration:"underline"}}>{verCerradas?"Ocultar":"Ver"} tiendas cerradas</button>
        {verCerradas&&tiendas.filter(l=>l.activa===false).map(l=>filaLocal(l,<>
          <button onClick={()=>setHist(l)} style={btnMini(C.dark)}>Historial</button>
          <button onClick={()=>correr(cfg.activarLocal(l,true))} style={btnMini(C.green)}>Reabrir</button>
        </>))}
      </div>}
    </div>
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🎪 Ferias</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Aparecen al iniciar turno hasta su fecha de término. Después pasan a "Ferias anteriores" con todo su historial.</div>
      {feriasActivas.length===0&&<div style={{fontSize:13,color:C.muted,marginBottom:8}}>No hay ferias activas.</div>}
      {feriasActivas.map(f=>filaLocal(f,<>
        <button onClick={()=>setHist(f)} style={btnMini(C.dark)}>Historial</button>
        <button onClick={()=>{if(window.confirm(`¿Terminar ${f.nombre} ahora?`))correr(cfg.activarLocal(f,false));}} style={{...btnMini(C.border),color:C.text}}>Terminar</button>
      </>))}
      <div style={{marginTop:14,background:C.bg,borderRadius:12,padding:12}}>
        <div style={{fontSize:14,fontWeight:800,marginBottom:8}}>Nueva feria</div>
        <input style={{...sInput,marginBottom:8}} placeholder="Ej: Feria Navidad Zapallar" value={fNombre} onChange={e=>setFNombre(e.target.value)}/>
        <div style={{display:"flex",gap:8,marginBottom:8}}>
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted,marginBottom:4}}>Desde</div><input style={{...sInput,minWidth:0,padding:"12px 8px"}} type="date" value={fDesde} onChange={e=>setFDesde(e.target.value)}/></div>
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted,marginBottom:4}}>Hasta</div><input style={{...sInput,minWidth:0,padding:"12px 8px"}} type="date" value={fHasta} onChange={e=>setFHasta(e.target.value)}/></div>
        </div>
        {fNombre.trim()&&<div style={{fontSize:12,color:C.muted,marginBottom:8}}>Se guardará como: <b style={{color:C.text}}>{nombreFeria()}</b> (con el año, para no mezclarla con la del año siguiente)</div>}
        <button disabled={!fNombre.trim()} onClick={agregarFeria} style={{...sBtn(fNombre.trim()?C.orange:C.border,true),borderRadius:10,padding:"12px",opacity:fNombre.trim()?1:0.5}}>+ Agregar feria</button>
      </div>
      <MsgLinea msg={msg}/>
      {feriasPasadas.length>0&&<div style={{marginTop:16}}>
        <div style={{fontSize:14,fontWeight:800,marginBottom:4}}>Ferias anteriores</div>
        {feriasPasadas.map(f=>filaLocal(f,<>
          <button onClick={()=>setHist(f)} style={btnMini(C.dark)}>Historial</button>
          <button onClick={()=>repetir(f)} style={btnMini(C.orange)}>Repetir</button>
        </>))}
      </div>}
    </div>
  </>);
}

function Apertura({tienda,seller,onComplete,onBack}){
  const [checks,setChecks]=useState({});
  const [fotoTienda,setFotoTienda]=useState(null);
  const [fotoTablero,setFotoTablero]=useState(null);
  const [insumos,setInsumos]=useState("");
  const [fondo,setFondo]=useState("");
  const [notas,setNotas]=useState("");
  const allChecked=LISTA_APERTURA.every(i=>checks[i.id]);
  const canDone=allChecked&&fotoTienda&&fotoTablero&&fondo;
  const toggle=id=>setChecks(p=>({...p,[id]:!p[id]}));
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Apertura de Tienda" subtitle={`${tienda} · ${fmtTime(new Date())}`} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Lista de apertura</div>{LISTA_APERTURA.map(item=><CheckItem key={item.id} label={item.label} checked={!!checks[item.id]} onToggle={()=>toggle(item.id)}/>)}</div>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:4}}>¿Falta algo?</div><div style={{fontSize:13,color:C.muted,marginBottom:12}}>Bolsas, papel, perchas…</div><textarea style={{...sInput,height:76,resize:"none"}} placeholder="Ej: Se acabaron las bolsas medianas..." value={insumos} onChange={e=>setInsumos(e.target.value)}/></div>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:4}}>Fondo de caja</div><div style={{display:"flex",alignItems:"center",gap:8,marginTop:12}}><span style={{fontSize:18,fontWeight:700,color:C.muted}}>$</span><input type="number" style={sInput} placeholder="0" value={fondo} onChange={e=>setFondo(e.target.value)}/></div></div>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Fotos obligatorias</div>
          <FotoInput label="Foto de la tienda abierta y ordenada" value={fotoTienda} onChange={setFotoTienda} required/>
          <FotoInput label="Foto del tablero de accesorios" value={fotoTablero} onChange={setFotoTablero} required/>
        </div>
        <div style={sCard()}><textarea style={{...sInput,height:76,resize:"none"}} placeholder="Notas para la dueña (opcional)…" value={notas} onChange={e=>setNotas(e.target.value)}/></div>
        {!canDone&&<div style={{background:"#FEF0ED",border:`1.5px solid ${C.orange}`,borderRadius:12,padding:14,marginBottom:16,fontSize:14,color:C.orange}}>⚠️ Completa la lista, las fotos y el fondo de caja para continuar.</div>}
        <button disabled={!canDone} onClick={()=>onComplete({checks,fotoTienda,fotoTablero,insumos,fondo:Number(fondo),notas,hora:new Date()})} style={{...sBtn(canDone?C.orange:C.border,true),padding:"18px",fontSize:17,borderRadius:16,opacity:canDone?1:0.5}}>✓ Confirmar apertura</button>
      </div>
    </div>
  );
}

// ─── COMPRAS, TICKETS DE CAMBIO Y VENTAS "LOOK" ──────────────────────────────
const ROPA_CATS = ["Faldas","Tops","Pantalones","Vestidos","Outlet"];
// Número de ticket: letra de la tienda + día/mes + correlativo (cambia cada 10 segundos). Ej: M2511-4321
const nuevoTicket = tienda => {
  const d=new Date(); const s=Math.floor((d.getHours()*3600+d.getMinutes()*60+d.getSeconds())/10);
  const l=((tienda||"X").normalize("NFD").replace(/[^A-Za-z]/g,"").charAt(0)||"X").toUpperCase();
  return `${l}${String(d.getDate()).padStart(2,"0")}${String(d.getMonth()+1).padStart(2,"0")}-${String(s).padStart(4,"0")}`;
};
const normalizarTicket = t => { const v=String(t||"").toUpperCase().replace(/[^A-Z0-9]/g,""); return v.length===9?`${v.slice(0,5)}-${v.slice(5)}`:String(t||"").trim().toUpperCase(); };
const agruparCompras = ventas => { const m=new Map(); ventas.forEach((v,i)=>{ const k=v.ticket||`_${v.id||v.cliente_id||i}`; if(!m.has(k))m.set(k,[]); m.get(k).push(v); }); return [...m.values()]; };
const esLook = items => items.some(v=>ROPA_CATS.includes(v.categoria)) && items.some(v=>v.categoria==="Joyería"||v.categoria==="Accesorios");
const resumenVentas = ventas => { const compras=agruparCompras(ventas); const total=ventas.reduce((a,v)=>a+(v.precio||0),0); return {total,compras:compras.length,promedio:compras.length?Math.round(total/compras.length):0,looks:compras.filter(esLook).length}; };

// Reglas de sueldo variable (se cambian en Panel dueña → Sueldos)
const PARAMS_DEFAULT = {comision_pct:3,bono_publicacion:5000,bono_oro:0,comision_platino:10};

// ─── EMBAJADORAS HINDICA ─────────────────────────────────────────────────────
const NIVELES = ["Embajadora","Oro","Platino"];
const ESTADOS_EMB = {invitada:"Invitada",seguimiento:"Con seguimiento",publico:"Publicó"};
const nivelEmb = e => { let n=0; (e.videos||[]).forEach(v=>{ const i=NIVELES.indexOf(v.nivel); if(i>n)n=i; }); return NIVELES[n]; };
const primeraPublicacion = e => (e.videos||[]).map(v=>v.fecha).filter(Boolean).sort()[0]||null;
const fechaOro = e => (e.videos||[]).filter(v=>v.nivel==="Oro"||v.nivel==="Platino").map(v=>v.fecha).filter(Boolean).sort()[0]||null;
const estadoEmb = e => (e.videos||[]).length?"publico":(e.estado||"invitada");
const totalesEmb = e => (e.videos||[]).reduce((a,v)=>({likes:a.likes+(Number(v.likes)||0),vistas:a.vistas+(Number(v.vistas)||0)}),{likes:0,vistas:0});
const fmtNum = n => new Intl.NumberFormat("es-CL").format(n||0);
const waLink = tel => { const d=String(tel||"").replace(/\D/g,""); if(!d)return null; return `https://wa.me/${d.length===9?"56"+d:d.length===8?"569"+d:d}`; };
const embApi = {
  async cargar(){ return await cfgApi.leer("embajadoras","&order=id.desc"); },
  async crear(f){ return await cfgApi.insertar("embajadoras",f); },
  // Lee la ficha recién guardada, aplica el cambio y la guarda (así no se pisan cambios de otra vendedora)
  async cambiar(id,fn){ const r=await cfgApi.leer("embajadoras",`&id=eq.${id}`); if(!r||!r[0])throw new Error("no encontrada"); const datos=fn(r[0]); await cfgApi.actualizar("embajadoras",`id=eq.${id}`,datos); return {...r[0],...datos}; },
};
const colorNivel = n => n==="Platino"?"#6B7A8F":n==="Oro"?C.gold:C.purple;

// ════════════ HACER UN CAMBIO ════════════
// La clienta devuelve artículos y se lleva otros. Si lo nuevo vale más, paga el saldo (cuenta como venta). Si vale menos, no se devuelve dinero.
function HacerCambio({tienda,seller,inicial,onGuardar,onCancel}){
  const precioLista=pr=>{ const c=catDeProducto(pr); return precioDe({categoria:c,producto:pr}); };
  const [dev,setDev]=useState(()=>(inicial&&inicial.length)?inicial.map(x=>({producto:x.producto,categoria:x.categoria||catDeProducto(x.producto),precio:x.precio||0,vuelve:true})):[{producto:"",categoria:"",precio:0,vuelve:true}]);
  const [lleva,setLleva]=useState([{producto:"",categoria:"",precio:0}]);
  const [pago,setPago]=useState(null); const [nota,setNota]=useState(""); const [guardando,setGuardando]=useState(false); const [msg,setMsg]=useState("");
  const totDev=dev.filter(x=>x.producto).reduce((a,x)=>a+(Number(x.precio)||0),0);
  const totLleva=lleva.filter(x=>x.producto).reduce((a,x)=>a+(Number(x.precio)||0),0);
  const saldo=totLleva-totDev;
  const listo=dev.some(x=>x.producto)&&lleva.some(x=>x.producto)&&(saldo<=0||pago);
  const fila=(lista,setLista,i,conVuelve)=>{ const x=lista[i]; const upd=(k,v)=>setLista(l=>l.map((y,j)=>j===i?{...y,[k]:v}:y));
    return(<div key={i} style={{borderTop:i?`1px solid ${C.border}`:"none",padding:"10px 0"}}>
      <div style={{display:"flex",gap:8}}>
        <select style={{...sInput,flex:1,padding:"10px"}} value={x.producto} onChange={e=>{ const pr=e.target.value; setLista(l=>l.map((y,j)=>j===i?{...y,producto:pr,categoria:catDeProducto(pr),precio:precioLista(pr)||y.precio}:y)); }} aria-label="Producto">
          <option value="">— Producto —</option>{PED_CATALOGO.map(([c,ps])=><optgroup key={c} label={c}>{ps.map(pr=><option key={pr} value={pr}>{pr}</option>)}</optgroup>)}</select>
        {lista.length>1&&<button onClick={()=>setLista(l=>l.filter((_,j)=>j!==i))} aria-label="Quitar" style={{border:"none",background:"none",fontSize:16,cursor:"pointer"}}>🗑️</button>}
      </div>
      {x.producto&&<div style={{display:"flex",gap:8,alignItems:"center",marginTop:8}}>
        <div style={{fontSize:13,color:C.muted}}>Precio $</div>
        <input inputMode="numeric" style={{...sInput,padding:"10px",width:130}} value={x.precio?Number(x.precio).toLocaleString("es-CL"):""} onChange={e=>upd("precio",Number(e.target.value.replace(/\D/g,""))||0)} aria-label="Precio"/>
        {conVuelve&&<label style={{fontSize:13,display:"flex",gap:6,alignItems:"center",marginLeft:"auto"}}><input type="checkbox" checked={x.vuelve} onChange={e=>upd("vuelve",e.target.checked)}/> vuelve a la venta</label>}
      </div>}
    </div>); };
  const guardar=async()=>{ if(!listo||guardando)return; setGuardando(true); setMsg("");
    const r=await onGuardar({devuelve:dev.filter(x=>x.producto),lleva:lleva.filter(x=>x.producto),saldo,pago,nota:nota.trim()});
    setGuardando(false); if(r&&r.error)setMsg(r.error); };
  const lbl={fontSize:16,fontWeight:800,marginBottom:4};
  return(<div>
    <div style={sCard()}>
      <div style={lbl}>↩️ Lo que devuelve</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:4}}>Con el precio que pagó (si tiene ticket, búscalo arriba y se llena solo).</div>
      {dev.map((_,i)=>fila(dev,setDev,i,true))}
      <button onClick={()=>setDev(l=>[...l,{producto:"",categoria:"",precio:0,vuelve:true}])} style={{...sBtn(C.white,true),color:C.dark,border:`1.5px dashed ${C.dark}`,marginTop:6,fontSize:14}}>＋ Otro artículo que devuelve</button>
    </div>
    <div style={sCard()}>
      <div style={lbl}>🛍️ Lo que se lleva</div>
      {lleva.map((_,i)=>fila(lleva,setLleva,i,false))}
      <button onClick={()=>setLleva(l=>[...l,{producto:"",categoria:"",precio:0}])} style={{...sBtn(C.white,true),color:C.dark,border:`1.5px dashed ${C.dark}`,marginTop:6,fontSize:14}}>＋ Otro artículo que se lleva</button>
    </div>
    <div style={sCard({background:saldo>0?"#FFF6E0":"#F0EDE8"})}>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"3px 0"}}><span>Devuelve</span><b>{fmt(totDev)}</b></div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:14,padding:"3px 0"}}><span>Se lleva</span><b>{fmt(totLleva)}</b></div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:18,padding:"8px 0 0",marginTop:6,borderTop:`2px solid ${C.text}`}}><b>{saldo>0?"Saldo a pagar":"Saldo"}</b><b style={{color:saldo>0?C.orange:C.text}}>{fmt(Math.max(0,saldo))}</b></div>
      {saldo<0&&<div style={{fontSize:13,color:C.muted,marginTop:6}}>Lo que se lleva vale {fmt(-saldo)} menos. <b>No se devuelve dinero.</b></div>}
      {saldo>0&&<><div style={{fontSize:13,fontWeight:700,margin:"12px 0 8px"}}>¿Cómo paga el saldo?</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>{MEDIOS_PAGO.map(m=><button key={m.id} onClick={()=>setPago(m.id)} style={{padding:"10px",borderRadius:10,border:`2px solid ${pago===m.id?C.dark:C.border}`,background:pago===m.id?C.dark:C.white,color:pago===m.id?C.white:C.text,fontWeight:700,fontSize:14,cursor:"pointer",fontFamily:"inherit"}}>{m.icon} {m.label}</button>)}</div>
        <div style={{fontSize:12,color:C.muted,marginTop:8}}>El saldo se suma a tus ventas de hoy.</div></>}
    </div>
    <div style={sCard()}><input style={sInput} placeholder="Nota (opcional): motivo del cambio, talla…" value={nota} onChange={e=>setNota(e.target.value)}/></div>
    {msg&&<div style={{color:C.red,fontSize:13,fontWeight:700,marginBottom:10}}>{msg}</div>}
    <div style={{display:"flex",gap:8}}>
      <button onClick={onCancel} style={{...sBtn(C.white,true),color:C.text,border:`1px solid ${C.border}`,flex:1}}>Cancelar</button>
      <button onClick={guardar} disabled={!listo||guardando} style={{...sBtn(C.green,true),flex:2,opacity:(!listo||guardando)?0.5:1}}>{guardando?"Guardando…":saldo>0?`✓ Guardar cambio · cobrar ${fmt(saldo)}`:"✓ Guardar cambio"}</button>
    </div>
  </div>);
}

function BuscarTicket({onUsar}){
  const [t,setT]=useState("");
  const [res,setRes]=useState(null);
  const [cargando,setCargando]=useState(false);
  const buscar=async()=>{
    const v=normalizarTicket(t); if(!v)return;
    setCargando(true); setRes(null);
    const r=await ventasApi.porTicket(v);
    const pend=ventasApi.pendientes().filter(x=>x.ticket===v).map(ventaLocal);
    setCargando(false);
    if(r===null&&!pend.length)return setRes({error:"No se pudo buscar. Revisa la conexión."});
    const items=[...(r||[]),...pend.filter(p=>!(r||[]).some(x=>x.cliente_id&&x.cliente_id===p.cliente_id))];
    setRes(items.length?{items,ticket:v}:{error:`No hay ninguna venta con el número ${v}. Revisa que esté bien escrito (ej: M2511-4321).`});
  };
  const total=res&&res.items?res.items.reduce((a,x)=>a+(x.precio||0),0):0;
  const f0=res&&res.items?fechaVenta(res.items[0]):null;
  return(
    <div style={sCard({border:`2px solid ${C.gold}`})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🎁 Buscar ticket de cambio</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:10}}>Escribe el número de la tarjeta de cambio para ver qué se compró y cuánto se pagó.</div>
      <div style={{display:"flex",gap:8}}>
        <input style={sInput} placeholder="Ej: M2511-4321" value={t} onChange={e=>setT(e.target.value)} onKeyDown={e=>e.key==="Enter"&&buscar()} autoCapitalize="characters"/>
        <button onClick={buscar} style={{...sBtn(C.gold),padding:"12px 16px"}}>{cargando?"…":"Buscar"}</button>
      </div>
      {res&&res.error&&<div style={{fontSize:13,color:C.red,marginTop:10}}>{res.error}</div>}
      {res&&res.items&&<div style={{marginTop:14}}>
        <div style={{fontSize:13,color:C.muted,marginBottom:8}}>Ticket <b style={{color:C.text}}>{res.ticket}</b>{f0?` · ${fmtDate(f0)}`:""} · {res.items[0].tienda} · vendió {res.items[0].vendedora}</div>
        {res.items.map((x,i)=>(<div key={i} style={{display:"flex",gap:10,alignItems:"center",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
          {x.foto&&<img src={x.foto} alt="" style={{width:48,height:48,borderRadius:8,objectFit:"cover",flexShrink:0}}/>}
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:14,fontWeight:700}}>{x.producto}</div><div style={{fontSize:12,color:C.muted}}>{x.colorBase}{x.descuento?` · con descuento (${x.descuento})`:""}</div></div>
          <div style={{fontSize:15,fontWeight:800}}>{fmt(x.precio)}</div>
        </div>))}
        <div style={{display:"flex",justifyContent:"space-between",paddingTop:10,fontWeight:800}}><div>Total pagado</div><div>{fmt(total)}</div></div>
        <div style={{fontSize:12,color:C.muted,marginTop:8}}>Para el cambio, toma en cuenta lo que se pagó, no el precio de la etiqueta.</div>
        {onUsar&&<button onClick={()=>onUsar(res.items)} style={{...sBtn(C.gold,true),marginTop:12,fontSize:15}}>🔄 Hacer el cambio con este ticket</button>}
      </div>}
    </div>
  );
}

function CompraLista({compra,onOtro,onEmbajadora,onListo}){
  const total=compra.items.reduce((a,s)=>a+(s.precio||0),0);
  const look=esLook(compra.items);
  const soloRopa=!look&&compra.items.some(v=>ROPA_CATS.includes(v.categoria));
  const precioCompleto=compra.items.every(v=>!v.descuentoClub);
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <div style={{background:C.green,padding:"28px 20px 24px",textAlign:"center"}}>
        <div style={{fontSize:40}}>✓</div>
        <div style={{fontSize:22,fontWeight:800,color:C.white}}>Venta guardada</div>
        <div style={{fontSize:14,color:"rgba(255,255,255,0.75)",marginTop:4}}>{compra.items.length} {compra.items.length===1?"artículo":"artículos"} · {fmt(total)}</div>
      </div>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard({textAlign:"center",border:`2px solid ${C.gold}`})}>
          <div style={{fontSize:11,color:C.muted,fontWeight:700,letterSpacing:"2px"}}>TICKET N°</div>
          <div style={{fontSize:34,fontWeight:900,letterSpacing:"2px",color:C.dark,fontFamily:"ui-monospace,Menlo,monospace",margin:"6px 0"}}>{compra.ticket}</div>
          <div style={{fontSize:13,color:C.muted,lineHeight:1.5}}>🎁 ¿Es para regalo? Escribe este número en la tarjeta de cambio. Con él vemos lo que se pagó.</div>
        </div>
        {look&&<div style={sCard({background:"#E8F5EE",padding:14})}><div style={{fontSize:15,fontWeight:800,color:C.green}}>✨ ¡Venta look! Ropa + accesorio</div></div>}
        {soloRopa&&<div style={sCard({background:"#FEF8F3",padding:14})}><div style={{fontSize:14,color:C.text,lineHeight:1.5}}>💡 ¿Le mostraste unos aros, un collar o un scrunchie que vayan con lo que eligió? Si lo lleva, agrégalo a esta misma compra.</div></div>}
        <div style={sCard()}>
          {compra.items.map((s,i)=>(<div key={i} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:i<compra.items.length-1?`1px solid ${C.border}`:"none"}}><div style={{fontSize:14}}><b>{s.producto}</b> <span style={{color:C.muted}}>{s.colorBase}</span></div><div style={{fontWeight:800}}>{fmt(s.precio)}</div></div>))}
        </div>
        <button onClick={onOtro} style={{...sBtn(C.orange,true),marginBottom:12}}>+ Agregar otro artículo a esta compra</button>
        {precioCompleto&&<button onClick={onEmbajadora} style={{...sBtn(C.gold,true),marginBottom:12}}>⭐ Invitarla a Embajadoras Hindica</button>}
        <button onClick={onListo} style={sBtn(C.dark,true)}>Listo</button>
      </div>
    </div>
  );
}

function NuevaEmbajadora({tienda,seller,vendedoras,ticketInicial,onCreada,onCancel}){
  const [f,setF]=useState({nombre:"",instagram:"",seguidores:"",telefono:"",ticket:ticketInicial||"",monto:"",vendedora:seller});
  const [compraInfo,setCompraInfo]=useState(null);
  const [msg,setMsg]=useState(null);
  const [guardando,setGuardando]=useState(false);
  const set=(k,v)=>setF(p=>({...p,[k]:v}));
  const revisarTicket=async t=>{
    const v=normalizarTicket(t); if(!v)return;
    const r=await ventasApi.porTicket(v);
    const pend=ventasApi.pendientes().filter(x=>x.ticket===v).map(ventaLocal);
    const items=[...(r||[]),...pend];
    if(!items.length)return setCompraInfo({error:"No encontramos ese ticket. Puedes escribir el monto a mano."});
    const total=items.reduce((a,x)=>a+(x.precio||0),0);
    setCompraInfo({total,conDesc:items.some(x=>x.descuento),items}); set("monto",String(total)); set("ticket",v);
  };
  useEffect(()=>{ if(ticketInicial)revisarTicket(ticketInicial); },[]); // eslint-disable-line
  const listo=f.nombre.trim()&&f.instagram.trim()&&(f.ticket.trim()||Number(f.monto)>0);
  const guardar=async()=>{
    setGuardando(true); setMsg(null);
    try{
      const fila=await embApi.crear({nombre:f.nombre.trim(),instagram:"@"+f.instagram.trim().replace(/^@+/,""),seguidores:Number(f.seguidores)||null,telefono:f.telefono.trim()||null,tienda,vendedora:f.vendedora,fecha:hoyISO(),ticket_compra:f.ticket.trim()?normalizarTicket(f.ticket):null,monto_compra:Number(f.monto)||null,estado:"invitada",videos:[]});
      onCreada(fila);
    }catch(e){ setMsg({ok:false,msg:"No se pudo guardar. ¿Ya se corrió el código nuevo en Supabase?"}); }
    setGuardando(false);
  };
  const L=({t})=><div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",margin:"12px 0 6px"}}>{t}</div>;
  return(
    <div style={sCard({border:`2px solid ${C.gold}`})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>⭐ Nueva embajadora</div>
      <div style={{fontSize:13,color:C.muted}}>Solo clientas que compraron a precio completo y les encanta la marca.</div>
      <L t="Nombre *"/><input style={sInput} value={f.nombre} onChange={e=>set("nombre",e.target.value)} placeholder="Nombre y apellido"/>
      <L t="Instagram *"/><input style={sInput} value={f.instagram} onChange={e=>set("instagram",e.target.value)} placeholder="@usuario" autoCapitalize="none"/>
      <L t="Seguidores"/><input style={sInput} type="number" value={f.seguidores} onChange={e=>set("seguidores",e.target.value)} placeholder="Ej: 2500"/>
      <L t="Teléfono"/><input style={sInput} type="tel" value={f.telefono} onChange={e=>set("telefono",e.target.value)} placeholder="9 1234 5678"/>
      <L t="Ticket de su compra"/>
      <div style={{display:"flex",gap:8}}><input style={sInput} value={f.ticket} onChange={e=>set("ticket",e.target.value)} placeholder="Ej: M2511-4321"/><button onClick={()=>revisarTicket(f.ticket)} style={{...sBtn(C.dark),padding:"12px 14px",fontSize:14}}>Ver</button></div>
      {compraInfo&&compraInfo.error&&<div style={{fontSize:13,color:C.red,marginTop:6}}>{compraInfo.error}</div>}
      {compraInfo&&compraInfo.items&&<div style={{fontSize:13,marginTop:6,color:compraInfo.conDesc?C.red:C.green,fontWeight:700}}>{compraInfo.items.map(x=>x.producto).join(", ")} · {fmt(compraInfo.total)} · {compraInfo.conDesc?"⚠️ tuvo descuento (no es precio completo)":"✓ precio completo"}</div>}
      <L t="Monto de su compra"/><input style={sInput} type="number" value={f.monto} onChange={e=>set("monto",e.target.value)} placeholder="$"/>
      <L t="La invitó"/>
      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{vendedoras.map(v=><TagBtn key={v.nombre} label={v.nombre} active={f.vendedora===v.nombre} color={C.dark} bgActive="#EEF4F1" onClick={()=>set("vendedora",v.nombre)}/>)}</div>
      <div style={{fontSize:12,color:C.muted,marginTop:10}}>{tienda} · {fmtDia(hoyISO())}</div>
      <button disabled={!listo||guardando} onClick={guardar} style={{...sBtn(listo?C.gold:C.border,true),marginTop:14,opacity:listo?1:0.5}}>{guardando?"Guardando…":"Guardar embajadora"}</button>
      <button onClick={onCancel} style={{background:"none",border:"none",color:C.muted,fontSize:14,cursor:"pointer",marginTop:10,width:"100%",fontFamily:"inherit"}}>Cancelar</button>
      <MsgLinea msg={msg}/>
    </div>
  );
}

function FormVideo({inicial,modo,onGuardar,onCancel}){
  const [v,setV]=useState({fecha:hoyISO(),link:"",likes:"",vistas:"",nivel:"Embajadora",recompensa:"",canje:"",...(inicial||{})});
  const set=(k,x)=>setV(p=>({...p,[k]:x}));
  const listo=v.fecha&&v.link.trim();
  const inp={...sInput,minWidth:0,padding:"10px 10px",fontSize:14};
  return(
    <div style={{background:C.bg,borderRadius:12,padding:12,marginTop:10}}>
      <div style={{fontSize:14,fontWeight:800,marginBottom:8}}>{inicial?"Editar video":"Nuevo video"}</div>
      <div style={{display:"flex",gap:8,marginBottom:8}}>
        <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted}}>Fecha</div><input style={inp} type="date" value={v.fecha} onChange={e=>set("fecha",e.target.value)}/></div>
        <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted}}>❤️ Likes</div><input style={inp} type="number" value={v.likes} onChange={e=>set("likes",e.target.value)}/></div>
        <div style={{flex:1,minWidth:0}}><div style={{fontSize:12,color:C.muted}}>👁 Vistas</div><input style={inp} type="number" value={v.vistas} onChange={e=>set("vistas",e.target.value)}/></div>
      </div>
      <input style={{...inp,marginBottom:8}} placeholder="Link del video (Instagram)" value={v.link} onChange={e=>set("link",e.target.value)} autoCapitalize="none"/>
      {modo==="duena"&&<>
        <div style={{fontSize:12,color:C.muted,marginBottom:4}}>Nivel que alcanzó con este video</div>
        <div style={{display:"flex",gap:6,marginBottom:8}}>{NIVELES.map(n=><TagBtn key={n} label={n} active={v.nivel===n} color={colorNivel(n)} bgActive="#F7F2E8" onClick={()=>set("nivel",n)}/>)}</div>
        <input style={{...inp,marginBottom:8}} placeholder="Recompensa (ej: Pareo de regalo, 50% en un vestido)" value={v.recompensa} onChange={e=>set("recompensa",e.target.value)}/>
        <div style={{fontSize:12,color:C.muted}}>Fecha en que la canjeó</div>
        <input style={{...inp,marginBottom:8}} type="date" value={v.canje} onChange={e=>set("canje",e.target.value)}/>
      </>}
      <div style={{display:"flex",gap:8}}>
        <button onClick={onCancel} style={{...sBtn(C.border),color:C.text,flex:1,padding:"10px"}}>Cancelar</button>
        <button disabled={!listo} onClick={()=>onGuardar({...v,link:v.link.trim(),likes:Number(v.likes)||0,vistas:Number(v.vistas)||0})} style={{...sBtn(listo?C.green:C.border),flex:2,padding:"10px",opacity:listo?1:0.5}}>Guardar video</button>
      </div>
    </div>
  );
}

function FichaEmbajadora({emb,modo,todas,ventasCodigo,params,onCambio,onBack}){
  const [e,setE]=useState(emb);
  const [msg,setMsg]=useState(null);
  const [form,setForm]=useState(null); // null | "nuevo" | índice
  const [codigo,setCodigo]=useState(emb.codigo||"");
  const [notas,setNotas]=useState(emb.notas||"");
  const cambiar=async(fn,okMsg)=>{ setMsg(null); try{ const r=await embApi.cambiar(e.id,fn); setE(r); onCambio(r); setMsg({ok:true,msg:okMsg}); setForm(null); }catch(x){ setMsg({ok:false,msg:"No se pudo guardar. Revisa la conexión."}); } };
  const videos=e.videos||[];
  const nivel=nivelEmb(e); const st=estadoEmb(e); const tot=totalesEmb(e);
  const pub=primeraPublicacion(e); const oro=fechaOro(e);
  const wa=waLink(e.telefono);
  const guardarCodigo=()=>{ const c=codigo.trim().toUpperCase(); if(c&&todas.some(x=>x.id!==e.id&&(x.codigo||"").toUpperCase()===c))return setMsg({ok:false,msg:"Ese código ya lo tiene otra embajadora."}); cambiar(()=>({codigo:c||null}),c?`✓ Código ${c} guardado.`:"Código quitado."); };
  const ventasC=ventasCodigo||[]; const totalC=ventasC.reduce((a,s)=>a+(s.precio||0),0);
  return(
    <div>
      <button onClick={onBack} style={{...sBtn(C.border),color:C.text,borderRadius:10,padding:"10px 16px",fontSize:14,marginBottom:14}}>← Volver</button>
      <div style={sCard({border:`2px solid ${colorNivel(nivel)}`})}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
          <div><div style={{fontSize:20,fontWeight:900}}>{e.nombre}</div><div style={{fontSize:14,color:C.purple,fontWeight:700}}>{e.instagram}{e.seguidores?` · ${fmtNum(e.seguidores)} seguidores`:""}</div></div>
          <Badge text={nivel} color={colorNivel(nivel)}/>
        </div>
        <div style={{fontSize:13,color:C.muted,marginTop:8,lineHeight:1.6}}>
          {ESTADOS_EMB[st]} · {e.tienda} · la invitó <b style={{color:C.text}}>{e.vendedora}</b> el {fmtDia(e.fecha)}<br/>
          Compra: {e.monto_compra?fmt(e.monto_compra):"—"}{e.ticket_compra?` · ticket ${e.ticket_compra}`:""}<br/>
          {videos.length} {videos.length===1?"video":"videos"} · ❤️ {fmtNum(tot.likes)} · 👁 {fmtNum(tot.vistas)}
        </div>
        <div style={{fontSize:13,marginTop:8,padding:"8px 10px",borderRadius:10,background:pub?"#E8F5EE":"#F5F1EA",color:pub?C.green:C.muted,fontWeight:600}}>
          {pub?`✓ Bono de ${fmt(params.bono_publicacion)} para ${e.vendedora} (publicó el ${fmtDia(pub)})`:`Bono de ${fmt(params.bono_publicacion)} para ${e.vendedora} cuando publique su primer video`}
          {oro&&params.bono_oro>0?<><br/>✓ Bono Oro de {fmt(params.bono_oro)} ({fmtDia(oro)})</>:null}
        </div>
        <div style={{display:"flex",gap:8,marginTop:12,flexWrap:"wrap"}}>
          {wa&&<a href={wa} target="_blank" rel="noreferrer" style={{...sBtn(C.green),padding:"10px 14px",fontSize:14,textDecoration:"none"}}>💬 WhatsApp</a>}
          <a href={`https://instagram.com/${(e.instagram||"").replace(/^@/,"")}`} target="_blank" rel="noreferrer" style={{...sBtn(C.purple),padding:"10px 14px",fontSize:14,textDecoration:"none"}}>📷 Instagram</a>
          {st==="invitada"&&<button onClick={()=>cambiar(()=>({estado:"seguimiento"}),"✓ Seguimiento anotado.")} style={{...sBtn(C.gold),padding:"10px 14px",fontSize:14}}>✓ Hice seguimiento</button>}
        </div>
      </div>

      <div style={sCard()}>
        <div style={{fontSize:16,fontWeight:800,marginBottom:6}}>🎬 Videos</div>
        {videos.length===0&&<div style={{fontSize:13,color:C.muted}}>Aún no publica. Cuando suba su video de 1 minuto, agrégalo aquí.</div>}
        {videos.map((v,i)=>(
          <div key={i} style={{padding:"10px 0",borderBottom:`1px solid ${C.border}`}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}>
              <div style={{minWidth:0}}>
                <div style={{fontSize:14,fontWeight:700}}>{fmtDia(v.fecha)} · ❤️ {fmtNum(v.likes)} · 👁 {fmtNum(v.vistas)}</div>
                {v.link&&<a href={v.link} target="_blank" rel="noreferrer" style={{fontSize:12,color:C.purple,wordBreak:"break-all"}}>Ver video</a>}
              </div>
              <button onClick={()=>setForm(i)} style={{...btnMini(C.border),color:C.text,flexShrink:0}}>Editar</button>
            </div>
            <div style={{fontSize:12,marginTop:4,color:colorNivel(v.nivel||"Embajadora"),fontWeight:700}}>{v.nivel||"Embajadora"}{v.recompensa?<span style={{color:C.text,fontWeight:400}}> · 🎁 {v.recompensa}{v.canje?` · canjeado ${fmtDia(v.canje)}`:" · por canjear"}</span>:null}</div>
            {form===i&&<FormVideo inicial={v} modo={modo} onCancel={()=>setForm(null)} onGuardar={nv=>cambiar(r=>{const l=[...(r.videos||[])];l[i]={...l[i],...nv};return {videos:l};},"✓ Video actualizado.")}/>}
          </div>
        ))}
        {form==="nuevo"?<FormVideo modo={modo} onCancel={()=>setForm(null)} onGuardar={nv=>cambiar(r=>({videos:[...(r.videos||[]),nv],estado:"publico"}),"✓ Video agregado.")}/>
          :<button onClick={()=>setForm("nuevo")} style={{...sBtn(C.orange,true),marginTop:12,padding:"12px"}}>+ Agregar video</button>}
        {modo!=="duena"&&videos.length>0&&<div style={{fontSize:12,color:C.muted,marginTop:8}}>El nivel y la recompensa los decide la dueña.</div>}
      </div>

      {modo==="duena"&&<div style={sCard()}>
        <div style={{fontSize:16,fontWeight:800,marginBottom:6}}>💎 Código Platino</div>
        <div style={{fontSize:13,color:C.muted,marginBottom:8}}>Las clientas lo dicen en caja y la vendedora lo anota en la venta. Ella gana {params.comision_platino}% de esas ventas.</div>
        <div style={{display:"flex",gap:8}}><input style={sInput} placeholder="Ej: CAMI" value={codigo} onChange={x=>setCodigo(x.target.value.toUpperCase())}/><button onClick={guardarCodigo} style={{...sBtn(C.dark),padding:"12px 16px"}}>Guardar</button></div>
        {e.codigo&&<div style={{fontSize:13,marginTop:10}}>Ventas con {e.codigo}: <b>{ventasC.length}</b> · {fmt(totalC)} · comisión <b style={{color:C.green}}>{fmt(Math.round(totalC*params.comision_platino/100))}</b></div>}
        <div style={{fontSize:16,fontWeight:800,margin:"16px 0 6px"}}>📝 Notas</div>
        <textarea style={{...sInput,height:70,resize:"none"}} value={notas} onChange={x=>setNotas(x.target.value)}/>
        <button onClick={()=>cambiar(()=>({notas}),"✓ Notas guardadas.")} style={{...sBtn(C.dark,true),marginTop:8,padding:"10px"}}>Guardar notas</button>
      </div>}
      <MsgLinea msg={msg}/>
    </div>
  );
}

function EmbajadorasTienda({tienda,seller,vendedoras,embajadoras,setEmbajadoras,ticketInicial,params,onBack}){
  const [vista,setVista]=useState(ticketInicial?"nueva":"lista");
  const [sel,setSel]=useState(null);
  const lista=embajadoras.filter(e=>e.tienda===tienda);
  const mias=embajadoras.filter(e=>e.vendedora===seller);
  const publicaron=mias.filter(e=>primeraPublicacion(e)).length;
  const upsert=r=>setEmbajadoras(p=>p.some(x=>x.id===r.id)?p.map(x=>x.id===r.id?r:x):[r,...p]);
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="⭐ Embajadoras" subtitle={`${seller} · ${tienda}`} color={C.gold} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        {vista==="ficha"&&sel?<FichaEmbajadora emb={sel} modo="vendedora" todas={embajadoras} params={params} onCambio={r=>{upsert(r);setSel(r);}} onBack={()=>{setVista("lista");setSel(null);}}/>
        :vista==="nueva"?<NuevaEmbajadora tienda={tienda} seller={seller} vendedoras={vendedoras} ticketInicial={ticketInicial} onCancel={()=>setVista("lista")} onCreada={r=>{upsert(r);setSel(r);setVista("ficha");}}/>
        :<>
          <div style={sCard({background:"#FFF6E5",border:`2px solid ${C.gold}`})}>
            <div style={{fontSize:13,color:C.muted}}>Tus invitadas</div>
            <div style={{display:"flex",gap:16,marginTop:6}}>
              <div><div style={{fontSize:24,fontWeight:900}}>{mias.length}</div><div style={{fontSize:12,color:C.muted}}>invitadas</div></div>
              <div><div style={{fontSize:24,fontWeight:900,color:C.green}}>{publicaron}</div><div style={{fontSize:12,color:C.muted}}>publicaron</div></div>
              <div><div style={{fontSize:24,fontWeight:900,color:C.gold}}>{fmt(publicaron*params.bono_publicacion)}</div><div style={{fontSize:12,color:C.muted}}>en bonos</div></div>
            </div>
            <div style={{fontSize:12,color:C.muted,marginTop:8}}>Ganas {fmt(params.bono_publicacion)} cuando una embajadora que invitaste publica su primer video.</div>
          </div>
          <button onClick={()=>setVista("nueva")} style={{...sBtn(C.gold,true),marginBottom:16}}>+ Nueva embajadora</button>
          {lista.length===0&&<div style={{...sCard(),textAlign:"center",color:C.muted,fontSize:14}}>Aún no hay embajadoras en {tienda}.</div>}
          {lista.map(e=>(
            <div key={e.id} onClick={()=>{setSel(e);setVista("ficha");}} style={{...sCard({padding:14}),cursor:"pointer"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}>
                <div style={{minWidth:0}}><div style={{fontSize:15,fontWeight:800}}>{e.nombre}</div><div style={{fontSize:12,color:C.muted}}>{e.instagram} · invitó {e.vendedora}</div></div>
                <Badge text={ESTADOS_EMB[estadoEmb(e)]} color={{invitada:C.muted,seguimiento:C.gold,publico:C.green}[estadoEmb(e)]}/>
              </div>
            </div>
          ))}
        </>}
      </div>
    </div>
  );
}

function PanelEmbajadoras({embajadoras,setEmbajadoras,allSales,params}){
  const [sel,setSel]=useState(null);
  const upsert=r=>setEmbajadoras(p=>p.map(x=>x.id===r.id?r:x));
  const ventasDe=cod=>cod?allSales.filter(s=>(s.codigo_embajadora||s.codigoEmbajadora||"").toUpperCase()===cod.toUpperCase()):[];
  if(sel)return <FichaEmbajadora emb={sel} modo="duena" todas={embajadoras} ventasCodigo={ventasDe(sel.codigo)} params={params} onCambio={r=>{upsert(r);setSel(r);}} onBack={()=>setSel(null)}/>;
  const nombres=[...new Set(embajadoras.map(e=>e.vendedora).filter(Boolean))];
  const rankV=nombres.map(n=>{const l=embajadoras.filter(e=>e.vendedora===n);return {n,inv:l.length,pub:l.filter(e=>primeraPublicacion(e)).length,oro:l.filter(e=>fechaOro(e)).length};}).sort((a,b)=>b.pub-a.pub||b.oro-a.oro||b.inv-a.inv);
  const rankE=[...embajadoras].map(e=>({e,...totalesEmb(e)})).sort((a,b)=>b.vistas-a.vistas||b.likes-a.likes);
  const platino=embajadoras.filter(e=>e.codigo);
  const porCanjear=embajadoras.flatMap(e=>(e.videos||[]).filter(v=>v.recompensa&&!v.canje).map(v=>({e,v})));
  const fila={display:"flex",justifyContent:"space-between",alignItems:"center",padding:"10px 0",borderBottom:`1px solid ${C.border}`,gap:8};
  return(<>
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:16}}>
      {[["Invitadas",embajadoras.length,C.dark],["Publicaron",embajadoras.filter(e=>primeraPublicacion(e)).length,C.green],["Oro o más",embajadoras.filter(e=>fechaOro(e)).length,C.gold]].map(([l,n,c])=>(
        <div key={l} style={sCard({padding:12,marginBottom:0,textAlign:"center"})}><div style={{fontSize:24,fontWeight:900,color:c}}>{n}</div><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>{l}</div></div>
      ))}
    </div>
    {porCanjear.length>0&&<div style={sCard({border:`2px solid ${C.orange}`})}>
      <div style={{fontSize:15,fontWeight:800,marginBottom:6}}>🎁 Recompensas por entregar ({porCanjear.length})</div>
      {porCanjear.map(({e,v},i)=>(<div key={i} onClick={()=>setSel(e)} style={{...fila,cursor:"pointer"}}><div style={{fontSize:14}}><b>{e.nombre}</b> · {v.recompensa}</div><div style={{fontSize:12,color:C.muted}}>{e.tienda}</div></div>))}
    </div>}
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🏆 Ranking vendedoras</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:6}}>Invitadas · publicaron · llegaron a Oro</div>
      {rankV.length===0&&<div style={{fontSize:13,color:C.muted}}>Aún no hay invitaciones.</div>}
      {rankV.map((r,i)=>(<div key={r.n} style={fila}><div style={{fontSize:15,fontWeight:700}}>{i===0?"🥇":i===1?"🥈":i===2?"🥉":"·"} {r.n}</div><div style={{fontSize:14}}>{r.inv} · <b style={{color:C.green}}>{r.pub}</b> · <b style={{color:C.gold}}>{r.oro}</b></div></div>))}
    </div>
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>🌟 Ranking embajadoras</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:6}}>Por vistas totales. Toca una para ver su ficha, darle nivel o anotar su recompensa.</div>
      {rankE.length===0&&<div style={{fontSize:13,color:C.muted}}>Aún no hay embajadoras.</div>}
      {rankE.map(({e,likes,vistas})=>(<div key={e.id} onClick={()=>setSel(e)} style={{...fila,cursor:"pointer"}}>
        <div style={{minWidth:0}}><div style={{fontSize:15,fontWeight:700}}>{e.nombre} <span style={{fontSize:12,color:colorNivel(nivelEmb(e))}}>· {nivelEmb(e)}</span></div><div style={{fontSize:12,color:C.muted}}>{e.instagram} · {e.tienda} · {ESTADOS_EMB[estadoEmb(e)]}</div></div>
        <div style={{textAlign:"right",fontSize:13,flexShrink:0}}>👁 {fmtNum(vistas)}<br/>❤️ {fmtNum(likes)}</div>
      </div>))}
    </div>
    <div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>💎 Códigos Platino</div>
      {platino.length===0&&<div style={{fontSize:13,color:C.muted}}>Cuando una embajadora llegue a Platino, ábrele su ficha y crea su código.</div>}
      {platino.map(e=>{const v=ventasDe(e.codigo);const t=v.reduce((a,s)=>a+(s.precio||0),0);return(
        <div key={e.id} onClick={()=>setSel(e)} style={{...fila,cursor:"pointer"}}><div><div style={{fontSize:15,fontWeight:800}}>{e.codigo}</div><div style={{fontSize:12,color:C.muted}}>{e.nombre} · {v.length} ventas · {fmt(t)}</div></div><div style={{fontSize:15,fontWeight:800,color:C.green}}>{fmt(Math.round(t*params.comision_platino/100))}</div></div>
      );})}
    </div>
  </>);
}

function PanelSueldos({allSales,embajadoras,params,guardarParams,equipo}){
  const [mes,setMes]=useState(0); // 0 = este mes, 1 = mes pasado
  const [edit,setEdit]=useState({});
  const [msg,setMsg]=useState(null);
  const ini=new Date(); ini.setHours(0,0,0,0); ini.setDate(1); ini.setMonth(ini.getMonth()-mes);
  const fin=new Date(ini); fin.setMonth(fin.getMonth()+1);
  const iniISO=ini.toLocaleDateString("en-CA"); const finISO=fin.toLocaleDateString("en-CA");
  const enMes=d=>d&&d>=iniISO&&d<finISO;
  const ventasMes=allSales.filter(s=>{const f=fechaVenta(s);return f&&f>=ini&&f<fin;});
  const nombres=[...new Set([...equipo.filter(v=>v.activa!==false).map(v=>v.nombre),...ventasMes.map(s=>s.vendedora),...embajadoras.map(e=>e.vendedora)].filter(Boolean))];
  const filas=nombres.map(n=>{
    const vs=ventasMes.filter(s=>s.vendedora===n); const r=resumenVentas(vs);
    const pubs=embajadoras.filter(e=>e.vendedora===n&&enMes(primeraPublicacion(e))).length;
    const oros=embajadoras.filter(e=>e.vendedora===n&&enMes(fechaOro(e))).length;
    const comision=Math.round(r.total*params.comision_pct/100);
    const bonoPub=pubs*params.bono_publicacion, bonoOro=oros*params.bono_oro;
    return {n,r,pubs,oros,comision,bonoPub,bonoOro,total:comision+bonoPub+bonoOro};
  }).filter(f=>f.r.total>0||f.pubs||f.oros||equipo.some(v=>v.nombre===f.n&&v.activa!==false)).sort((a,b)=>b.total-a.total);
  const platino=embajadoras.filter(e=>e.codigo).map(e=>{const t=ventasMes.filter(s=>(s.codigo_embajadora||s.codigoEmbajadora||"").toUpperCase()===e.codigo.toUpperCase()).reduce((a,s)=>a+(s.precio||0),0);return {e,t,c:Math.round(t*params.comision_platino/100)};}).filter(x=>x.t>0);
  const nombreMes=ini.toLocaleDateString("es-CL",{month:"long",year:"numeric"});
  const campos=[["comision_pct","Comisión vendedoras (%)"],["bono_publicacion","Bono por embajadora que publica ($)"],["bono_oro","Bono cuando llega a Oro ($)"],["comision_platino","Comisión embajadora Platino (%)"]];
  const guardar=async()=>{ try{ for(const [k] of campos){ if(edit[k]!==undefined&&edit[k]!==""){ await guardarParams(k,Number(edit[k])); } } setEdit({}); setMsg({ok:true,msg:"✓ Guardado."}); }catch(e){ setMsg({ok:false,msg:"No se pudo guardar. Revisa la conexión."}); } };
  return(<>
    <div style={{display:"flex",gap:6,marginBottom:14}}>
      {[[0,"Este mes"],[1,"Mes pasado"]].map(([id,l])=>(<button key={id} onClick={()=>setMes(id)} style={{flex:1,padding:"10px",borderRadius:10,border:`2px solid ${mes===id?C.purple:C.border}`,background:mes===id?C.purple:C.white,color:mes===id?C.white:C.text,fontFamily:"inherit",fontWeight:700,cursor:"pointer"}}>{l}</button>))}
    </div>
    <div style={{fontSize:13,color:C.muted,marginBottom:12}}>Parte variable de {nombreMes}: comisión {params.comision_pct}% de sus ventas + bonos de embajadoras. El sueldo base no está incluido.</div>
    {filas.map(f=>(
      <div key={f.n} style={sCard()}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}><div style={{fontSize:16,fontWeight:800}}>👤 {f.n}</div><div style={{fontSize:20,fontWeight:900,color:C.green}}>{fmt(f.total)}</div></div>
        <div style={{fontSize:13,lineHeight:1.8}}>
          Ventas {fmt(f.r.total)} · {f.r.compras} compras · ticket prom. {fmt(f.r.promedio)} · {f.r.looks} looks<br/>
          Comisión {params.comision_pct}%: <b>{fmt(f.comision)}</b><br/>
          Embajadoras que publicaron: {f.pubs} × {fmt(params.bono_publicacion)} = <b>{fmt(f.bonoPub)}</b>
          {(f.oros>0||params.bono_oro>0)&&<><br/>Llegaron a Oro: {f.oros} × {fmt(params.bono_oro)} = <b>{fmt(f.bonoOro)}</b></>}
        </div>
      </div>
    ))}
    {platino.length>0&&<div style={sCard()}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:8}}>💎 Comisiones Platino de {nombreMes}</div>
      {platino.map(x=>(<div key={x.e.id} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}><div style={{fontSize:14}}><b>{x.e.nombre}</b> ({x.e.codigo}) · ventas {fmt(x.t)}</div><div style={{fontWeight:800,color:C.green}}>{fmt(x.c)}</div></div>))}
    </div>}
    <div style={sCard({border:`2px solid ${C.purple}`})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:10}}>⚙️ Reglas</div>
      {campos.map(([k,l])=>(<div key={k} style={{marginBottom:10}}><div style={{fontSize:12,color:C.muted,fontWeight:700,marginBottom:4}}>{l} · ahora: {k.endsWith("pct")||k==="comision_platino"?`${params[k]}%`:fmt(params[k])}</div><input style={sInput} type="number" placeholder={String(params[k])} value={edit[k]??""} onChange={e=>setEdit(p=>({...p,[k]:e.target.value}))}/></div>))}
      <button onClick={guardar} style={{...sBtn(C.purple,true),padding:"12px"}}>Guardar reglas</button>
      <MsgLinea msg={msg}/>
    </div>
  </>);
}

// Salir del turno en este teléfono SIN cerrarlo (p. ej. la dueña probó como vendedora, o cambia la persona). El turno sigue abierto y se retoma con "Continuar mi turno".
function SalirTurno({onSalir}){
  const [preguntar,setPreguntar]=useState(false);
  if(!preguntar)return <button onClick={()=>setPreguntar(true)} style={{display:"block",margin:"10px auto 0",background:"none",border:"none",color:C.muted,fontSize:13,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit"}}>↩︎ Salir sin cerrar el turno (cambiar de usuario)</button>;
  return(<div style={sCard({background:"#FFF6E0"})}>
    <div style={{fontSize:14,fontWeight:700,marginBottom:10}}>¿Salir de este turno en este teléfono? El turno NO se cierra: las ventas quedan guardadas y se puede continuar después entrando de nuevo con el PIN.</div>
    <div style={{display:"flex",gap:8}}>
      <button onClick={()=>setPreguntar(false)} style={{...sBtn(C.border,true),color:C.text,padding:"12px",fontSize:14}}>No</button>
      <button onClick={onSalir} style={{...sBtn(C.dark,true),padding:"12px",fontSize:14}}>Sí, salir</button>
    </div>
  </div>);
}

function TurnoActivo({tienda,seller,sales:salesTurno,ventasPrevias=[],cashMovements,fondo,checksDue,params,onNewSale,onChequeo,onSalidaCaja,onInsumos,onVerStock,onEmbajadoras,onCambios,onCierre,onSalir}){
  const sales=[...ventasPrevias,...salesTurno];   // las ventas se cuentan por día (todas las de hoy en esta tienda); la caja, por turno
  const res=resumenVentas(sales);
  const comision=Math.round(res.total*(params?params.comision_pct:3)/100);
  const totalVentas=sales.reduce((a,s)=>a+s.precio,0);
  const ventasEfectivo=salesTurno.filter(s=>s.pago==="efectivo").reduce((a,s)=>a+s.precio,0);
  const salidas=cashMovements.reduce((a,m)=>a+m.monto,0);
  const cajaEsperada=(fondo||0)+ventasEfectivo-salidas;
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <div style={{background:C.dark,padding:"20px 20px 28px"}}>
        <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",letterSpacing:"2px",textTransform:"uppercase"}}>HINDICA · {tienda.toUpperCase()}</div>
        <div style={{fontSize:22,fontWeight:800,color:C.white,marginTop:4}}>Hola, {seller} 👋</div>
        <div style={{fontSize:13,color:"rgba(255,255,255,0.5)",marginTop:2}}>{fmtDate(new Date())} · {fmtTime(new Date())}</div>
        <div style={{display:"flex",gap:12,marginTop:18}}>
          <div style={{flex:1,background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"14px 16px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.4)",textTransform:"uppercase"}}>Ventas hoy</div><div style={{fontSize:28,fontWeight:900,color:C.white,marginTop:4}}>{sales.length}</div></div>
          <div style={{flex:2,background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"14px 16px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.4)",textTransform:"uppercase"}}>Total vendido</div><div style={{fontSize:22,fontWeight:800,color:C.gold,marginTop:4}}>{fmt(totalVentas)}</div></div>
        </div>
        <div style={{display:"flex",gap:12,marginTop:12}}>
          <div style={{flex:1,background:"rgba(201,150,62,0.22)",borderRadius:14,padding:"12px 14px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.55)",textTransform:"uppercase"}}>Tu comisión hoy</div><div style={{fontSize:20,fontWeight:900,color:C.white,marginTop:2}}>{fmt(comision)}</div></div>
          <div style={{flex:1,background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"12px 14px"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.4)",textTransform:"uppercase"}}>Ticket promedio</div><div style={{fontSize:20,fontWeight:800,color:C.white,marginTop:2}}>{fmt(res.promedio)}</div></div>
          <div style={{background:"rgba(255,255,255,0.1)",borderRadius:14,padding:"12px 14px",textAlign:"center"}}><div style={{fontSize:10,color:"rgba(255,255,255,0.4)",textTransform:"uppercase"}}>Looks</div><div style={{fontSize:20,fontWeight:800,color:C.white,marginTop:2}}>✨{res.looks}</div></div>
        </div>
      </div>
      <div style={{padding:"20px 20px 0"}}>
        {checksDue&&(<div onClick={onChequeo} style={{background:C.orange,borderRadius:16,padding:"16px 18px",marginBottom:18,cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><div style={{color:C.white,fontWeight:800,fontSize:15}}>⏰ Hora de revisar la tienda</div><div style={{color:"rgba(255,255,255,0.75)",fontSize:13,marginTop:2}}>Toca para hacer el chequeo horario</div></div><div style={{color:C.white,fontSize:22}}>→</div></div>)}
        <button onClick={onNewSale} style={{...sBtn(C.orange,true),padding:"20px",fontSize:18,borderRadius:16,marginBottom:14,display:"flex",alignItems:"center",justifyContent:"center",gap:10}}><span>🛍️</span> Registrar venta</button>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:20}}>
          {[{label:"Chequeo tienda",icon:"🏪",color:C.dark,action:onChequeo},{label:"Mi stock",icon:"📦",color:"#5B6BA8",action:onVerStock},{label:"Salida de caja",icon:"💵",color:C.purple,action:onSalidaCaja},{label:"Reportar insumos",icon:"📋",color:"#5E8A6E",action:onInsumos},{label:"Embajadoras",icon:"⭐",color:C.gold,action:onEmbajadoras},{label:"Cambios",icon:"🔄",color:"#B0645A",action:onCambios},{label:"Cerrar turno",icon:"🔒",color:"#888",action:onCierre}].map(({label,icon,color,action})=>(
            <button key={label} onClick={action} style={{background:color,color:C.white,border:"none",borderRadius:14,padding:"16px 10px",fontSize:13,fontWeight:700,cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:6,fontFamily:"inherit"}}><span style={{fontSize:22}}>{icon}</span>{label}</button>
          ))}
        </div>
        {sales.length>0&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Ventas de hoy</div>
          {sales.map((sale,i)=>(<div key={i} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 0",borderBottom:i<sales.length-1?`1px solid ${C.border}`:"none"}}>{sale.foto&&<img src={sale.foto} alt="" style={{width:52,height:52,borderRadius:10,objectFit:"cover",flexShrink:0}}/>}<div style={{flex:1,minWidth:0}}><div style={{fontSize:14,fontWeight:700,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{sale.producto}</div><div style={{fontSize:12,color:C.muted}}>{sale.colorBase}{sale.ticket?` · ticket ${sale.ticket}`:""}</div></div><div style={{textAlign:"right",flexShrink:0}}><div style={{fontSize:15,fontWeight:800}}>{fmt(sale.precio)}</div><div style={{fontSize:11,color:C.muted}}>{MEDIOS_PAGO.find(p=>p.id===sale.pago)?.label}</div></div></div>))}
          <div style={{display:"flex",justifyContent:"space-between",paddingTop:14}}><div style={{fontSize:14,fontWeight:700}}>Efectivo esperado en caja</div><div style={{fontSize:18,fontWeight:800,color:C.green}}>{fmt(cajaEsperada)}</div></div>
        </div>}
        {onSalir&&<SalirTurno onSalir={onSalir}/>}
      </div>
    </div>
  );
}

function ClubCaja({tienda,club,setClub}){
  const [clave,setClave]=useState(clubClave.get());
  const [claveIn,setClaveIn]=useState("");
  const [esSocia,setEsSocia]=useState(null);
  const [busca,setBusca]=useState("");
  const [cargando,setCargando]=useState(false);
  const [msg,setMsg]=useState("");
  const [regaloOk,setRegaloOk]=useState(false);
  const [nomS,setNomS]=useState(""); const [numS,setNumS]=useState(""); const [primera,setPrimera]=useState(null);
  const socia=club.socia;
  // Sin clave (teléfonos de vendedoras): se anota el nombre de la socia y se elige el descuento. No se leen datos de socias.
  const confirmarSimple=()=>{ const n=nomS.trim(); if(!n||(CLUB_CON_DESCUENTO&&primera===null))return;
    const num=/^\d{1,6}$/.test(numS.trim())?Number(numS.trim()):null;
    setClub({decidido:true,socia:{manual:true,numero:num,nombre:n,primer_nombre:n.split(" ")[0],bienvenida_disponible:primera}}); };

  const guardarClave=async()=>{
    setMsg(""); setCargando(true);
    const r=await clubRpc("club_buscar",{p_clave:claveIn,p_numero:0});
    setCargando(false);
    if(r.error&&r.error.startsWith("Clave")) return setMsg(r.error);
    clubClave.set(claveIn); setClave(claveIn); setClaveIn("");
  };
  const buscar=async()=>{
    const v=busca.trim(); if(!v)return;
    setMsg(""); setCargando(true);
    const r=await clubRpc("club_buscar",/^\d{4,6}$/.test(v)?{p_clave:clave,p_numero:Number(v)}:{p_clave:clave,p_rut:v});
    setCargando(false);
    if(!r.ok){ if(r.error&&r.error.startsWith("Clave")){clubClave.set("");setClave("");return;} return setMsg(r.error); }
    setClub({decidido:true,socia:r.socia});
  };
  const regalo=async()=>{
    if(!window.confirm(`¿Entregaste el regalo de cumpleaños a ${socia.primer_nombre}?`))return;
    const r=await clubRpc("club_regalo",{p_clave:clave,p_numero:socia.numero,p_tienda:clubTienda(tienda)});
    if(!r.ok)return setMsg(r.error);
    setRegaloOk(true); setClub({decidido:true,socia:r.socia});
  };
  const reiniciar=()=>{ setEsSocia(null); setBusca(""); setMsg(""); setRegaloOk(false); setClub({decidido:false,socia:null}); };

  if(socia) return(
    <div style={sCard({border:`2px solid ${C.purple}`})}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
        <div>
          <div style={{fontSize:12,color:C.muted,fontWeight:700}}>SOCIA{socia.numero?` N° ${socia.numero}`:""}</div>
          <div style={{fontSize:22,fontWeight:900,color:C.purple}}>{socia.nombre}</div>
        </div>
        <button onClick={reiniciar} style={{background:"none",border:"none",color:C.muted,fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>Cambiar</button>
      </div>
      {!socia.manual&&<div style={{background:"#F5ECF5",borderRadius:10,padding:"10px 12px",margin:"10px 0",fontSize:14}}>💬 Llámala por su nombre: <b>{socia.primer_nombre}</b>{socia.color_favorito?<> · le encanta el <b>{socia.color_favorito.toLowerCase()}</b></>:null}</div>}
      {socia.manual&&<div style={{height:8}}/>}
      {socia.cumple_hoy&&<div style={{background:"#FDF5E0",color:C.gold,borderRadius:10,padding:"10px 12px",marginBottom:8,fontWeight:800}}>🎂 ¡Hoy es su cumpleaños! Salúdala.</div>}
      {!socia.cumple_hoy&&socia.cumple_este_mes&&<div style={{background:"#FDF5E0",color:C.gold,borderRadius:10,padding:"10px 12px",marginBottom:8,fontWeight:700}}>🎂 Está de cumpleaños este mes</div>}
      <div style={{fontSize:15,fontWeight:800,color:C.green,marginBottom:socia.regalo==="disponible"?10:0}}>{!CLUB_CON_DESCUENTO?`✓ Socia del Club · ${REBAJA_PCT}% de descuento`:socia.bienvenida_disponible?"✓ 20% de bienvenida (una sola vez)":"✓ 5% de descuento de socia"}</div>
      {socia.regalo==="disponible"&&<button onClick={regalo} style={{...sBtn(C.gold,true),fontSize:15,padding:"12px"}}>🎁 Tiene regalo de cumpleaños: entregar</button>}
      {regaloOk&&<div style={{fontSize:13,color:C.green,marginTop:8}}>Regalo anotado ✓</div>}
      {msg&&<div style={{fontSize:13,color:C.red,marginTop:8}}>{msg}</div>}
    </div>
  );

  if(club.decidido) return(
    <div style={sCard({padding:14})}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div style={{fontSize:14,color:C.muted}}>Venta sin Club</div>
        <button onClick={reiniciar} style={{background:"none",border:"none",color:C.purple,fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>Cambiar</button>
      </div>
    </div>
  );

  return(
    <div style={sCard({border:`2px solid ${C.purple}`})}>
      <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>🌿 ¿Es socia del Club Hindica?</div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <button onClick={()=>{setEsSocia(true);setMsg("");}} style={{...sBtn(esSocia===true?C.purple:C.white),color:esSocia===true?C.white:C.text,border:`2px solid ${esSocia===true?C.purple:C.border}`}}>Sí</button>
        <button onClick={()=>setEsSocia(false)} style={{...sBtn(esSocia===false?C.dark:C.white),color:esSocia===false?C.white:C.text,border:`2px solid ${esSocia===false?C.dark:C.border}`}}>No</button>
      </div>
      {esSocia===false&&<div style={{marginTop:14}}>
        <div style={{background:"#FEF0E8",borderRadius:12,padding:"12px 14px",fontSize:14,lineHeight:1.5,marginBottom:12}}>
          <b style={{color:C.orange}}>Ofrécele el Club ahora:</b><br/>"Antes de pagar, ¿te quieres unir al Club Hindica? Es gratis y toma un minuto: tienes regalo de cumpleaños y te avisamos primero de las colecciones nuevas."<br/><span style={{color:C.muted}}>Muéstrale el QR del mesón. Si se une, toca "Sí" y busca su número.</span>
        </div>
        <button onClick={()=>setClub({decidido:true,socia:null})} style={{...sBtn(C.dark,true),fontSize:15}}>No quiere unirse · seguir sin Club</button>
      </div>}
      {esSocia===true&&!clave&&<div style={{marginTop:14}}>
        <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6}}>Nombre de la socia</div>
        <input style={{...sInput,marginBottom:10}} placeholder="Ej: María González" value={nomS} onChange={e=>setNomS(e.target.value)}/>
        <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:6}}>N° de socia (si lo sabe)</div>
        <input style={{...sInput,marginBottom:12}} inputMode="numeric" placeholder="Opcional" value={numS} onChange={e=>setNumS(e.target.value)}/>
        {CLUB_CON_DESCUENTO&&<><div style={{fontSize:14,fontWeight:800,marginBottom:8}}>¿Es su primera compra como socia?</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
          <button onClick={()=>setPrimera(true)} style={{...sBtn(primera===true?C.purple:C.white),color:primera===true?C.white:C.text,border:`2px solid ${primera===true?C.purple:C.border}`,fontSize:14}}>Sí · 20%</button>
          <button onClick={()=>setPrimera(false)} style={{...sBtn(primera===false?C.purple:C.white),color:primera===false?C.white:C.text,border:`2px solid ${primera===false?C.purple:C.border}`,fontSize:14}}>No · 5%</button>
        </div></>}
        <button onClick={confirmarSimple} disabled={!nomS.trim()||(CLUB_CON_DESCUENTO&&primera===null)} style={{...sBtn(C.purple,true),fontSize:15,opacity:(!nomS.trim()||(CLUB_CON_DESCUENTO&&primera===null))?0.5:1}}>{CLUB_CON_DESCUENTO?"Listo · aplicar descuento":"Listo"}</button>
      </div>}
      {esSocia===true&&clave&&<div style={{marginTop:14}}>
        <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:8}}>Número de socia o RUT</div>
        <div style={{display:"flex",gap:8}}>
          <input style={sInput} placeholder="Ej: 1023 o 12.345.678-9" value={busca} onChange={e=>setBusca(e.target.value)} onKeyDown={e=>e.key==="Enter"&&buscar()}/>
          <button onClick={buscar} style={{...sBtn(C.purple),padding:"12px 16px"}}>{cargando?"…":"Buscar"}</button>
        </div>
        <div style={{fontSize:12,color:C.muted,marginTop:6}}>Si olvidó su número, búscala por RUT.</div>
        <button onClick={()=>setClub({decidido:true,socia:null})} style={{background:"none",border:"none",color:C.muted,fontSize:13,cursor:"pointer",marginTop:10,padding:0,fontFamily:"inherit",textDecoration:"underline"}}>No la encontramos · seguir sin descuento</button>
      </div>}
      {msg&&<div style={{fontSize:13,color:C.red,marginTop:10}}>{msg}</div>}
    </div>
  );
}

function NuevaVenta({ofertas,embajadoras=[],compra=null,seller,tienda,onSave,onBack}){
  const [categoria,setCategoria]=useState("");
  const [producto,setProducto]=useState("");
  const [colorBase,setColorBase]=useState("");
  const [estampado,setEstampado]=useState("");
  const [colorAcento,setColorAcento]=useState("");
  const [foto,setFoto]=useState(null);
  const [precio,setPrecio]=useState("");
  const [pago,setPago]=useState(compra?compra.pago:"");
  const [club,setClub]=useState(compra?{decidido:true,socia:compra.socia||null}:{decidido:false,socia:null});
  const [codigo,setCodigo]=useState(compra?compra.codigo||"":"");
  const conCodigo=embajadoras.filter(e=>e.codigo);
  const embCodigo=codigo?conCodigo.find(e=>e.codigo.toUpperCase()===codigo):null;
  const [guardando,setGuardando]=useState(false);
  const [errorGuardar,setErrorGuardar]=useState("");
  const socia=club.socia;
  const oferta=producto?buscarOferta(ofertas,categoria,producto,colorBase):null;
  const conOferta=!!(socia&&oferta);   // precio especial de socia; además se aplica su 5% (o 20% de bienvenida)
  const descSocia=!CLUB_CON_DESCUENTO?0:compra?(compra.descuento||0):(socia?(socia.bienvenida_disponible?20:5):0);
  const esOutletV=categoria==="Outlet"||!!SIN_DESCUENTO[producto];
  const descuento=esOutletV?0:descSocia;   // el outlet no tiene descuento de socia
  const [rebajaElegida,setRebajaElegida]=useState(compra&&compra.rebaja!==undefined?compra.rebaja:null);   // null = aún no tocó el botón
  const rebaja=esOutletV?0:(rebajaElegida!==null?rebajaElegida:(socia?REBAJA_PCT:0));   // a las socias se les pone solo; igual se puede quitar
  const precioBase=conOferta?oferta.precio:(precio?Number(precio):0);
  const precioFinal=precioBase?Math.round(precioBase*(100-descuento)/100*(100-rebaja)/100):0;
  const esJoy=JOYERIA_ITEMS.includes(producto);
  const [version,setVersion]=useState(null);   // null = sin elegir · "" = normal · "unica"
  const todosProds=categoria?(categoria==="Joyería"?JOYERIA_ITEMS:(ROPA_ITEMS[categoria]||[])):[];
  const canSave=club.decidido&&producto&&foto&&(precio||conOferta)&&pago&&(!codigo||embCodigo)&&precioBase>=1000;   // venta mínima $1.000 (evita escribir 10 en vez de 10.000)
  const guardar=async(otro=false)=>{
    setErrorGuardar("");
    // El descuento del Club se registra una sola vez por compra (y nunca por una prenda outlet)
    if(socia&&!socia.manual&&!esOutletV&&!(compra&&compra.clubRegistrado)){
      setGuardando(true);
      const r=await clubRpc("club_compra",{p_clave:clubClave.get(),p_numero:socia.numero,p_bienvenida:descuento===20,p_tienda:clubTienda(tienda)});
      setGuardando(false);
      if(!r.ok){ setErrorGuardar(r.error||"No se pudo registrar el descuento del Club."); return; }
    }
    onSave({hora:new Date(),vendedora:seller,tienda,categoria,producto,version:"",colorBase:"",estampado:"-",colorAcento:"-",foto,precio:precioFinal,precioLista:precio?Number(precio):null,descuentoClub:conOferta?`oferta${descuento?`+${descuento}%`:""}${rebaja?`+${rebaja}%`:""}`:(rebaja?`${rebaja}%`:descuento),_rebaja:rebajaElegida!==null?rebajaElegida:(socia?REBAJA_PCT:0),pago,numeroSocia:socia?socia.numero:null,nombreSocia:socia?socia.nombre:null,codigoEmbajadora:embCodigo?embCodigo.codigo.toUpperCase():null,_socia:socia,_descuentoPct:descSocia,_clubRegistrado:!!(socia&&(!esOutletV||(compra&&compra.clubRegistrado))),_otro:otro===true});
  };
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Registrar Venta" subtitle={`${seller} · ${tienda}`} color={C.orange} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        {compra?<div style={sCard({border:`2px solid ${C.green}`,padding:14})}>
          <div style={{fontSize:12,color:C.muted,fontWeight:700}}>MISMA COMPRA · TICKET {compra.ticket}</div>
          <div style={{fontSize:15,fontWeight:800,marginTop:4}}>Artículo {compra.items.length+1}{socia?` · ${socia.nombre} · ${descuento}% de socia`:" · sin Club"}</div>
          <div style={{fontSize:13,color:C.muted,marginTop:4}}>Ya van {compra.items.length} {compra.items.length===1?"artículo":"artículos"}: {compra.items.map(x=>x.producto).join(", ")} · {fmt(compra.items.reduce((a,x)=>a+(x.precio||0),0))}</div>
        </div>:<ClubCaja tienda={tienda} club={club} setClub={setClub}/>}
        {club.decidido&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Categoría</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{[...Object.keys(ROPA_ITEMS),"Joyería"].map(cat=><TagBtn key={cat} label={cat} active={categoria===cat} onClick={()=>{setCategoria(cat);setProducto("");}}/>)}</div>
        </div>}
        {categoria&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Producto</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{todosProds.map(p=><TagBtn key={p} label={p} active={producto===p} color={C.dark} bgActive="#EEF4F1" onClick={()=>{setProducto(p);setVersion(null);const pr=precioDe({categoria,producto:p});setPrecio(pr?String(pr):"");}}/>)}</div>
        </div>}
        {producto&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:4}}>Foto del artículo <span style={{color:C.red}}>*</span></div>
          <div style={{fontSize:13,color:C.muted,marginBottom:14}}>{esJoy?"Foto clara de la joyería vendida.":"Foto del estampado del artículo."}</div>
          <FotoInput label="Foto" value={foto} onChange={setFoto} required galeria/>
        </div>}
        {oferta&&club.decidido&&!socia&&!compra&&<div style={sCard({background:"#FFF6E5",border:`2px solid ${C.gold}`})}>
          <div style={{fontSize:15,fontWeight:800,color:C.gold,marginBottom:6}}>⭐ Oferta exclusiva para socias</div>
          <div style={{fontSize:14,lineHeight:1.5,marginBottom:12}}>Dile: <b>"Este {producto.toLowerCase()} tiene precio especial para socias del Club: {fmt(oferta.precio)}. ¿Te unes? Es gratis{CLUB_CON_DESCUENTO?<>, y hoy además tienes 20% de bienvenida: lo llevas a {fmt(Math.round(oferta.precio*0.8))}</>:null}."</b></div>
          <button onClick={()=>setClub({decidido:false,socia:null})} style={{...sBtn(C.gold,true),fontSize:14,padding:"12px"}}>Se unió · buscar su número</button>
        </div>}
        {foto&&<div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Precio y pago</div>
          {conOferta&&<div style={{marginBottom:16,background:"#FFF6E5",border:`2px solid ${C.gold}`,borderRadius:12,padding:"12px 14px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <div style={{fontSize:13,color:C.gold,fontWeight:800}}>⭐ Oferta socia {fmt(oferta.precio)}<br/><span style={{fontWeight:400,color:C.text}}>+ {descuento}% {descuento===20?"de bienvenida":"de socia"}: −{fmt(oferta.precio-precioFinal)}</span></div>
            <div style={{textAlign:"right"}}><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>A cobrar</div><div style={{fontSize:22,fontWeight:900,color:C.green}}>{fmt(precioFinal)}</div></div>
          </div>}
          {!conOferta&&<div style={{marginBottom:16}}>
            <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:8}}>{descuento?"Precio normal (de la etiqueta)":"Precio"}{categoria==="Outlet"?" · outlet $10.000":""}</div>
            <div style={{display:"flex",alignItems:"center",gap:8}}><span style={{fontSize:18,fontWeight:700,color:C.muted}}>$</span><input type="number" style={sInput} placeholder="0" value={precio} onChange={e=>setPrecio(e.target.value)}/></div>
            {precio&&!conOferta&&Number(precio)<1000&&<div style={{marginTop:8,background:"#FDECEA",color:C.red,borderRadius:10,padding:"10px 12px",fontSize:14,fontWeight:700}}>⚠️ El precio mínimo es $1.000. ¿Quisiste escribir {fmt(Number(precio)*1000)}? Escribe el precio completo, sin puntos.</div>}
            {CLUB_CON_DESCUENTO&&esOutletV&&socia&&<div style={{marginTop:8,fontSize:13,color:C.muted}}>🏷️ {categoria==="Outlet"?"Outlet":producto}: sin descuento de socia (ni 5% ni bienvenida).</div>}
            {descuento>0&&precio&&<div style={{marginTop:10,background:"#E8F5EE",borderRadius:10,padding:"10px 14px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div style={{fontSize:13,color:C.green,fontWeight:700}}>Club {descuento}% {descuento===20?"(bienvenida)":""}<br/><span style={{fontWeight:400}}>Descuento: {fmt(Number(precio)-precioFinal)}</span></div>
              <div style={{textAlign:"right"}}><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>A cobrar</div><div style={{fontSize:22,fontWeight:900,color:C.green}}>{fmt(precioFinal)}</div></div>
            </div>}
          </div>}
          {producto&&(esOutletV?<div style={{fontSize:13,color:C.muted,marginBottom:14}}>🏷️ {categoria==="Outlet"?"Outlet":producto}: sin descuento.</div>:
            <div style={{marginBottom:16}}>
              <button onClick={()=>setRebajaElegida(rebaja?0:REBAJA_PCT)} aria-pressed={!!rebaja} style={{width:"100%",padding:"14px",borderRadius:12,fontFamily:"inherit",fontSize:16,fontWeight:800,cursor:"pointer",border:`2px solid ${rebaja?C.green:C.border}`,background:rebaja?C.green:C.white,color:rebaja?C.white:C.text}}>{rebaja?`✓ ${REBAJA_PCT}% de descuento aplicado`:`🏷️ Aplicar ${REBAJA_PCT}% de descuento`}</button>
              {rebaja>0&&precioBase>0&&<div style={{marginTop:10,background:"#E8F5EE",borderRadius:10,padding:"10px 14px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div style={{fontSize:13,color:C.green,fontWeight:700}}>−{REBAJA_PCT}%{socia?" (socia)":""}<br/><span style={{fontWeight:400}}>{fmt(precioBase)} − {fmt(precioBase-precioFinal)}</span></div>
                <div style={{textAlign:"right"}}><div style={{fontSize:11,color:C.muted,textTransform:"uppercase",fontWeight:700}}>A cobrar</div><div style={{fontSize:22,fontWeight:900,color:C.green}}>{fmt(precioFinal)}</div></div>
              </div>}
            </div>)}
          <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:10}}>Medio de pago</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>{MEDIOS_PAGO.map(p=>(<button key={p.id} onClick={()=>setPago(p.id)} style={{padding:"14px",borderRadius:12,fontFamily:"inherit",border:`2px solid ${pago===p.id?C.dark:C.border}`,background:pago===p.id?C.dark:C.white,color:pago===p.id?C.white:C.text,fontSize:15,fontWeight:700,cursor:"pointer"}}>{p.icon} {p.label}</button>))}</div>
        </div>}
        {foto&&conCodigo.length>0&&<div style={sCard()}>
          <div style={{fontSize:15,fontWeight:800,marginBottom:4}}>💎 ¿Viene con código de embajadora?</div>
          <div style={{fontSize:12,color:C.muted,marginBottom:8}}>Solo si la clienta lo menciona. Si no, déjalo vacío.</div>
          <input style={sInput} placeholder="Código (opcional)" value={codigo} onChange={e=>setCodigo(e.target.value.toUpperCase().trim())} autoCapitalize="characters"/>
          {codigo&&<div style={{fontSize:13,marginTop:6,fontWeight:700,color:embCodigo?C.green:C.red}}>{embCodigo?`✓ Código de ${embCodigo.nombre}`:"Ese código no existe. Revísalo o déjalo vacío."}</div>}
        </div>}
        {errorGuardar&&<div style={{background:"#FDECEA",color:C.red,borderRadius:12,padding:"12px 14px",fontSize:14,marginBottom:12}}>{errorGuardar}</div>}
        {canSave&&<button disabled={guardando} onClick={()=>guardar(true)} style={{...sBtn(C.white,true),color:C.orange,border:`2px solid ${C.orange}`,padding:"14px",fontSize:16,borderRadius:16,marginBottom:10,opacity:guardando?0.6:1}}>＋ Agregar otro artículo a esta venta</button>}
        {canSave&&<button disabled={guardando} onClick={()=>guardar(false)} style={{...sBtn(C.green,true),padding:"18px",fontSize:17,borderRadius:16,opacity:guardando?0.6:1}}>{guardando?"Guardando…":`✓ ${compra?"Guardar y terminar":"Guardar venta"}${descuento||conOferta||rebaja?` · cobrar ${fmt(precioFinal)}`:""}`}</button>}
      </div>
    </div>
  );
}

function ChequeoHorario({seller,tienda,onSave,onBack}){
  const [checks,setChecks]=useState({});
  const [fotoTienda,setFotoTienda]=useState(null);
  const [fotoTablero,setFotoTablero]=useState(null);
  const [notas,setNotas]=useState("");
  const allChecked=LISTA_HORARIA.every(i=>checks[i.id]);
  const canSave=allChecked&&fotoTienda&&fotoTablero;
  const toggle=id=>setChecks(p=>({...p,[id]:!p[id]}));
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Chequeo Horario" subtitle={`${tienda} · ${fmtTime(new Date())}`} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Estado de la tienda</div>{LISTA_HORARIA.map(item=><CheckItem key={item.id} label={item.label} checked={!!checks[item.id]} onToggle={()=>toggle(item.id)}/>)}</div>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Fotos del momento</div>
          <FotoInput label="Foto de la tienda ahora" value={fotoTienda} onChange={setFotoTienda} required/>
          <FotoInput label="Foto del tablero de accesorios" value={fotoTablero} onChange={setFotoTablero} required/>
        </div>
        <div style={sCard()}><textarea style={{...sInput,height:76,resize:"none"}} placeholder="¿Algo que reportar? (opcional)" value={notas} onChange={e=>setNotas(e.target.value)}/></div>
        <button disabled={!canSave} onClick={()=>onSave({checks,fotoTienda,fotoTablero,notas,hora:new Date()})} style={{...sBtn(canSave?C.dark:C.border,true),padding:"18px",fontSize:17,borderRadius:16,opacity:canSave?1:0.5}}>✓ Confirmar chequeo</button>
      </div>
    </div>
  );
}

function SalidaCaja({seller,onSave,onBack}){
  const [monto,setMonto]=useState("");
  const [motivo,setMotivo]=useState("");
  const ok=monto&&motivo.trim();
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Salida de Caja" color={C.purple} onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Monto</div><div style={{display:"flex",alignItems:"center",gap:8}}><span style={{fontSize:18,fontWeight:700,color:C.muted}}>$</span><input type="number" style={sInput} placeholder="0" value={monto} onChange={e=>setMonto(e.target.value)}/></div></div>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:12}}>Motivo</div><textarea style={{...sInput,height:80,resize:"none"}} placeholder="¿Para qué se usa este dinero?" value={motivo} onChange={e=>setMotivo(e.target.value)}/></div>
        <button disabled={!ok} onClick={()=>onSave({monto:Number(monto),motivo,hora:new Date(),vendedora:seller})} style={{...sBtn(ok?C.purple:C.border,true),padding:"18px",fontSize:17,borderRadius:16,opacity:ok?1:0.5}}>✓ Registrar salida</button>
      </div>
    </div>
  );
}

function ReporteInsumos({seller,tienda,onSave,onBack}){
  const [items,setItems]=useState("");
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Reportar Insumos" subtitle="Se notificará a la dueña" color="#5E8A6E" onBack={onBack}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:4}}>¿Qué falta?</div><div style={{fontSize:13,color:C.muted,marginBottom:14}}>Bolsas, papel, perchas, stickers, etc.</div><textarea style={{...sInput,height:120,resize:"none"}} placeholder="Ej: Se acabaron las bolsas grandes…" value={items} onChange={e=>setItems(e.target.value)}/></div>
        <div style={{background:"#E8F5EE",borderRadius:12,padding:14,marginBottom:20,fontSize:14,color:"#1E6640"}}>📬 La dueña recibirá una notificación inmediata.</div>
        <button disabled={!items.trim()} onClick={()=>onSave({items,hora:new Date(),vendedora:seller,tienda})} style={{...sBtn(items.trim()?"#5E8A6E":C.border,true),padding:"18px",fontSize:17,borderRadius:16,opacity:items.trim()?1:0.5}}>✓ Enviar reporte</button>
      </div>
    </div>
  );
}

function Cierre({tienda,seller,sales,cashMovements,fondo,onComplete}){
  const [fotoCierre,setFotoCierre]=useState(null);
  const [efectivoReal,setEfectivoReal]=useState("");
  const [checks,setChecks]=useState({});
  const [notas,setNotas]=useState("");
  const ventasEfectivo=sales.filter(s=>s.pago==="efectivo").reduce((a,s)=>a+s.precio,0);
  const salidas=cashMovements.reduce((a,m)=>a+m.monto,0);
  const cajaEsperada=(fondo||0)+ventasEfectivo-salidas;
  const totalVentas=sales.reduce((a,s)=>a+s.precio,0);
  const diferencia=efectivoReal!==""?Number(efectivoReal)-cajaEsperada:null;
  const allChecked=LISTA_CIERRE.every(i=>checks[i.id]);
  const canClose=allChecked&&fotoCierre&&efectivoReal;
  const toggle=id=>setChecks(p=>({...p,[id]:!p[id]}));
  const byPago=MEDIOS_PAGO.map(p=>({...p,total:sales.filter(s=>s.pago===p.id).reduce((a,s)=>a+s.precio,0),count:sales.filter(s=>s.pago===p.id).length})).filter(p=>p.count>0);
  return(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}>
      <Header title="Cierre de Turno" subtitle={`${tienda} · ${fmtDate(new Date())}`}/>
      <div style={{padding:"20px 20px 0"}}>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Resumen del día</div>
          {byPago.map(p=>(<div key={p.id} style={{display:"flex",justifyContent:"space-between",padding:"10px 0",borderBottom:`1px solid ${C.border}`}}><div>{p.icon} {p.label} <span style={{color:C.muted,fontSize:13}}>({p.count})</span></div><div style={{fontWeight:700}}>{fmt(p.total)}</div></div>))}
          {sales.length===0&&<div style={{color:C.muted,fontSize:14}}>Sin ventas hoy.</div>}
          <div style={{display:"flex",justifyContent:"space-between",paddingTop:14}}><div style={{fontSize:16,fontWeight:800}}>Total vendido</div><div style={{fontSize:18,fontWeight:800,color:C.green}}>{fmt(totalVentas)}</div></div>
        </div>
        <div style={sCard()}>
          <div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Arqueo de caja</div>
          {[{label:"Fondo inicial",value:fmt(fondo||0)},{label:"Ventas en efectivo",value:fmt(ventasEfectivo)},...(salidas>0?[{label:"Salidas",value:`−${fmt(salidas)}`,red:true}]:[])].map(({label,value,red})=>(<div key={label} style={{display:"flex",justifyContent:"space-between",marginBottom:8}}><span style={{color:red?C.red:C.muted}}>{label}</span><span style={{fontWeight:600,color:red?C.red:C.text}}>{value}</span></div>))}
          <div style={{display:"flex",justifyContent:"space-between",padding:"12px 0 16px",borderTop:`2px solid ${C.border}`,marginTop:8}}><span style={{fontWeight:800}}>Efectivo esperado</span><span style={{fontWeight:800,fontSize:16}}>{fmt(cajaEsperada)}</span></div>
          <div style={{fontSize:12,fontWeight:700,color:C.text,marginBottom:8,textTransform:"uppercase"}}>Efectivo real en caja</div>
          <div style={{display:"flex",alignItems:"center",gap:8}}><span style={{fontSize:18,fontWeight:700,color:C.muted}}>$</span><input type="number" style={sInput} placeholder="Cuenta el efectivo..." value={efectivoReal} onChange={e=>setEfectivoReal(e.target.value)}/></div>
          {diferencia!==null&&diferencia!==0&&(<div style={{marginTop:14,padding:14,borderRadius:12,background:diferencia<0?"#FDECEA":"#E8F5EE",border:`1.5px solid ${diferencia<0?C.red:C.green}`}}><div style={{fontWeight:800,color:diferencia<0?C.red:C.green}}>{diferencia<0?`⚠️ Falta ${fmt(Math.abs(diferencia))} en caja`:`ℹ️ Sobran ${fmt(diferencia)} en caja`}</div><div style={{fontSize:13,color:C.muted,marginTop:4}}>Se notificará a la dueña.</div></div>)}
          {diferencia===0&&efectivoReal!==""&&(<div style={{marginTop:14,padding:14,borderRadius:12,background:"#E8F5EE",border:`1.5px solid ${C.green}`}}><div style={{fontWeight:800,color:C.green}}>✓ Caja cuadra perfectamente</div></div>)}
        </div>
        <div style={sCard()}><div style={{fontSize:16,fontWeight:800,marginBottom:14}}>Checklist de cierre</div>{LISTA_CIERRE.map(item=><CheckItem key={item.id} label={item.label} checked={!!checks[item.id]} onToggle={()=>toggle(item.id)}/>)}</div>
        <div style={sCard()}>
          <FotoInput label="Foto de la tienda cerrada y ordenada" value={fotoCierre} onChange={setFotoCierre} required/>
          <textarea style={{...sInput,height:70,resize:"none",marginTop:12}} placeholder="Notas del turno (opcional)…" value={notas} onChange={e=>setNotas(e.target.value)}/>
        </div>
        <button disabled={!canClose} onClick={()=>onComplete({fotoCierre,efectivoReal:Number(efectivoReal),cajaEsperada,diferencia,checks,notas})} style={{...sBtn(canClose?C.dark:C.border,true),padding:"18px",fontSize:17,borderRadius:16,opacity:canClose?1:0.5}}>🔒 Cerrar turno definitivamente</button>
      </div>
    </div>
  );
}

function TurnoCerrado({tienda,seller,sales}){
  const total=sales.reduce((a,s)=>a+s.precio,0);
  return(
    <div style={{background:C.dark,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32,textAlign:"center"}}>
      <div style={{fontSize:60,marginBottom:20}}>✅</div>
      <div style={{fontSize:10,color:"rgba(255,255,255,0.35)",letterSpacing:"4px",textTransform:"uppercase",marginBottom:8}}>TURNO CERRADO</div>
      <div style={{fontSize:26,fontWeight:800,color:C.white,marginBottom:6}}>{tienda}</div>
      <div style={{fontSize:16,color:"rgba(255,255,255,0.5)",marginBottom:36}}>¡Buen trabajo, {seller}!</div>
      <div style={{background:"rgba(255,255,255,0.1)",borderRadius:20,padding:"24px 40px"}}>
        <div style={{fontSize:12,color:"rgba(255,255,255,0.4)",textTransform:"uppercase",letterSpacing:"1px"}}>Total vendido hoy</div>
        <div style={{fontSize:38,fontWeight:900,color:C.gold,marginTop:8}}>{fmt(total)}</div>
        <div style={{fontSize:14,color:"rgba(255,255,255,0.4)",marginTop:6}}>{sales.length} venta{sales.length!==1?"s":""}</div>
      </div>
    </div>
  );
}

// Si algo falla, en vez de pantalla en blanco se muestra un botón para volver a cargar (el turno se recupera solo)
class ProtectorErrores extends React.Component{
  constructor(p){ super(p); this.state={error:null}; }
  static getDerivedStateFromError(error){ return {error}; }
  componentDidCatch(e){ try{ console.error(e); }catch(x){} }
  render(){ if(!this.state.error)return this.props.children; return(
    <div style={{minHeight:"100vh",background:"#2C3E36",display:"flex",flexDirection:"column",justifyContent:"center",padding:28,fontFamily:"system-ui,-apple-system,sans-serif",textAlign:"center"}}>
      <div style={{fontSize:44}}>🙈</div>
      <div style={{fontSize:20,fontWeight:800,color:"#fff",margin:"10px 0"}}>Algo falló en la app</div>
      <div style={{fontSize:14,color:"rgba(255,255,255,0.7)",marginBottom:20}}>Tus ventas y tu turno están guardados. Toca el botón para volver.</div>
      <button onClick={()=>window.location.reload()} style={{background:"#E07A3E",color:"#fff",border:"none",borderRadius:14,padding:"16px",fontSize:17,fontWeight:800,fontFamily:"inherit"}}>Volver a la app</button>
      <div style={{fontSize:11,color:"rgba(255,255,255,0.4)",marginTop:16}}>{String(this.state.error&&this.state.error.message||"").slice(0,120)}</div>
    </div>); }
}
export default function HindicaApp(){ return <ProtectorErrores><HindicaAppInterna/></ProtectorErrores>; }
function HindicaAppInterna(){
  const [mode,setMode]         = useState("selector");
  const [screen,setScreen]     = useState("login");
  const [tienda,setTienda]     = useState("");
  const [seller,setSeller]     = useState("");
  const [opening,setOpening]   = useState(null);
  const [sales,setSales]       = useState([]);
  const [allSales,setAllSales] = useState([]);
  const [cashMovements,setCashMovements] = useState([]);
  const [hourlyChecks,setHourlyChecks]  = useState([]);
  const [shiftStart,setShiftStart]      = useState(null);
  const [lastCheck,setLastCheck]        = useState(null);
  const [allFlags,setAllFlags]  = useState([]);
  const [allStock,_setAllStock] = useState([]);
  const stockRef = useRef([]);
  const setAllStock = fn => {
    const prev = stockRef.current;
    const next = typeof fn === "function" ? fn(prev) : fn;
    stockRef.current = next; _setAllStock(next);
    return stockDb.sincronizar(prev, next);
  };
  const recargarVentas = async () => {
    try{
      await ventasApi.reintentar();
      const [s,a]=await Promise.all([ventasApi.cargar(),db.get("alertas",{})]);
      if(Array.isArray(s))setAllSales(s);
      if(Array.isArray(a))setAllFlags(a.filter(x=>!x.vista));
    }catch(e){}
  };
  const guardarCodigoAcceso = async v => { await cfgApi.guardarClave("codigo_acceso", v); recordarCodigo(v); };
  const recargarStock = async () => { const r = await stockDb.cargar(); if (r) { stockRef.current = r; _setAllStock(r); } };
  const [ferias,setFerias]      = useState([]);
  const [quizStats,setQuizStats]= useState([]);
  const [now,setNow]            = useState(new Date());
  const [tiendas,setTiendas]    = useState(TIENDAS_DEFAULT);
  const [vendedoras,setVendedoras] = useState(VENDEDORAS_DEFAULT);
  const [equipo,setEquipo]      = useState([]);   // todas las vendedoras (también ex vendedoras)
  const [locales,setLocales]    = useState([]);   // todas las tiendas y ferias (también cerradas)
  const aplicarEquipo = rows => { setEquipo(rows); const act=rows.filter(r=>r.activa!==false); if(act.length)setVendedoras(act.map(x=>({nombre:x.nombre,pin:x.pin,id:x.id,tiendas:x.tiendas||[]}))); };
  const aplicarLocales = rows => { setLocales(rows); const act=rows.filter(localActivo); if(act.length)setTiendas(act.map(x=>x.nombre)); };
  const [duenaPin,setDuenaPin]  = useState(DUENA_PIN_DEFAULT);
  const [turnoId,setTurnoId]    = useState(null);
  const [avisoPendiente,setAvisoPendiente] = useState(false);
  const [ofertas,setOfertas] = useState([]);
  const [embajadoras,setEmbajadoras] = useState([]);
  const cargarEmbajadoras = async () => { const r=await embApi.cargar(); if(r)setEmbajadoras(r); };
  const [params,setParams] = useState(PARAMS_DEFAULT);
  const cargarParams = async () => { const r=await cfgApi.leer("config_app","&clave=in.(comision_pct,bono_publicacion,bono_oro,comision_platino)"); if(r)setParams(p=>{const n={...p};r.forEach(x=>{if(x.valor!==null&&x.valor!==""&&!isNaN(Number(x.valor)))n[x.clave]=Number(x.valor);});return n;}); };
  const guardarParams = async (k,v) => { await cfgApi.guardarClave(k,String(v)); setParams(p=>({...p,[k]:v})); };
  const [,setPreciosVer] = useState(0);
  const cargarPrecios = async () => { const r=await cfgApi.leer("config_app","&clave=in.(precios,nombres_grupos)"); if(r){ r.forEach(x=>{ try{ const v=JSON.parse(x.valor||"{}"); if(x.clave==="precios")PRECIOS=v||{}; if(x.clave==="nombres_grupos")VERS={n:v.n||VERS_DEF.n,p:v.p||VERS_DEF.p,u:v.u||VERS_DEF.u}; }catch(e){} }); setPreciosVer(n=>n+1); } };
  const [compra,setCompra] = useState(null);       // compra en curso (varios artículos, un ticket)
  const [ticketEmb,setTicketEmb] = useState("");
  const cargarOfertas = async () => { const r=await cfgApi.leer("ofertas_socias"); if(r)setOfertas(r); };
  // Puerta de entrada: el código se recuerda en cada teléfono; si la dueña lo cambia, se pide de nuevo
  const [acceso,setAcceso] = useState("revisando"); // "revisando" | "ok" | "pedir"
  const codigoRecordado = () => { try{ return localStorage.getItem("hindica_acceso"); }catch(e){ return null; } };
  const recordarCodigo = v => { try{ localStorage.setItem("hindica_acceso", v); }catch(e){} };

  useEffect(()=>{
    const load=async()=>{
      try{
        ventasApi.reintentar();
        const hace2=new Date(); hace2.setDate(hace2.getDate()-2); hace2.setHours(0,0,0,0);
        const [v,t,s,a]=await Promise.all([db.get("vendedoras",{}),db.get("tiendas",{}),ventasApi.cargar(`&created_at=gte.${encodeURIComponent(hace2.toISOString())}`),db.get("alertas",{})]);
        if(Array.isArray(v)){
          if(v.length>0)aplicarEquipo(v);
          else{ try{ const creadas=[]; for(const d of VENDEDORAS_DEFAULT)creadas.push(await cfgApi.insertar("vendedoras",{nombre:d.nombre,pin:d.pin,activa:true})); aplicarEquipo(creadas); }catch(e){} }
        }
        if(Array.isArray(t)){
          if(t.length>0)aplicarLocales(t);
          else{ try{ const creadas=[]; for(const n of TIENDAS_DEFAULT)creadas.push(await cfgApi.insertar("tiendas",{nombre:n,tipo:"tienda",activa:true})); aplicarLocales(creadas); }catch(e){} }
        }
        const pinRows=await cfgApi.leer("config_app","&clave=eq.duena_pin");
        if(pinRows&&pinRows[0]&&pinRows[0].valor)setDuenaPin(pinRows[0].valor);
        if(s&&s.length>0)setAllSales(s);
        if(a&&a.length>0)setAllFlags(a.filter(x=>!x.vista));
      }catch(e){}
    };
    load();
  },[]);

  useEffect(()=>{const t=setInterval(()=>setNow(new Date()),30000);return()=>clearInterval(t);},[]);
  useEffect(()=>{ recargarStock(); cargarOfertas(); cargarEmbajadoras(); cargarParams(); cargarPrecios(); },[]); // eslint-disable-line
  useEffect(()=>{ if(mode==="duena"||screen==="embajadoras"||screen==="newSale") cargarEmbajadoras(); },[mode,screen]); // eslint-disable-line
  useEffect(()=>{ if(screen==="newSale"||mode==="duena") cargarOfertas(); },[screen,mode]); // eslint-disable-line
  useEffect(()=>{
    // Si este teléfono ya entró antes, pasa altiro (sin esperar internet); el código se revisa por detrás.
    const guardado=codigoRecordado();
    if(guardado!==null) setAcceso("ok");
    const limite=new Promise(res=>setTimeout(()=>res("tarde"),6000));
    (async()=>{
      const r=await Promise.race([cfgApi.leer("config_app","&clave=eq.codigo_acceso"),limite]);
      if(r==="tarde"||r===null){ if(guardado===null)setAcceso("pedir"); return; }   // señal lenta: no deja a nadie en pantalla negra
      const real=r[0]&&r[0].valor;
      if(!real){ setAcceso("ok"); return; }                                          // aún no hay código configurado
      if(guardado&&guardado.toLowerCase()===real.toLowerCase())setAcceso("ok");
      else if(guardado===null)setAcceso("pedir");
      // si el código cambió, se pedirá la próxima vez que se abra la app (no se saca a nadie en medio del turno)
      else { try{ localStorage.removeItem("hindica_acceso"); }catch(e){} }
    })();
  },[]);
  // Actualización automática: si hay una versión nueva publicada, la app se recarga sola en un momento seguro
  const [nuevaVersion,setNuevaVersion] = useState(false);
  useEffect(()=>{
    const actual=(document.querySelector('script[type="module"][src]')||{}).src||"";
    if(!actual)return;
    const revisar=async()=>{ try{ const r=await fetch("/?v="+Date.now(),{cache:"no-store"}); if(!r.ok)return; const h=await r.text(); const m=h.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)||h.match(/<script[^>]+src="([^"]+)"[^>]+type="module"/); if(m&&!actual.endsWith(m[1]))setNuevaVersion(true); }catch(e){} };
    revisar(); const t=setInterval(revisar,3*60*1000);
    const vis=()=>{ if(document.visibilityState==="visible")revisar(); };
    document.addEventListener("visibilitychange",vis);
    return ()=>{ clearInterval(t); document.removeEventListener("visibilitychange",vis); };
  },[]);
  const cargarVentasTurno=async(sv,tv,inicio,tid)=>{
    await ventasApi.reintentar();
    const desde=new Date(inicio); desde.setMinutes(desde.getMinutes()-5);
    const r=await ventasApi.cargar(`&vendedora=eq.${encodeURIComponent(sv)}&tienda=eq.${encodeURIComponent(tv)}`);
    const delTurno=(r||[]).filter(x=>{const f=fechaVenta(x);return tid?x.turno_id===tid||(f&&f>=desde):(f&&f>=desde);});
    const pend=ventasApi.pendientes().filter(x=>x.vendedora===sv&&x.tienda===tv).map(ventaLocal);
    setSales([...delTurno,...pend].map(x=>({...x,hora:fechaVenta(x)||x.hora})));
    const iniDia=new Date(); iniDia.setHours(0,0,0,0);
    setVentasPrevias((r||[]).filter(x=>{const f=fechaVenta(x);return f&&f>=iniDia&&!delTurno.includes(x);}).map(x=>({...x,hora:fechaVenta(x)||x.hora})));
  };
  // Turno abierto hoy en el sistema (por si se cerró la app, se borró el teléfono o se usa otro teléfono)
  const [turnoEncontrado,setTurnoEncontrado]=useState(null);
  const [ventasPrevias,setVentasPrevias]=useState([]);   // ventas de hoy de turnos anteriores (misma vendedora y tienda)
  const buscarTurnoAbierto=async(t,sv)=>{
    try{ const hoy=new Date(); hoy.setHours(0,0,0,0);
      const r=await fetch(`${SUPABASE_URL}/rest/v1/turnos?select=*&vendedora=eq.${encodeURIComponent(sv)}&tienda=eq.${encodeURIComponent(t)}&hora_apertura=gte.${encodeURIComponent(hoy.toISOString())}&order=id.desc&limit=1`,{headers:stockHeaders});
      if(!r.ok)return null; const d=await r.json(); const row=Array.isArray(d)&&d[0]; if(!row||row.cerrado)return null;
      const {foto_apertura,foto_tablero_apertura,...liviano}=row; return liviano;
    }catch(e){ return null; }
  };
  const retomarTurno=row=>{
    const inicio=fechaDB(row.hora_apertura);
    setTurnoId(row.id); setOpening({fondo:Number(row.fondo_caja)||0,insumos:row.insumos_faltantes,notas:row.notas_apertura}); setShiftStart(inicio); setCashMovements([]);
    setScreen("shift"); cargarVentasTurno(seller,tienda,inicio,row.id);
  };
  // Si la página se recargó en medio de un turno, retomarlo donde estaba
  useEffect(()=>{
    const t=turnoGuardado.leer();
    if(!t||t.fecha!==hoyISO()){ turnoGuardado.borrar(); return; }
    setMode("vendedora"); setTienda(t.tienda); setSeller(t.seller); setShiftStart(new Date(t.shiftStart));
    setOpening(t.opening||{}); setTurnoId(t.turnoId||null); setCashMovements(t.cashMovements||[]);
    if(t.lastCheck)setLastCheck(new Date(t.lastCheck));
    setScreen("shift");
    cargarVentasTurno(t.seller,t.tienda,t.shiftStart,t.turnoId);
  },[]); // eslint-disable-line
  const turnoActivo=mode==="vendedora"&&["shift","newSale","compraLista","embajadoras","cambios","chequeo","salidaCaja","insumos","verStock","cierre"].includes(screen);
  useEffect(()=>{
    if(screen==="cerrado"){ turnoGuardado.borrar(); return; }
    if(turnoActivo&&seller&&tienda) turnoGuardado.guardar({fecha:hoyISO(),tienda,seller,shiftStart:shiftStart||new Date(),
      opening:opening?{fondo:opening.fondo,insumos:opening.insumos,notas:opening.notas}:{},turnoId,cashMovements,lastCheck});
  },[turnoActivo,screen,seller,tienda,shiftStart,opening,turnoId,cashMovements,lastCheck]); // eslint-disable-line
  useEffect(()=>{ if(mode==="duena") recargarVentas(); },[mode]); // eslint-disable-line
  useEffect(()=>{ if(mode==="duena"||screen==="verStock"||screen==="newSale"||screen==="shift") recargarStock(); },[mode,screen]); // eslint-disable-line

  const cfg = {
    equipo, locales, recargarPrecios:()=>setPreciosVer(n=>n+1),
    async agregarVendedora(nombre,pin,tiendasV=[]){
      if(equipo.some(v=>v.nombre.toLowerCase()===nombre.toLowerCase()))return {ok:false,msg:"Ya existe una vendedora con ese nombre."};
      try{ const fila=await cfgApi.insertar("vendedoras",{nombre,pin,activa:true,tiendas:tiendasV}); aplicarEquipo([...equipo,fila]); return {ok:true,msg:`✓ ${nombre} agregada.`}; }
      catch(e){ return {ok:false,msg:"No se pudo guardar. Revisa la conexión."}; }
    },
    async editarVendedora(fila,nombre,pin,tiendasV){
      const viejo=fila.nombre; const datos={nombre}; if(pin)datos.pin=pin; if(tiendasV)datos.tiendas=tiendasV;
      if(nombre.toLowerCase()!==viejo.toLowerCase()&&equipo.some(v=>v.nombre.toLowerCase()===nombre.toLowerCase()))return {ok:false,msg:"Ya existe una vendedora con ese nombre."};
      try{
        await cfgApi.actualizar("vendedoras",`id=eq.${fila.id}`,datos);
        aplicarEquipo(equipo.map(v=>v.id===fila.id?{...v,...datos}:v));
        let nota="";
        if(nombre!==viejo){
          setAllSales(p=>p.map(s=>s.vendedora===viejo?{...s,vendedora:nombre}:s));
          try{ await cfgApi.actualizar("ventas",`vendedora=eq.${encodeURIComponent(viejo)}`,{vendedora:nombre}); await cfgApi.actualizar("turnos",`vendedora=eq.${encodeURIComponent(viejo)}`,{vendedora:nombre}); try{ await cfgApi.actualizar("embajadoras",`vendedora=eq.${encodeURIComponent(viejo)}`,{vendedora:nombre}); setEmbajadoras(p=>p.map(e=>e.vendedora===viejo?{...e,vendedora:nombre}:e)); }catch(e){} nota=` Sus ventas anteriores ahora aparecen como ${nombre}.`; }
          catch(e){ nota=" (Las ventas anteriores quedaron con el nombre antiguo.)"; }
        }
        return {ok:true,msg:`✓ Guardado.${nota}`};
      }catch(e){ return {ok:false,msg:"No se pudo guardar. Revisa la conexión."}; }
    },
    async activarVendedora(fila,activa){
      if(!activa&&equipo.filter(v=>v.activa!==false).length<=1)return {ok:false,msg:"Debe quedar al menos una vendedora activa."};
      try{ await cfgApi.actualizar("vendedoras",`id=eq.${fila.id}`,{activa}); aplicarEquipo(equipo.map(v=>v.id===fila.id?{...v,activa}:v)); return {ok:true,msg:activa?`✓ ${fila.nombre} está activa otra vez.`:`${fila.nombre} ya no aparece al iniciar turno. Su historial se conserva.`}; }
      catch(e){ return {ok:false,msg:"No se pudo guardar. Revisa la conexión."}; }
    },
    async agregarLocal(datos){
      if(locales.some(l=>l.nombre.toLowerCase()===datos.nombre.toLowerCase()))return {ok:false,msg:"Ya existe una tienda o feria con ese nombre."};
      try{ const fila=await cfgApi.insertar("tiendas",{...datos,activa:true}); aplicarLocales([...locales,fila]); return {ok:true,msg:`✓ ${datos.nombre} agregada.`}; }
      catch(e){ return {ok:false,msg:"No se pudo guardar. Revisa la conexión."}; }
    },
    async activarLocal(fila,activa){
      try{ await cfgApi.actualizar("tiendas",`id=eq.${fila.id}`,{activa}); aplicarLocales(locales.map(l=>l.id===fila.id?{...l,activa}:l)); return {ok:true,msg:activa?`✓ ${fila.nombre} reabierta.`:`${fila.nombre} cerrada. Su historial se conserva.`}; }
      catch(e){ return {ok:false,msg:"No se pudo guardar. Revisa la conexión."}; }
    },
    async guardarPinDuena(pin){ try{ await cfgApi.guardarClave("duena_pin",pin); }catch(e){} },
  };

  const marcarAlertas=async lista=>{
    setAllFlags(p=>p.filter(f=>!lista.includes(f)));
    const ids=lista.map(f=>f.id).filter(Boolean);
    if(ids.length){ try{ await cfgApi.actualizar("alertas",`id=in.(${ids.join(",")})`,{vista:true}); }catch(e){} }
  };
  const [cambioIni,setCambioIni]=useState(null);   // null = buscar ticket; [] o items = formulario de cambio
  const [cambioMsg,setCambioMsg]=useState("");
  const addFlag=async f=>{
    const flag={...f,hora:new Date()};
    setAllFlags(p=>[...p,flag]);
    try{ const r=await db.insert("alertas",{titulo:f.titulo,detalle:f.detalle,tienda:f.tienda,nivel:f.nivel}); const row=Array.isArray(r)?r[0]:r; if(row&&row.id)setAllFlags(p=>p.map(x=>x===flag?{...x,id:row.id,created_at:row.created_at}:x)); }catch(e){}
  };

  const checksDue=(()=>{
    if(mode!=="vendedora"||screen!=="shift"||!shiftStart)return false;
    const ref=lastCheck||shiftStart;
    const mins=(now-ref)/60000;
    const lastSale=sales.length>0?sales[sales.length-1]:null;
    const busy=lastSale&&(now-fechaDB(lastSale.hora))/60000<60;
    return busy?mins>80:mins>120;
  })();

  const momentoSeguro=mode!=="vendedora"||["shift","cerrado"].includes(screen);
  // Cambio de día: si la app quedó abierta desde ayer, el turno de ayer se cierra en el teléfono y se empieza uno nuevo (las ventas ya guardadas no se tocan)
  const [avisoDia]=useState(()=>{ try{ const v=sessionStorage.getItem("hindica_aviso_dia"); sessionStorage.removeItem("hindica_aviso_dia"); return !!v; }catch(e){ return false; } });
  useEffect(()=>{
    if(mode!=="vendedora"||!shiftStart||!momentoSeguro)return;
    const revisarDia=()=>{ const d=new Date(shiftStart); if(isNaN(d))return; if(d.toLocaleDateString("en-CA",{timeZone:"America/Santiago"})!==hoyISO()){ turnoGuardado.borrar(); try{ sessionStorage.setItem("hindica_aviso_dia","1"); }catch(e){} window.location.reload(); } };
    revisarDia(); const t=setInterval(revisarDia,60*1000);
    const vis=()=>{ if(document.visibilityState==="visible")revisarDia(); };
    document.addEventListener("visibilitychange",vis);
    return ()=>{ clearInterval(t); document.removeEventListener("visibilitychange",vis); };
  },[mode,shiftStart,momentoSeguro]);
  useEffect(()=>{ if(nuevaVersion&&momentoSeguro){ const t=setTimeout(()=>window.location.reload(),1500); return ()=>clearTimeout(t); } },[nuevaVersion,momentoSeguro]);
  const W=c=><div style={{maxWidth:430,margin:"0 auto",minHeight:"100vh"}}>{nuevaVersion&&<div onClick={()=>window.location.reload()} style={{background:"#2E7D4F",color:"#fff",padding:"10px 16px",fontSize:13,fontWeight:700,textAlign:"center",cursor:"pointer",fontFamily:"system-ui,-apple-system,sans-serif"}}>🔄 Hay una versión nueva de la app · toca para actualizar</div>}{avisoDia&&screen==="login"&&<div style={{background:"#FFF6E0",color:"#8A5A12",padding:"10px 16px",fontSize:13,fontWeight:700,textAlign:"center",fontFamily:"system-ui,-apple-system,sans-serif"}}>🌅 Es un día nuevo: el turno de ayer se cerró en este teléfono. Empieza el turno de hoy.</div>}{c}</div>;

  if(acceso==="revisando")return W(<div style={{minHeight:"100vh",background:C.dark}}/>);
  if(acceso==="pedir")return W(<Puerta onEntrar={v=>{recordarCodigo(v);setAcceso("ok");}}/>);
  if(mode==="selector")return W(<Selector onVendedora={()=>{setMode("vendedora");setScreen("login");}} onDuena={()=>setMode("duena_login")} onEntrenamiento={()=>setMode("entrenamiento")}/>);
  if(mode==="entrenamiento")return W(<ModoEntrenamiento onBack={()=>setMode("selector")}/>);
  if(mode==="duena_login")return W(<LoginDuena duenaPin={duenaPin} onPinGuardado={setDuenaPin} onSuccess={()=>setMode("duena")} onBack={()=>setMode("selector")}/>);
  if(mode==="duena")return W(<PanelDuena setAllSales={setAllSales} cfg={{...cfg,guardarCodigoAcceso,ofertas,
      async agregarOferta(o){ try{ const f=await cfgApi.insertar("ofertas_socias",{...o,activa:true}); setOfertas(p=>[...p,f]); return {ok:true,msg:`✓ Oferta creada: ${o.producto} a ${fmt(o.precio)} para socias.`}; }catch(e){ return {ok:false,msg:"No se pudo guardar. ¿Corriste el código de Supabase?"}; } },
      async activarOferta(o,activa){ try{ await cfgApi.actualizar("ofertas_socias",`id=eq.${o.id}`,{activa}); setOfertas(p=>p.map(x=>x.id===o.id?{...x,activa}:x)); return {ok:true,msg:activa?"✓ Oferta activada.":"Oferta desactivada."}; }catch(e){ return {ok:false,msg:"No se pudo guardar."}; } }}} marcarAlertas={marcarAlertas} embajadoras={embajadoras} setEmbajadoras={setEmbajadoras} params={params} guardarParams={guardarParams} recargar={async()=>{await recargarVentas();await recargarStock();await cargarEmbajadoras();}} allSales={allSales} allFlags={allFlags} allStock={allStock} setAllStock={setAllStock} vendedoras={vendedoras} setVendedoras={setVendedoras} duenaPin={duenaPin} setDuenaPin={setDuenaPin} tiendas={tiendas} setTiendas={setTiendas} ferias={ferias} setFerias={setFerias} quizStats={quizStats} onBack={()=>setMode("selector")}/>);

  if(screen==="login")return W(
    <div style={{minHeight:"100vh",background:C.dark,fontFamily:"system-ui,-apple-system,sans-serif"}}>
      <div style={{padding:"16px 20px 0"}}><button onClick={()=>setMode("selector")} style={{background:"rgba(255,255,255,0.15)",border:"none",color:C.white,borderRadius:8,padding:"6px 14px",fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>← Volver</button></div>
      <div style={{padding:"30px 28px 32px",textAlign:"center"}}>
        <div style={{fontSize:11,color:"rgba(255,255,255,0.3)",letterSpacing:"5px",textTransform:"uppercase",marginBottom:10}}>BIENVENIDA A</div>
        <div style={{fontSize:44,fontWeight:900,color:C.white,letterSpacing:"8px"}}>HINDICA</div>
        <div style={{width:40,height:3,background:C.orange,margin:"14px auto"}}/>
      </div>
      <LoginVendedora vendedoras={vendedoras} tiendas={tiendas} onStart={async(t,s)=>{setTienda(t);setSeller(s);setShiftStart(new Date());const row=await buscarTurnoAbierto(t,s);if(row){setTurnoEncontrado(row);setScreen("retomar");}else setScreen("opening");}}/>
    </div>
  );

  if(screen==="retomar"&&turnoEncontrado)return W(
    <div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",display:"flex",flexDirection:"column",justifyContent:"center",padding:24}}>
      <div style={{textAlign:"center",marginBottom:24}}><div style={{fontSize:48}}>⚡</div><div style={{fontSize:24,fontWeight:900,marginTop:8}}>¡Hola, {seller}!</div>
        <div style={{fontSize:15,color:C.muted,marginTop:8,lineHeight:1.5}}>Ya abriste tu turno hoy en {tienda} a las {fmtTime(fechaDB(turnoEncontrado.hora_apertura))}</div></div>
      <button onClick={()=>retomarTurno(turnoEncontrado)} style={{...sBtn(C.orange,true),padding:"20px",fontSize:18,borderRadius:16,marginBottom:12}}>▶️ Continuar mi turno</button>
      <div style={{fontSize:13,color:C.muted,textAlign:"center",marginBottom:20}}>Vuelves directo a tus ventas, sin repetir la apertura.</div>
      <button onClick={()=>{setTurnoEncontrado(null);setScreen("opening");}} style={{background:"none",border:`1.5px solid ${C.border}`,borderRadius:12,padding:"12px",fontSize:14,color:C.muted,cursor:"pointer",fontFamily:"inherit"}}>Es un turno nuevo: abrir de nuevo</button>
    </div>);
  if(screen==="principios")return W(<PrincipiosDiarios seller={seller} onComplete={()=>setScreen("quiz")}/>);
  if(screen==="quiz")return W(<QuizDiario seller={seller} historial={quizStats.filter(s=>s.vendedora===seller)} onComplete={resultados=>{setQuizStats(p=>[...p,...resultados.map(r=>({...r,vendedora:seller,fecha:new Date()}))]);setScreen("opening");}}/>);
  if(screen==="opening")return W(<Apertura tienda={tienda} seller={seller} onBack={()=>setScreen("login")} onComplete={async data=>{setOpening(data);setScreen("shift");cargarVentasTurno(seller,tienda,new Date(),null);if(data.insumos)addFlag({titulo:"Insumos faltantes en apertura",detalle:data.insumos,tienda,nivel:"amarillo"});try{const r=await db.insert("turnos",{vendedora:seller,tienda,fondo_caja:data.fondo,foto_apertura:data.fotoTienda,foto_tablero_apertura:data.fotoTablero,insumos_faltantes:data.insumos,notas_apertura:data.notas,hora_apertura:data.hora});if(r&&r[0])setTurnoId(r[0].id);}catch(e){}}}/>);
  if(screen==="shift")return W(<>{cambioMsg&&<div onClick={()=>setCambioMsg("")} style={{background:"#E8F4EC",color:C.green,padding:"12px 16px",fontSize:14,fontWeight:700,textAlign:"center",cursor:"pointer",fontFamily:"system-ui,-apple-system,sans-serif"}}>{cambioMsg} ✕</div>}{avisoPendiente&&<div onClick={async()=>{await ventasApi.reintentar();if(!ventasApi.pendientes().length)setAvisoPendiente(false);}} style={{background:"#FFF1DC",color:"#8A5A12",padding:"10px 16px",fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:"system-ui,-apple-system,sans-serif"}}>⚠️ Una venta está guardada en este teléfono y se subirá cuando haya señal. No la registres de nuevo. (Toca para reintentar)</div>}<TurnoActivo tienda={tienda} seller={seller} sales={sales} ventasPrevias={ventasPrevias} cashMovements={cashMovements} fondo={opening?.fondo} checksDue={checksDue} params={params} onEmbajadoras={()=>{setTicketEmb("");setScreen("embajadoras");}} onCambios={()=>setScreen("cambios")} onNewSale={()=>{setCompra(null);setScreen("newSale");}} onChequeo={()=>setScreen("chequeo")} onSalidaCaja={()=>setScreen("salidaCaja")} onInsumos={()=>setScreen("insumos")} onVerStock={()=>setScreen("verStock")} onCierre={()=>setScreen("cierre")} onSalir={()=>{ turnoGuardado.borrar(); window.location.reload(); }}/></>);
  if(screen==="newSale")return W(<NuevaVenta key={compra?`${compra.ticket}-${compra.items.length}`:"nueva"} ofertas={ofertas} embajadoras={embajadoras} compra={compra} seller={seller} tienda={tienda} onSave={async s=>{
    const ticket=compra?compra.ticket:nuevoTicket(tienda);
    const {_socia,_descuentoPct,_clubRegistrado,_otro,_rebaja,...venta}=s; const v={...venta,ticket};
    setSales(p=>[...p,v]);setAllSales(p=>[...p,v]);
    setAllStock(prev=>{const u=[...prev];const mv=i=>(i.version||"")===(v.version||"");let idx=u.findIndex(i=>i.ubicacion===tienda&&i.producto===v.producto&&mv(i)&&i.colorBase===v.colorBase&&i.cantidad>0);if(idx<0)idx=u.findIndex(i=>i.ubicacion===tienda&&i.producto===v.producto&&mv(i)&&i.colorBase===SURTIDO&&i.cantidad>0);if(idx<0||!v.version){ let best=-1; u.forEach((i,k)=>{ if(i.ubicacion===tienda&&i.producto===v.producto&&i.cantidad>0&&(best<0||i.cantidad>u[best].cantidad))best=k; }); if(best>=0)idx=best; }if(idx>=0)u[idx]={...u[idx],cantidad:u[idx].cantidad-1};return u;});
    setCompra({ticket,rebaja:_rebaja||0,socia:_socia||null,descuento:_descuentoPct||0,clubRegistrado:!!(_clubRegistrado||(compra&&compra.clubRegistrado)),pago:v.pago,codigo:v.codigoEmbajadora||"",items:[...(compra?compra.items:[]),v]});
    setScreen(_otro?"newSale":"compraLista"); if(_otro)window.scrollTo(0,0);
    const ok=await ventasApi.guardar({cliente_id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,turno_id:turnoId,vendedora:v.vendedora,tienda:v.tienda,categoria:v.categoria,producto:v.producto,color_base:v.colorBase,estampado:v.estampado,color_acento:v.colorAcento,foto:v.foto,precio:v.precio,medio_pago:v.pago,hora:v.hora,ticket,codigo_embajadora:v.codigoEmbajadora||null,descuento:v.descuentoClub?String(v.descuentoClub):null,numero_socia:v.numeroSocia||null,nombre_socia:v.nombreSocia||null,version:v.version||null});
    if(!ok)setAvisoPendiente(true);}} onBack={()=>setScreen(compra?"compraLista":"shift")}/>);
  if(screen==="compraLista"&&compra)return W(<CompraLista compra={compra} onOtro={()=>setScreen("newSale")} onEmbajadora={()=>{setTicketEmb(compra.ticket);setCompra(null);setScreen("embajadoras");}} onListo={()=>{setCompra(null);setScreen("shift");}}/>);
  if(screen==="compraLista"){ setTimeout(()=>setScreen("shift"),0); return W(<div style={{minHeight:"100vh",background:C.bg}}/>); }
  if(screen==="embajadoras")return W(<EmbajadorasTienda tienda={tienda} seller={seller} vendedoras={vendedoras} embajadoras={embajadoras} setEmbajadoras={setEmbajadoras} ticketInicial={ticketEmb} params={params} onBack={()=>{setTicketEmb("");setScreen("shift");}}/>);
  if(screen==="cambios"){
    const guardarCambio=async({devuelve,lleva,saldo,pago,nota})=>{
      // stock: lo devuelto vuelve a la tienda (si se puede vender), lo que se lleva sale
      setAllStock(prev=>{ let u=prev; const tot=(l,pr)=>l.filter(x=>x.ubicacion===tienda&&x.producto===pr&&x.cantidad>0).reduce((a,x)=>a+x.cantidad,0);
        const base=x=>{ const joy=x.categoria==="Joyería"; return {tipo:joy?"joyeria":"ropa",categoria:joy?"":x.categoria}; };
        devuelve.filter(x=>x.vuelve).forEach(x=>{ u=ajustarTotal(u,tienda,x.producto,tot(u,x.producto)+1,base(x)); });
        lleva.forEach(x=>{ const t=tot(u,x.producto); if(t>0)u=ajustarTotal(u,tienda,x.producto,t-1,base(x)); });
        return u; });
      const txt=l=>l.map(x=>`${x.producto} (${fmt(x.precio)})`).join(", ");
      const medio=MEDIOS_PAGO.find(m=>m.id===pago);
      addFlag({titulo:`🔄 Cambio en ${tienda}`,detalle:`${seller}. Devolvió: ${txt(devuelve)}. Se llevó: ${txt(lleva)}. ${saldo>0?`Pagó saldo ${fmt(saldo)} (${medio?medio.label:pago}).`:saldo<0?`Diferencia a favor de la clienta ${fmt(-saldo)}: no se devolvió dinero.`:"Sin diferencia."}${nota?` Nota: ${nota}`:""}`,tienda,nivel:"amarillo"});
      if(saldo>0){
        const ticket=nuevoTicket(tienda);
        const v={vendedora:seller,tienda,categoria:"Cambio",producto:`Cambio: ${lleva.map(x=>x.producto).join(" + ")}`,colorBase:"",estampado:"",colorAcento:"",foto:null,precio:saldo,pago,hora:new Date(),ticket};
        setSales(p=>[...p,v]); setAllSales(p=>[...p,v]);
        const ok=await ventasApi.guardar({cliente_id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,turno_id:turnoId,vendedora:seller,tienda,categoria:"Cambio",producto:v.producto,color_base:"",estampado:"",color_acento:"",foto:null,precio:saldo,medio_pago:pago,hora:v.hora,ticket});
        if(!ok)setAvisoPendiente(true);
      }
      setCambioIni(null); setCambioMsg(`✓ Cambio guardado.${saldo>0?` Saldo ${fmt(saldo)} sumado a tus ventas.`:""} El stock de ${tienda} se actualizó.`); setScreen("shift");
      return {ok:true};
    };
    return W(<div style={{background:C.bg,minHeight:"100vh",fontFamily:"system-ui,-apple-system,sans-serif",paddingBottom:40}}><Header title="🔄 Cambios" subtitle={`${seller} · ${tienda}`} color="#B0645A" onBack={()=>{setCambioIni(null);setScreen("shift");}}/><div style={{padding:"20px 20px 0"}}>
      {cambioIni===null?<><BuscarTicket onUsar={items=>setCambioIni(items)}/>
        <button onClick={()=>setCambioIni([])} style={{...sBtn("#B0645A",true),fontSize:16,padding:"16px"}}>🔄 Hacer un cambio sin ticket</button></>
      :<HacerCambio key={cambioIni.length} tienda={tienda} seller={seller} inicial={cambioIni} onGuardar={guardarCambio} onCancel={()=>setCambioIni(null)}/>}
    </div></div>);
  }
  if(screen==="chequeo")return W(<ChequeoHorario seller={seller} tienda={tienda} onSave={c=>{setHourlyChecks(p=>[...p,c]);setLastCheck(new Date());if(c.notas)addFlag({titulo:"Reporte en chequeo horario",detalle:c.notas,tienda,nivel:"amarillo"});setScreen("shift");}} onBack={()=>setScreen("shift")}/>);
  if(screen==="salidaCaja")return W(<SalidaCaja seller={seller} onSave={m=>{setCashMovements(p=>[...p,m]);addFlag({titulo:"Salida de caja",detalle:`${seller} retiró ${fmt(m.monto)}: ${m.motivo}`,tienda,nivel:"amarillo"});setScreen("shift");}} onBack={()=>setScreen("shift")}/>);
  if(screen==="insumos")return W(<ReporteInsumos seller={seller} tienda={tienda} onSave={r=>{addFlag({titulo:"Insumos faltantes",detalle:r.items,tienda,nivel:"rojo"});setScreen("shift");}} onBack={()=>setScreen("shift")}/>);
  if(screen==="verStock")return W(<StockTienda tienda={tienda} seller={seller} allStock={allStock} setAllStock={setAllStock} addFlag={addFlag} onBack={()=>setScreen("shift")}/>);
  if(screen==="cierre")return W(<Cierre tienda={tienda} seller={seller} sales={sales} cashMovements={cashMovements} fondo={opening?.fondo} onComplete={data=>{if(data.diferencia!==0)addFlag({titulo:"Diferencia en caja al cierre",detalle:`${data.diferencia<0?"Falta":"Sobra"} ${fmt(Math.abs(data.diferencia))} en ${tienda}`,tienda,nivel:"rojo"});setScreen("cerrado");if(turnoId){cfgApi.actualizar("turnos",`id=eq.${turnoId}`,{cerrado:true,hora_cierre:new Date().toISOString()}).catch(()=>{});}}}/>);
  if(screen==="cerrado")return W(<TurnoCerrado tienda={tienda} seller={seller} sales={sales}/>);
}
