const crypto = require('crypto');
const { restRequest, stableStringify } = require('./jaeger-supabase-cache');

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const CARD_CONCEPTS = ['Saldo anterior', 'Consumos', 'Pagos / Créditos',
  'Total/ Saldo Rotativo', 'Saldo Diferido', 'Saldo Real'];

const SUPPORTED_READS = new Set([
  'getBootState', 'getInitialState',
  'getMesesDisponibles', 'getMesData', 'getMovimientosMes',
  'getPinturasMes', 'getViajeJapon', 'getFlujoCaja',
  'getBalanceGeneral', 'getTarjetasState', 'parseTarjetas',
  'getMovimientosTarjeta', 'getDesgloseSub',
  'getCatalogoFinanciero', 'getDiferidosTdc', 'getNotificaciones',
  'getConfiguracion'
]);

const EXTENDED_SOURCE_READS = new Set([
  'getCatalogoFinanciero', 'getDiferidosTdc', 'getNotificaciones'
]);

const CARD_SOURCE_READS = new Set([
  'getTarjetasState', 'parseTarjetas', 'getMovimientosTarjeta'
]);

async function getNativeReadStatus() {
  const result = await restRequest('rpc/jaeger_native_read_status', {
    method: 'POST', body: '{}'
  });
  const state = result.text ? JSON.parse(result.text) : {};
  return {
    enabled: state.enabled === true,
    fresh: state.fresh === true,
    state
  };
}

async function markNativeReadsStale(reason) {
  const result = await restRequest('rpc/jaeger_mark_native_reads_stale', {
    method: 'POST', body: JSON.stringify({ p_reason: String(reason || 'legacy_write').slice(0, 120) })
  });
  if (!result.ok) throw new Error(result.error || 'No se pudo invalidar la lectura nativa');
  return { ok: true, state: result.text ? JSON.parse(result.text) : {} };
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value) {
  const rounded = Math.round((number(value) + Number.EPSILON) * 100) / 100;
  return Math.abs(rounded) < 0.005 ? 0 : rounded;
}

function normalizedKey(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeMonth(value) {
  const parts = String(value || '').trim().replace(/\s+/g, ' ').split(' ');
  if (parts.length < 2) return String(value || '').trim();
  const raw = normalizedKey(parts[0]);
  const index = MONTHS.findIndex((month) => normalizedKey(month).startsWith(raw.slice(0, 3)));
  let year = String(parts[1]).replace(/\D/g, '');
  if (year.length === 4) year = year.slice(-2);
  if (year.length === 1) year = `0${year}`;
  return `${index >= 0 ? MONTHS[index] : parts[0]} ${year}`;
}

function monthOrder(value) {
  const month = normalizeMonth(value).split(' ');
  return (2000 + number(month[1])) * 12 + MONTHS.indexOf(month[0]);
}

function nextMonth(value) {
  const normalized = normalizeMonth(value);
  const [name, shortYear] = normalized.split(' ');
  const index = MONTHS.indexOf(name);
  const date = new Date(Date.UTC(2000 + number(shortYear), index + 1, 1));
  return `${MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(-2)}`;
}

function shortMonth(value) {
  const [name, year] = normalizeMonth(value).split(' ');
  return `${SHORT_MONTHS[MONTHS.indexOf(name)] || name.slice(0, 3)} ${year}`;
}

function status(budget, actual) {
  if (!number(actual) || !number(budget)) return 'empty';
  const ratio = number(actual) / number(budget);
  if (ratio <= 0.85) return 'ok';
  if (ratio <= 1) return 'warn';
  return 'over';
}

function dateText(value) {
  const raw = String(value || '').trim();
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(raw);
  if (local) return `${String(local[1]).padStart(2, '0')}/${String(local[2]).padStart(2, '0')}/${local[3]}`;
  const iso = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw.split('T')[0];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value || '');
}

function dateOrder(value) {
  const iso = String(value || '').split('T')[0];
  const timestamp = Date.parse(`${iso}T12:00:00-05:00`);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function operationCode(row) {
  if (row.operation_code && row.operation_code !== 'legacy') return row.operation_code;
  const sub = normalizedKey(row.subcategory);
  if (row.kind === 'ingreso' && sub === 'devolucion de ahorro') return 'savings_withdrawal';
  if (row.kind === 'ingreso' && ['prestamos recibidos', 'prestamos tdc'].includes(sub)) return 'loan_received';
  if (row.kind === 'ingreso' && sub === 'cobro prestamos') return 'loan_collection';
  return 'ordinary';
}
function fundedAmount(row) {
  return row.funding_source === 'savings' ? number(row.amount) : number(row.funded_amount);
}
function nonIncome(row) {
  return ['asset_transfer', 'savings_withdrawal', 'loan_received', 'loan_collection'].includes(operationCode(row));
}

// Only the 2026 snapshot contains historic imported balances.
const BASE_YEAR = 2026;
function yearOf(month) {
  const match = /(?:^| )(?:20)?([0-9]{2})$/.exec(String(month || '').trim());
  return match ? 2000 + Number(match[1]) : null;
}
function buildCashFlow(source) {
  const year = source.flowYear || yearOf(source.month) || BASE_YEAR;
  const months = SHORT_MONTHS.slice();
  const rows = (year === BASE_YEAR ? source.cashFlow || [] : []).map((row) => ({
    label: row.label,
    valores: months.map((_,i) => number((row.monthly_values || [])[i])),
    total: number(row.total)
  }));
  const byLabel = new Map(rows.map((row) => [row.label, row]));
  const ensure = (label) => {
    if (!byLabel.has(label)) {
      const row = { label, valores: Array(12).fill(0), total: 0 };
      byLabel.set(label, row);
      rows.push(row);
    }
    return byLabel.get(label);
  };
  const labels = {
    ingreso: null,
    necesidad: 'NECESIDADES', deseo: 'DESEOS', deuda: 'DEUDAS', ahorro: 'AHORROS'
  };
  const snapshotMonths = Array.from({ length: 12 }, (_, i) =>
    rows.some(row => ['SUELDO', 'NECESIDADES', 'DESEOS', 'AHORROS'].includes(row.label) && number(row.valores[i]) !== 0));
  (source.movementTotals || source.allMovementTotals || []).forEach((item) => {
    const index = number(item.month_number) - 1;
    if (index < 0 || index > 11) return;
    // Imported movements already included in a populated Sheets snapshot are evidence,
    // not additional cash. Native movements remain incremental.
    if (item.source_kind === 'google_sheets' && snapshotMonths[index]) return;
    if (item.economic_month && yearOf(item.economic_month) !== year) return;
    if (['savings','asset_transfer'].includes(item.funding_source)) return;
    if (['asset_transfer', 'savings_withdrawal'].includes(operationCode(item))) return;
    if (['loan_received', 'loan_collection'].includes(operationCode(item))) {
      if (item.funding_source !== 'asset_transfer') ensure('FINANCIACIÓN RECIBIDA').valores[index] += number(item.amount);
      return;
    }
    let label = labels[item.kind];
    if (item.kind === 'ingreso') {
      if (item.subcategory === 'Sueldo') label = 'SUELDO';
      else if (item.subcategory === 'Pinturas') label = 'PINTURAS';
      else if (normalizedKey(item.subcategory) === 'prestamos tdc') label = 'PRESTAMOS RECIBIDOS';
      else label = 'OTROS INGRESOS';
    }
    if (label) ensure(label).valores[index] = number(ensure(label).valores[index]) + number(item.amount) - fundedAmount(item);
  });

  const initial = ensure('SALDO INICIAL');
  const income = ensure('TOTAL INGRESOS');
  const expense = ensure('TOTAL EGRESOS');
  const operating = ensure('FLUJO OPERATIVO');
  const accumulated = ensure('FLUJO DE CAJA ACUMULADO');
  const salary = ensure('SUELDO');
  const paintings = ensure('PINTURAS');
  const other = ensure('OTROS INGRESOS');
  const loans = ensure('PRESTAMOS RECIBIDOS');
  const needs = ensure('NECESIDADES');
  const wants = ensure('DESEOS');
  const debts = ensure('DEUDAS');
  const savings = ensure('AHORROS');
  initial.valores[0] = money(source.openingBalance ?? initial.valores[0]);
  const adjustments = ensure('AJUSTES DE SALDO');
  const observation = source.cashObservation;
  const observed = observation && yearOf(observation.month) === year
    ? MONTHS.indexOf(normalizeMonth(observation.month).split(' ')[0]) : -1;

  for (let index = 0; index < 12; index += 1) {
    if (index > 0) initial.valores[index] = money(accumulated.valores[index - 1]);
    income.valores[index] = money(number(salary.valores[index]) + number(paintings.valores[index]) +
      number(other.valores[index]));
    expense.valores[index] = money(number(needs.valores[index]) + number(wants.valores[index]) +
      number(debts.valores[index]) + number(savings.valores[index]));
    operating.valores[index] = money(income.valores[index] - expense.valores[index]);
    // Reconcile once, without inflating ordinary income.
    const correction = index === observed ? number(observation.amount) - number(observation.reference_flow) : 0;
    adjustments.valores[index] = money(correction + loans.valores[index] + ensure('FINANCIACIÓN RECIBIDA').valores[index]);
    accumulated.valores[index] = money(initial.valores[index] + operating.valores[index] + adjustments.valores[index]);
  }

  rows.forEach((row) => {
    row.valores = row.valores.map(money);
    row.total = money(row.label === 'SALDO INICIAL' || row.label === 'FLUJO DE CAJA ACUMULADO'
      ? row.valores[11]
      : row.valores.reduce((sum, value) => sum + number(value), 0));
  });
  return { ok: true, data: { year, meses: months, filas: rows } };
}

function buildCashFlowReport(source) {
  const result = buildCashFlow(source), data = result.data;
  const current = calendarMonth();
  const currentIndex = data.year === yearOf(current) ? MONTHS.indexOf(current.split(' ')[0]) : 11;
  data.totalThrough = data.meses[currentIndex];
  data.filas = data.filas.filter(row => !['FINANCIACIÓN RECIBIDA','BASE DE SALDO CONFIRMADO','PRESTAMOS RECIBIDOS'].includes(row.label));
  data.filas.forEach(row => {
    row.total = money(row.label === 'SALDO INICIAL' ? row.valores[0]
      : row.label === 'FLUJO DE CAJA ACUMULADO' ? row.valores[currentIndex]
      : row.valores.slice(0, currentIndex + 1).reduce((sum, value) => sum + number(value), 0));
  });
  data.cashAvailable = data.filas.find(row => row.label === 'FLUJO DE CAJA ACUMULADO').total;
  return result;
}
function cashFlowValue(flow, label, month) {
  const index = MONTHS.indexOf(normalizeMonth(month).split(' ')[0]);
  const row = flow.data.filas.find((item) => item.label === label);
  return row && index >= 0 ? number(row.valores[index]) : null;
}

function buildMovements(source) {
  const month = normalizeMonth(source.month);
  const flow = buildCashFlow(source);
  const baseBalance = money(cashFlowValue(flow, 'SALDO INICIAL', month) + cashFlowValue(flow, 'AJUSTES DE SALDO', month)
    + number(source.historyBaseAdjustment));
  const movements = (source.movements || []).map((row) => ({
    id: String(row.legacy_id || ''),
    orden: Math.max(0, number(row.source_row_number) - 1),
    timestamp: String(row.recorded_at || ''),
    mes: normalizeMonth(row.economic_month),
    mesCaja: normalizeMonth(row.cash_month || row.economic_month),
    tipo: String(row.kind || ''),
    categoria: String(row.category || ''),
    subcategoria: String(row.subcategory || ''),
    monto: number(row.amount),
    fecha: dateText(row.transaction_date),
    fechaOrden: dateOrder(row.transaction_date),
    notas: String(row.notes || ''),
    operationCode: operationCode(row), fundingSource: row.funding_source || 'monthly_income',
    fundedAmount: fundedAmount(row), fundingLinks: row.funding_links || [],
    sourceAssetId: row.source_asset_id || '', destinationAssetId: row.destination_asset_id || '',
    balanceId: row.balance_id || '', principalAmount: number(row.principal_amount),
    interestAmount: number(row.interest_amount), reconciliationState: row.reconciliation_state || 'pending',
    nonIncome: nonIncome(row)
  }));
  const ascending = movements.slice().sort((a, b) => a.fechaOrden - b.fechaOrden || a.orden - b.orden);
  let balance = baseBalance;
  ascending.forEach((movement) => {
    movement.saldoAntes = money(balance);
    if (!movement.nonIncome) balance += movement.tipo === 'ingreso' ? movement.monto : -(movement.monto - movement.fundedAmount);
    movement.saldoDespues = money(balance);
  });
  movements.sort((a, b) => b.fechaOrden - a.fechaOrden || a.orden - b.orden);
  return { ok: true, data: movements, saldoBase: baseBalance };
}

function buildMonthData(source) {
  const plan = source.planItems || [];
  const movements = source.movements || [];
  const movementSums = new Map();
  const periods = [{}, {}];
  let completeDates = !hasImportedActuals(plan);
  function hasImportedActuals(rows) { return rows.some(item=>number(item.actual)!==0); }
  const hasSnapshot = plan.some(item => item.source_kind === 'google_sheets' && number(item.actual) !== 0);
  movements.forEach((row) => {
    if (nonIncome(row) || (hasSnapshot && row.source_kind === 'google_sheets')) return;
    const name = String(row.subcategory || row.category || 'Sin subcategoría').trim() || 'Sin subcategoría';
    const key = `${row.kind}|${normalizedKey(name)}`;
    const date = dateText(row.transaction_date).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!date || monthOrder(source.month) !== Number(date[3])*12 + Number(date[2])-1) {
      completeDates = false;
    } else {
      const period = periods[Number(date[1]) <= 15 ? 0 : 1];
      period[key] = money(number(period[key])+number(row.amount)-fundedAmount(row));
    }
    const previous = movementSums.get(key);
    movementSums.set(key, {
      name: previous ? previous.name : name,
      amount: number(previous && previous.amount) + number(row.amount) - fundedAmount(row),
      funded: number(previous && previous.funded) + fundedAmount(row),
      principal: number(previous && previous.principal) + number(row.principal_amount),
      interest: number(previous && previous.interest) + number(row.interest_amount)
    });
  });
  const bySection = (section) => plan.filter((item) => item.section === section);
  const makeSection = (section) => {
    const planned = bySection(section);
    const plannedKeys = new Set(planned.map((item) => `${section}|${normalizedKey(item.name)}`));
    const unplanned = [...movementSums.entries()]
      .filter(([key]) => key.startsWith(`${section}|`) && !plannedKeys.has(key))
      .map(([, movement]) => ({ name: movement.name, budget: 0, actual: 0 }));
    const appliedKeys = new Set();
    const items = planned.concat(unplanned).map((item) => {
      const key = `${section}|${normalizedKey(item.name)}`;
      const movement = movementSums.get(key);
      const extra = appliedKeys.has(key) ? 0 : number(movement && movement.amount);
      const funded = appliedKeys.has(key) ? 0 : number(movement && movement.funded);
      appliedKeys.add(key);
      const actual = money(number(item.actual) + extra);
      const funding = { desdeIngresos: actual, desdeAhorros: money(funded), gastoTotal: money(actual + funded),
        capital: number(movement && movement.principal), intereses: number(movement && movement.interest) };
      if (section === 'deuda') {
        const result = { nombre: item.name, vence: item.due_text || null, préstamo: number(item.budget), actual,
          status: actual > 0 ? 'ok' : 'empty' };
        if (extra) {
          result.sobrante = number(item.budget) - actual;
          result.status = status(item.budget, actual);
        }
        return Object.assign(result, funding);
      }
      if (section === 'ahorro') {
        const result = { nombre: item.name, presupuesto: number(item.budget), actual };
        if (extra) {
          result.sobrante = number(item.budget) - actual;
          result.status = status(item.budget, actual);
        }
        return Object.assign(result, funding);
      }
      if (section === 'ingreso') return { nombre: item.name, presupuesto: number(item.budget), actual };
      return { nombre: item.name, presupuesto: number(item.budget), actual, ...funding,
        sobrante: number(item.budget) - actual, status: status(item.budget, actual) };
    });
    const budgetKey = section === 'deuda' ? 'préstamo' : 'presupuesto';
    return {
      items,
      desdeAhorros: money(items.reduce((sum, item) => sum + number(item.desdeAhorros), 0)),
      totalGasto: money(items.reduce((sum, item) => sum + number(item.gastoTotal ?? item.actual), 0)),
      total: items.reduce((sum, item) => sum + number(item.actual), 0),
      totalPresupuesto: items.reduce((sum, item) => sum + number(item[budgetKey]), 0)
    };
  };

  const necesidades = makeSection('necesidad');
  const deseos = makeSection('deseo');
  const deudas = makeSection('deuda');
  const ahorros = makeSection('ahorro');
  const ingresos = makeSection('ingreso');
  ingresos.totalActual = ingresos.total;
  delete ingresos.total;
  ahorros.totalCalculado = ahorros.total;

  const summary = Object.fromEntries((source.summaryValues || []).map((item) => [item.metric, item]));
  const vistaGeneral = {};
  const summaryKeys = {
    saldo_inicial: 'saldoInicial', ingresos: 'ingresos', necesidades_deudas: 'necesidadesDeudas',
    necesidades: 'necesidades', deseos: 'deseos', deudas: 'deudas', ahorros: 'ahorros', saldo_final: 'saldoFinal'
  };
  Object.entries(summaryKeys).forEach(([metric, key]) => {
    if (summary[metric]) vistaGeneral[key] = { presupuesto: number(summary[metric].budget), actual: number(summary[metric].actual) };
  });
  const computedActuals = {
    ingresos: ingresos.totalActual,
    necesidadesDeudas: necesidades.total + deudas.total,
    necesidades: necesidades.total,
    deseos: deseos.total,
    deudas: deudas.total,
    ahorros: ahorros.total
  };
  Object.entries(computedActuals).forEach(([key, actual]) => {
    vistaGeneral[key] = { presupuesto: vistaGeneral[key] ? vistaGeneral[key].presupuesto : 0, actual };
  });
  const flow = buildCashFlow(source);
  const initial = cashFlowValue(flow, 'SALDO INICIAL', source.month);
  const final = cashFlowValue(flow, 'FLUJO DE CAJA ACUMULADO', source.month);
  if (initial !== null) vistaGeneral.saldoInicial = {
    presupuesto: vistaGeneral.saldoInicial ? vistaGeneral.saldoInicial.presupuesto : initial,
    actual: initial
  };
  vistaGeneral.saldoFinal = {
    presupuesto: vistaGeneral.saldoFinal ? vistaGeneral.saldoFinal.presupuesto : 0,
    actual: final ?? 0
  };

  const metricMap = { ingresos: 'ingresos', necesidades_deudas: 'necDeudas', deseos: 'deseos', ahorros: 'ahorros', totales: 'totales' };
  const metricas = {};
  (source.distributionMetrics || []).forEach((item) => {
    const key = metricMap[item.metric];
    if (key) metricas[key] = { pctEst: number(item.estimated_pct), valEst: number(item.estimated_value),
      pctReal: number(item.actual_pct), valReal: number(item.actual_value) };
  });
  if (ingresos.totalActual) {
    if (metricas.necDeudas) {
      metricas.necDeudas.valReal = necesidades.total + deudas.total;
      metricas.necDeudas.pctReal = metricas.necDeudas.valReal / ingresos.totalActual;
    }
    if (metricas.deseos) {
      metricas.deseos.valReal = deseos.total;
      metricas.deseos.pctReal = deseos.total / ingresos.totalActual;
    }
    if (metricas.ahorros) {
      metricas.ahorros.valReal = ahorros.total;
      metricas.ahorros.pctReal = ahorros.total / ingresos.totalActual;
    }
  }
  return { ok: true, mes: normalizeMonth(source.month), planConfigured: plan.length > 0,
    periods: completeDates ? periods : null,
    vistaGeneral, necesidades, deseos, deudas, ahorros, ingresos, metricas,
    financiacion: { desdeAhorros: money(necesidades.desdeAhorros + deseos.desdeAhorros + deudas.desdeAhorros),
      egresosTotales: money(necesidades.totalGasto + deseos.totalGasto + deudas.totalGasto),
      consumoReal: money(necesidades.totalGasto + deseos.totalGasto + movements.reduce((s,r) => s + number(r.interest_amount),0)) } };
}

function buildPaintings(source) {
  const row = source.painting || {};
  const stockInicial = Math.max(0, number(row.opening_stock));
  const stockAgregado = Math.max(0, number(row.added_stock));
  const stockActual = Math.max(0, number(row.current_stock));
  const autoconsumo = Math.max(0, number(row.self_consumption));
  const descuento = Math.max(0, number(row.discounted));
  const vendidas = Math.max(0, stockInicial + stockAgregado - stockActual);
  const ingresos = money(6.5 * vendidas - 2 * autoconsumo - 0.5 * descuento);
  const costo = money(4.5 * vendidas);
  return { ok: true, data: { stockInicial, stockAgregado, stockActual, autoconsumo, descuento,
    vendidas: money(vendidas), ingresos, costo, utilidad: money(ingresos - costo), mes: normalizeMonth(source.month) } };
}

function buildJapan(source) {
  const rows=(source.items||[]).filter(item=>item.active!==false && (item.is_summary===false || (item.is_summary==null&&!['Total','Presupuesto Real','Tramites pre Viaje','Viaje a Japón'].includes(item.name))));
  const mapItem=item=>({id:String(item.id),nombre:item.name,presupuesto:number(item.budget),actual:number(item.actual),faltante:money(Math.max(0,number(item.budget)-number(item.actual))),pagado:number(item.budget)>0&&number(item.actual)>=number(item.budget)});
  const items=rows.filter(item=>item.section==='viaje').map(mapItem);
  const tramites=rows.filter(item=>item.section==='tramites').map(mapItem);
  const totalPresupuesto=money(rows.reduce((sum,item)=>sum+number(item.budget),0));
  const totalManual=money(rows.reduce((sum,item)=>sum+number(item.actual),0));
  const asignaciones = (source.allocations || []).map((item) => ({
    balanceId: String(item.balance_id || ''), nombre: String(item.asset_name || ''),
    grupo: String(item.group_name || ''), modo: item.allocation_mode || 'fixed', asignado: item.allocation_mode==='full'?number(item.effective_amount):number(item.allocated_amount),
    disponible: number(item.asset_value), efectivo: number(item.effective_amount),
    activo: item.asset_active !== false
  }));
  const totalVinculado = money(asignaciones.reduce((sum, item) => sum + item.efectivo, 0));
  const totalAsignado = money(asignaciones.reduce((sum, item) => sum + item.asignado, 0));
  const totalActual = money(totalManual + totalVinculado);
  return { ok: true, items, tramites, totalPresupuesto, totalManual, totalVinculado,
    totalAsignado, totalActual, asignaciones,
    faltante: money(Math.max(0, totalPresupuesto - totalActual)),
    porcentaje: totalPresupuesto ? totalActual / totalPresupuesto * 100 : 0 };
}

function buildCardEvents(source, month, card) {
  const normalizedMonth = normalizeMonth(month);
  return (source.events || []).filter((row) => normalizeMonth(row.month_key) === normalizedMonth && row.card_code === card)
    .map((row) => ({
      id: String(row.legacy_id || ''), orden: Math.max(0, number(row.source_row_number) - 1),
      timestamp: String(row.recorded_at || ''), mes: normalizeMonth(row.month_key), tarjeta: row.card_code,
      tipo: row.event_type, monto: number(row.amount), fecha: dateText(row.transaction_date),
      fechaOrden: dateOrder(row.transaction_date), notas: String(row.notes || ''), origen: String(row.origin || ''),
      registroId: String(row.movement_legacy_id || ''), categoria: String(row.category || ''),
      subcategoria: String(row.subcategory || ''), cargoId: String(row.charge_legacy_id || ''),
      diferidoId: String(row.installment_legacy_id || '')
    })).sort((a, b) => b.fechaOrden - a.fechaOrden || a.orden - b.orden);
}

function buildCards(source) {
  const historyRows = source.history || [];
  const installments = source.installments || [];
  const makeHistory = (card, year) => CARD_CONCEPTS.map((concept) => {
    const row = { concepto: concept };
    for (let index = 0; index < 12; index += 1) {
      const key = `${SHORT_MONTHS[index]} ${String(year).slice(-2)}`;
      const value = historyRows.find((item) => item.card_code === card && number(item.year) === year &&
        number(item.month_number) === index + 1 && item.concept === concept);
      row[key] = value ? number(value.amount) : 0;
    }
    return row;
  });
  const makeInstallments = (card) => installments.filter((item) => item.card_code === card).map((item) => ({
    id: String(item.legacy_id || ''), row: number(item.source_row_number), tarjeta: item.card_code,
    nombre: item.name, inicial: number(item.initial_balance), cuota: number(item.installment_amount),
    cuotasAlMesBase: number(item.installments_at_base_month), mesBase: shortMonth(item.base_month),
    estado: item.state || 'activo', mesLiquidacion: item.liquidation_month || '', balanceId: item.balance_id || ''
  }));
  const configured = (source.cards && source.cards.length ? source.cards : [
    { card_code: 'VISA', display_name: 'Visa Personal', issuer: 'Banco Internacional',
      last_four: '4894', network: 'visa', card_style: 'visa-card', active: true, sort_order: 1 },
    { card_code: 'MC', display_name: 'Mastercard Gold GC', issuer: 'Banco Internacional',
      last_four: '9593', network: 'mastercard', card_style: 'mc-card', active: true, sort_order: 2 }
  ]).filter((card) => card.active !== false)
    .sort((a, b) => number(a.sort_order) - number(b.sort_order) || String(a.card_code).localeCompare(String(b.card_code)));
  return configured.map((card) => {
    const code = String(card.card_code || '').trim();
    const network = String(card.network || 'other').toLowerCase();
    return {
      id: code,
      nombre: String(card.display_name || code),
      emisor: String(card.issuer || ''),
      numero: `**** **** **** ${String(card.last_four || '0000')}`,
      ultimos4: String(card.last_four || '0000'),
      clase: String(card.card_style || 'generic-card'),
      logo: network === 'mastercard' ? 'mc' : network,
      red: network,
      historial2027: makeHistory(code, 2027),
      meses2027: SHORT_MONTHS.map((month) => month + ' 27'),
      historial2026: makeHistory(code, 2026),
      meses2026: SHORT_MONTHS.map((month) => `${month} 26`),
      historial2025: makeHistory(code, 2025),
      meses2025: SHORT_MONTHS.map((month) => `${month} 25`),
      diferidos: makeInstallments(code)
    };
  });
}

function buildConfiguration(source) {
  const allocations = source.allocations || [];
  const cards = (source.cards || []).map((card) => ({
    codigo: String(card.card_code || ''), nombre: String(card.display_name || ''),
    emisor: String(card.issuer || ''), ultimos4: String(card.last_four || ''),
    red: String(card.network || 'other'), estilo: String(card.card_style || 'generic-card'),
    activo: card.active !== false, orden: number(card.sort_order), version: number(card.row_version),
  }));
  const assets = (source.assets || []).map((asset) => {
    const allocation = allocations.find((item) => item.goal_key === 'japan' && item.balance_id === asset.balance_id);
    return {
      codigo: String(asset.balance_id || ''), nombre: String(asset.asset_name || ''),
      grupo: String(asset.group_name || ''), valor: number(asset.asset_value),
      activo: asset.asset_active !== false, vinculadoJapon:!!allocation, modoJapon:allocation?.allocation_mode||'fixed', asignadoJapon: allocation?.allocation_mode==='full'?number(allocation.effective_amount):number(allocation && allocation.allocated_amount),
      efectivoJapon: number(allocation && allocation.effective_amount)
    };
  });
  return {
    ok: true,
    fuente: String(source.activeSource || 'supabase'),
    timezone: String(source.timezone || 'America/Guayaquil'),
    tarjetas: cards,
    activos: assets,
    totalAsignadoJapon: money(assets.reduce((sum, asset) => sum + asset.asignadoJapon, 0)),
    totalEfectivoJapon: money(assets.reduce((sum, asset) => sum + asset.efectivoJapon, 0))
  };
}

function buildBalance(source) {
  const flow = buildCashFlow(source);
  const current = new Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil', month: 'long', year: '2-digit' })
    .format(new Date()).replace(' de ', ' ');
  const currentMonth = normalizeMonth(current.charAt(0).toUpperCase() + current.slice(1));
  const available = cashFlowValue(flow, 'FLUJO DE CAJA ACUMULADO', currentMonth);
  const groups = (source.groups || []).filter((group) => group.active !== false);
  const items = (source.items || []).filter((item) => item.active !== false);
  const makeType = (type) => {
    const output = [];
    groups.filter((group) => group.balance_type === type).sort((a, b) => number(a.sort_order) - number(b.sort_order)).forEach((group) => {
      let sequence = 0;
      const baseItems = items.filter((item) => item.balance_type === type &&
        normalizedKey(item.group_name) === normalizedKey(group.name) && !item.custom)
        .sort((a, b) => number(a.source_row_number) - number(b.source_row_number));
      const customItems = items.filter((item) => item.balance_type === type &&
        normalizedKey(item.group_name) === normalizedKey(group.name) && item.custom)
        .sort((a, b) => number(a.sort_order) - number(b.sort_order) || String(a.name).localeCompare(String(b.name), 'es'));
      const placed = baseItems.map((item) => Object.assign({}, item, {
        effectiveOrder: number(item.sort_order) || ++sequence
      }));
      customItems.forEach((item) => placed.push(Object.assign({}, item, { effectiveOrder: ++sequence })));
      const children = placed
        .sort((a, b) => number(a.effectiveOrder) - number(b.effectiveOrder) || String(a.name).localeCompare(String(b.name), 'es'))
        .map((item, index) => {
          const value = item.balance_id === '10101.05' && available !== null ? available : number(item.current_value);
          const result = { codigo: item.balance_id, nombre: item.name, valor: value, tipo: type, esGrupo: false,
            grupo: group.name, orden: index + 1 };
          if (item.custom) { result.custom = true; result.manual = true; }
          return result;
        });
      output.push({ codigo: `GRP-${type.charAt(0)}-${group.name.replace(/[^A-Za-z0-9]+/g, '-')}`,
        nombre: group.name, valor: children.reduce((sum, child) => sum + child.valor, 0), tipo: type,
        esGrupo: true, customGroup: false });
      output.push(...children);
    });
    return output;
  };
  const activos = makeType('Activo');
  const pasivos = makeType('Pasivo');
  const cambios = (source.changes || []).map((item) => ({
    fecha: dateText(item.source_timestamp), fechaHora: item.source_timestamp, createdAt: item.created_at,
    codigo: item.balance_id, nombre: item.name, tipo: item.balance_type,
    accion: item.action, anterior: item.previous_value == null ? null : number(item.previous_value),
    nuevo: item.new_value == null ? null : number(item.new_value), nota: String(item.note || ''),
    id: item.history_id, movimientoId: item.movement_id, operationId: item.operation_id,
    estado: item.created_at && Date.parse(item.created_at)<Date.parse('2026-10-23T12:05:59.701658Z') ? 'historical' : (item.reconciliation_state || 'registered'), transacciones: item.transactions || []
  }));
  const chronology = (item) => {
    const value = String(item.fechaHora || item.createdAt || '');
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(.*)$/.exec(value);
    return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}${match[4].replace(/^(\s)(\d):/, '$10$2:')}` : value;
  };
  cambios.sort((a, b) => chronology(b).localeCompare(chronology(a)));
  const totalActivos = money(activos.reduce((sum, item) => sum + (item.esGrupo ? 0 : item.valor), 0));
  const totalPasivos = money(pasivos.reduce((sum, item) => sum + (item.esGrupo ? 0 : item.valor), 0));
  return { ok: true, activos, totalActivos, pasivos, totalPasivos, patrimonioNeto: money(totalActivos - totalPasivos), cambios,
    fundingOperations: source.fundingOperations || [], reconciliationCases: source.reconciliationCases || [] };
}

function buildCatalog(source) {
  const catalog = (source.catalog || []).filter((item) => item.state === 'activo');
  const currentItems = new Map((source.items || []).map(item => [item.balance_id, item]));
  const itemForApp = (item) => ({
    id: String(item.legacy_id || ''), tipo: String(item.kind || ''), nombre: String(item.name || ''),
    estado: String(item.state || 'activo'), balanceTipo: String(currentItems.get(item.balance_id)?.balance_type || item.balance_type || ''),
    balanceId: String(item.balance_id || ''), balanceNombre: String(currentItems.get(item.balance_id)?.name || item.balance_name || ''),
    grupo: String(currentItems.get(item.balance_id)?.group_name || item.group_name || ''), orden: number(item.sort_order), nota: String(item.note || '')
  });
  const savings = catalog.filter((item) => item.kind === 'ahorro').map(itemForApp);
  const debts = catalog.filter((item) => item.kind === 'deuda').map(itemForApp);
  const balance = buildBalance(source);
  for (const item of [...balance.activos, ...balance.pasivos]) {
    if (item.esGrupo || item.codigo === '10101.05' || (item.tipo === 'Activo' && savings.length > 0)) continue;
    const list = item.tipo === 'Activo' ? savings : debts;
    if (!list.some(entry => entry.balanceId === item.codigo)) list.push({
      id: 'balance:' + item.codigo, tipo: item.tipo === 'Activo' ? 'ahorro' : 'deuda',
      nombre: item.nombre, estado: 'activo', balanceTipo: item.tipo, balanceId: item.codigo,
      balanceNombre: item.nombre, grupo: item.grupo, orden: item.orden, nota: ''
    });
  }
  const destination = (items) => (items || []).filter((item) => !item.esGrupo).map((item) => ({
    codigo: item.codigo, id: item.codigo, nombre: item.nombre, grupo: item.grupo,
    valor: item.valor, tipo: item.tipo
  }));
  const groups = (source.groups || []).filter((group) => group.active !== false)
    .sort((a, b) => number(a.sort_order) - number(b.sort_order));
  return { ok: true, data: {
    subcats: {
      ahorro: savings.map((item) => item.nombre), deuda: debts.map((item) => item.nombre),
      ingreso: ['Devolución de ahorro', 'Préstamos recibidos']
    },
    items: { ahorro: savings, deuda: debts },
    activos: destination(balance.activos), pasivos: destination(balance.pasivos),
    grupos: {
      Activo: groups.filter((group) => group.balance_type === 'Activo').map((group) => group.name),
      Pasivo: groups.filter((group) => group.balance_type === 'Pasivo').map((group) => group.name)
    }
  } };
}

function buildDeferreds(source, card, month) {
  const targetOrder = monthOrder(month);
  const data = (source.installments || []).filter((item) => item.state === 'activo' &&
    (!card || item.card_code === card)).map((item) => {
    const baseOrder = monthOrder(item.base_month);
    let collected = number(item.installments_at_base_month) + (targetOrder - baseOrder);
    if (!Number.isFinite(collected) || collected < 0) collected = 0;
    const balance = money(Math.max(0, number(item.initial_balance) - number(item.installment_amount) * collected));
    return {
      id: String(item.legacy_id || ''), row: number(item.source_row_number), tarjeta: item.card_code,
      nombre: item.name, inicial: number(item.initial_balance), cuota: number(item.installment_amount),
      cuotasAlMesBase: number(item.installments_at_base_month), mesBase: shortMonth(item.base_month),
      estado: item.state || 'activo', mesLiquidacion: item.liquidation_month || '',
      balanceId: item.balance_id || '', saldoActual: balance
    };
  });
  return { ok: true, data };
}

function buildNotifications(source) {
  return { ok: true, data: (source.notifications || []).map((item) => ({
    id: String(item.notification_id || ''), texto: String(item.message || item.title || ''),
    fecha: dateText(item.business_date || item.occurred_at), leida: Boolean(item.read_at)
  })) };
}

function transformSource(fn, args, source) {
  if (fn === 'getMesesDisponibles') return { ok: true, data: source.months || [] };
  if (fn === 'getMesData') return buildMonthData(source);
  if (fn === 'getMovimientosMes') return buildMovements(source);
  if (fn === 'getDesgloseSub') {
    const sub = normalizedKey(args[1]);
    const movements = buildMovements(source).data.filter((item) => normalizedKey(item.subcategoria) === sub)
      .map(({ id, tipo, categoria, subcategoria, fecha, monto, notas, fundedAmount, fundingLinks }) => ({ id, tipo, categoria, subcategoria, fecha, monto, notas, fundedAmount, fundingLinks }));
    return { ok: true, data: movements };
  }
  if (fn === 'getPinturasMes') return buildPaintings(source);
  if (fn === 'getViajeJapon') return buildJapan(source);
  if (fn === 'getFlujoCaja') return buildCashFlowReport(source);
  if (fn === 'getBalanceGeneral') return buildBalance(source);
  if (fn === 'getCatalogoFinanciero') return buildCatalog(source);
  if (fn === 'getDiferidosTdc') return buildDeferreds(source, String(args[0] || ''), args[1]);
  if (fn === 'getNotificaciones') return buildNotifications(source);
  if (fn === 'getConfiguracion') return buildConfiguration(source);
  if (fn === 'getMovimientosTarjeta') return { ok: true, data: buildCardEvents(source, args[0], args[1]) };
  if (fn === 'parseTarjetas') return { ok: true, tarjetas: buildCards(source) };
  if (fn === 'getTarjetasState') {
    const options = args[0] || {};
    const cards = buildCards(source);
    let index = Number.parseInt(options.idx, 10);
    if (!Number.isFinite(index) || index < 0 || index >= cards.length) index = 0;
    const year = Number.parseInt(options.anio, 10) || 2026;
    const card = cards[index] || cards[0];
    let month = normalizeMonth(options.mes || 'Agosto 26');
    const available = (card['meses'+year] || card.meses2026).map(normalizeMonth);
    if (available.length && !available.includes(month)) month = available[available.length - 1];
    return { ok: true, tarjetas: cards, tcIdx: index, tdcAnio: year, tcMesActual: month,
      tdcMovs: buildCardEvents(source, month, card.id),
      tdcMovsAplicados: buildCardEvents(source, nextMonth(month), card.id), tdcKey: `${card.id}|${month}` };
  }
  throw new Error(`Lectura nativa no implementada: ${fn}`);
}

// The RPC filters movements by the year of its first month argument.
async function nativeSource(fn, args) {
  if (!['getFlujoCaja','getBalanceGeneral','getMesData','getMovimientosMes','getDesgloseSub'].includes(fn)) {
    return fetchSource(fn, args);
  }
  const now = yearOf(calendarMonth());
  const year = fn === 'getBalanceGeneral' ? now : yearOf(args[0]) || now;
  if (year > now + 2) throw Error('Año fuera del rango disponible');
  const monthKey = y => 'Diciembre ' + String(y).slice(-2);
  const current = fetchSource(fn, fn === 'getFlujoCaja' ? [monthKey(year)] : args);
  const prior = Array.from({length: Math.max(0,year - BASE_YEAR)}, (_,i) =>
    fetchSource('getFlujoCaja', [monthKey(BASE_YEAR+i)]));
  const [source, ...previous] = await Promise.all([current, ...prior]);
  return withOpening(source,year,previous);
}

function withOpening(source,year,previous) {
  let openingBalance;
  previous.forEach((past,i) => {
    const flow = buildCashFlow({...past,flowYear:BASE_YEAR+i,openingBalance});
    openingBalance = cashFlowValue(flow,'FLUJO DE CAJA ACUMULADO','Diciembre '+String(BASE_YEAR+i).slice(-2));
  });
  return {...source,flowYear:year,openingBalance};
}

async function fetchSource(fn, args) {
  let rpc = 'rpc/jaeger_native_read_source';
  if (EXTENDED_SOURCE_READS.has(fn)) rpc = 'rpc/jaeger_native_read_source_extended';
  else if (CARD_SOURCE_READS.has(fn)) rpc = 'rpc/jaeger_card_read_source';
  else if (fn === 'getViajeJapon') rpc = 'rpc/jaeger_goal_read_source';
  else if (fn === 'getConfiguracion') rpc = 'rpc/jaeger_configuration_source';
  const result = await restRequest(rpc, {
    method: 'POST', body: JSON.stringify({ p_fn: fn, p_args: args || [] })
  });
  return result.text ? JSON.parse(result.text) : {};
}

async function buildInitialState(args) {
  const options = (args && args[0]) || {};
  const monthsSource = await nativeSource('getMesesDisponibles', []);
  const months = transformSource('getMesesDisponibles', [], monthsSource).data || [];
  const current = calendarMonth();
  let homeMonth = normalizeMonth(options.homeMes || current);
  if (!months.includes(homeMonth)) homeMonth = months.includes(current) ? current : (months[months.length - 1] || homeMonth);
  let historyMonth = normalizeMonth(options.histMes || homeMonth);
  if (!months.includes(historyMonth)) historyMonth = homeMonth;
  let cardMonth = normalizeMonth(options.cardMes || homeMonth);
  if (!months.includes(cardMonth)) cardMonth = homeMonth;
  const cardIndex = Number.parseInt(options.cardIdx, 10) || 0;
  const cardYear = Number.parseInt(options.cardYear, 10) || new Date().getFullYear();
  const requests = [
    nativeSource('getMesData', [homeMonth]),
    historyMonth === homeMonth ? null : nativeSource('getMesData', [historyMonth]),
    nativeSource('getMovimientosMes', [historyMonth]),
    nativeSource('getTarjetasState', [{ mes: cardMonth, idx: cardIndex, anio: cardYear }]),
    nativeSource('getPinturasMes', [homeMonth])
  ];
  if (options.includeSecondary) {
    requests.push(nativeSource('getFlujoCaja', []), nativeSource('getBalanceGeneral', []), nativeSource('getViajeJapon', []));
  }
  const sources = await Promise.all(requests);
  const home = transformSource('getMesData', [homeMonth], sources[0]);
  const output = {
    ok: true, generatedAt: new Date().toISOString(), meses: months, mesActual: homeMonth, histMes: historyMonth,
    home, hist: historyMonth === homeMonth ? home : transformSource('getMesData', [historyMonth], sources[1]),
    movimientos: transformSource('getMovimientosMes', [historyMonth], sources[2]),
    tarjetas: transformSource('getTarjetasState', [{ mes: cardMonth, idx: cardIndex, anio: cardYear }], sources[3]),
    pinturas: transformSource('getPinturasMes', [homeMonth], sources[4])
  };
  if (options.includeSecondary) {
    output.flujo = transformSource('getFlujoCaja', [], sources[5]);
    output.balance = transformSource('getBalanceGeneral', [], sources[6]);
    output.japon = transformSource('getViajeJapon', [], sources[7]);
  }
  return output;
}

function calendarMonth() {
  const parts = new Intl.DateTimeFormat('es-EC', {
    timeZone: 'America/Guayaquil', month: 'long', year: '2-digit'
  }).format(new Date()).replace(' de ', ' ');
  return normalizeMonth(parts.charAt(0).toUpperCase() + parts.slice(1));
}

async function buildBootState(args) {
  const options = (args && args[0]) || {};
  const monthsSource = await nativeSource('getMesesDisponibles', []);
  const months = transformSource('getMesesDisponibles', [], monthsSource).data || [];
  const current = calendarMonth();
  let homeMonth = normalizeMonth(options.homeMes || current);
  if (!months.includes(homeMonth)) homeMonth = months.includes(current) ? current : (months[months.length - 1] || homeMonth);
  let historyMonth = normalizeMonth(options.histMes || homeMonth);
  if (!months.includes(historyMonth)) historyMonth = homeMonth;

  const requests = [nativeSource('getMesData', [homeMonth])];
  if (options.includeHist && historyMonth !== homeMonth) requests.push(nativeSource('getMesData', [historyMonth]));
  if (options.includeMovimientos) requests.push(nativeSource('getMovimientosMes', [historyMonth]));
  if (options.includePinturas) requests.push(nativeSource('getPinturasMes', [homeMonth]));
  const sources = await Promise.all(requests);
  let index = 0;
  const home = transformSource('getMesData', [homeMonth], sources[index++]);
  const output = { ok: true, generatedAt: new Date().toISOString(), meses: months,
    mesActual: homeMonth, histMes: historyMonth, home };
  if (options.includeHist) {
    output.hist = historyMonth === homeMonth ? home : transformSource('getMesData', [historyMonth], sources[index++]);
  }
  if (options.includeMovimientos) {
    output.movimientos = transformSource('getMovimientosMes', [historyMonth], sources[index++]);
  }
  if (options.includePinturas) {
    output.pinturas = transformSource('getPinturasMes', [homeMonth], sources[index++]);
  }
  return output;
}

async function nativeRead(fn, args, options) {
  if (!SUPPORTED_READS.has(fn)) return { ok: false, supported: false };
  const started = Date.now();
  const requireFresh = options && options.requireFresh;
  const statusPromise = requireFresh ? getNativeReadStatus() : Promise.resolve(null);
  const dataPromise = fn === 'getBootState'
    ? buildBootState(args || [])
    : fn === 'getInitialState'
      ? buildInitialState(args || [])
      : nativeSource(fn, args || []).then((source) => transformSource(fn, args || [], source || {}));
  const [status, data] = await Promise.all([statusPromise, dataPromise]);
  if (requireFresh && (!status.enabled || !status.fresh)) {
    return { ok: false, supported: true, stale: true, status: status.state, durationMs: Date.now() - started };
  }
  return { ok: true, supported: true, data, status: status && status.state, durationMs: Date.now() - started };
}

function comparable(value, key) {
  if (['timestamp', 'generatedAt'].includes(key)) return undefined;
  if (Array.isArray(value)) return value.map((item) => comparable(item, '')).filter((item) => item !== undefined);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((childKey) => [childKey, comparable(value[childKey], childKey)])
      .filter(([, child]) => child !== undefined));
  }
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 1000000) / 1000000;
  return value;
}

function collectDiffs(left, right, path, output) {
  if (output.length >= 40) return;
  if (typeof left === 'number' && typeof right === 'number' && Math.abs(left - right) <= 0.005) return;
  if (left === right) return;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) output.push(`${path}.length`);
    const length = Math.min(left.length, right.length);
    for (let index = 0; index < length; index += 1) collectDiffs(left[index], right[index], `${path}[${index}]`, output);
    return;
  }
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    [...keys].sort().forEach((key) => collectDiffs(left[key], right[key], path ? `${path}.${key}` : key, output));
    return;
  }
  output.push(path || '$');
}

function hash(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function compareResponses(sheetsData, nativeData) {
  const sheetsComparable = comparable(sheetsData, '');
  const nativeComparable = comparable(nativeData, '');
  const diffs = [];
  collectDiffs(sheetsComparable, nativeComparable, '', diffs);
  return { matches: diffs.length === 0, diffs, sheetsComparable, nativeComparable };
}

async function compareAndRecord(fn, args, sheetsData, timing) {
  const native = await nativeRead(fn, args);
  if (!native.supported) return { status: 'unsupported' };
  const comparison = compareResponses(sheetsData, native.data);
  const { sheetsComparable, nativeComparable, diffs } = comparison;
  const payload = {
    fn, args: args || [], matches: diffs.length === 0, diff_count: diffs.length,
    diff_paths: diffs, sheets_hash: hash(sheetsComparable), native_hash: hash(nativeComparable),
    sheets_ms: timing && timing.sheetsMs, native_ms: native.durationMs,
    source_refreshed_at: timing && timing.sourceRefreshedAt
  };
  try {
    await restRequest('jaeger_read_parity_checks', {
      method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(payload)
    });
  } catch (_) {}
  return { status: payload.matches ? 'match' : 'mismatch', diffCount: diffs.length, nativeMs: native.durationMs };
}

module.exports = {
  withOpening,
  SUPPORTED_READS,
  compareAndRecord,
  compareResponses,
  getNativeReadStatus,
  markNativeReadsStale,
  nativeRead,
  transformSource
};
