const {test}=require('node:test');
const assert=require('node:assert/strict');
const {database}=require('./helpers/database.cjs');
const {transformSource,withOpening}=require('../lib/jaeger-supabase-read');
const fs=require('node:fs');
const path=require('node:path');
test('RPC de Supabase en PostgreSQL local separa años y comparte el cierre con Inicio, Flujo e Historial',async()=>{
 const db=await database();
 try{
  await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261102220000_card_payment_history_running_balance.sql'),'utf8'));
  await db.exec(`insert into jaeger.months values ('Diciembre 26',2026,12,'2026-12-01'),('Enero 27',2027,1,'2027-01-01');
    insert into jaeger.cash_flow_rows values (1,1,1,'SALDO INICIAL','[5.25]',5.25);
    insert into jaeger.financial_movements (economic_month,cash_month,kind,subcategory,amount,transaction_date) values
    ('Diciembre 26','Diciembre 26','ingreso','Sueldo',100,'2026-12-23'),
    ('Enero 27','Enero 27','ingreso','Sueldo',250,'2027-01-02'),
    ('Enero 27','Enero 27','deseo','Comida Fuera',11,'2027-01-16');`);
  async function read(fn,month){
    return (await db.query('select public.jaeger_native_read_source($1,$2::jsonb) as data',[fn,JSON.stringify([month])])).rows[0].data;
  }
  const dec=await read('getFlujoCaja','Diciembre 26');
  const january=async fn=>transformSource(fn,['Enero 27'],withOpening(await read(fn,'Enero 27'),2027,[dec]));
  const f=(await january('getFlujoCaja')).data;
  const row=n=>f.filas.find(x=>x.label===n).valores;
  assert.equal(row('SALDO INICIAL')[0],105.25);
  assert.equal(row('FLUJO DE CAJA ACUMULADO')[0],344.25);
  assert.equal(row('SALDO INICIAL')[1],344.25);
  const home=await january('getMesData');
  assert.equal(home.vistaGeneral.saldoFinal.actual,344.25);
  assert.equal(home.periods[0]['ingreso|sueldo'],250);
  assert.equal(home.periods[1]['deseo|comida fuera'],11);
  assert.equal((await january('getMovimientosMes')).data[0].saldoDespues,344.25);
 }finally{await db.close()}
});
