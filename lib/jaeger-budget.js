const {restRequest}=require('./jaeger-supabase-cache');
const amount=n=>Number.isFinite(n)&&n>=0&&n<1e7&&Math.abs(n*100-Math.round(n*100))<1e-6;
function valid(p){
 return p?.year===2027&&p.netPay===true&&Array.isArray(p.income)&&p.income.length===2&&p.income.every(amount)
   &&Array.isArray(p.groups)&&p.groups.length===4&&p.groups.every(g=>Array.isArray(g)&&g.length<=120&&g.every(
     row=>Array.isArray(row)&&row.length===3&&typeof row[0]==='string'&&row[0].length<=120&&amount(row[1])&&amount(row[2])
   ));
}
async function budgetRequest(fn,args){
 const payload={p_year:2027};
 if(fn==='guardarPlanMensual'){
   const [scope,revision,plan]=args;
   if(!valid(plan)||!Number.isSafeInteger(revision)||revision<1||typeof scope!=='string'||!/^[A-Za-z]+ 27$/.test(scope)){
     return {ok:false,error:'Revisa el mes y los importes.'};
   }
   // Preserve private annual settings. Only the two income and category amounts can be edited.
   const current=await budgetRequest('getPlanAnual',[]);
   if(current.revision!==revision)return {ok:false,conflict:true};
   payload.p_plan={...current.template,income:plan.income,groups:plan.groups};
   payload.p_scope=scope;
   payload.p_revision=revision;
 }
 const result=await restRequest('rpc/jaeger_budget_year',{method:'POST',body:JSON.stringify(payload)});
 const data=JSON.parse(result.text||'null');
 if(data?.conflict)return {ok:false,conflict:true};
 if(!data?.revision||!valid(data.template))throw Error('Plan no disponible');
 return {ok:true,revision:data.revision,months:data.months,template:data.template};
}
module.exports={budgetRequest,valid};
