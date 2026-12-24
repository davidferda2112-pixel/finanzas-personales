(function(){
'use strict';
const M=MemberFinance,$=id=>document.getElementById(id),content=$('content'),top=$('top'),sheet=$('sheet');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=n=>(n<0?'−':'')+'$'+(Math.abs(n)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const today=()=>{const now=new Date();return new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);};
const monthLabel=m=>new Date(m+'-01T12:00:00').toLocaleDateString('es-EC',{month:'short',year:'2-digit'});
const dateLabel=d=>new Date(d+'T12:00:00').toLocaleDateString('es-EC',{day:'numeric',month:'short',year:'numeric'});
const nextMonth=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5),1)).toISOString().slice(0,7);
const uid=()=>crypto.randomUUID();
const actions=new Map();
let d,revision,space,month=today().slice(0,7),page='home',cardIndex=0,filter='all',busy=false,timer;
function notice(message){
  const el=sheet.open?$('form-error'):$('notice');
  el.hidden=false;el.textContent=message;
  if(el.id==='notice'){clearTimeout(timer);timer=setTimeout(()=>el.hidden=true,5000);}
}
async function api(op,args={},owner){
  const headers={'Content-Type':'application/json','X-Jaeger-Space':'1'};
  if(owner)headers['X-App-Key']=owner;
  const response=await fetch('/api/espacio',{method:'POST',headers,body:JSON.stringify({op,...args}),cache:'no-store'});
  const result=await response.json();
  if(!response.ok){
    if(response.status===401&&d){sheet.close();location.replace('/espacio.html');}
    throw Object.assign(Error(result.error||'No se pudo completar la solicitud.'),{status:response.status});
  }
  return result;
}
function paint(colors){
  document.documentElement.style.setProperty('--accent',colors[0]);
  colors.slice(1).forEach((c,i)=>document.documentElement.style.setProperty('--g'+i,c));
}
function load(state){
  M.validate(state.data);d=state.data;revision=state.revision;space=state.space;
  sheet.close();paint(d.colors);render();
}
async function save(update){
  if(busy)return;
  busy=true;
  try{
    const data=structuredClone(d);
    update(data);M.validate(data);
    load(await api('save',{revision,space,data}));
  }catch(e){notice(e.message);}finally{busy=false;}
}
function button(label,act,cls='',id=''){
  return '<button type="button" class="'+cls+'" data-act="'+act+'" data-id="'+esc(id)+'">'+label+'</button>';
}
function line(label,value,act,id='',cls=''){
  const body='<span>'+esc(label)+'</span><b>'+esc(value)+'</b>';
  return act?button(body,act,'line '+cls,id):'<div class="line '+cls+'">'+body+'</div>';
}
function field(label,name,value='',type='text',extra='required'){
  return '<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';
}
function money(label,name,value,optional=false){
  return field(label+' ($)',name,value==null?'':(value/100).toFixed(2),'text','inputmode="decimal" placeholder="0.00" '+(optional?'':'required'));
}
function cents(s){
  const v=String(s||'0').trim().replace(',','.');
  if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(v))throw Error('Usa un importe en dólares con hasta dos decimales.');
  return Math.round(Number(v)*100);
}
function select(label,name,rows,value,extra='required'){
  return '<label>'+esc(label)+'<select name="'+name+'" '+extra+'>'+rows.map(([key,title])=>'<option value="'+esc(key)+'" '+(String(key)===String(value)?'selected':'')+'>'+esc(title)+'</option>').join('')+'</select></label>';
}
function pair(a,b){return '<div class="pair">'+a+b+'</div>';}
function meter(n,total){return '<div class="track"><i style="width:'+Math.min(100,total?100*n/total:0)+'%"></i></div>';}
function form(id,body,label){return '<form id="'+id+'">'+body+'<button class="primary">'+esc(label)+'</button></form>';}
function bind(id,handler){
  $(id).onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    const submit=e.currentTarget.querySelector('button.primary');
    submit.disabled=true;
    try{await handler(Object.fromEntries(new FormData(e.currentTarget)));}
    catch(err){notice(err.message);}
    finally{submit.disabled=false;}
  };
}
function modal(title,body,submit,handler,remove){
  sheet.innerHTML='<header><h2 id="title">'+esc(title)+'</h2>'+button('×','close','x')+'</header><div class="inner">'+
    (submit?form('editor',body,submit):body)+(remove?button('Eliminar','remove','danger'):'')+
    '<div id="form-error" role="alert" hidden></div></div>';
  if(submit)bind('editor',handler);
  if(remove)actions.set('remove',()=>{if(confirm('¿Eliminar este registro?'))remove();});
  if(!sheet.open)sheet.showModal();
  sheet.scrollTop=0;
}
function action(name,fn){actions.set(name,fn);}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');
  if(b&&!busy){
    try{await actions.get(b.dataset.act)?.(b.dataset.id,b);}catch(err){notice(err.message);}
  }
});
action('close',()=>sheet.close());
sheet.addEventListener('close',()=>{
  if(!sheet.open)sheet.replaceChildren();
  actions.delete('copy');
  paint(d?.colors||M.colors);
});
sheet.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
function panel(title,step,body){
  top.hidden=true;$('menu').hidden=true;
  content.innerHTML='<section class="welcome"><header><h2>'+title+'</h2><span>'+step+'</span></header><div class="inner">'+body+'</div></section>';
}
function login(){
  panel('Jaeger Spend','','<h3>Accede a tu espacio</h3>'+form('login',field('Clave personal','key','','password','required autocomplete="current-password"'),'Entrar')+'<p>Si eres nuevo, abre el enlace de invitación que recibiste.</p>');
  bind('login',async({key})=>{
    key=key.trim();
    if(/^jsp_[a-zA-Z0-9_-]{43}$/.test(key))load(await api('login',{key}));
    else{
      await api('owner',{},key);
      localStorage.setItem('jaeger_access_key',key);location.replace('/');
    }
  });
}
function preferences(colors,profile){
  return '<div class="hero"><b id="sample-name">Hola, '+esc(profile.name)+'</b><small>Saldo disponible</small><strong>'+amount(M.cash(profile,month))+'</strong></div>'+
    '<h3>Color principal</h3><div class="swatches">'+M.palette.map((c,i)=>button('','tint','swatch',i)).join('')+'</div>'+
    '<h3>Colores de la distribución</h3><div class="grid">'+M.groups.map((g,i)=>'<label class="color"><input type="color" name="color'+i+'" value="'+colors[i+1]+'">'+g+'<span>›</span></label>').join('')+'</div>'+button('Restablecer colores','reset','link');
}
function liveColors(colors){
  const list=Array.from(document.querySelectorAll('.swatch'));
  function update(){
    paint(colors);
    list.forEach((b,i)=>{
      b.style.background=M.palette[i];b.setAttribute('aria-pressed',colors[0]===M.palette[i]);
      b.setAttribute('aria-label',['Azul','Violeta','Rosa','Naranja','Verde','Azul noche'][i]);
      b.textContent=colors[0]===M.palette[i]?'✓':'';
    });
  }
  action('tint',i=>{colors[0]=M.palette[i];update();});
  const inputs=document.querySelectorAll('.color input');
  inputs.forEach((input,i)=>input.oninput=()=>{colors[i+1]=input.value;update();});
  action('reset',()=>{colors.splice(0,5,...M.colors);inputs.forEach((el,i)=>el.value=colors[i+1]);update();});
  update();
}
function welcome(token){
  const draft=M.empty();
  const chosen=M.defaults.map(group=>group.map(()=>true));
  function first(){
    panel('Tu espacio','1 de 2',form('first',field('¿Cómo te llamamos?','name',draft.name,'text','required maxlength="40" autocomplete="given-name"')+
      '<h3>Categorías sugeridas</h3><p>Elige con cuáles empezar. Podrás editarlas luego.</p><div class="glass">'+M.groups.map((g,i)=>
      '<details class="pick"><summary><input aria-label="Incluir '+g+'" type="checkbox" data-all="'+i+'" style="accent-color:var(--g'+i+')" '+(chosen[i].some(Boolean)?'checked':'')+'><span>'+g+'<small>'+M.defaults[i].slice(0,3).join(', ')+'</small></span>›</summary>'+
      M.defaults[i].map((s,j)=>'<label><input type="checkbox" data-group="'+i+'" data-option="'+j+'" '+(chosen[i][j]?'checked':'')+'>'+s+'</label>').join('')+'</details>').join('')+'</div>'+button('Empezar sin sugerencias','clear','link'),'Continuar'));
    function sync(){
      document.querySelectorAll('[data-all]').forEach(el=>{const g=chosen[el.dataset.all];el.checked=g.some(Boolean);el.indeterminate=el.checked&&!g.every(Boolean);});
      document.querySelectorAll('[data-option]').forEach(el=>el.checked=chosen[el.dataset.group][el.dataset.option]);
    }
    $('first').onchange=e=>{
      const el=e.target;
      if(el.dataset.all!=null)chosen[el.dataset.all].fill(el.checked);
      if(el.dataset.option!=null)chosen[el.dataset.group][el.dataset.option]=el.checked;
      sync();
    };
    action('clear',()=>{chosen.forEach(g=>g.fill(false));sync();});
    sync();
    bind('first',({name})=>{
      if(!name.trim())throw Error('Escribe tu nombre.');
      draft.name=name.trim();draft.categories=[];
      M.defaults.forEach((group,i)=>group.forEach((name,j)=>{if(chosen[i][j])draft.categories.push({id:uid(),group:i,name,amount:0});}));
      second();
    });
  }
  function second(){
    panel('Apariencia','2 de 2',preferences(draft.colors,draft)+button('Guardar apariencia','ready','primary')+button('Volver','back','link'));
    liveColors(draft.colors);action('back',first);
    action('ready',()=>{
      const bytes=crypto.getRandomValues(new Uint8Array(32));
      const key='jsp_'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      modal('Guarda tu clave','<p>La necesitarás para entrar desde otro dispositivo. Guárdala en tu gestor de contraseñas. Solo se muestra ahora.</p>'+
        field('Clave personal','key',key,'text','readonly')+button('Copiar clave','copy','link')+
        '<label class="agree"><input type="checkbox" required>Ya guardé mi clave</label>','Crear mi espacio',async()=>{
          const created=await api('join',{key,token,data:draft});
          history.replaceState(null,'',location.pathname);
          actions.delete('ready');actions.delete('back');actions.delete('clear');
          load(created);sheet.replaceChildren();
        });
      action('copy',async()=>{try{await navigator.clipboard.writeText(key);notice('Clave copiada.');}catch{sheet.querySelector('input').select();}});
    });
  }
  first();
}
async function boot(){
  paint(M.colors);
  const token=new URLSearchParams(location.hash.slice(1)).get('invitar');
  if(localStorage.getItem('jaeger_access_key')){
    if(!token){location.replace('/');return;}
    panel('Invitación','','<p>Hay una cuenta abierta. Usa tu propio dispositivo o cierra primero la sesión desde Configuración → Acceso.</p><a href="/">Volver a la cuenta</a>');
    return;
  }
  if(token){
    const {valid}=await api('check',{token});
    if(!valid){panel('Invitación no disponible','','<p>El enlace caducó, fue utilizado o se anuló.</p><a href="/espacio.html">Entrar con mi clave</a>');return;}
    welcome(token);return;
  }
  try{load(await api('read'));}catch(e){if(e.status===401)login();else throw e;}
}

const pages={home:'Inicio',presupuesto:'Historial',tarjetas:'Tarjetas',flujo:'Flujo de efectivo',balance:'Balance General'};
const kinds={income:'Ingreso',expense:'Egreso',saving:'Ahorro',charge:'Cargo',payment:'Abono'};
const find=(key,id)=>d[key].find(item=>item.id===id);
const options=list=>list.map(x=>[x.id,x.name]);
const none=label=>'<p class="empty">'+esc(label)+'</p>';
const nav=(key)=>{page=key;render();content.scrollTop=0;};
const tabs=Array.from(document.querySelectorAll('#menu .tab'));
tabs.forEach(b=>{b.setAttribute('role','button');b.tabIndex=0;b.onclick=()=>nav(b.dataset.page);b.onkeydown=e=>{if(e.key==='Enter')b.click();};});
function render(){
  top.hidden=false;$('menu').hidden=false;
  tabs.forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  const m=page==='flujo'?month.slice(0,4):monthLabel(month);
  top.innerHTML='<h2>'+(page==='home'?'Jaeger Spend':pages[page])+'</h2>'+
    (page==='balance'?'':button(esc(m)+' ⌄','period','period'))+'<button class="x" aria-label="Configuración" data-act="settings">⚙</button>';
  const t=M.totals(d,month);
  const totals='<div class="totals"><span>Ingresos<b>'+amount(t.income)+'</b></span><span>Egresos<b>'+amount(t.out-t.use[3])+'</b></span><span>Ahorros<b>'+amount(t.use[3])+'</b></span></div>';
  let html='<div class="desktop">'+Object.entries(pages).map(([key,title])=>button(title,'nav',page===key?'selected':'',key)).join('')+'</div>';
  if(page==='home'){
    html+='<div class="hero"><b>Hola, '+esc(d.name)+'</b><small>Saldo disponible · '+monthLabel(month)+'</small><strong>'+amount(t.close)+'</strong></div>'+
      '<div class="quick">'+Object.keys(kinds).slice(0,3).map(k=>button(kinds[k],'new',k,k)).join('')+'</div>'+totals+
      '<h3>Distribución del mes '+button('Presupuesto','budget','mini')+'</h3><div class="grid">'+M.groups.map((name,i)=>{
        const limit=M.sum(d.categories.filter(c=>c.group===i),c=>M.budget(d,c,month)),used=t.use[i];
        return button('<span>'+name+' <b>'+(t.income?(100*used/t.income).toFixed(1)+'%':'—')+'</b></span><strong>'+amount(used)+'</strong><small>'+(limit?'de '+amount(limit):'Sin presupuesto')+'</small>'+meter(used,limit),'group','bucket g'+i,i);
      }).join('')+'</div><h3>Mis metas '+button('＋ Añadir','goal','mini')+'</h3>'+
      (d.goals.map(g=>{
        const saved=M.progress(d,g);
        return button('<b>'+esc(g.name)+'</b><strong>'+amount(saved)+' <small>de '+amount(g.target)+'</small></strong>'+meter(saved,g.target)+'<small>Faltan '+amount(Math.max(0,g.target-saved))+(g.date?' · '+dateLabel(g.date):'')+'</small>','goal','goal glass',g.id);
      }).join('')||none('Crea una meta y vincula tus ahorros al registrarlos.'));
  }else if(page==='presupuesto'){
    const list=d.entries.filter(e=>e.date.startsWith(month)&&e.kind!=='charge').sort((a,b)=>a.date.localeCompare(b.date));
    let balance=t.open;
    const lines=list.map(e=>{
      balance+=M.delta(e);
      if(filter!=='all'&&filter!==(e.kind==='payment'?'expense':e.kind))return '';
      return button('<span>'+esc(e.name)+'<small>'+dateLabel(e.date)+' · '+kinds[e.kind]+'</small></span><b>'+amount(M.delta(e))+'</b><span>'+amount(balance)+'</span>','entry','ledger',e.id);
    }).reverse().join('');
    html+=totals+'<div class="segment">'+['all','income','expense','saving'].map((k,i)=>button(['Todos','Ingresos','Egresos','Ahorros'][i],'filter',filter===k?'selected':'',k)).join('')+'</div>'+
      '<div class="glass"><div class="ledger heading"><span>Movimiento</span><span>Importe</span><span>Saldo</span></div>'+(lines||none('Sin movimientos este mes.'))+'</div>';
  }else if(page==='balance'){
    const cash=M.cash(d),assets=d.accounts.filter(a=>a.type==='asset'),debts=d.accounts.filter(a=>a.type==='debt');
    const unlinked=M.sum(d.entries.filter(e=>e.kind==='saving'&&!e.account),e=>e.amount);
    const totalAssets=cash+unlinked+M.sum(assets,a=>M.accountValue(d,a))+M.sum(d.cards,c=>Math.max(0,-M.cardValue(d,c)));
    const totalDebts=M.sum(debts,a=>M.accountValue(d,a))+M.sum(d.cards,c=>Math.max(0,M.cardValue(d,c)));
    html+='<div class="glass net">Patrimonio neto<strong>'+amount(totalAssets-totalDebts)+'</strong>'+pair('<span>Activos<b>'+amount(totalAssets)+'</b></span>','<span>Pasivos<b>'+amount(totalDebts)+'</b></span>')+'</div>'+
      '<h3>Activos '+button('＋ Añadir','asset','mini')+'</h3><div class="glass">'+line('Saldo disponible',amount(cash))+(unlinked?line('Ahorros sin cuenta',amount(unlinked)):'')+
      assets.map(a=>line(a.name,amount(M.accountValue(d,a)),'account',a.id)).join('')+d.cards.filter(c=>M.cardValue(d,c)<0).map(c=>line(c.name,amount(-M.cardValue(d,c)),'card',c.id)).join('')+'</div>'+
      '<h3>Pasivos '+button('＋ Añadir','debt','mini')+'</h3><div class="glass">'+(debts.map(a=>line(a.name,amount(M.accountValue(d,a)),'account',a.id)).join('')+
      d.cards.filter(c=>M.cardValue(d,c)>0).map(c=>line(c.name,amount(M.cardValue(d,c)),'card',c.id)).join('')||none('Sin deudas registradas.'))+'</div>';
  }else if(page==='flujo'){
    const months=Array.from({length:12},(_,i)=>month.slice(0,4)+'-'+String(i+1).padStart(2,'0'));
    const year=months.map(m=>M.totals(d,m));
    const table=(title,fn,cls='',total=M.sum(year,fn))=>'<tr class="'+cls+'"><th>'+title+'</th>'+year.map((v,i)=>'<td class="'+(months[i]===month?'current':'')+'">'+amount(fn(v))+'</td>').join('')+'<td>'+amount(total)+'</td></tr>';
    html+='<div class="glass scroll"><table><thead><tr><th>Concepto</th>'+months.map(m=>'<th>'+monthLabel(m).slice(0,3)+'</th>').join('')+'<th>Total</th></tr></thead><tbody>'+
      table('Saldo inicial',x=>x.open,'',year[0].open)+table('Ingresos',x=>x.income,'group')+table('Salidas',x=>x.out,'group')+
      M.groups.map((g,i)=>table(g,x=>x.use[i])).join('')+table('Flujo operativo',x=>x.income-x.out,'group')+table('Acumulado',x=>x.close,'closing',year[11].close)+'</tbody></table></div>';
  }else html+=cards();
  content.innerHTML=html;
  if(page==='tarjetas'&&d.cards.length)swipe();
}
action('nav',nav);
action('filter',key=>{filter=key;render();});
action('period',()=>{
  modal('Período',field('Mes','month',month,'month','required min="2000-01" max="2099-12"'),'Ver',v=>{month=v.month;sheet.close();render();});
});
action('settings',()=>{
  modal('Configuración',line(d.name,'Apariencia ›','appearance')+line('Categorías','Gestionar ›','categories')+line('Presupuesto',monthLabel(month)+' ›','budget')+
    line('Metas','Añadir ›','goal')+line('Tarjetas','Añadir ›','card')+line('Moneda','USD')+button('Cerrar sesión','logout','danger'));
});
action('appearance',()=>{
  const colors=d.colors.slice();
  modal('Apariencia',field('Nombre','name',d.name,'text','required maxlength="40"')+preferences(colors,d),'Guardar apariencia',v=>save(x=>{x.name=v.name.trim();x.colors=colors;}));
  $('editor').elements.namedItem('name').oninput=e=>$('sample-name').textContent='Hola, '+e.target.value;
  liveColors(colors);
});
action('logout',async()=>{await api('logout');location.replace('/espacio.html');});
function store(key,row){
  return save(x=>{
    if(row.id)x[key]=x[key].map(a=>a.id===row.id?row:a);
    else x[key].push({...row,id:uid()});
  });
}
function remove(key,id){
  if(!id)return;
  return ()=>save(x=>{
    if(x.entries.some(e=>[e.category,e.card,e.account,e.goal,e.charge].includes(id)))throw Error('Hay movimientos vinculados. Edítalos antes de eliminar este registro.');
    x[key]=x[key].filter(a=>a.id!==id);
    if(key==='categories')Object.values(x.budgets).forEach(b=>delete b[id]);
  });
}
function nameField(item){return field('Nombre','name',item?.name,'text','maxlength="60" required');}
action('goal',id=>{
  const item=find('goals',id),saved=item?M.progress(d,item):0;
  modal(id?'Editar meta':'Nueva meta',(id?line('Avance',amount(saved))+meter(saved,item.target):'')+nameField(item)+
    pair(money('Objetivo','target',item?.target),money('Ya ahorrado','amount',item?.amount,true))+
    '<p>El ahorro inicial solo cuenta para esta meta. No modifica el balance.</p>'+field('Fecha objetivo opcional','date',item?.date,'date',''),
    'Guardar meta',v=>store('goals',{id,name:v.name.trim(),amount:cents(v.amount),target:cents(v.target),date:v.date}),remove('goals',id));
});
function account(type,id){
  const item=find('accounts',id);
  modal((id?'Editar ':'Nuevo ')+(type==='asset'?'activo':'pasivo'),(id?line('Valor en balance',amount(M.accountValue(d,item))):'')+nameField(item)+money('Saldo inicial','amount',item?.amount,true)+
    (id?d.entries.filter(e=>e.account===id).map(e=>line(e.name,amount(e.amount),'entry',e.id)).join(''):''),
    'Guardar',v=>store('accounts',{id,type,name:v.name.trim(),amount:cents(v.amount)}),remove('accounts',id));
}
action('asset',()=>account('asset'));
action('debt',()=>account('debt'));
action('account',id=>account(find('accounts',id).type,id));
action('group',value=>{
  const i=+value,t=M.totals(d,month),cats=d.categories.filter(c=>c.group===i);
  const limit=M.sum(cats,c=>M.budget(d,c,month));
  modal(M.groups[i],line('Presupuesto',amount(limit))+line(i===3?'Ahorrado':'Gastado',amount(t.use[i]))+
    cats.map(c=>{
      const spent=t.spent.get(c.id)||0,cap=M.budget(d,c,month);
      return '<details><summary>'+esc(c.name)+' <b>'+amount(spent)+'</b>'+meter(spent,cap)+'</summary>'+line('Presupuesto',amount(cap))+line(spent>cap?'Exceso':'Restante',amount(Math.abs(cap-spent)))+'</details>';
    }).join('')+button('Gestionar subcategorías','categories','link',i));
});
action('categories',group=>{
  modal('Categorías',M.groups.map((name,i)=>'<h3>'+name+button('＋ Añadir','category','mini',i)+'</h3>'+
    d.categories.filter(c=>c.group===i).map(c=>line(c.name,amount(c.amount),'category',c.id)).join('')).join(''));
});
action('category',id=>{
  const item=find('categories',id),group=item?.group??Number(id);
  modal(M.groups[group],nameField(item)+money('Presupuesto mensual base','amount',item?.amount,true),
    'Guardar',v=>store('categories',{id:item?.id,group,name:v.name.trim(),amount:cents(v.amount)}),remove('categories',item?.id));
});
action('budget',()=>{
  if(!d.categories.length)return actions.get('categories')();
  modal('Presupuesto · '+monthLabel(month),'<p>Los cambios se aplican solo a este mes.</p>'+M.groups.map((name,i)=>'<h3>'+name+'</h3>'+
    d.categories.filter(c=>c.group===i).map(c=>money(c.name,c.id,M.budget(d,c,month))).join('')).join('')+button('Gestionar categorías','categories','link'),
    'Guardar presupuesto',v=>save(x=>{x.budgets[month]=Object.fromEntries(d.categories.map(c=>[c.id,cents(v[c.id])]));}));
});

function cardRows(c){
  return d.entries.filter(e=>e.card===c.id);
}
function remaining(e,except){
  return e.amount-M.sum(d.entries.filter(x=>x.charge===e.id&&x.id!==except),x=>x.amount);
}
function cards(){
  const n=d.cards.length;
  if(!n)return '<div class="glass inner"><h3>Tu primera tarjeta</h3><p>Usa únicamente los últimos cuatro dígitos.</p>'+button('Añadir tarjeta','card','primary')+'</div>';
  cardIndex=Math.min(n-1,cardIndex);
  const card=d.cards[cardIndex],dates=M.cycle(card,today());
  const list=cardRows(card).filter(e=>e.period===month);
  const history=list.map(e=>line(e.name+' · '+dateLabel(e.date),amount(e.amount),'entry',e.id)).join('');
  const owed=M.cardValue(d,card);
  return '<div id="wallet" tabindex="0" role="region" aria-label="Desliza para cambiar de tarjeta">'+(n>1?[-1,0,1]:[0]).map(offset=>{
    const c=d.cards[(cardIndex+offset+n)%n];
    return '<div style="--face:'+c.color+'" class="plastic pos'+offset+'"><b>'+esc(c.name)+'</b><span>•••• '+esc(c.last)+'</span><em>'+({visa:'VISA',mastercard:'Mastercard',amex:'AMEX',other:''}[c.network])+'</em></div>';
  }).join('')+'</div><h3>'+esc(card.name)+button('Editar','card','mini',card.id)+'</h3><div class="glass">'+
    line(owed<0?'Saldo a favor':'Pendiente',amount(Math.abs(owed)))+line('Próximo corte',dateLabel(dates.cut))+line('Pago máximo estimado',dateLabel(dates.due))+
    '<p class="tip">'+(dates.days<15?'Si compras hoy tendrías menos de 15 días. Considera esperar al corte.':'Compra hoy · '+dates.days+' días estimados hasta el pago.')+'</p></div>'+
    pair(button('＋ Cargo','new','primary','charge'),button('＋ Abono','new','primary','payment'))+
    '<h3>'+monthLabel(month)+button('＋ Tarjeta','card','mini')+'</h3><div class="glass">'+(history||none('Sin movimientos en este período.'))+'</div>';
}
function swipe(){
  const w=$('wallet');
  let start;
  function step(delta){
    cardIndex=(cardIndex+d.cards.length+delta)%d.cards.length;render();$('wallet').focus({preventScroll:true});
  }
  w.onpointerdown=e=>{if(e.isPrimary){start=e.clientX;w.setPointerCapture(e.pointerId);}};
  w.onpointermove=e=>{if(start!=null)w.style.setProperty('--shift',Math.max(-130,Math.min(130,e.clientX-start))+'px');};
  w.onpointercancel=()=>{start=null;w.style.removeProperty('--shift');};
  w.onpointerup=e=>{
    if(start==null)return;
    const dx=e.clientX-start;w.onpointercancel();
    if(Math.abs(dx)>38)step(dx<0?1:-1);
    else if(Math.abs(dx)<8)actions.get('card')(d.cards[cardIndex].id);
  };
  w.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft')step(e.key==='ArrowLeft'?-1:1);};
}
action('card',id=>{
  const c=find('cards',id);
  modal(id?'Editar tarjeta':'Nueva tarjeta',nameField(c)+pair(select('Red','network',[['visa','Visa'],['mastercard','Mastercard'],['amex','Amex'],['other','Otra']],c?.network),
    field('Últimos 4 dígitos','last',c?.last,'text','required inputmode="numeric" pattern="[0-9]{4}" maxlength="4"'))+
    pair(field('Día de corte','cut',c?.cut,'number','required min="1" max="31"'),field('Día máximo de pago','due',c?.due,'number','required min="1" max="31"'))+
    pair(money('Deuda inicial','amount',c?.amount,true),field('Color','color',c?.color||d.colors[0],'color')),
    'Guardar tarjeta',v=>store('cards',{id,name:v.name.trim(),network:v.network,last:v.last,cut:+v.cut,due:+v.due,color:v.color,amount:cents(v.amount)}),remove('cards',id));
});
action('entry',id=>entry(find('entries',id).kind,id));
action('new',kind=>entry(kind));
function entry(kind,id){
  const e=find('entries',id),isPayment=kind==='payment',isCard=isPayment||kind==='charge',saving=kind==='saving';
  const card=isCard?(e?find('cards',e.card):d.cards[cardIndex]):null;
  const date=e?.date||(today().startsWith(month)?today():month+'-01');
  const cats=d.categories.filter(c=>saving?c.group===3:c.group!==3);
  const needsCat=['expense','saving','payment'].includes(kind);
  if(needsCat&&!cats.length)return modal(kinds[kind],'<p>Crea una subcategoría para registrar el movimiento.</p>'+button('Añadir subcategoría','categories','primary'));
  const sel=(title,name,list,value)=>select(title,name,[['','Sin vincular'],...options(list)],value,'');
  let body=money('Importe','amount',e?.amount)+
    (needsCat?select('Subcategoría','category',cats.map(c=>[c.id,M.groups[c.group]+' · '+c.name]),e?.category):nameField(e))+
    pair(field('Fecha','date',date,'date','min="2000-01-01" max="2099-12-31" required'),isCard?field(isPayment?'Pagos / Créditos':'Mes del cargo','period',e?.period||(isPayment?nextMonth(month):month),'month','min="2000-01" max="2099-12" required'):'');
  if(isPayment)body+=select('Cargo','charge',[['','Abono general'],...cardRows(card).filter(x=>x.kind==='charge'&&remaining(x,id)>0).map(x=>[x.id,x.name+' · '+amount(remaining(x,id))])],e?.charge,'');
  if(saving)body+=sel('Meta','goal',d.goals,e?.goal)+sel('Activo de destino','account',d.accounts.filter(a=>a.type==='asset'),e?.account);
  if(kind==='expense')body+=sel('Reducir un pasivo','account',d.accounts.filter(a=>a.type==='debt'),e?.account);
  body+='<details '+(e?.note?'open':'')+'><summary>＋ Añadir nota</summary>'+field('Nota','note',e?.note,'text','maxlength="300"')+'</details>';
  modal((id?'Editar ':'')+kinds[kind]+(card?' · '+card.name:''),body,'Guardar',v=>{
    const name=needsCat?find('categories',v.category).name:v.name.trim();
    return store('entries',{...v,name,id,kind,amount:cents(v.amount),card:card?.id||''});
  },remove('entries',id));
}
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
window.addEventListener('storage',e=>{if(e.key==='jaeger_access_key'&&e.newValue)location.reload();});
boot().catch(e=>{panel('Jaeger Spend','','<p>'+esc(e.message)+'</p>'+button('Reintentar','retry','primary'));action('retry',()=>location.reload());});
})();
