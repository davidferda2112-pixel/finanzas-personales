/* Inicio muestra los importes mensuales registrados y su presupuesto. */
const JaegerHome=(()=>{
  const names=['Necesidades','Deseos','Deudas','Ahorros'];
  const kinds=['necesidad','deseo','deuda','ahorro'];
  const colors=['#087de0','#9152cb','#dc6744','#099877'];
  const key=window.location.protocol==='file:'?'jaeger.demo.v1.':'jaeger.plan.v1.';
  const read=k=>{try{return JSON.parse(localStorage.getItem(key+k))}catch{return null}};
  const save=(k,v)=>localStorage.setItem(key+k,JSON.stringify(v));
  const online=window.location.protocol!=='file:';
  const round=n=>Math.round((Number(n)||0)*100)/100;
  const sum=a=>round(a.reduce((x,y)=>x+(Number(y)||0),0));
  const esc=v=>hEsc(v);
  const cash=n=>(n<0?'−':'')+fmt(Math.abs(Number(n)||0));
  const valid=n=>Number.isFinite(n)&&n>=0&&n<1e7;
  const bar=(a,b,color)=>'<span class="ja-track"><i style="width:'+(a>0?Math.min(100,Math.max(0,b/a*100)):0)+'%;background:'+color+'"></i></span>';
  let data,plan,template,cloud=null,pending=null,attempted=false,paintData,japanData,detail=[];

  function check(p){
    return p&&Number.isInteger(p.year)&&Array.isArray(p.income)&&p.income.length===2&&p.income.every(valid)&&
      Array.isArray(p.groups)&&p.groups.length===4&&p.groups.every(a=>Array.isArray(a)&&a.length<=120&&
        new Set(a.map(r=>nE(r?.[0]))).size===a.length&&a.every(r=>Array.isArray(r)&&typeof r[0]==='string'&&r[0].trim()&&r[0].length<120&&valid(r[1])&&valid(r[2])))&&
      (!p.payWindows||Array.isArray(p.payWindows)&&p.payWindows.length===2&&p.payWindows.every(w=>Array.isArray(w)&&w.length===2&&w.every(d=>Number.isInteger(d)&&d>=1&&d<=28)))&&
      (!p.exclusions||Array.isArray(p.exclusions)&&p.exclusions.every(x=>typeof x==='string'))&&
      Object.values(p.reserved||{}).every(valid);
  }
  function fallback(d){
    const split=n=>[round(n/2),round(n-round(n/2))];
    return {year:2000+Number(d.mes.slice(-2)),income:split(Number(d.ingresos?.totalPresupuesto)||0),
      groups:names.map(n=>(d[n.toLowerCase()]?.items||[]).map(i=>[i.nombre,...split(Number(i.presupuesto||i.préstamo)||0)]))};
  }
  function sync(){
    if(!online||pending)return pending;
    attempted=true;
    pending=gsRun('getPlanAnual',[]).then(r=>{
      if(!r?.ok||!check(r.template))throw Error('Presupuesto no disponible');
      if(!cloud||cloud.revision<r.revision){cloud=r;if(data)draw(data);}
    }).catch(()=>{}).finally(()=>{pending=null});
    return pending;
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&data)sync()});
  function draw(d){
    if(!data||data.mes!==d.mes)paintData=null;
    data=d;
    if(online&&!attempted)sync();
    template=online?cloud?.template:read('template')||window.jaegerPreviewPlan;
    if(!check(template))template=null;
    const saved=online&&d.mes.endsWith(' 27')?cloud?.months?.[d.mes]:read(d.mes);
    plan=check(saved)?saved:template&&template.year===2000+Number(d.mes.slice(-2))?structuredClone(template):fallback(d);
    render();
  }
  function rowsFor(g){
    const rows=plan.groups[g].map(r=>({nombre:r[0],presupuesto:round(r[1]+r[2]),actual:0}));
    for(const item of data[names[g].toLowerCase()]?.items||[]){
      let row=rows.find(r=>nE(r.nombre)===nE(item.nombre));
      if(!row){row={nombre:item.nombre,presupuesto:Number(item.presupuesto||item.préstamo)||0,actual:0};rows.push(row);}
      row.actual=round(row.actual+(Number(item.actual)||0));
    }
    return rows;
  }
  function render(){
    if(!data)return;
    const vg=data.vistaGeneral||{},balance=Number(vg.saldoFinal?.actual)||0;
    const rows=names.map((_,i)=>rowsFor(i));
    const actuals=rows.map(a=>sum(a.map(r=>r.actual)));
    const goals=rows.map(a=>sum(a.map(r=>r.presupuesto)));
    const gross=Number(data.ingresos?.totalActual)||0;
    const expense=sum(actuals.slice(0,3));
    detail=names.map((_,i)=>({items:rows[i],total:actuals[i]}));
    const expenseRows=rows.slice(0,3).flat().map(r=>({...r,sobrante:round(r.presupuesto-r.actual)}));
    G.kpiAhorro=expenseRows.filter(r=>r.sobrante>0).sort((a,b)=>b.sobrante-a.sobrante);
    G.kpiSobregasto=expenseRows.filter(r=>r.sobrante<0).sort((a,b)=>a.sobrante-b.sobrante);
    eid('sb-s').textContent=cash(balance);
    const hr=new Date().getHours(),night=hr<5||hr>=20,sunset=hr>=17&&hr<20;
    const greeting=night?'Buenas noches':sunset?'Buenas tardes':'Buenos días';
    const pc=v=>gross>0?(v*100/gross).toLocaleString('es-EC',{maximumFractionDigits:1})+'%':'—';
    eid('h-hero').innerHTML=`<div class="ja-cover ${night?'night':sunset?'sunset':'day'}">
      <div class="ja-sky" aria-hidden="true"><i></i></div>
      <div class="ja-welcome"><span>${window.jaegerPreviewPlan?'Ejemplo · ':''}${greeting}, Christian</span>
      <button class="ja-calendar" aria-label="Calendario" onclick="navTo('calendario')"><svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg></button></div>
      <button class="ja-balance" onclick="irHistorialDesdeSaldo()"><span>Saldo disponible ↗</span><strong>${cash(balance)}</strong></button></div>`;
    eid('h-ing-card').innerHTML='<div class="ja-strip" aria-label="Totales del mes">'+
      [['Ingresos',gross],['Egresos',expense],['Ahorros',actuals[3]]].map(([label,v])=>
        '<div><small>'+label+'</small><b>'+cash(v)+'</b></div>').join('')+'</div>';
    const glyphs=['M3 11 12 3l9 8v10h-6v-7H9v7H3z','M12 21 3 12C-2 4 8 0 12 7 16 0 26 4 21 12Z','M3 5h18v14H3z M3 10h18M7 15h3','M4 8h15v13H4z M4 8V5L16 3v5 M21 12h-7v5h7z'];
    eid('h-cats').innerHTML='<div class="ja-heading"><h2>Distribución del mes</h2>'+
      '<button class="ja-edit" onclick="JaegerHome.edit()">Editar presupuesto</button></div>'+
      (gross<=0?'<p class="ja-alert">Aún no hay ingresos registrados para calcular los porcentajes.</p>':'')+
      '<div class="ja-buckets">'+names.map((n,i)=>{
        const used=actuals[i],target=goals[i],left=round(target-used);
        const status=!target?'Sin presupuesto':i===3?(left<=0?'Meta cumplida':'Faltan '+cash(left)):left<0?'Exceso '+cash(-left):'Quedan '+cash(left);
        return '<button class="ja-bucket" style="--accent:'+colors[i]+'" onclick="abrirModalCat(\''+n+'\')" aria-label="'+n+', '+pc(used)+', ver detalle">'+
          '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="'+glyphs[i]+'"/></svg>'+n+'<b>'+pc(used)+'</b></span>'+
          '<div><strong>'+cash(used)+'</strong> <small>/ '+cash(target)+'</small></div>'+
          bar(target,used,colors[i])+'<small class="'+(left<0&&i!==3?'ja-over':'')+'">'+status+'</small></button>';
      }).join('')+'</div>';
    eid('h-dev').innerHTML='<button id="home-japan-card" onclick="abrirModalJapon()"></button>'+
      '<button id="home-paint-card" class="ja-panel" onclick="abrirModalPinturas()"></button>'+
      '<div class="ja-strip ja-pair"><button onclick="abrirModalKpi(\'ahorro\')">Restante por categoría ↗<b>'+cash(sum(G.kpiAhorro.map(r=>r.sobrante)))+'</b></button>'+
      '<button onclick="abrirModalKpi(\'sobregasto\')">Sobregasto ↗<b>'+cash(-sum(G.kpiSobregasto.map(r=>r.sobrante)))+'</b></button></div>';
    japan(japanData);paint(paintData);
  }
  function goalSnapshot(d){
    if(!d)return null;
    if(!template)return d;
    const excluded=template.exclusions||[],reserved=template.reserved||{};
    const directGoalAsset=name=>['capital terreno','prestamo mayers'].includes(nE(name));
    const assignments=(d.asignaciones||[]).filter(a=>a.activo!==false&&
      (directGoalAsset(a.nombre)||!excluded.some(name=>nE(name)===nE(a.nombre)))).map(a=>{
      const reservedKey=Object.keys(reserved).find(k=>nE(k)===nE(a.nombre));
      const withheld=directGoalAsset(a.nombre)?0:reservedKey?reserved[reservedKey]:0;
      const available=Math.max(0,round((a.disponible??a.efectivo)-withheld));
      return {...a,efectivo:Math.min(a.efectivo,available),modo:withheld?'fixed':a.modo};
    });
    const totalActual=d.asignaciones?.length?sum([Number(d.totalManual)||0,...assignments.map(a=>a.efectivo)]):Number(d.totalActual??d.totalVinculado??0);
    const totalPresupuesto=template.japanTarget||d.totalPresupuesto||0;
    return {...d,asignaciones:assignments,totalActual,totalPresupuesto,
      faltante:Math.max(0,round(totalPresupuesto-totalActual)),porcentaje:totalPresupuesto?totalActual*100/totalPresupuesto:0};
  }
  function japan(d){
    japanData=d;const el=eid('home-japan-card');if(!el)return;
    const snapshot=goalSnapshot(d),amount=snapshot?.totalActual||0,goal=snapshot?.totalPresupuesto||0;
    if(snapshot&&eid('sb-j'))eid('sb-j').textContent='Japón · '+snapshot.porcentaje.toFixed(1)+'%';
    el.innerHTML='<div class="ja-mountain" aria-hidden="true"></div><small>META DE VIAJE &nbsp; ↗</small><h2>Japón 2027</h2>'+
      '<b>'+(d?cash(amount):'—')+' <small>de '+cash(goal)+'</small></b>'+bar(goal,amount,'#008877')+
      '<small>'+(d&&goal?(100*amount/goal).toFixed(1)+' % de la meta':'Consultar asignaciones')+'</small>';
  }
  function paint(p){
    paintData=p;const el=eid('home-paint-card');if(!el)return;
    el.innerHTML='<span><strong>Pinturas ↗</strong><small>'+(p?Math.round(p.vendidas)+' vendidas · Mes':'Consultar ventas')+'</small></span>'+
      '<span><small>Utilidad</small><b>'+(p?cash(p.utilidad):'—')+'</b></span>';
  }
  function edit(){
    if(!data)return;
    const month=data.mes,shared=online&&month.endsWith(' 27'),version=cloud?.revision;
    if(shared&&!cloud){sync();showToast('Actualizando presupuesto…','ok');return;}
    const editing=structuredClone(plan),box=document.createElement('dialog');
    box.className='ja-editor ja-month-editor';
    const fields=(name,value)=>'<label><span>'+esc(name)+'</span><input aria-label="Presupuesto de '+esc(name)+'" type="number" min="0" max="9999999" step=".01" required inputmode="decimal" value="'+round(value).toFixed(2)+'"></label>';
    box.innerHTML='<form><header><h2>Presupuesto de '+esc(month)+'</h2><button type="button" aria-label="Cerrar">×</button></header><section>'+
      '<p>'+(shared?'Los cambios se sincronizan con tu cuenta.':'Los cambios de este editor se guardan en este navegador.')+'</p>'+
      fields(editing.netPay?'Ingreso neto':'Ingreso',sum(editing.income))+
      editing.groups.map((a,i)=>'<h3>'+names[i]+'</h3>'+a.map(r=>fields(r[0],round(r[1]+r[2]))).join('')).join('')+
      '</section><footer><output aria-live="polite"></output><button type="submit">Guardar presupuesto</button></footer></form>';
    document.body.append(box);box.onclose=()=>box.remove();box.querySelector('header button').onclick=()=>box.close();
    const inputs=[...box.querySelectorAll('input[type=number]')],result=box.querySelector('output');
    const distribute=(row,total)=>{const old=row[1]+row[2],first=old?round(total*row[1]/old):total;row[1]=first;row[2]=round(total-first)};
    const draft=()=>{const copy=structuredClone(editing);let i=0;
      const income=inputs[i++].valueAsNumber,prior=sum(copy.income);
      const first=prior?round(income*copy.income[0]/prior):income;
      copy.income=[first,round(income-first)];
      copy.groups.flat().forEach(r=>distribute(r,inputs[i++].valueAsNumber));return copy};
    const filled=()=>inputs.every(input=>input.validity.valid&&Number.isFinite(input.valueAsNumber));
    box.oninput=()=>{const p=draft();result.textContent=filled()&&check(p)?'Total mensual '+cash(sum(p.income)):'Revisa los importes'};box.oninput();
    box.querySelector('form').onsubmit=async e=>{
      e.preventDefault();const p=draft(),btn=box.querySelector('[type=submit]');
      if(!filled()||!check(p)||btn.disabled)return;
      btn.disabled=true;result.textContent='Guardando…';
      try{
        if(shared){
          const r=await gsRun('guardarPlanMensual',[month,version,p]);
          if(r?.conflict){await sync();result.textContent='El presupuesto cambió. Cierra y vuelve a abrir.';btn.disabled=false;return;}
          if(!r?.ok||!check(r.months?.[month]))throw Error();
          cloud=r;
        }else save(month,p);
        box.close();draw(data);
        if(shared)gsRun('getMesData',[month]).then(fresh=>{if(fresh?.ok&&G.mesActual===month){G.mesData=fresh;renderHome(fresh);}}).catch(()=>{});
        showToast('Presupuesto guardado','ok');
      }catch{result.textContent='No se confirmó el guardado';btn.disabled=false;}
    };
    box.showModal();
  }
  return {flowView:d=>d,payWindows:year=>template?.year===year?template.payWindows||[]:[],
    category:n=>detail[names.indexOf(n)],flow:()=>{},draw,paint,japan,goalSnapshot,edit};
})();
