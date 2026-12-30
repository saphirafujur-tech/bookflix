const BOOKFLIX_SOURCE = '316a9075-3e17-8087-98a3-000bab6e4355';
const BOOKFLIX_FIELDS = ['Título','Autor','Progreso','Páginas','Bingo','Fecha de inicio','Fecha final','Reseña','Reto A-Z','✒️ Técnica / Estilo','👥 Personajes','💥 Impacto / Mensaje','📖 Trama / Argumento'];
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index').setTitle('Bookflix · Biblioteca Cozy')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}
function requestNotion_(path, method, body) {
  const token=PropertiesService.getScriptProperties().getProperty('NOTION_TOKEN');
  if(!token) throw new Error('Configura NOTION_TOKEN en las propiedades del script.');
  const opt={method:method,headers:{Authorization:'Bearer '+token,'Notion-Version':'2025-09-03'},muteHttpExceptions:true};
  if(body!==undefined){opt.contentType='application/json';opt.payload=JSON.stringify(body);}
  const res=UrlFetchApp.fetch('https://api.notion.com/v1/'+path,opt);
  let data;try{data=JSON.parse(res.getContentText());}catch(e){throw new Error('Respuesta de Notion no válida.');}
  const status=res.getResponseCode();
  if(status<200||status>=300) throw new Error('Notion '+status+' · '+String(data.message||'Comprueba el acceso de la integración.').slice(0,350));
  return data;
}
function sourceId_() {
  const id=PropertiesService.getScriptProperties().getProperty('BOOK_SOURCE_ID')||BOOKFLIX_SOURCE;
  if(!/^[a-f0-9-]{32,36}$/i.test(id)) throw new Error('BOOK_SOURCE_ID no válido.');
  return id;
}
function fields_(schema) {
  return BOOKFLIX_FIELDS.filter(n=>schema[n]).map(n=>{
    const p=schema[n], t=p.type;
    const opts=(t==='select'||t==='status'||t==='multi_select')?((p[t]||{}).options||[]).map(o=>o.name):[];
    return {name:n,type:t,options:opts};
  });
}
function row_(page,fields) {
  const values={}, props=page.properties||{};
  fields.forEach(f=>{
    const p=props[f.name];if(!p)return;
    const v=p[f.type];
    if(f.type==='title'||f.type==='rich_text') values[f.name]=(v||[]).map(x=>x.plain_text||'').join('');
    else if(f.type==='select'||f.type==='status') values[f.name]=v?v.name:'';
    else if(f.type==='multi_select') values[f.name]=(v||[]).map(x=>x.name);
    else if(f.type==='date') values[f.name]=v?v.start:'';
    else values[f.name]=v;
  });
  const file=props.Portada&&props.Portada.files&&props.Portada.files[0]||page.cover;
  const cover=file&&((file.file&&file.file.url)||(file.external&&file.external.url))||'';
  const star=props['⭐'];
  const rating=star&&star.formula?star.formula[star.formula.type]:null;
  return {id:page.id,url:page.url,cover:cover,values:values,rating:rating==null?'':String(rating)};
}
function listBooks(cursor) {
  const id=sourceId_(), schema=requestNotion_('data_sources/'+id,'get').properties||{}, fields=fields_(schema);
  const body={page_size:50};if(cursor)body.start_cursor=String(cursor);
  const data=requestNotion_('data_sources/'+id+'/query','post',body);
  return {fields:fields,rows:(data.results||[]).filter(p=>p.object==='page'&&!p.archived&&!p.in_trash).map(p=>row_(p,fields)),next:data.has_more?data.next_cursor:null};
}
function saveBook(id,values,coverUrl) {
  if(!values||typeof values!=='object'||Array.isArray(values))throw new Error('Datos no válidos.');
  const source=sourceId_(), schema=requestNotion_('data_sources/'+source,'get').properties||{}, fields=fields_(schema), props={};
  fields.forEach(f=>{
    if(!Object.prototype.hasOwnProperty.call(values,f.name))return;
    const v=values[f.name],t=f.type;
    if(t==='title'||t==='rich_text'){
      const s=String(v==null?'':v);
      if(t==='title'&&!s.trim())throw new Error('Escribe un título.');
      if(s.length>1900)throw new Error('El texto supera 1900 caracteres.');
      props[f.name]={[t]:s?[{text:{content:s}}]:[]};
    }else if(t==='number'){
      const n=v===''||v==null?null:Number(v);
      if(n!==null&&(!Number.isFinite(n)||n<0))throw new Error('Número de páginas no válido.');
      props[f.name]={number:n};
    }else if(t==='select'||t==='status'){
      if(v&&!f.options.includes(v))throw new Error('Opción no válida en '+f.name);
      if(t==='status'&&!v)throw new Error('Selecciona un progreso.');
      props[f.name]={[t]:v?{name:v}:null};
    }else if(t==='multi_select'){
      if(!Array.isArray(v)||v.some(x=>!f.options.includes(x)))throw new Error('Categorías no válidas.');
      props[f.name]={multi_select:[...new Set(v)].map(name=>({name:name}))};
    }else if(t==='date'){
      if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw new Error('Fecha no válida.');
      props[f.name]={date:v?{start:v}:null};
    }
  });
  if(coverUrl){
    if(!/^https:\/\/[^\s]+$/i.test(coverUrl))throw new Error('La portada necesita una URL HTTPS.');
    if(!schema.Portada||schema.Portada.type!=='files')throw new Error('No existe la propiedad Portada.');
    props.Portada={files:[{name:'Portada',type:'external',external:{url:coverUrl}}]};
  }
  let page;
  if(id){
    if(!/^[a-f0-9-]{32,36}$/i.test(id))throw new Error('ID no válido.');
    const current=requestNotion_('pages/'+id,'get');
    if(coverUrl && (((current.properties||{}).Portada||{}).files||[]).length) throw new Error('Esta ficha ya tiene portada. Cámbiala en Notion para conservar sus archivos.');
    const norm=s=>String(s||'').replace(/-/g,'').toLowerCase();
    if(norm((current.parent||{}).data_source_id)!==norm(source))throw new Error('La ficha no pertenece a Bookflix.');
    if(!Object.keys(props).length)return row_(current,fields);
    page=requestNotion_('pages/'+id,'patch',{properties:props});
  }else{
    if(!props['Título'])throw new Error('Escribe un título.');
    page=requestNotion_('pages','post',{parent:{type:'data_source_id',data_source_id:source},properties:props});
  }
  return row_(page,fields);
}
function testBookflixConnection() {
  const result=listBooks(null);
  console.log('Conexión correcta. Fichas en esta página: '+result.rows.length);
}
