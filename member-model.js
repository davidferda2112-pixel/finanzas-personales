(function(root){
  'use strict';
  const groups=['Necesidades','Deseos','Deudas','Ahorros'];
  const defaults=[['Vivienda','Alimentación','Transporte','Servicios básicos','Salud'],['Salidas','Ocio','Compras'],['Tarjeta de crédito','Préstamo personal'],['Emergencias','Ahorro general']];
  const palette=['#1765de','#6544d7','#cb407d','#ce5308','#00806d','#173049'];
  const colors=['#6544d7','#0962ee','#8742d4','#cf422f','#00866d'];
  const empty=()=>({name:'',colors:colors.slice(),categories:[],goals:[],cards:[],accounts:[],entries:[],budgets:{}});
  function check(ok,msg='Revisa los campos.'){if(!ok)throw new Error(msg);}
  const label=s=>typeof s==='string'&&s.trim()&&s.length<=80;
  const color=c=>typeof c==='string'&&/^#[\da-f]{6}$/i.test(c);
  const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=9999999999;
  const month=m=>/^20\d\d-(0[1-9]|1[0-2])$/.test(m);
  function date(s){
    return typeof s==='string'&&s.length===10&&month(s.slice(0,7))&&/^\d{4}-\d\d-\d\d$/.test(s)&&
      Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  }
  function validate(d){
    check(d&&label(d.name)&&Array.isArray(d.colors)&&d.colors.length===5&&d.colors.every(color));
    const ids=new Set();
    for(const name of ['categories','accounts','cards','goals','entries']){
      check(Array.isArray(d[name]));
      for(const r of d[name]){
        check(r&&typeof r.id==='string'&&/^[a-f0-9-]{36}$/.test(r.id)&&!ids.has(r.id)&&label(r.name));
        ids.add(r.id);
      }
    }
    const cats=new Map(),names=new Set();
    d.categories.forEach(c=>{
      check([0,1,2,3].includes(c.group)&&money(c.amount));
      const key=c.group+'-'+c.name.trim().toLowerCase();
      check(!names.has(key),'Ya existe esa subcategoría en este grupo.');
      names.add(key);cats.set(c.id,c);
    });
    check(d.budgets&&typeof d.budgets==='object'&&!Array.isArray(d.budgets));
    for(const [m,values] of Object.entries(d.budgets)){
      check(month(m)&&values&&typeof values==='object'&&!Array.isArray(values));
      for(const [id,v] of Object.entries(values))check(cats.has(id)&&money(v));
    }
    const accounts=new Map(d.accounts.map(a=>[a.id,a]));
    const cards=new Map(d.cards.map(c=>[c.id,c]));
    const goals=new Set(d.goals.map(g=>g.id));
    d.goals.forEach(g=>check(money(g.target)&&g.target>0&&money(g.amount)&&(!g.date||date(g.date))));
    d.accounts.forEach(a=>check(['asset','debt'].includes(a.type)&&money(a.amount)));
    d.cards.forEach(c=>check(['visa','mastercard','amex','other'].includes(c.network)&&typeof c.last==='string'&&/^\d{4}$/.test(c.last)&&
      [c.cut,c.due].every(n=>Number.isInteger(n)&&n>=1&&n<=31)&&money(c.amount)&&color(c.color)));
    const charges=new Map();
    for(const e of d.entries){
      check(date(e.date)&&money(e.amount)&&e.amount>0&&typeof e.note==='string'&&e.note.length<=300);
      check(['income','expense','saving','charge','payment'].includes(e.kind));
      const cat=cats.get(e.category);
      if(e.kind==='income'||e.kind==='charge')check(!e.category);
      else check(cat&&(e.kind==='saving'?cat.group===3:cat.group!==3),'Selecciona una subcategoría válida.');
      check(!e.goal||(e.kind==='saving'&&goals.has(e.goal)),'Hay movimientos asociados a esa meta.');
      check(!e.account||((e.kind==='saving'||e.kind==='expense')&&accounts.get(e.account)?.type===(e.kind==='saving'?'asset':'debt')),'Revisa la cuenta vinculada.');
      if(e.kind==='charge'||e.kind==='payment')check(cards.has(e.card)&&month(e.period),'Selecciona la tarjeta y el mes.');
      else check(!e.card);
      if(e.kind==='charge')charges.set(e.id,e);
      check(!e.charge||e.kind==='payment');
    }
    const paid=new Map();
    for(const e of d.entries)if(e.charge){
      const c=charges.get(e.charge);
      check(c&&c.card===e.card,'El cargo tiene abonos asociados o pertenece a otra tarjeta.');
      paid.set(c.id,(paid.get(c.id)||0)+e.amount);
      check(paid.get(c.id)<=c.amount,'El abono supera lo pendiente del cargo.');
    }
    for(const a of d.accounts)if(a.type==='debt')check(accountValue(d,a)>=0,'El pago supera el saldo de la deuda.');
    return d;
  }
  function sum(list,field){return list.reduce((n,x)=>n+field(x),0);}
  const delta=e=>e.kind==='charge'?0:e.kind==='income'?e.amount:-e.amount;
  const cash=(d,through)=>sum(d.entries.filter(e=>!through||e.date.slice(0,7)<=through),delta);
  const accountValue=(d,a)=>a.amount+sum(d.entries.filter(e=>e.account===a.id),e=>a.type==='asset'?e.amount:-e.amount);
  const cardValue=(d,c)=>c.amount+sum(d.entries.filter(e=>e.card===c.id),e=>e.kind==='charge'?e.amount:-e.amount);
  const progress=(d,g)=>g.amount+sum(d.entries.filter(e=>e.goal===g.id),e=>e.amount);
  const budget=(d,c,m)=>d.budgets[m]?.[c.id]??c.amount;
  function totals(d,m){
    const rows=d.entries.filter(e=>e.date.slice(0,7)===m&&e.kind!=='charge');
    const spent=new Map();
    for(const e of rows)spent.set(e.category,(spent.get(e.category)||0)+e.amount);
    const income=sum(rows.filter(e=>e.kind==='income'),e=>e.amount);
    const use=groups.map((_,i)=>sum(d.categories.filter(c=>c.group===i),c=>spent.get(c.id)||0));
    const out=use.reduce((a,b)=>a+b,0);
    const close=cash(d,m);
    return {income,out,use,spent,close,open:close-income+out};
  }
  function cycle(c,dateString){
    const [year,month,day]=dateString.split('-').map(Number);
    const at=(m,day)=>new Date(Date.UTC(year,m,Math.min(day,new Date(Date.UTC(year,m+1,0)).getUTCDate())));
    const now=at(month-1,day);
    const end=at(month-1, c.cut)<now?month:month-1;
    const cut=at(end,c.cut);
    const due=at(end,c.due)>cut?at(end,c.due):at(end+1,c.due);
    return {cut:cut.toISOString().slice(0,10),due:due.toISOString().slice(0,10),days:(due-now)/86400000};
  }
  const model={groups,defaults,palette,colors,empty,validate,sum,delta,cash,accountValue,cardValue,progress,budget,totals,cycle};
  if(typeof module!=='undefined')module.exports=model;
  else root.MemberFinance=model;
})(globalThis);
