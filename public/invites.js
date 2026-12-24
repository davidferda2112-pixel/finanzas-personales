(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const status=el('invite-feedback'),list=el('pending-invites');
  async function request(op,id){
    const response=await fetch('/api/espacio',{method:'POST',headers:{'Content-Type':'application/json','X-Jaeger-Space':'1','X-App-Key':localStorage.getItem('jaeger_access_key')||''},body:JSON.stringify({op,id})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    return result;
  }
  function failure(e){status.textContent=e.message||'No se pudo confirmar la operación.';}
  let ticket=0;
  window.loadInvitations=async function(){
    const seq=++ticket;
    try{
      const result=await request('list');
      if(seq!==ticket)return;
      list.textContent=result.invites.length?'Pendientes':'Sin invitaciones pendientes';
      for(const i of result.invites){
        const row=document.createElement('div'),button=document.createElement('button');
        row.className='invite-row';
        row.textContent=i.id.slice(0,6)+' · Vence el '+new Date(i.expires).toLocaleDateString('es-EC');
        button.type='button';button.className='btn bgh';button.textContent='Anular';
        button.onclick=async()=>{
          if(!confirm('¿Anular esta invitación?'))return;
          button.disabled=true;
          try{
            const r=await request('revoke',i.id);
            if(el('new-invite').dataset.code===i.id)clearLink();
            status.textContent=r.revoked?'Invitación anulada.':'El enlace ya no está pendiente.';
            await window.loadInvitations();
          }catch(e){failure(e);button.disabled=false;}
        };
        row.append(button);list.append(row);
      }
    }catch(e){failure(e);}
  };
  function clearLink(){
    el('invite-link').value='';el('new-invite').hidden=true;status.textContent='';
  }
  new MutationObserver(()=>{if(!el('mov-config').classList.contains('open'))clearLink();}).observe(el('mov-config'),{attributes:true,attributeFilter:['class']});
  el('create-invite').onclick=async function(){
    this.disabled=true;clearLink();
    try{
      const invite=await request('invite');
      el('new-invite').dataset.code=invite.id;
      el('invite-link').value=location.origin+'/espacio.html#invitar='+invite.token;
      el('new-invite').hidden=false;
      status.textContent='Invitación '+invite.id.slice(0,6)+'. Copia el enlace antes de cerrar.';
      await window.loadInvitations();
    }catch(e){failure(e);}finally{this.disabled=false;}
  };
  el('copy-invite').onclick=async()=>{
    try{await navigator.clipboard.writeText(el('invite-link').value);status.textContent='Enlace copiado.';}
    catch{el('invite-link').select();status.textContent='Copia el enlace seleccionado.';}
  };
  el('owner-exit').onclick=()=>{
    if(!confirm('¿Cerrar sesión? Para volver a entrar necesitarás tu clave personal.'))return;
    for(const k of Object.keys(localStorage))if(k.startsWith('js_'))localStorage.removeItem(k);
    localStorage.removeItem('jaeger_access_key');
    location.replace('/espacio.html');
  };
  function check(){if(!localStorage.getItem('jaeger_access_key'))location.replace('/espacio.html');}
  window.addEventListener('storage',e=>{if(e.key==='jaeger_access_key')check();});
  window.addEventListener('pageshow',e=>{if(e.persisted)check();});
})();
