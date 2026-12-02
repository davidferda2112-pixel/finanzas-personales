-- Provide the same twelve card months and six calculated concepts as 2026.
-- No imported history is copied: the existing effective view supplies the
-- per-card rows, charges, payments and deferred balances for every month.
insert into jaeger.months (month_key, year, month_number, starts_on)
select
  (array['Enero','Febrero','Marzo','Abril','Mayo','Junio',
         'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'])[n] || ' 27',
  2027, n, make_date(2027, n, 1)
from generate_series(1, 12) n
on conflict (month_key) do nothing;

-- The 2026 view starts each imported year from its own January baseline.
-- For 2027 only, use the live December 2026 rotating balance as January's
-- opening value. Later 2026 payments then remain reflected automatically.
do $$
declare
  v_view text := pg_catalog.pg_get_viewdef('jaeger.card_history_effective'::regclass, true);
  v_opening text := 'case when p.year_number = 2027 and p.month_number = 1 and p.base_previous = 0 then '
    || 'coalesce((select round(max(p26.base_previous) filter (where p26.month_number = 1) '
    || '+ sum(p26.charges - p26.payments_rotative), 2) from prepared p26 '
    || 'where p26.card_code = p.card_code and p26.year_number = 2026), 0) '
    || 'else p.base_previous end';
  v_previous constant text := 'round(p.base_previous, 2) AS previous_balance';
  v_rotative constant text := 'round(p.base_previous + p.charges - p.payments_rotative, 2) AS rotative';
begin
  if pg_catalog.strpos(v_view, v_previous) = 0 or pg_catalog.strpos(v_view, v_rotative) = 0 then
    raise exception 'Card history calculation changed; 2027 continuation needs review';
  end if;
  v_view := pg_catalog.replace(v_view, v_previous,
    'round(' || v_opening || ', 2) AS previous_balance');
  v_view := pg_catalog.replace(v_view, v_rotative,
    'round((' || v_opening || ') + p.charges - p.payments_rotative, 2) AS rotative');
  execute 'create or replace view jaeger.card_history_effective with (security_invoker = true) as ' || v_view;
end;
$$;
