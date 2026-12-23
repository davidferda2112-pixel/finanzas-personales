/* Synchronize the private annual plan. The offline example uses its own local storage. */
const JaegerHome=(()=>{
  const names=['Necesidades','Deseos','Deudas','Ahorros'], kinds=['necesidad','deseo','deuda','ahorro'];
  const colors=['#087de0','#9152cb','#dc6744','#099877'];
  const key=window.location.protocol==='file:'?'jaeger.demo.v1.':'jaeger.plan.v1.', read=k=>{try{return JSON.parse(localStorage.getItem(key+k))}catch{return null}};
  const save=(k,v)=>localStorage.setItem(key+k,JSON.stringify(v));
  const online=window.location.protocol!=='file:';
  let cloud=null, pending=null, attempted=false, metric='income';
  function sync(){
    if(!online||pending)return pending;
    attempted=true;
    pending=gsRun('getPlanAnual',[]).then(r=>{
      if(!r?.ok||!check(r.template))throw Error();
      if(!cloud||cloud.revision<r.revision){
        cloud=r;
        if(data)draw(data);
        if(G.flujo&&eid('page-flujo').classList.contains('active'))renderFlujo(G.flujo);
      }
    }).catch(()=>{showToast('No se pudo actualizar el plan. Toca Editar plan para reintentar.','err')}).finally(()=>{pending=null});
    return pending;
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&data)sync()});
  const savedMonth=month=>online&&month.endsWith(' 27')?cloud?.months?.[month]:read(month);
  const round=n=>Math.round(n*100)/100, sum=a=>round(a.reduce((x,y)=>x+y,0));
  const val=(row,q)=>q?row[q]:round(row[1]+row[2]);
  const cash=n=>(n<0?'−':'')+fmt(n), esc=v=>hEsc(v);
  const at=(a,b)=>a>0?Math.min(100,Math.max(0,b/a*100)):0;
  const bar=(a,b,color)=>`<span class="ja-track"><i style="width:${at(a,b)}%;background:${color}"></i></span>`;
  let data, plan, q=0, japanData, paintData, template, local=false, netPay=false, detail=[], projectionYear;
  const valid=n=>Number.isFinite(n)&&n>=0&&n<1e7;
  function check(p){
    return p&&Number.isInteger(p.year)&&Array.isArray(p.income)&&p.income.length===2&&p.income.every(valid)&&
      Array.isArray(p.groups)&&p.groups.length===4&&p.groups.every(a=>Array.isArray(a)&&a.length<=120&&new Set(a.map(r=>nE(r?.[0]))).size===a.length&&a.every(r=>Array.isArray(r)&&typeof r[0]==='string'&&r[0].trim()&&r[0].length<120&&valid(r[1])&&valid(r[2])))&&
      (!p.payWindows||Array.isArray(p.payWindows)&&p.payWindows.length===2&&p.payWindows.every(w=>Array.isArray(w)&&w.length===2&&w.every(d=>Number.isInteger(d)&&d>=1&&d<=28)&&w[1]>=w[0]))&&
      (!p.netPay||!p.groups[0].some(r=>nE(r[0])==='aporte seguro'))&&
      (!p.exclusions||Array.isArray(p.exclusions)&&p.exclusions.every(x=>typeof x==='string'))&&
      Object.values(p.reserved||{}).every(valid)&&(!p.japanTarget||valid(p.japanTarget))&&(!p.extraTarget||valid(p.extraTarget));
  }
  function fallback(d){
    const split=n=>[round(n/2),round(n-round(n/2))];
    return {year:2000+Number(d.mes.slice(-2)),income:split(Number(d.ingresos?.totalPresupuesto)||0),
      groups:names.map(n=>(d[n.toLowerCase()]?.items||[]).map(i=>[i.nombre,...split(Number(i.presupuesto||i.préstamo)||0)]))};
  }
  function draw(d){
    if(!data||data.mes!==d.mes){q=0;paintData=null;}
    data=d;
    if(online&&!attempted)sync();
    template=online?cloud?.template:read('template')||window.jaegerPreviewPlan;
    if(!check(template))template=null;
    const saved=savedMonth(d.mes), year=2000+Number(d.mes.slice(-2));
    local=!!(check(saved)||check(template)&&year===template.year);
    plan=check(saved)?saved:local?structuredClone(template):fallback(d);
    netPay=!!plan.netPay;
    render();
  }
  function actual(g,name){
    if(q&&data.periods)return Number(data.periods[q-1][kinds[g]+'|'+nE(name)]||0);
    if(q)return null;
    return sum((data[names[g].toLowerCase()]?.items||[]).filter(i=>nE(i.nombre)===nE(name)).map(i=>Number(i.actual)||0));
  }
  function rowsFor(g){
    const a=plan.groups[g].slice();
    for(const item of data[names[g].toLowerCase()]?.items||[]){
      if(item.actual&&!a.some(r=>nE(r[0])===nE(item.nombre))&&!(netPay&&nE(item.nombre)==='aporte seguro'))a.push([item.nombre,0,0]);
    }
    return a;
  }
  function totals(i){
    const goals=plan.groups.map(a=>sum(a.map(r=>val(r,i))));
    const income=i?plan.income[i-1]:sum(plan.income);
    return {goals,income,net:round(income-sum(goals))};
  }
  function render(){
    const vg=data.vistaGeneral||{},balance=Number(vg.saldoFinal?.actual)||0;
    const {goals,income,net}=totals(q), carry=q===2?totals(1).net:0;
    const margin=round(net+carry);
    const rows=names.map((n,g)=>rowsFor(g).map(r=>({nombre:r[0],presupuesto:val(r,q),actual:actual(g,r[0])})));
    const actuals=rows.map(a=>sum(a.map(r=>r.actual||0))), known=!q||!!data.periods;
    detail=names.map((n,i)=>known&&(local||q)?{items:rows[i],total:actuals[i],time:q?q+'.ª quincena':'Mes'}:null);
    const expense=sum(actuals.slice(0,3));
    const gross=q?sum(Object.entries(data.periods?.[q-1]||{}).filter(([k])=>k.startsWith('ingreso|')).map(([,v])=>v)):Number(data.ingresos?.totalActual)||0;
    const paid=netPay?Number(actual(0,'Aporte Seguro'))||0:0;
    const real=[gross-paid,expense,actuals[3]];
    const unreserved=known?round(balance-sum(rows.flat().map(r=>Math.max(0,r.presupuesto-r.actual)))):null;
    const details=rows.slice(0,2).flat().map(r=>({...r,sobrante:round(r.presupuesto-r.actual)}));
    G.kpiAhorro=details.filter(r=>r.sobrante>0).sort((a,b)=>b.sobrante-a.sobrante);G.kpiSobregasto=details.filter(r=>r.sobrante<0).sort((a,b)=>a.sobrante-b.sobrante);
    eid('sb-s').textContent=cash(balance);
    const hr=new Date().getHours(), night=hr<5||hr>=20, sunset=hr>=17&&hr<20;
    const greeting=night?'Buenas noches':sunset?'Buenas tardes':'Buenos días';
    const pc=(v,base)=>known&&base>0?(v*100/base).toLocaleString('es-EC',{maximumFractionDigits:1})+'%':'—';
    const distributed=porcentajesDistribucion(actuals.map(v=>({v})));
    const isShared=online&&data.mes.endsWith(' 27');
    const tabLabels=['Mes','1.ª quincena','2.ª quincena'];
    eid('h-hero').innerHTML=`<div class="ja-cover ${night?'night':sunset?'sunset':'day'}">
      <div class="ja-sky" aria-hidden="true"><i></i></div>
      <div class="ja-welcome"><span>${window.jaegerPreviewPlan?'Ejemplo · ':''}${greeting}, Christian</span>
      <button class="ja-calendar" aria-label="Calendario" onclick="navTo('calendario')"><svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg></button></div>
      <div class="ja-summary"><button class="ja-balance" onclick="irHistorialDesdeSaldo()"><span>Saldo disponible ↗</span><strong>${cash(balance)}</strong></button>
      <div><span>Saldo inicial</span><b>${cash(vg.saldoInicial?.actual||0)}</b></div></div></div>`;
    eid('h-ing-card').innerHTML=`<div class="ja-tabs" role="group" aria-label="Periodo del presupuesto">${tabLabels.map((label,i)=>`<button aria-pressed="${q===i}" onclick="JaegerHome.period(${i})">${label}</button>`).join('')}</div>
      <div class="ja-strip">${[['Ingresos',income],['Egresos',sum(goals.slice(0,3))],['Ahorros',goals[3]]].map(([label,v],i)=>`<div><small>${label}</small><b>${known?cash(real[i]):'—'}</b><small>Plan ${cash(v)}</small></div>`).join('')}</div>`;
    const glyphs=['M3 11 12 3l9 8v10h-6v-7H9v7H3z','M12 21 3 12C-2 4 8 0 12 7 16 0 26 4 21 12Z','M3 5h18v14H3z M3 10h18M7 15h3','M4 8h15v13H4z M4 8V5L16 3v5 M21 12h-7v5h7z'];
    eid('h-cats').innerHTML=`<div class="ja-heading"><h2>Distribución</h2>
      <select aria-label="Base del porcentaje" class="ja-basis" onchange="JaegerHome.basis(this.value)">
        <option value="income" ${metric==='income'?'selected':''}>% del ingreso</option>
        <option value="split" ${metric==='split'?'selected':''}>% del total usado</option>
        <option value="plan" ${metric==='plan'?'selected':''}>% del presupuesto</option>
      </select></div>
      ${!known?'<p class="ja-alert">Sin fechas suficientes. Consulta el mes para ver los importes reales.</p>':metric==='income'&&real[0]<=0?'<p class="ja-alert">Sin ingresos registrados en este periodo.</p>':''}
      <div class="ja-buckets">${names.map((n,i)=>{
        const used=actuals[i],target=goals[i],left=round(target-used);
        const ratio=metric==='split'?(known&&sum(actuals)>0?distributed[i]+'%':'—'):pc(used,metric==='plan'?target:real[0]);
        const status=!known?'Sin detalle':!target?'Sin presupuesto':i===3?(left<=0?'Meta cumplida':'Faltan '+cash(left)):left<0?'Exceso '+cash(-left):'Quedan '+cash(left);
        return `<button class="ja-bucket" style="--accent:${colors[i]}" onclick="abrirModalCat('${n}')" aria-label="${n}, ${ratio}, ver detalle">
          <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${glyphs[i]}"/></svg>${n}<b>${ratio}</b></span>
          <div><strong>${known?cash(used):'—'}</strong> <small>/ ${cash(target)}</small></div>
          ${bar(target,used,colors[i])}<small class="${left<0&&i!==3?'ja-over':''}">${status} <em>${pc(used,target)} del plan</em></small></button>`;
      }).join('')}</div>
      <div class="ja-budget-row"><div><span>${q?'Margen al cierre':'Margen previsto'} <b>${cash(margin)}</b></span><small>${q===2?'Incluye '+cash(carry)+' de la primera':isShared?(cloud?'Sincronizado · Neto de IESS':'Consultando plan…'):local?'Plan local':'Plan mensual'}</small></div><button class="ja-edit" onclick="JaegerHome.edit()">Editar plan</button></div>`;
    const jp=plan.groups[3].filter(r=>/fiducia viaje|programado caja|devolucion ahorro|viaje xtb|japon/.test(nE(r[0])));
    const jGoal=sum(jp.map(r=>val(r,q))),jActual=sum(jp.map(r=>actual(3,r[0])||0));
    eid('h-dev').innerHTML=`<button id="home-japan-card" onclick="abrirModalJapon()"></button>
      <details class="ja-panel ja-due"><summary>Por reservar · ${known?cash(round(balance-unreserved)):'—'}</summary>
      ${[['Japón',jGoal,jActual],...rows[2].map(r=>[r.nombre,r.presupuesto,r.actual]),...rows[3].filter(r=>!jp.some(j=>j[0]===r.nombre)&&r.presupuesto).map(r=>[r.nombre,r.presupuesto,r.actual])].map(([n,v,a])=>`<div class="ja-commit"><span>${esc(n)}</span><b>${known?cash(Math.max(0,round(v-a))):'—'}</b></div>`).join('')}
      ${plan.extraTarget&&!q?`<p class="ja-note">Japón · Base ${cash(jGoal)}. Con ${cash(plan.extraTarget)} de extras cobrados, ${cash(jGoal+plan.extraTarget)}.</p>`:''}
      <div class="ja-commit"><span>Saldo tras reservas</span><b>${known?cash(unreserved):'—'}</b></div><p class="ja-note">Saldo del mes menos lo pendiente de todas las partidas del periodo.  ${local?'Extras y utilidad de pinturas se suman al cobrarlos.':''}</p></details>
      <button id="home-paint-card" class="ja-panel" onclick="abrirModalPinturas()"></button>
      <div class="ja-strip ja-pair"><button onclick="abrirModalKpi('ahorro')" ${known?'':'disabled'}>Margen por partida ↗<b>${known?cash(sum(G.kpiAhorro.map(r=>r.sobrante))):'—'}</b></button><button onclick="abrirModalKpi('sobregasto')" ${known?'':'disabled'}>Sobregasto ↗<b>${known?cash(-sum(G.kpiSobregasto.map(r=>r.sobrante))):'—'}</b></button></div>`;
    japan(japanData);paint(paintData);
  }
  function goalSnapshot(d){
    if(!d)return null;
    if(!template)return d;
    const excluded=template?.exclusions||[],reserved=template?.reserved||{};
    const assignments=(d.asignaciones||[]).filter(a=>a.activo!==false&&!excluded.some(name=>nE(name)===nE(a.nombre))).map(a=>{
      const reservedKey=Object.keys(reserved).find(k=>nE(k)===nE(a.nombre));
      const withheld=reservedKey?reserved[reservedKey]:0;
      const available=Math.max(0,round((a.disponible??a.efectivo)-withheld));
      return {...a,efectivo:Math.min(a.efectivo,available),modo:withheld?'fixed':a.modo};
    });
    const totalActual=d.asignaciones?.length?sum([Number(d.totalManual)||0,...assignments.map(a=>a.efectivo)]):Number(d.totalActual??d.totalVinculado??0);
    const totalPresupuesto=template?.japanTarget||d.totalPresupuesto||0;
    return {...d,asignaciones:assignments,totalActual,totalPresupuesto,faltante:Math.max(0,round(totalPresupuesto-totalActual)),porcentaje:totalPresupuesto?totalActual*100/totalPresupuesto:0};
  }
  function japan(d){
    japanData=d;const el=eid('home-japan-card');if(!el||!plan)return;
    const snapshot=goalSnapshot(d);
    const amount=snapshot?.totalActual||0,goal=snapshot?.totalPresupuesto||0;
    if(snapshot&&eid('sb-j'))eid('sb-j').textContent='Japón · '+snapshot.porcentaje.toFixed(1)+'%';
    el.innerHTML=`<div class="ja-mountain" aria-hidden="true"></div><small>META DE VIAJE &nbsp; ↗</small><h2>Japón 2027</h2><b>${d?cash(amount):'—'} <small>de ${cash(goal)}</small></b>${bar(goal,amount,'#008877')}<small>${d&&goal?(100*amount/goal).toFixed(1)+' % de la meta':'Consultar asignaciones'}</small>`;
  }
  function paint(p){
    paintData=p;const el=eid('home-paint-card');if(!el)return;
    el.innerHTML=`<span><strong>Pinturas ↗</strong><small>${p?Math.round(p.vendidas)+' vendidas · Mes':'Consultar ventas'}</small></span><span><small>Utilidad</small><b>${p?cash(p.utilidad):'—'}</b></span>`;
  }
  function edit(){
    const editing=plan, month=data.mes, shared=online&&month.endsWith(' 27'), version=cloud?.revision;
    if(shared&&!cloud){sync();showToast('Actualizando tu plan…','ok');return}
    const box=document.createElement('dialog');box.className='ja-editor';
    const fields=(name,a,b)=>`<label><span>${esc(name)}</span>${[a,b].map((x,i)=>`<input aria-label="${esc(name)} quincena ${i+1}" type="number" min="0" max="9999999" step=".01" required inputmode="decimal" value="${x.toFixed(2)}">`).join('')}</label>`;
    box.innerHTML=`<form><header><h2>Plan de ${esc(data.mes)}</h2><button type="button" aria-label="Cerrar">×</button></header><section><p>${shared?'Se guardará solo este mes en Supabase. Tus movimientos se conservan.':'Los cambios se guardan en este navegador.'}</p>
      <div class="ja-cols"><b>Partida</b><b>1.ª mitad</b><b>2.ª mitad</b></div>${fields(netPay?'Ingreso neto':'Ingreso',...plan.income)}
      ${plan.groups.map((a,i)=>`<h3>${names[i]}</h3>${a.map(r=>fields(...r)).join('')}`).join('')}
      <label class="ja-import" ${online?'hidden style="display:none"':''}>Importar plan anual<input type="file" accept=".json"></label></section>
      <footer><output aria-live="polite"></output><button type="submit">Guardar plan</button></footer></form>`;
    document.body.append(box);box.onclose=()=>box.remove();box.querySelector('header button').onclick=()=>box.close();
    const inputs=[...box.querySelectorAll('input[type=number]')], result=box.querySelector('output');
    const draft=()=>{const copy=structuredClone(editing);let i=0;const next=()=>inputs[i++].valueAsNumber;copy.income=[next(),next()];copy.groups.flat().forEach(r=>{r[1]=next();r[2]=next()});return copy};
    box.oninput=()=>{const p=draft();result.textContent=check(p)?'Margen '+cash(sum(p.income)-sum(p.groups.flat().map(r=>val(r,0)))):'Revisa los importes'};box.oninput();
    box.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const p=draft(), btn=box.querySelector('[type=submit]');
      if(!check(p)||btn.disabled)return;
      btn.disabled=true;result.textContent='Guardando…';
      try{
        if(shared){
          const r=await gsRun('guardarPlanMensual',[month,version,p]);
          if(r?.conflict){
            await sync();result.textContent='El plan cambió. Cierra y vuelve a abrir.';return;
          }
          if(!r?.ok||!check(r.months?.[month]))throw Error();
          cloud=r;
        }else save(month,p);
        box.close();draw(data);showToast(shared?'Plan sincronizado':'Plan local guardado','ok');
      }catch{result.textContent='No se confirmó el guardado';btn.disabled=false}
    };
    box.querySelector('input[type=file]').onchange=async e=>{
      try{const p=JSON.parse(await e.target.files[0].text());if(!check(p))throw Error();save('template',p);box.close();draw(data);showToast('Plan anual importado · '+p.year,'ok')}catch{result.textContent='Archivo no válido'}
    };
    box.showModal();
  }
  // Only the plan scenario uses budget targets. Never mutate the recorded series.
  function flowView(d){
    const panel=eid('flow-mode');
    if(!panel)return d;
    panel.replaceChildren();
    if(!template||template.year!==d.year)return d;
    const project=projectionYear===d.year;
    panel.innerHTML='<div class="ja-tabs" role="group" aria-label="Escenario de flujo"><button aria-pressed="'+!project+'">'+(window.jaegerPreviewPlan?'Ejemplo':'Registrado')+'</button><button aria-pressed="'+project+'">Según plan</button></div>'+
      (project?'<p class="ja-note mb14">Proyección de enero a diciembre con el saldo inicial del año y tus presupuestos mensuales. No incluye movimientos reales ni extras.</p>':'');
    panel.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{
      projectionYear=i?d.year:null;renderFlujo(d);
      panel.querySelectorAll('button')[i].focus({preventScroll:true});
    });
    if(!project)return d;
    const output=structuredClone(d);
    const series=Object.fromEntries(output.filas.map(r=>[r.label,r.valores]));
    let opening=series['SALDO INICIAL'][0];
    const months='Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre'.split(' ');
    for(let i=0;i<12;i++){
      const saved=savedMonth(months[i]+' '+String(d.year).slice(-2));
      const p=check(saved)&&saved.year===d.year?saved:template;
      const income=sum(p.income),costs=p.groups.map(a=>sum(a.map(r=>val(r,0))));
      const outgoing=sum(costs), net=round(income-outgoing);
      for(const r of output.filas)r.valores[i]=0;
      series['SALDO INICIAL'][i]=opening;
      series.SUELDO[i]=series['TOTAL INGRESOS'][i]=income;
      names.forEach((n,g)=>series[n.toUpperCase()][i]=costs[g]);
      series['TOTAL EGRESOS'][i]=outgoing;
      series['FLUJO OPERATIVO'][i]=net;
      opening=round(opening+net);
      series['FLUJO DE CAJA ACUMULADO'][i]=opening;
    }
    output.filas.forEach(r=>r.total=r.label==='SALDO INICIAL'?r.valores[0]:r.label==='FLUJO DE CAJA ACUMULADO'?opening:sum(r.valores));
    output.cashAvailable=opening;
    output.totalThrough=output.meses[11];
    return output;
  }
  function flow(d){
    const el=eid('flow-close');
    const select=el.querySelector('select');
    const values=name=>d.filas.find(r=>r.label===name)?.valores||[];
    const initial=values('SALDO INICIAL'),closing=values('FLUJO DE CAJA ACUMULADO'),operating=values('FLUJO OPERATIVO'),adjust=values('AJUSTES DE SALDO');
    const index=select?.selectedIndex??(d.year===new Date().getFullYear()?new Date().getMonth():0);
    el.innerHTML='<div class="ja-heading"><h2>Cierre del mes</h2><select class="ms" aria-label="Mes de cierre">'+d.meses.map((m,i)=>'<option value="'+i+'">'+esc(m)+' '+Number(d.year)+'</option>').join('')+'</select></div><div class="flow-math"></div><p class="ja-note" aria-live="polite"></p>';
    const month=el.querySelector('select');
    month.selectedIndex=index;
    function update(){
      const i=month.selectedIndex,next=i===11?'Ene '+(d.year+1):d.meses[i+1]+' '+d.year;
      const parts=[['Saldo inicial',initial[i]],['Flujo operativo',operating[i]]];
      if(adjust[i])parts.push(['Ajustes de saldo',adjust[i]]);
      parts.push(['Flujo acumulado',closing[i]]);
      el.querySelector('.flow-math').innerHTML=parts.map(([name,v])=>'<div><span>'+name+'</span><b>'+cash(v)+'</b></div>').join('');
      el.querySelector('p').textContent='Saldo inicial de '+next+' · '+cash(closing[i]);
    }
    month.onchange=update;update();
  }
  return {flowView,payWindows:year=>template?.year===year?template.payWindows||[]:[],category:n=>detail[names.indexOf(n)],flow,draw,paint,japan,goalSnapshot,edit,period(i){q=i;render();eid('h-ing-card').querySelectorAll('.ja-tabs button')[i].focus({preventScroll:true})},basis(value){metric=value;render();eid('h-cats').querySelector('select').focus({preventScroll:true})}};
})();
