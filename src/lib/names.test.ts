import { describe, expect, it } from 'vitest';
import { restyle } from './names';

describe('writing every name the same way', () => {
  const names = ['order_id', 'unitPrice', 'TOTAL AMOUNT', 'ship-to-city', 'Paid (USD)', 'e-mail', 'CPUTime', 'año_nuevo', '%', 'NASA code', 'Qty'];

  it('finds the words however they were run together', () => {
    expect(restyle(names, 'title')).toEqual(['Order ID', 'Unit Price', 'Total Amount', 'Ship To City', 'Paid (USD)', 'E-mail', 'CPU Time', 'Año Nuevo', '%', 'NASA Code', 'Qty']);
    expect(restyle(names, 'sentence')).toEqual(['Order ID', 'Unit price', 'Total amount', 'Ship to city', 'Paid (USD)', 'E-mail', 'CPU time', 'Año nuevo', '%', 'NASA code', 'Qty']);
    expect(restyle(names, 'snake')).toEqual(['order_id', 'unit_price', 'total_amount', 'ship_to_city', 'paid_usd', 'e_mail', 'cpu_time', 'año_nuevo', '%', 'nasa_code', 'qty']);
  });

  it('keeps names apart', () => {
    expect(restyle(['First Name', 'first_name', 'FirstName'], 'snake')).toEqual(['first_name', 'first_name_2', 'first_name_3']);
    expect(restyle(['a', 'A'], 'title')).toEqual(['A', 'A 2']);
  });

  it('changes nothing the second time', () => {
    for (const look of ['title', 'sentence', 'snake'] as const) expect(restyle(restyle(names, look), look)).toEqual(restyle(names, look));
  });
});
