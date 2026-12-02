const test = require('node:test');
const assert = require('node:assert/strict');
const { transformSource } = require('../lib/jaeger-supabase-read');

test('ahorros ofrece solo subcategorías activas cuando hay catálogo', () => {
  const result = transformSource('getCatalogoFinanciero', [], {
    catalog: [
      { legacy_id: 'caja', kind: 'ahorro', name: 'Programado Caja', state: 'activo', balance_id: '10101.04' },
      { legacy_id: 'viaje', kind: 'ahorro', name: 'Viaje XTB', state: 'activo', balance_id: 'xtb' },
      { legacy_id: 'old', kind: 'ahorro', name: 'Ahorro viejo', state: 'inactivo', balance_id: 'old' }
    ],
    items: [
      { balance_id: '10101.04', name: 'Ahorro Programado Caja Familiar', balance_type: 'Activo', active: true },
      { balance_id: 'xtb', name: 'Viaje XTB', balance_type: 'Activo', active: true },
      { balance_id: 'other', name: 'Pago Terreno', balance_type: 'Activo', active: true }
    ]
  });
  assert.deepEqual(result.data.subcats.ahorro, ['Programado Caja', 'Viaje XTB']);
  assert.deepEqual(result.data.items.ahorro.map(item => item.balanceId), ['10101.04', 'xtb']);
});
