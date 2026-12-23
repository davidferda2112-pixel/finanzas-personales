const test=require('node:test');
const assert=require('node:assert/strict');
const {transformSource,withOpening}=require('../lib/jaeger-supabase-read');
const flow=source=>transformSource('getFlujoCaja',[],source).data;
const values=(d,label)=>d.filas.find(r=>r.label===label).valores;
const accumulated='FLUJO DE CAJA ACUMULADO';
const opening='SALDO INICIAL';
function prior(start){
 return {cashFlow:[{label:opening,monthly_values:[start]},{label:'SUELDO',monthly_values:[25]}],
 movementTotals:[{month_number:12,kind:'deseo',amount:25}]};
}
for (const amount of [-36.25,0,110.50]) test('Cierre 2026 a enero de 2027 con saldo '+amount,()=>{
 const movements=Array.from({length:12},(_,i)=>[
  {month_number:i+1,kind:'ingreso',subcategory:'Sueldo',amount:650},
  {month_number:i+1,kind:'necesidad',amount:300},
  {month_number:i+1,kind:'deuda',amount:50},
  {month_number:i+1,kind:'ahorro',amount:290},
  {month_number:i+1,kind:'deseo',amount:500,funding_source:'savings'}
 ]).flat();
 const src=withOpening({...prior(111),month:'Enero 27',movementTotals:movements},2027,[prior(amount)]);
 const d=flow(src);assert.equal(d.year,2027);
 for(let i=0;i<12;i++){
  assert.equal(values(d,opening)[i],+(amount+10*i).toFixed(2));
  assert.equal(values(d,accumulated)[i],+(amount+10*(i+1)).toFixed(2));
  assert.equal(values(d,'TOTAL INGRESOS')[i],650);
 }
 assert.equal(transformSource('getMesData',[],src).vistaGeneral.saldoInicial.actual,amount);
 assert.equal(transformSource('getMovimientosMes',[],src).saldoBase,amount);
 const next=flow(withOpening({},2028,[prior(amount),src]));
 assert.equal(values(next,opening)[0],+(amount+120).toFixed(2));
});
test('La conciliación se aplica una vez y permanece en meses sin movimientos',()=>{
 const base={...prior(-45),cashObservation:{month:'Octubre 26',amount:155.50,reference_flow:0}};
 const result=flow(base);
 assert.equal(values(result,accumulated)[11],110.50);
 const january=flow(withOpening({cashObservation:base.cashObservation},2027,[base]));
 assert.deepEqual(values(january,accumulated),Array(12).fill(110.50));
 assert.equal(values(january,'TOTAL INGRESOS')[0],0);
});
test('Un déficit se traslada y una corrección del año anterior recalcula el siguiente',()=>{
 const base=prior(10);
 const next=()=>flow(withOpening({movementTotals:[{kind:'deseo',amount:20,month_number:1}]},2027,[base]));
 assert.equal(values(next(),opening)[1],-10);
 base.movementTotals[0].amount=15;
 assert.equal(values(next(),opening)[1],0);
});
