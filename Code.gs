const BOOKFLIX_SOURCE = '316a9075-3e17-8087-98a3-000bab6e4355';
const BOOK_FIELDS = ['Título','Autor','Progreso','Páginas','Bingo','Fecha de inicio','Fecha final','Reseña','Reto A-Z','✒️ Técnica / Estilo','👥 Personajes','💥 Impacto / Mensaje','📖 Trama / Argumento','Frase de inicio','Frase final'];
function doGet(){return HtmlService.createHtmlOutputFromFile('Index').setTitle('Bookflix · Biblioteca personal').addMetaTag('viewport','width=device-width, initial-scale=1');}
function requestNotion_(path,method,body){
 const token=PropertiesService.getScriptProperties().getProperty('NOTION_TOKEN');
 if(!token)throw new Error('Configura NOTION_TOKEN en las propiedades del script.');
 const opt={method:method,headers:{Authorization:'Bearer '+token,'Notion-Version':'2025-09-03'},muteHttpExceptions:true};
 if(body!==undefined){opt.contentType='application/json';opt.payload=JSON.stringify(body);}
 const res=UrlFetchApp.fetch('https://api.notion.com/v1/'+path,opt);
 const data=JSON.parse(res.getContentText());
 if(res.getResponseCode()<200||res.getResponseCode()>=300)throw new Error('Notion '+res.getResponseCode()+' · '+String(data.message||'Comprueba el acceso.').slice(0,250));
 return data;
}
function sourceId_(){
 const id=PropertiesService.getScriptProperties().getProperty('BOOK_SOURCE_ID')||BOOKFLIX_SOURCE;
 if(!/^[a-f0-9-]{32,36}$/i.test(id))throw new Error('BOOK_SOURCE_ID no válido.');
 return id;
}
function fields_(schema){
 return BOOK_FIELDS.filter(n=>schema[n]).map(n=>{
  const p=schema[n],t=p.type,opts=(p[t]||{}).options||[];
  return {name:n,type:t,options:opts.map(o=>o.name)};
 });
}
function row_(page){
 const props=page.properties||{},values={};
 BOOK_FIELDS.forEach(n=>{
  const p=props[n];if(!p)return;const t=p.type,v=p[t];
  if(t==='title'||t==='rich_text')values[n]=(v||[]).map(x=>x.plain_text||((x.text||{}).content)||'').join('');
  else if(t==='select'||t==='status')values[n]=v?v.name:'';
  else if(t==='multi_select')values[n]=(v||[]).map(x=>x.name);
  else if(t==='date')values[n]=v?v.start:'';
  else values[n]=v;
 });
 const file=props.Portada&&props.Portada.files&&props.Portada.files[0]||page.cover;
 const cover=file&&((file.file||{}).url||(file.external||{}).url)||'';
 return {id:page.id,url:page.url,cover:cover,values:values};
}
function listBooks(cursor){
 const id=sourceId_(),schema=requestNotion_('data_sources/'+id,'get').properties||{};
 const body={page_size:50};if(cursor)body.start_cursor=String(cursor);
 const data=requestNotion_('data_sources/'+id+'/query','post',body);
 return {fields:fields_(schema),rows:(data.results||[]).filter(p=>p.object==='page'&&!p.archived&&!p.in_trash).map(row_),next:data.has_more?data.next_cursor:null};
}
function saveBook(id,values,coverUrl){
 if(!values||typeof values!=='object'||Array.isArray(values))throw new Error('Datos no válidos.');
 const source=sourceId_(),schema=requestNotion_('data_sources/'+source,'get').properties||{},props={};
 fields_(schema).forEach(f=>{
  if(!Object.prototype.hasOwnProperty.call(values,f.name))return;
  const v=values[f.name],t=f.type;
  if(t==='title'||t==='rich_text'){
   const s=String(v==null?'':v);if(t==='title'&&!s.trim())throw new Error('Escribe un título.');
   if(s.length>1900)throw new Error('Texto demasiado largo en '+f.name);
   props[f.name]={[t]:s?[{text:{content:s}}]:[]};
  }else if(t==='number'){
   const n=v===''||v==null?null:Number(v);
   if(n!==null&&(!Number.isFinite(n)||n<0))throw new Error('Número no válido.');
   props[f.name]={number:n};
  }else if(t==='select'||t==='status'){
   if(v&&!f.options.includes(v))throw new Error('Opción no válida en '+f.name);
   if(t==='status'&&!v)throw new Error('Selecciona el progreso.');
   props[f.name]={[t]:v?{name:v}:null};
  }else if(t==='multi_select'){
   if(!Array.isArray(v)||v.some(x=>!f.options.includes(x)))throw new Error('Categorías no válidas.');
   props[f.name]={multi_select:[...new Set(v)].map(name=>({name}))};
  }else if(t==='date'){
   if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw new Error('Fecha no válida.');
   props[f.name]={date:v?{start:v}:null};
  }
 });
 let page;
 if(id){
  if(!/^[a-f0-9-]{32,36}$/i.test(id))throw new Error('ID no válido.');
  const current=requestNotion_('pages/'+id,'get'),norm=s=>String(s||'').replace(/-/g,'').toLowerCase();
  if(norm((current.parent||{}).data_source_id)!==norm(source))throw new Error('La ficha no pertenece a Bookflix.');
  if(coverUrl&&((((current.properties||{}).Portada||{}).files)||[]).length)throw new Error('Cambia la portada existente desde Notion.');
  if(coverUrl)attachCover_(schema,props,coverUrl);
  page=Object.keys(props).length?requestNotion_('pages/'+id,'patch',{properties:props}):current;
 }else{
  if(!props['Título'])throw new Error('Escribe un título.');
  if(coverUrl)attachCover_(schema,props,coverUrl);
  page=requestNotion_('pages','post',{parent:{type:'data_source_id',data_source_id:source},properties:props});
 }
 return row_(page);
}
function attachCover_(schema,props,url){
 if(!/^https:\/\/[^\s]+$/i.test(url)||!schema.Portada||schema.Portada.type!=='files')throw new Error('Portada HTTPS no válida.');
 props.Portada={files:[{name:'Portada',type:'external',external:{url:url}}]};
}
function testBookflixConnection(){const r=listBooks(null);console.log('Conexión correcta. Libros en esta página: '+r.rows.length);}
