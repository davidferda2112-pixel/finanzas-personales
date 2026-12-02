-- The original Programado Caja catalog entry was renamed to Viaje XTB.
-- Both are separate active savings in the monthly plan. Restore the former
-- without changing existing movements, budgets or the Viaje XTB destination.
insert into jaeger.catalog_items (
  legacy_id, kind, name, state, balance_type, balance_id, balance_name,
  group_name, sort_order, source_kind, source_row_number
)
select
  'CAT-ahorro-programado-caja-restored', 'ahorro', 'Programado Caja', 'activo',
  'Activo', b.balance_id, b.name, b.group_name, 0, 'supabase',
  (select coalesce(max(source_row_number), 0) + 1 from jaeger.catalog_items)
from jaeger.balance_items b
where b.balance_id = '10101.04' and b.balance_type = 'Activo' and b.active
  and not exists (
    select 1 from jaeger.catalog_items c
    where c.kind = 'ahorro' and lower(btrim(c.name)) = lower('Programado Caja')
      and c.state = 'activo'
  );
