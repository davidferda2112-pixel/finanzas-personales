const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

test('Inicio usa el mes completo y Japón cuenta Capital Terreno y solo $200 de Mayers',()=>{
  const template={year:2026,income:[500,500],groups:[
    [['Comida',50,50]],[],[],[['Programado Caja',30,30]]
  ],exclusions:['Capital Terreno'],reserved:{'Préstamo Mayers':200},japanTarget:5000};
  const elements=new Map();
  const eid=id=>{
    if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:''});
    return elements.get(id);
  };
  const context={
    window:{location:{protocol:'file:'}},
    document:{addEventListener(){}},
    localStorage:{getItem(key){return key==='jaeger.demo.v1.template'?JSON.stringify(template):null},setItem(){}},
    G:{},
    eid,
    structuredClone,
    Date,
    fmt:n=>'$'+Number(n).toFixed(2),
    hEsc:s=>String(s),
    nE:s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  };
  const source=fs.readFileSync(path.join(__dirname,'../public/home.js'),'utf8');
  const home=vm.runInNewContext(source+';JaegerHome',context);
  home.draw({
    mes:'Diciembre 26',
    vistaGeneral:{saldoFinal:{actual:127.24},saldoInicial:{actual:-10.5}},
    ingresos:{totalActual:280},
    necesidades:{items:[{nombre:'Comida',presupuesto:100,actual:70}]},
    deseos:{items:[]},deudas:{items:[]},
    ahorros:{items:[{nombre:'Programado Caja',presupuesto:60,actual:20}]}
  });
  const screen=['h-hero','h-ing-card','h-cats','h-dev'].map(id=>eid(id).innerHTML).join(' ');
  assert.match(screen,/Ingresos<\/small><b>\$280\.00/);
  assert.match(screen,/25%/);
  for(const phrase of ['Saldo inicial','quincena','Por reservar','Editar plan','del plan','Margen al cierre']){
    assert.equal(screen.includes(phrase),false,phrase);
  }
  const goal={totalManual:0,totalPresupuesto:5000,asignaciones:[
    {nombre:'Otros ahorros',activo:true,efectivo:1450.96,disponible:1450.96},
    {nombre:'Capital Terreno',activo:true,efectivo:800,disponible:800,modo:'full'},
    {nombre:'Préstamo Mayers',activo:true,efectivo:200,disponible:400,modo:'fixed'}
  ]};
  const result=home.goalSnapshot(goal);
  assert.equal(result.totalActual,2450.96);
  assert.equal(result.asignaciones.find(a=>a.nombre==='Préstamo Mayers').efectivo,200);
  assert.equal(result.asignaciones.find(a=>a.nombre==='Capital Terreno').efectivo,800);

  const output={textContent:''},closeButton={},form={};
  const inputs=[1000,100,60].map(valueAsNumber=>({valueAsNumber,validity:{valid:true}}));
  const dialog={
    querySelector(selector){
      if(selector==='header button')return closeButton;
      if(selector==='output')return output;
      if(selector==='form')return form;
      return null;
    },
    querySelectorAll(){return inputs;},
    showModal(){},close(){},remove(){}
  };
  context.document.createElement=()=>dialog;
  context.document.body={append(){}};
  home.edit();
  assert.equal(output.textContent,'Total mensual $1000.00');
});
