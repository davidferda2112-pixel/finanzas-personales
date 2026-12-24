const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSource } = require('../lib/jaeger-supabase-read');
const app = fs.readFileSync(require.resolve('../public/app.js'), 'utf8');

test('Historial presenta los saldos consecutivos sin volver a restar fondos de ahorros', () => {
  const result = transformSource('getMovimientosMes', ['Diciembre 26'], {
    month: 'Diciembre 26', cashFlow: [],
    movements: [
      {kind:'necesidad', amount:20, funded_amount:5, transaction_date:'2026-12-02'},
      {kind:'ingreso', amount:105.11, transaction_date:'2026-12-01'},
      {kind:'ahorro', amount:30, transaction_date:'2026-12-03'}
    ]
  });
  const [saving, expense, income] = result.data;
  assert.equal(income.saldoAntes, result.saldoBase);
  assert.equal(expense.saldoAntes, income.saldoDespues);
  assert.equal(expense.saldoDespues, Number((expense.saldoAntes-15).toFixed(2)));
  assert.equal(saving.saldoAntes, expense.saldoDespues);
  assert.equal(saving.saldoDespues, Number((saving.saldoAntes-30).toFixed(2)));
});

test('Cambiar de tarjeta descarta cargos tardíos y mantiene enero como mes de abono', async () => {
  const G = {tarjetas:[{id:'visa'},{id:'amex'}], tcIdx:0, tcMesActual:'Diciembre 26'};
  const pending = [], rendered = [];
  const env = {G, eid:()=>({}), mesSiguienteNombre:()=> 'Enero 27',
    gsRun:(fn,args)=>new Promise(resolve=>pending.push({args,resolve})),
    renderMovsTdc:()=>rendered.push(G._tdcMovsReadyKey)};
  vm.runInNewContext(app.slice(app.indexOf('function loadMovsTdc(){'), app.indexOf('function renderMovsTdc(){')), env);
  env.loadMovsTdc();
  G.tcIdx=1;
  env.loadMovsTdc();
  assert.equal(pending[3].args[0], 'Enero 27');
  assert.equal(pending[3].args[1], 'amex');
  for(const i of [2,3,0,1])pending[i].resolve({ok:true,data:[i]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(rendered,['amex|Diciembre 26']);
  assert.deepEqual(G.tdcMovs,[2]);
  assert.deepEqual(G.tdcMovsAplicados,[3]);
});

test('El carrusel recorre las tres tarjetas deslizando y distingue tocar de deslizar', () => {
  const G = {tarjetas:[{},{},{}],tcIdx:0};
  const handlers = {};
  let opens = 0;
  const wallet = {clientWidth:400,getBoundingClientRect:()=>({left:0}),setPointerCapture(){},
    classList:{remove(){},add(){}},style:{removeProperty(){},setProperty(){}},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const env = {G, eid:()=>wallet, selectTarjeta:i=>{G.tcIdx=i;}, abrirModalTDC:()=>opens++};
  vm.runInNewContext(app.slice(app.indexOf('function configurarDeslizamientoTarjetas(){'),app.indexOf('function selectTarjeta(i){')),env);
  env.configurarDeslizamientoTarjetas();
  function swipe(dx,dy=0){
    const e={isPrimary:true,button:0,pointerId:1,clientX:200,clientY:80};
    handlers.pointerdown(e);
    handlers.pointermove({...e,clientX:200+dx,clientY:80+dy});
    handlers.pointerup({...e,clientX:200+dx,clientY:80+dy});
    return G.tcIdx;
  }
  assert.deepEqual([-80,-80,-80,80,-80].map(dx=>swipe(dx)),[1,2,0,2,0]);
  assert.equal(swipe(45,100),0);
  assert.equal(opens,0);
  swipe(0);
  assert.equal(opens,1);
});
