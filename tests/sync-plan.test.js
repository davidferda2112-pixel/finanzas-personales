const test=require('node:test'),assert=require('node:assert/strict');
const {database}=require('./helpers/database.cjs');
const fs=require('node:fs'),path=require('node:path');
test('Plan de 2027 privado, sincronizado y protegido frente a escrituras concurrentes',async()=>{
 const db=await database();
 try{
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261223223056_sync_budget_year.sql'),'utf8'));
 await db.exec("insert into jaeger.months select 'Mes '||n,2027,n,make_date(2027,n,1) from generate_series(1,12)n;");
 const budget={year:2027,income:[20,40],groups:[[['Servicio',4,5]],[],[],[]]};
 const run=async(scope,rev,p)=>(await db.query('select public.jaeger_budget_year(2027,$1,$2,$3::jsonb) as b',[scope,rev,JSON.stringify(p)||null])).rows[0].b;
 assert.equal((await run('template',0,budget)).revision,1);
 assert.equal((await db.query('select count(*)::int as n from jaeger.monthly_plan_items')).rows[0].n,24);
 budget.income[0]=30;
 assert.equal((await run('Mes 1',1,budget)).revision,2);
 assert.equal((await run('Mes 1',1,budget)).conflict,true);
 assert.equal((await run(null,null)).months['Mes 1'].income[0],30);
 assert.equal((await db.query("select budget from jaeger.monthly_plan_items where month_key='Mes 1' and section='ingreso'")).rows[0].budget, '70.00');
 assert.equal((await db.query("select has_function_privilege('anon','public.jaeger_budget_year(integer,text,integer,jsonb)','execute') as p")).rows[0].p,false);
 await assert.rejects(run('Mes 90',2,budget));
 assert.equal((await run(null,null)).revision,2);
 }finally{await db.close()}
});

test('El servidor exige la clave privada y valida los importes antes de guardar', async()=>{
 const api=require('../api/apps-script');
 const prev=process.env.APP_ACCESS_KEY;
 process.env.APP_ACCESS_KEY='local-test';
 try{
 const call=async(key,fn,args)=>{
   const res={setHeader(){},status(code){this.code=code;return this},json(x){return [this.code,x]}};
   return api({method:'POST',headers:{'x-app-key':key},body:{fn,args}},res);
 };
 assert.equal((await call('', 'getPlanAnual',[]))[0],401);
 assert.equal((await call('', 'guardarPlanMensual',[]))[0],401);
 const invalid=await call('local-test','guardarPlanMensual',['Enero 27',1,{year:2027,netPay:true,income:[1,-5],groups:[[],[],[],[]]}]);
 assert.equal(invalid[1].ok,false);
 }finally{if(prev===undefined)delete process.env.APP_ACCESS_KEY;else process.env.APP_ACCESS_KEY=prev}
});
