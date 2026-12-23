-- One private yearly template plus month overrides. No writes to the ledger.
create or replace function public.jaeger_budget_year(
 p_year integer, p_scope text default null, p_revision integer default null, p_plan jsonb default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 k text := 'budget.year.' || p_year;
 state jsonb;
 base jsonb;
 m record;
 item record;
 rev integer;
begin
 if p_year is null or p_year < 2027 or p_year > 2099 then raise exception 'Invalid budget year'; end if;
 if p_scope is not null then perform pg_catalog.pg_advisory_xact_lock(519837,p_year); end if;
 select setting_value into state from jaeger.system_settings where setting_key=k;
 if p_scope is null then
   return coalesce(state, '{"revision":0,"months":{}}'::jsonb);
 end if;
 rev := coalesce((state->>'revision')::integer,0);
 if p_revision is distinct from rev then return jsonb_build_object('conflict',true); end if;
 if p_plan is null or p_plan->>'year' is distinct from p_year::text or
    jsonb_array_length(p_plan->'groups') is distinct from 4 or
    jsonb_array_length(p_plan->'income') is distinct from 2 then raise exception 'Invalid budget'; end if;
 if p_scope='template' then
   if (select count(*) from jaeger.months where year=p_year) <> 12 then raise exception 'Incomplete year'; end if;
   if rev=0 and exists(select 1 from jaeger.monthly_plan_items i join jaeger.months x using(month_key) where x.year=p_year)
     then raise exception 'Existing plan requires reconciliation'; end if;
 else
   if rev=0 or not exists(select 1 from jaeger.months where year=p_year and month_key=p_scope)
     then raise exception 'Unknown month'; end if;
 end if;
 base := state->'template';
 if base is not null and (
    (select jsonb_agg(jsonb_path_query_array(g,'$[*][0]') order by n) from jsonb_array_elements(base->'groups') with ordinality a(g,n))
    is distinct from
    (select jsonb_agg(jsonb_path_query_array(g,'$[*][0]') order by n) from jsonb_array_elements(p_plan->'groups') with ordinality a(g,n))
 ) then raise exception 'Budget categories changed'; end if;
 state := coalesce(state,'{"months":{}}'::jsonb) || jsonb_build_object('revision',rev+1);
 if p_scope='template' then state := jsonb_set(state,'{template}',p_plan);
 else state := jsonb_set(state,array['months',p_scope],p_plan); end if;
 for m in select month_key from jaeger.months where year=p_year and
    (month_key=p_scope or (p_scope='template' and not ((state->'months') ? month_key)))
 loop
   for item in
     select 'ingreso' as kind,'Sueldo' as title, (p_plan#>>'{income,0}')::numeric+(p_plan#>>'{income,1}')::numeric as amount,1 as pos
     union all
     select (array['necesidad','deseo','deuda','ahorro'])[n],r->>0,(r->>1)::numeric+(r->>2)::numeric,(n*1000+i)::integer
     from jsonb_array_elements(p_plan->'groups') with ordinality a(g,n),
          jsonb_array_elements(g) with ordinality b(r,i)
   loop
     if item.amount is null or item.amount<0 or item.amount<>round(item.amount,2) then raise exception 'Invalid amount'; end if;
     if rev=0 then
       insert into jaeger.monthly_plan_items(month_key,section,name,budget,actual,remaining,source_row_number,source_kind)
       values(m.month_key,item.kind,item.title,item.amount,0,item.amount,item.pos,'supabase');
     else
       update jaeger.monthly_plan_items set budget=item.amount,remaining=item.amount-actual,updated_at=now(),row_version=row_version+1
        where month_key=m.month_key and section=item.kind and name=item.title and source_kind='supabase' and source_row_number=item.pos;
       if not found then raise exception 'Missing budget row'; end if;
     end if;
   end loop;
 end loop;
 insert into jaeger.system_settings(setting_key,setting_value,description) values(k,state,'Plan anual por quincenas')
 on conflict(setting_key) do update set setting_value=excluded.setting_value,updated_at=now();
 return state;
end;
$$;
revoke all on function public.jaeger_budget_year(integer,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.jaeger_budget_year(integer,text,integer,jsonb) to service_role;
notify pgrst, 'reload schema';
