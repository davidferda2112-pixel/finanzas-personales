const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { database } = require('./helpers/database.cjs');
const { transformSource } = require('../lib/jaeger-supabase-read');

test('2027 conserva seis conceptos, doce meses y saldo vivo desde diciembre de 2026', async () => {
  const db = await database();
  try {
    await db.exec(fs.readFileSync(path.join(__dirname,
      '../supabase/migrations/20261124173000_safe_credit_card_creation.sql'), 'utf8'));
    await db.exec(`insert into jaeger.credit_cards
      (card_code, display_name, issuer, last_four, network, card_style, active, sort_order)
      values ('VISA', 'Visa Personal', 'Banco Internacional', '4894', 'visa', 'visa-card', true, 1);
      insert into jaeger.months (month_key, year, month_number, starts_on)
      select (array['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto',
        'Septiembre','Octubre','Noviembre','Diciembre'])[n] || ' 26', 2026, n, make_date(2026,n,1)
      from generate_series(1,12) n;
      insert into jaeger.card_events (legacy_id, month_key, card_code, event_type, amount, transaction_date)
      values ('dec-charge', 'Diciembre 26', 'VISA', 'cargo', 100, '2026-12-02')`);
    const before = (await db.query(`select concept,amount from jaeger.card_history_effective
      where card_code='VISA' and year=2026 and month_number=12 order by sort_order`)).rows;
    await db.exec(fs.readFileSync(path.join(__dirname,
      '../supabase/migrations/20261202160000_card_history_2027.sql'), 'utf8'));
    const after = (await db.query(`select concept,amount from jaeger.card_history_effective
      where card_code='VISA' and year=2026 and month_number=12 order by sort_order`)).rows;
    assert.deepEqual(after, before);
    assert.equal((await db.query('select count(*)::int n from jaeger.months where year=2027')).rows[0].n, 12);
    assert.equal((await db.query(`select count(*)::int n from jaeger.card_history_effective
      where card_code='VISA' and year=2027`)).rows[0].n, 72);
    await db.exec(`insert into jaeger.card_events (legacy_id, month_key, card_code, event_type, amount, transaction_date)
      values ('jan-payment', 'Enero 27', 'VISA', 'abono', 40, '2026-12-02')`);
    const jan = (await db.query(`select concept,amount from jaeger.card_history_effective
      where card_code='VISA' and year=2027 and month_number=1 order by sort_order`)).rows;
    assert.equal(Number(jan.find(row => row.concept === 'Saldo anterior').amount), 100);
    assert.equal(Number(jan.find(row => row.concept === 'Pagos / Créditos').amount), 40);
    assert.equal(Number(jan.find(row => row.concept === 'Total/ Saldo Rotativo').amount), 60);
    await db.exec("update jaeger.card_events set amount=120 where legacy_id='dec-charge'");
    const opening = (await db.query(`select amount from jaeger.card_history_effective
      where card_code='VISA' and year=2027 and month_number=1 and concept='Saldo anterior'`)).rows[0];
    assert.equal(Number(opening.amount), 120);
  } finally {
    await db.close();
  }
});

test('la respuesta de tarjetas selecciona el año 2027 sin perder 2026', () => {
  const source = {
    cards: [{ card_code: 'VISA', display_name: 'Visa Personal', active: true }],
    history: [
      { card_code: 'VISA', year: 2026, month_number: 12, concept: 'Consumos', amount: 100 },
      { card_code: 'VISA', year: 2027, month_number: 1, concept: 'Pagos / Créditos', amount: 40 }
    ]
  };
  const result = transformSource('getTarjetasState', [{ anio: 2027, mes: 'Enero 27' }], source);
  assert.equal(result.tdcAnio, 2027);
  assert.equal(result.tcMesActual, 'Enero 27');
  assert.equal(result.tarjetas[0].meses2027.length, 12);
  assert.equal(result.tarjetas[0].historial2027.length, 6);
  assert.equal(result.tarjetas[0].historial2027.find(row => row.concepto === 'Pagos / Créditos')['Ene 27'], 40);
  assert.equal(result.tarjetas[0].historial2026.find(row => row.concepto === 'Consumos')['Dic 26'], 100);
});
