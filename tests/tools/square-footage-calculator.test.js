const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

// Expected areas come from tests/fixtures/square-footage-calculator/expected.py,
// which works them out with Python's fractions and mpmath, never from this
// page's code. Parser and rounding cases below are written out by hand from the
// exact definitions (1 in = 0.0254 m, 1 ft = 12 in, 1 yd = 3 ft).
module.exports = async ({ page, open, assert, fixtures, url, base }) => {
  const X = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  const browser = page.context().browser();
  await open();
  const text = s => page.locator(s).textContent();
  const area = i => page.locator('.sf-area').nth(i);
  const dim = (i, f) => area(i).locator(`input[data-f="${f}"]`);
  const sub = i => area(i).locator('.sf-sub').textContent();
  const formula = i => area(i).locator('.sf-formula').textContent();
  const reading = (i, f) => area(i).locator(`input[data-f="${f}"] + .sf-read`).textContent();
  const msg = i => area(i).locator('.msg.error').textContent();
  const shapeSel = i => area(i).locator('.sf-shape select');
  const modeSel = i => area(i).locator('select.sf-mode');
  const count = () => page.locator('.sf-area').count();
  const stats = async (p = page) => ({
    sqft: await p.textContent('#sf-sqft'), sqm: await p.textContent('#sf-sqm'), sqyd: await p.textContent('#sf-sqyd'),
    acre: await p.textContent('#sf-acre'), ha: await p.textContent('#sf-ha'),
  });
  const costLines = (p = page) => p.$$eval('#sf-cost-out li', ls => ls.map(l => [l.id, l.querySelector('b').textContent, (l.querySelector('.sf-w') || {}).textContent || '']));
  const waitText = async (sel, want, p = page) => {
    await p.waitForFunction(([s, w]) => { const e = document.querySelector(s); return e && e.textContent === w; }, [sel, want], { timeout: 15000 })
      .catch(async () => assert.equal(await p.textContent(sel), want, sel));
  };
  // Speed budgets are main-thread CPU time (Chrome's ThreadTime), never wall time.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const threadMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
  const cpuMs = async action => { const t0 = await threadMs(); await action(); return (await threadMs()) - t0; };
  const thrown = [];
  page.on('pageerror', e => thrown.push(e.message));

  // ---- The example explains itself: a living room, an L-shaped kitchen, less the island. ----
  assert.equal(await count(), 3);
  assert.equal(await page.inputValue('#sf-unit'), 'ft');
  assert.equal(await area(0).locator('h3').textContent(), '1. Living room');
  assert.equal(await sub(0), `${X.example.living} sq ft`);
  assert.equal(await sub(1), `${X.example.kitchen} sq ft`);
  assert.equal(await sub(2), `−${X.example.island} sq ft (subtracted)`);
  assert.equal(await formula(0), '15.5 × 12 = 186 sq ft');
  assert.equal(await formula(1), '12 × 10 + 6 × 4.5 = 147 sq ft');
  assert.equal(await formula(2), '6 × 3 = 18 sq ft');
  assert.equal(await text('#sf-big'), `${X.example.total.sqft} sq ft`);
  assert.equal(await text('#sf-work'), '186 + 147 − 18 = 315 sq ft');
  const ex = X.example.total;
  assert.deepEqual(await stats(), { sqft: ex.sqft, sqm: ex.sqm, sqyd: ex.sqyd, acre: ex.acre, ha: ex.ha });
  assert.equal(await page.isVisible('#sf-ha'), false, 'hectares only for a metric list');
  // How a box was read shows where it is not plain; "12'" is plain.
  assert.equal(await reading(0, 'l'), 'Read as 15 ft 6 in');
  assert.equal(await reading(0, 'w'), '');
  assert.equal(await reading(1, 'wb'), 'Read as 4 ft 6 in');
  // Sketches follow the values and say them in words.
  assert.equal(await area(0).locator('svg').getAttribute('aria-label'), 'Sketch. Rectangle 15 ft 6 in long and 12 ft wide.');
  assert.equal(await area(1).locator('svg').getAttribute('aria-label'), 'Sketch. L-shape: part A 12 ft by 10 ft, part B 6 ft by 4 ft 6 in.');
  assert.equal(await area(2).locator('svg').getAttribute('aria-label'), 'Sketch. Subtracted: Rectangle 6 ft long and 3 ft wide.');
  assert.deepEqual(await area(0).locator('svg text').allTextContents(), ['15 ft 6 in', '12 ft']);
  // Subtracted is said in words and drawn dashed, never by colour alone.
  assert.equal(await area(2).evaluate(e => getComputedStyle(e).borderTopStyle), 'dashed');
  // Waste, with nothing else filled in yet.
  assert.deepEqual(await costLines(), [['sf-buy', `${X.cost.buy} sq ft`, '315 sq ft × 1.1']]);
  assert.equal(await page.getAttribute('.sf-presets [data-w="10"]', 'aria-pressed'), 'true');
  // A first visit keeps a clean address.
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => location.hash), '');
  // Every box has a label of its own, and every button's name starts with its text.
  assert.deepEqual(await area(1).locator('label').allTextContents(), ['Name, area 2', 'Shape, area 2', 'Count it as, area 2',
    'Part A length, area 2', 'Part A width, area 2', 'Part B length, area 2', 'Part B width, area 2']);
  for (const b of await page.$$eval('#sf button', bs => bs.filter(b => b.offsetParent).map(b => [b.textContent.trim(), b.getAttribute('aria-label') || b.textContent.trim()]))) {
    assert.ok(b[1].startsWith(b[0]), `button "${b[0]}" is named "${b[1]}"`);
  }
  assert.equal(await area(1).locator('[data-act="dup"]').getAttribute('aria-label'), 'Duplicate: 2. Kitchen');

  // ---- The module: every form of length people type, read exactly. ----
  const parsed = await page.evaluate(cases => cases.map(([t, o]) => {
    const r = TTMeasure.parseLength(t, o);
    return r === null ? null : r.error ? r.error : `${r.value.n}/${r.value.d}`;
  }), [
    ['12', { unit: 'ft' }], ['12.5', { unit: 'ft' }], [`12' 6"`, {}], ['12 ft 6 in', {}], [`12'6-1/2"`, {}], [`6 1/2"`, {}], ['6½"', {}],
    ['¾', { unit: 'ft' }], ['12′ 6″', {}], ['12,5', { unit: 'ft' }], ['0,500', { unit: 'ft' }], ['1,234', { unit: 'in' }],
    ['1,234', { unit: 'in', decimalComma: true }], ['22,50', { unit: 'm' }], ['1.234,5', { unit: 'm' }], ['3 m 20 cm', {}], ['350 cm', {}],
    ['4 yd', {}], [`12'-6"`, {}], [`12' 6`, {}], ['12ft6in', {}], ['5\'\'', {}], ['١٢', { unit: 'ft' }], ['١٬٢٣٤', { unit: 'm' }], ['６', { unit: 'ft' }],
    ['.5', { unit: 'm' }], ['12 feet 6 inches', {}], ['', {}], ['  ', {}],
    [`12' 6" 3"`, {}], ['5//8', {}], ['1/0', {}], ['1/2/3', {}], ['12 x 10', {}], [`12'x10'`, {}], ['-5', {}], ['12²', {}], ['12\t10', {}],
    ['12 6', {}], [`6" 12'`, {}], [`12.5' 6"`, {}], ['3 m 2 ft', {}], ['12 furlongs', {}], ['6 5/4', {}], ['9'.repeat(16), {}], ['1'.repeat(61), {}],
  ]);
  // Expected metres, as decimals worked out by hand: 1 ft = 0.3048 m, 1 in = 0.0254 m.
  const metres = ['3.6576', '3.81', '3.81', '3.81', '3.8227', '0.1651', '0.1651', '0.2286', '3.81', '3.81', '0.1524', '31.3436',
    '0.0313436', '22.5', '1234.5', '3.2', '3.5', '3.6576', '3.81', '3.81', '3.81', '0.127', '3.6576', '1234', '1.8288', '0.5', '3.81'];
  const asRatio = d => { const [i, f = ''] = d.split('.'); return [BigInt(i + f), 10n ** BigInt(f.length)]; };
  metres.forEach((m, k) => {
    const [n, d] = asRatio(m), [pn, pd] = parsed[k].split('/').map(BigInt);
    assert.equal(pn * d, n * pd, `case ${k}: read ${parsed[k]}, expected ${m} m`);
  });
  assert.deepEqual(parsed.slice(metres.length), [null, null, 'repeat', 'slash', 'zero', 'slash', 'times', 'times', 'negative', 'chars', 'chars',
    'unit', 'order', 'part', 'system', 'word', 'mixed', 'big', 'long']);
  // A part must be less than one of the unit before it (12' 13" is a typo, and 1'234 is a
  // Swiss way of writing 1234, not 1 ft 234 in); 12-6 asks for units rather than saying it is
  // negative; a trailing decimal mark is a number still being typed; ˝ (as in PDFs) is an inch mark.
  const more = await page.evaluate(() => {
    const M = TTMeasure, r = (t, o) => { const x = M.parseLength(t, o); return x.error ? `${x.error}: ${x.message}` : `${x.value.n}/${x.value.d}`; };
    const n = (t, o) => { const x = M.parseNumber(t, o); return x.error ? `${x.error}: ${x.message}` : `${x.value.n}/${x.value.d}`; };
    return [r("1'234"), r(`12' 13"`), r('1 m 150 cm'), r('1 yd 3 ft'), r('1 yd 40 in'), r('2 cm 10 mm'), r('1 m 1000 mm'),
      r(`12' 11.99"`), r('1 m 999 mm'), r(`11' 11 15/16"`), r('12-6'), r('12 - 6'), r('12,', { unit: 'm' }), r('5/16˝'),
      // parseNumber also reads prices and percentages, so its messages do not speak of lengths.
      n('-5', { percent: true }), n('9'.repeat(21), { max: 20 }), n('3,'),
      // A whole Number or BigInt counts as a rational.
      `${M.mul(M.Q(1, 2), 3).n}/${M.mul(M.Q(1, 2), 3).d}`, `${M.mul(3n, M.Q(1, 2)).n}/${M.mul(3n, M.Q(1, 2)).d}`,
      M.isRational(3), M.round(3, 2).exact, M.format(M.mul(M.pi(), 2), { places: 4 }).text];
  });
  const pm = X.parse_more;
  assert.deepEqual(more, ['over: Inches after feet must be under 12.', 'over: Inches after feet must be under 12.',
    'over: Centimetres after metres must be under 100.', 'over: Feet after yards must be under 3.', 'over: Inches after yards must be under 36.',
    'over: Millimetres after centimetres must be under 10.', 'over: Millimetres after metres must be under 1,000.',
    pm[`12' 11.99"`], pm['1 m 999 mm'], pm[`11' 11 15/16"`], `unit: Give the unit of each part, as in 12' 6" or 12 ft 6 in.`,
    `unit: Give the unit of each part, as in 12' 6" or 12 ft 6 in.`, pm['12,'], pm['5/16˝'],
    'negative: This cannot be negative.', 'long: That is too long to be one number.', '3/1', '3/2', '3/2', true, true, '6.2832']);
  // Rounding happens once, halves away from zero, and nothing prints -0, NaN or 1e+21.
  const fmt = await page.evaluate(() => {
    const M = TTMeasure, f = (x, o) => M.format(x, o).text;
    return [f(M.dec('1.005')), f(M.dec('2.5'), { places: 0 }), f(M.dec('-2.5'), { places: 0 }), f(M.add(M.dec('0.1'), M.dec('0.2')), { places: 20 }),
      f(M.mul(M.dec('4.35'), M.Q(100))), f(M.dec('-0.004')), f(M.dec('1e21'.replace('e21', '000000000000000000000'))), f(M.dec('1234567.891'), { comma: true }),
      f(M.pi(M.Q(25)), { places: 10 }), f(M.pi(M.Q(25)), { places: 30 }), M.feetInches(M.parseLength("11' 11.97\"").value).text,
      M.feetInches(M.parseLength('350 cm').value).text, M.feetInches(M.parseLength('3/32"').value, { marks: true }).text,
      M.ceil(M.pi(M.Q(100))).toString(), M.floor(M.neg(M.pi())).toString(), M.cmp(M.pi(), M.dec('3.14159265358979')),
      M.isRational(M.area.triangleSides(M.Q(3), M.Q(4), M.Q(5))), M.area.triangleSides(M.Q(1), M.Q(2), M.Q(3)), M.area.ring(M.Q(2), M.Q(2)),
      M.area.sector(M.Q(1), M.Q(361)), M.toUnit(M.UNITS.volume.yd3.factor, 'volume', 'ft3').n.toString(), Object.keys(M.UNITS.length).join(' '),
      M.UNITS.length.constructor === undefined && M.UNITS.constructor === undefined];
  });
  assert.deepEqual(fmt, ['1.01', '3', '−3', '0.3', '435', '0', '1,000,000,000,000,000,000,000', '1\u00a0234\u00a0567,89', X.pi25_10, X.pi25_30,
    '12 ft', '11 ft 5 13/16 in', '⅛"', '315', '-4', 1, true, null, null, null, '27', 'in ft yd m cm mm', true]);
  // π is bounded tightly: [lo, hi] at 50 digits holds the 60-digit reference.
  const piB = await page.evaluate(() => TTMeasure.bounds(TTMeasure.pi(), 50).map(q => [q.n.toString(), q.d.toString()]));
  const ref = BigInt(X.pi60), S60 = 10n ** 60n;
  const [[ln, ld], [hn, hd]] = piB.map(([n, d]) => [BigInt(n), BigInt(d)]);
  assert.ok(ln * S60 <= (ref + 1n) * ld, 'lower bound of π is below π');
  assert.ok(hn * S60 >= ref * hd, 'upper bound of π is above π');
  assert.ok((hn * ld - ln * hd) * 10n ** 48n < ld * hd, 'π bounds are within 10^-48');

  // ---- Every shape, typed into a new area. ----
  await page.click('#sf-add');
  assert.equal(await count(), 4);
  assert.equal(await page.evaluate(() => document.activeElement.closest('.sf-name') !== null), true, 'focus on the new name box');
  assert.equal(await sub(3), 'Not counted yet: enter the length and width');
  assert.equal(await text('#sf-total-note'), 'Not counted yet: Area 4.');
  const setShape = async (shape, mode) => { await shapeSel(3).selectOption(shape); if (mode) await modeSel(3).selectOption(mode); };
  await setShape('square');
  await dim(3, 's').fill('12');
  assert.equal(await sub(3), `${X.shapes.square_12} sq ft`);
  await setShape('circle');
  await dim(3, 'd').fill('10');
  assert.equal(await sub(3), `${X.shapes.circle_d10} sq ft`);
  assert.equal(await formula(3), `π × (10 ÷ 2)² ≈ ${X.shapes.circle_d10} sq ft`);
  assert.equal(await area(3).locator('svg').getAttribute('aria-label'), 'Sketch. Circle 10 ft across.');
  await modeSel(3).selectOption('r');
  await dim(3, 'r').fill(`7' 3"`);
  assert.equal(await sub(3), `${X.shapes.circle_r7_3} sq ft`);
  assert.equal(await formula(3), `π × 7.25² ≈ ${X.shapes.circle_r7_3} sq ft`);
  await setShape('tri', 'bh');
  await dim(3, 'b').fill('12'); await dim(3, 'h').fill('8');
  assert.equal(await sub(3), `${X.shapes.tri_12_8} sq ft`);
  // Every label has its box, and no id is used twice: an area's heading once shared its id with the
  // Height box of a triangle or trapezoid, which left the label "Height, area 4" without a control.
  const labelsWithoutBox = () => page.$$eval('label', ls => ls.filter(l => l.htmlFor && !l.control).map(l => l.textContent));
  const idsUsedTwice = () => page.evaluate(() => { const n = {}; document.querySelectorAll('[id]').forEach(e => { n[e.id] = (n[e.id] || 0) + 1; }); return Object.keys(n).filter(k => n[k] > 1); });
  assert.deepEqual(await labelsWithoutBox(), [], 'triangle: every label has its box');
  assert.deepEqual(await idsUsedTwice(), [], 'triangle: no id is used twice');
  await modeSel(3).selectOption('abc');
  await dim(3, 'a').fill('3'); await dim(3, 'b').fill('4'); await dim(3, 'c').fill('5');
  assert.equal(await sub(3), `${X.shapes.tri_3_4_5} sq ft`);
  assert.equal(await formula(3), 's = (3 + 4 + 5) ÷ 2 = 6; √(s(s − a)(s − b)(s − c)) = 6 sq ft');
  await dim(3, 'a').fill('8'); await dim(3, 'b').fill('9'); await dim(3, 'c').fill('10');
  assert.equal(X.shapes.tri_8_9_10_digits.slice(0, 7), '34.1970');
  assert.equal(await sub(3), `${X.shapes.tri_8_9_10} sq ft`);
  assert.match(await formula(3), / ≈ 34\.2 sq ft$/);
  await setShape('trap');
  await dim(3, 'a').fill('10'); await dim(3, 'b').fill('6'); await dim(3, 'h').fill('5');
  assert.equal(await sub(3), `${X.shapes.trap_10_6_5} sq ft`);
  assert.equal(await formula(3), '(10 + 6) ÷ 2 × 5 = 40 sq ft');
  assert.deepEqual(await labelsWithoutBox(), [], 'trapezoid: every label has its box');
  assert.deepEqual(await idsUsedTwice(), [], 'trapezoid: no id is used twice');
  await setShape('ring', 'round');
  await dim(3, 'od').fill('16'); await dim(3, 'id').fill('10');
  assert.equal(await sub(3), `${X.shapes.ring_16_10} sq ft`);
  await modeSel(3).selectOption('rect');
  await dim(3, 'ol').fill('12'); await dim(3, 'ow').fill('9'); await dim(3, 'il').fill('8'); await dim(3, 'iw').fill('5');
  assert.equal(await sub(3), `${X.shapes.border_12_9_8_5} sq ft`);
  assert.equal(await formula(3), '12 × 9 − 8 × 5 = 68 sq ft');
  await setShape('sector');
  await dim(3, 'r').fill('3');
  await area(3).locator('[data-ang="180"]').click();
  assert.equal(await dim(3, 'ang').inputValue(), '180');
  assert.equal(await sub(3), `${X.shapes.semicircle_3} sq ft`);
  assert.equal(await area(3).locator('svg').getAttribute('aria-label'), 'Sketch. Semicircle with a radius of 3 ft.');
  await dim(3, 'r').fill(`4' 6"`); await dim(3, 'ang').fill('120°');
  assert.equal(await sub(3), `${X.shapes.sector_4_6_120} sq ft`);
  await setShape('lshape');
  await dim(3, 'la').fill(`20' 4-1/2"`); await dim(3, 'wa').fill('11′ 9¾″'); await dim(3, 'lb').fill(`7' 3/8"`); await dim(3, 'wb').fill(`5 ft 2 1/16 in`);
  assert.equal(await sub(3), `${X.shapes.l_fractions} sq ft`);
  assert.equal(await formula(3), `${X.l_parts[0]} × ${X.l_parts[1]} + ${X.l_parts[2]} × ${X.l_parts[3]} ≈ ${X.shapes.l_fractions} sq ft`);
  assert.equal(await reading(3, 'wa'), 'Read as 11 ft 9¾ in');
  assert.equal(await reading(3, 'wb'), 'Read as 5 ft 2 1/16 in');
  // Switching back to a shape brings back what was typed for it.
  await setShape('circle');
  assert.equal(await dim(3, 'r').inputValue(), `7' 3"`);
  await page.click('.sf-area >> nth=3 >> [data-act="del"]');
  assert.equal(await count(), 3);

  // ---- Mistakes: a message, aria-invalid and aria-describedby on the box it is about. ----
  const errorState = async (i, f) => {
    const box = dim(i, f), id = await area(i).locator('.msg.error').getAttribute('id');
    return { invalid: await box.getAttribute('aria-invalid'), describes: (await box.getAttribute('aria-describedby')).split(' ').includes(id), msg: await msg(i) };
  };
  await dim(0, 'l').fill(`12' 6" 3"`);
  // The message waits until typing pauses or the box is left.
  assert.equal(await msg(0), '');
  await dim(0, 'l').press('Tab');
  assert.deepEqual(await errorState(0, 'l'), { invalid: 'true', describes: true, msg: 'Length: Inches come twice: give each unit only once.' });
  assert.equal(await text('#sf-big'), '129 sq ft');
  assert.equal(await text('#sf-total-msg'), 'Not counted until its mistake is fixed: Living room.');
  assert.equal(await sub(0), 'Not counted until the mistake is fixed');
  for (const [typed, message] of [
    ['5//8', 'Length: A fraction has one slash, as in 5/8.'], ['1/0', 'Length: A fraction cannot have 0 under the line.'],
    ['0', 'Length must be more than 0.'], ['12²', 'Length: “²” is not part of a number.'], ['12 x 10', 'Length: That is two lengths: type one length in each box.'],
    ['12 6', `Length: Give the unit of each part, as in 12' 6" or 12 ft 6 in.`], ['2000000', 'Length is over 1,000,000 ft (304.8 km). Check the unit.'],
  ]) {
    await dim(0, 'l').fill(typed);
    await dim(0, 'l').press('Enter');
    assert.deepEqual(await errorState(0, 'l'), { invalid: 'true', describes: true, msg: message }, typed);
  }
  await dim(0, 'l').fill(`15' 6"`);
  assert.deepEqual(await errorState(0, 'l'), { invalid: null, describes: true, msg: '' });
  assert.equal(await text('#sf-big'), '315 sq ft');
  assert.equal(await text('#sf-total-msg'), '');
  // Three sides that make no triangle are refused, all three marked.
  await shapeSel(0).selectOption('tri');
  await modeSel(0).selectOption('abc');
  await dim(0, 'a').fill('3'); await dim(0, 'b').fill('4'); await dim(0, 'c').fill('7');
  await dim(0, 'c').press('Tab');
  assert.equal(await msg(0), 'These sides make no triangle: the longest, 7 ft, must be shorter than the other two together (7 ft).');
  for (const f of ['a', 'b', 'c']) assert.equal((await errorState(0, f)).invalid, 'true', f);
  // A hole as big as the ring, and an angle over 360°.
  await shapeSel(0).selectOption('ring');
  await modeSel(0).selectOption('round');
  await dim(0, 'od').fill('10'); await dim(0, 'id').fill('10'); await dim(0, 'id').press('Enter');
  assert.deepEqual(await errorState(0, 'id'), { invalid: 'true', describes: true, msg: 'The inner diameter must be smaller than the outer diameter.' });
  await shapeSel(0).selectOption('sector');
  await dim(0, 'r').fill('3'); await dim(0, 'ang').fill('400'); await dim(0, 'ang').press('Enter');
  assert.deepEqual(await errorState(0, 'ang'), { invalid: 'true', describes: true, msg: 'The angle must be more than 0° and at most 360°.' });
  await dim(0, 'ang').fill('-90'); await dim(0, 'ang').press('Enter');
  assert.equal(await msg(0), 'Angle: This cannot be negative.');
  await shapeSel(0).selectOption('rect');
  assert.equal(await sub(0), '186 sq ft');
  assert.equal(await msg(0), '');
  // Subtracting more than is added is an error for the total, not a negative area.
  await area(1).locator('.sf-op select').selectOption('s');
  await area(0).locator('.sf-op select').selectOption('s');
  assert.equal(await text('#sf-total-msg'), 'The subtracted areas (351 sq ft) are larger than the added ones (0 sq ft). Check which areas are set to Subtracted.');
  assert.equal(await text('#sf-big'), '–');
  await area(0).locator('.sf-op select').selectOption('a');
  await area(1).locator('.sf-op select').selectOption('a');
  assert.equal(await text('#sf-big'), '315 sq ft');
  // A waste allowance over 100% and a coverage of 0.
  await page.fill('#sf-waste', '150');
  await page.press('#sf-waste', 'Enter');
  assert.equal(await text('#sf-cost-msg'), 'The waste allowance must be between 0 and 100%.');
  // A screen reader hears the mistake as well as the total.
  await waitText('#sf-status', 'Total 315 square feet. The waste allowance must be between 0 and 100%.');
  assert.equal(await page.getAttribute('#sf-waste', 'aria-invalid'), 'true');
  assert.equal(await page.getAttribute('#sf-waste', 'aria-describedby'), 'sf-waste-read sf-cost-msg');
  await page.fill('#sf-waste', '-5');
  await page.press('#sf-waste', 'Enter');
  assert.equal(await text('#sf-cost-msg'), 'Waste allowance: This cannot be negative.');
  await page.fill('#sf-waste', '10');
  await page.fill('#sf-cov', '0'); await page.press('#sf-cov', 'Enter');
  assert.equal(await text('#sf-cost-msg'), 'The coverage per box must be more than 0.');
  assert.equal(await page.getAttribute('#sf-cov', 'aria-invalid'), 'true');

  // ---- Flooring: boxes rounded up, the area left over, and costs rounded once. ----
  await page.fill('#sf-cov', '23.4');
  await page.fill('#sf-price', '$3.49');
  assert.equal(await text('#sf-cost-msg'), '');
  assert.equal(X.cost.cost_area_raw, '241857/200', '346.5 × 3.49 is exactly 1,209.285');
  assert.deepEqual(await costLines(), [
    ['sf-buy', `${X.cost.buy} sq ft`, '315 sq ft × 1.1'],
    ['sf-boxes', X.cost.boxes, `${X.cost.buy} sq ft ÷ 23.4 sq ft ≈ ${X.cost.exact_boxes}, rounded up; 15 × 23.4 = ${X.cost.covered} sq ft, ${X.cost.left} sq ft left over`],
    ['sf-cost', `$${X.cost.cost_area}`, '346.5 sq ft × $3.49 per sq ft'],
    ['sf-cost-boxes', `$${X.cost.cost_boxes}`, '351 sq ft × $3.49 per sq ft'],
  ]);
  // An empty waste box means no waste allowance, not no answer.
  await page.fill('#sf-waste', '');
  const nw = X.no_waste;
  assert.deepEqual((await costLines()).map(l => l.slice(0, 2)), [['sf-buy', `${nw.buy} sq ft`], ['sf-boxes', nw.boxes],
    ['sf-cost', `$${nw.cost_area}`], ['sf-cost-boxes', `$${nw.cost_boxes}`]]);
  await page.fill('#sf-waste', '10');
  await page.selectOption('#sf-price-u', 'sqyd');
  await page.fill('#sf-price', '29.99');
  assert.equal(X.cost.cost_sqyd_raw, '230923/200', '38.5 sq yd × 29.99 is exactly 1,154.615');
  assert.equal((await costLines())[2][1], X.cost.cost_sqyd);
  assert.equal((await costLines())[2][2], `${X.cost.sqyd} sq yd × 29.99 per sq yd`);
  await page.selectOption('#sf-price-u', 'box');
  await page.fill('#sf-price', '52.99 €');
  assert.deepEqual((await costLines())[2], ['sf-cost', `${X.cost.per_box} €`, '15 × 52.99 €']);
  await page.selectOption('#sf-cov-u', 'sqm');
  await page.fill('#sf-cov', '2.22');
  assert.equal((await costLines())[1][1], X.cost_metric_box.boxes);
  assert.equal((await costLines())[1][2], `${X.cost_metric_box.buy_m2} m² ÷ 2.22 m² ≈ ${X.cost_metric_box.exact_boxes}, rounded up; 15 × 2.22 = ${X.cost_metric_box.covered} m², ${X.cost_metric_box.left} m² left over`);
  await page.selectOption('#sf-cov-u', 'sqft');
  await page.fill('#sf-cov', '23.4');
  await page.selectOption('#sf-price-u', 'sqft');
  await page.fill('#sf-price', '$3.49');
  // A preset sets the allowance.
  await page.click('.sf-presets [data-w="15"]');
  assert.equal(await page.inputValue('#sf-waste'), '15');
  assert.equal(await page.getAttribute('.sf-presets [data-w="15"]', 'aria-pressed'), 'true');
  await page.click('.sf-presets [data-w="10"]');

  // ---- Copy and the CSV act on what is on screen, also mid-typing. ----
  await dim(2, 'w').fill(`3' 0"`);
  await page.click('#sf-copy');
  const summary = [
    'Areas, measured in feet and inches:',
    '1. Living room: rectangle 15 ft 6 in × 12 ft = 186 sq ft',
    '2. Kitchen: L-shape A 12 ft × 10 ft, B 6 ft × 4 ft 6 in = 147 sq ft',
    '3. Kitchen island: rectangle 6 ft × 3 ft, subtracted = −18 sq ft',
    'Total: 315 sq ft = 29.26 m² = 35 sq yd = 0.0072 acres',
    'With 10% waste: 346.5 sq ft (315 sq ft × 1.1)',
    'Boxes: 15 (346.5 sq ft ÷ 23.4 sq ft ≈ 14.81, rounded up; 15 × 23.4 = 351 sq ft, 4.5 sq ft left over)',
    'Cost of the area with waste: $1,209.29 (346.5 sq ft × $3.49 per sq ft)',
    'Cost of 15 full boxes: $1,224.99 (351 sq ft × $3.49 per sq ft)',
  ].join('\n');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), summary);
  let downloads = 0;
  page.on('download', () => { downloads++; });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sf-csv')]);
  assert.equal(dl.suggestedFilename(), 'square-footage.csv');
  const bytes = fs.readFileSync(await dl.path());
  const csvText = [
    'Area,Name,Shape,Counted as,Sizes (feet and inches),Area (sq ft),Area (m²)',
    `1,Living room,Rectangle,Added,15 ft 6 in × 12 ft,186,${X.example.living_m2}`,
    `2,Kitchen,L-shape,Added,"A 12 ft × 10 ft, B 6 ft × 4 ft 6 in",147,${X.example.kitchen_m2}`,
    `3,Kitchen island,Rectangle,Subtracted,6 ft × 3 ft,-18,-${X.example.island_m2}`,
    ',Total,,,,315,29.26', '', 'Item,Value,Unit', 'Total,35,sq yd', 'Total,0.0072,acres', 'Waste allowance,10,%', 'Area with waste,346.5,sq ft',
    'Coverage per box,23.4,sq ft', 'Boxes,15,boxes', 'Left over,4.5,sq ft', 'Price,3.49,per sq ft', 'Cost of the area with waste,1209.29,$',
    'Cost of 15 full boxes,1224.99,$', '',
  ].join('\r\n');
  assert.deepEqual(bytes, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(csvText, 'utf8')]));
  // A double click downloads once: counted when the next download arrives after it.
  await page.dblclick('#sf-csv');
  // Names that a spreadsheet would run as a formula are made plain text.
  await area(2).locator('.sf-name input').fill('=HYPERLINK("x")');
  await area(1).locator('.sf-name input').fill('-Kitchen, west');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#sf-csv')]);
  const lines2 = fs.readFileSync(await dl2.path(), 'utf8').split('\r\n');
  assert.equal(downloads, 3, 'the double click downloaded once');
  assert.equal(lines2[2], `2,"'-Kitchen, west",L-shape,Added,"A 12 ft × 10 ft, B 6 ft × 4 ft 6 in",147,${X.example.kitchen_m2}`);
  assert.equal(lines2[3], `3,"'=HYPERLINK(""x"")",Rectangle,Subtracted,6 ft × 3 ft,-18,-${X.example.island_m2}`);
  await area(2).locator('.sf-name input').fill('Kitchen island');
  await area(1).locator('.sf-name input').fill('Kitchen');

  // ---- The link brings back exactly what was on screen. ----
  await page.click('#sf-link');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(url + '#v=1&u=ft&a=Living%20room,r,a,,'), link);
  const p2 = await page.context().newPage();
  await p2.goto(link);
  assert.equal(await p2.locator('.sf-area').count(), 3);
  assert.equal(await p2.textContent('#sf-big'), '315 sq ft');
  assert.deepEqual(await stats(p2), await stats());
  assert.deepEqual(await costLines(p2), await costLines());
  assert.equal(await p2.inputValue('#sf-price'), '$3.49');
  assert.equal(await p2.locator('.sf-area >> nth=1 >> input[data-f="wb"]').inputValue(), `4' 6"`);
  await p2.close();

  // ---- Units: switching converts what was typed, and switching straight back restores it. ----
  await page.selectOption('#sf-unit', 'm');
  assert.equal(await dim(0, 'l').inputValue(), X.convert.m[0]);
  assert.equal(await dim(1, 'wb').inputValue(), X.convert.m[1]);
  assert.equal(await text('#sf-convert-note'), 'Converted 8 lengths to metres.');
  assert.equal(await text('#sf-big'), `${X.example.total.sqm} m²`);
  assert.equal(await page.isVisible('#sf-ha'), true);
  assert.equal(await text('#sf-ha'), X.example.total.ha);
  assert.equal(await dim(0, 'l').getAttribute('inputmode'), 'decimal');
  await page.selectOption('#sf-unit', 'ft');
  assert.equal(await dim(0, 'l').inputValue(), `15' 6"`);
  assert.equal(await text('#sf-convert-note'), 'Back to feet and inches, as you typed them.');
  assert.equal(await dim(0, 'l').getAttribute('inputmode'), 'text');
  await page.selectOption('#sf-unit', 'yd');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue()], X.convert.yd);
  assert.deepEqual(X.convert.yd_exact, [false, true]);
  // 15' 6" and 10' are not whole numbers of ten-thousandths of a yard; the other six are.
  assert.equal(await text('#sf-convert-note'), 'Converted 8 lengths to yards. 2 were rounded to 4 decimal places; switch back to feet and inches to get what you typed.');
  await page.selectOption('#sf-unit', 'ft');
  await page.selectOption('#sf-unit', 'cm');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue()], X.convert.cm);
  await page.selectOption('#sf-unit', 'in');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue()], X.convert.in);
  assert.equal(await text('#sf-big'), '315 sq ft');
  assert.equal(await formula(0), '186 × 144 = 26,784 sq in = 186 sq ft');
  await page.selectOption('#sf-unit', 'ft');
  assert.equal(await dim(0, 'l').inputValue(), `15' 6"`);
  assert.equal(await dim(0, 'w').inputValue(), `12'`);
  // An acre and a hectare.
  await page.fill('.sf-area >> nth=0 >> input[data-f="l"]', '208.71');
  await page.fill('.sf-area >> nth=0 >> input[data-f="w"]', '208.71');
  await area(1).locator('[data-act="del"]').click();
  await area(1).locator('[data-act="del"]').click();
  assert.deepEqual(await stats(), Object.assign({}, X.acre_side, { ha: X.acre_side.ha }));
  await page.selectOption('#sf-unit', 'm');
  await dim(0, 'l').fill('100'); await dim(0, 'w').fill('100');
  assert.deepEqual(await stats(), X.hectare);
  await page.click('#sf-undo-btn');
  assert.equal(await count(), 2);
  await page.selectOption('#sf-unit', 'ft');
  // An area removed before the unit changed comes back in the new unit: 12 by 10 (feet)
  // is 3.6576 m by 3.048 m, not 12 m by 10 m. The same for a whole list.
  await page.goto(url);
  await dim(0, 'l').fill('12'); await dim(0, 'w').fill('10');
  await area(0).locator('[data-act="del"]').click();
  await page.selectOption('#sf-unit', 'm');
  await page.click('#sf-undo-btn');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue()], [X.undo_units.l_m, X.undo_units.w_m]);
  assert.equal(await sub(0), `${X.undo_units.area_m2} m²`);
  assert.equal(await text('#sf-big'), `${X.undo_units.list_m2} m²`);
  await page.click('#sf-clear');
  await page.selectOption('#sf-unit', 'cm');
  await page.click('#sf-undo-btn');
  assert.equal(await count(), 3);
  assert.equal(await text('#sf-big'), `${X.undo_units.list_m2} m²`);

  // ---- The keyboard: add, fill, move, duplicate, remove and undo without a mouse. ----
  await page.goto(url);
  await page.focus('#sf-add');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 4);
  await page.keyboard.type('Hall');
  await page.keyboard.press('Tab');           // shape
  await page.keyboard.press('Tab');           // count it as
  await page.keyboard.press('Tab');           // length
  await page.keyboard.type(`10' 6"`);
  await page.keyboard.press('Tab');           // width
  await page.keyboard.type('4');
  assert.equal(await sub(3), '42 sq ft');
  await waitText('#sf-big', '357 sq ft');
  // The total is announced once typing pauses, and written once.
  await page.waitForFunction(() => document.querySelector('#sf-status').textContent === 'Total 357 square feet.');
  const writes = await page.evaluate(() => new Promise(resolve => {
    let n = 0;
    const o = new MutationObserver(() => { n++; });
    o.observe(document.querySelector('#sf-status'), { childList: true, characterData: true, subtree: true });
    setTimeout(() => { o.disconnect(); resolve(n); }, 1600);
  }));
  assert.equal(writes, 0, 'no repeat announcement');
  await page.keyboard.press('Tab');           // Move up
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Move up');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal(await area(1).locator('h3').textContent(), '2. Hall');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Move up: 2. Hall');
  await page.keyboard.press('Tab');           // Move down
  await page.keyboard.press('Tab');           // Duplicate
  await page.keyboard.press('Space');
  assert.equal(await count(), 5);
  assert.equal(await area(2).locator('.sf-name input').inputValue(), 'Hall (copy)');
  assert.equal(await page.evaluate(() => document.activeElement.value), 'Hall (copy)');
  assert.equal(await text('#sf-big'), '399 sq ft');
  await page.focus('.sf-area >> nth=2 >> [data-act="del"]');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 4);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '3. Kitchen');
  assert.equal(await text('#sf-undo-text'), 'Removed Hall (copy).');
  await page.focus('#sf-undo-btn');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 5);
  assert.equal(await area(2).locator('h3').textContent(), '3. Hall (copy)');
  assert.equal(await page.isVisible('#sf-undo'), false);
  // A double click adds one area, also when both clicks reach the button (detail 1, then 2).
  await page.locator('#sf-add').evaluate(b => { for (const d of [1, 2]) b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: d })); });
  assert.equal(await count(), 6);
  // A double click on Remove removes one area, though the next one slides under the pointer.
  await area(1).locator('[data-act="del"]').dblclick();
  assert.equal(await count(), 5);
  assert.equal(await area(1).locator('h3').textContent(), '2. Hall (copy)');
  await page.click('#sf-undo-btn');
  assert.equal(await area(1).locator('h3').textContent(), '2. Hall');
  await area(5).locator('[data-act="del"]').click();
  assert.equal(await count(), 5);
  // Start a new list, then take it back.
  await page.click('#sf-clear');
  assert.equal(await count(), 1);
  assert.equal(await text('#sf-big'), '–');
  await page.click('#sf-undo-btn');
  assert.equal(await count(), 5);
  assert.equal(await text('#sf-big'), '399 sq ft');

  // ---- Back and Forward show results for what the boxes hold. ----
  await dim(0, 'w').fill('13');
  await waitText('#sf-big', '414.5 sq ft');
  await page.waitForFunction(() => /^#v=1&u=ft&a=Living%20room,r,a,,15'%206%22,13;/.test(location.hash));
  await page.goto(base + '/');
  await page.goBack();
  await page.waitForSelector('.sf-area');
  assert.equal(await dim(0, 'w').inputValue(), '13');
  assert.equal(await text('#sf-big'), '414.5 sq ft');
  // A browser that fills the boxes in again after the script ran (without input
  // events) and then shows the page: the results follow the boxes, and a unit
  // choice that does not match the boxes is put back.
  await page.evaluate(() => {
    document.querySelector('.sf-area input[data-f="w"]').value = '14';
    document.querySelector('.sf-area .sf-name input').value = 'Lounge';
    document.querySelector('#sf-unit').value = 'm';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  assert.equal(await text('#sf-big'), '430 sq ft');
  assert.equal(await area(0).locator('h3').textContent(), '1. Lounge');
  assert.equal(await page.inputValue('#sf-unit'), 'ft');

  // ---- A hostile or broken address never breaks the page or adds markup. ----
  const hostile = '#v=1&u=constructor&a=' + encodeURIComponent('<img src=x onerror=alert(1)>') + ',r,a,,%E0%A4%A,' + '9'.repeat(400) +
    ';__proto__,zz,q,__proto__,1e309,NaN;,c,a,r,-0&w=%ZZ&c=1e999&p=Infinity&pu=__proto__&cu=constructor&d=__proto__';
  await page.goto(url + hostile);
  await page.waitForSelector('.sf-area');
  assert.equal(await page.locator('.sf-area img, #sf img').count(), 0);
  assert.equal(await area(0).locator('.sf-name input').inputValue(), '<img src=x onerror=alert(1)>');
  assert.equal(await page.inputValue('#sf-unit'), 'ft');
  assert.equal(await count(), 3);
  assert.equal(await shapeSel(1).inputValue(), 'rect');
  assert.equal(await page.inputValue('#sf-price-u'), 'sqft');
  await page.press('#sf-price', 'Enter');
  assert.equal(await text('#sf-big'), '–');
  assert.ok((await text('#sf-cost-msg')).length > 0);
  // Thousands of rows: 50 are taken. An address over the limit is not read at all.
  await page.goto(url + '#v=1&u=ft&a=' + 'x,r,a,,1,1;'.repeat(1000));
  await page.waitForSelector('.sf-area');
  assert.equal(await count(), 50);
  assert.equal(await text('#sf-big'), '50 sq ft');
  assert.equal(await page.isDisabled('#sf-add'), true);
  assert.equal(await page.isVisible('#sf-max'), true);
  // Typing with 50 areas on the page stays quick.
  const busy = await cpuMs(async () => { await dim(49, 'l').fill('2'); await waitText('#sf-big', '51 sq ft'); });
  assert.ok(busy < 800, `typing with 50 areas took ${Math.round(busy)} ms of CPU`);
  await page.goto(url + '#v=1&u=ft&a=' + 'x,r,a,,1,1;'.repeat(3000));
  await page.waitForSelector('.sf-area');
  assert.equal(await count(), 3);
  assert.equal(await text('#sf-hash-note'), 'The page address holds more than this page can read, so the example is shown instead.');

  // ---- A megabyte pasted into a box is refused at once. ----
  await page.goto(url);
  const pasted = await cpuMs(async () => {
    await page.$eval('.sf-area input[data-f="l"]', el => { el.value = '1'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('.sf-area .sf-name input', el => { el.value = 'n'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#sf-price', el => { el.value = '9'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.press('.sf-area input[data-f="l"]', 'Enter');
  });
  assert.ok(pasted < 1500, `a megabyte paste took ${Math.round(pasted)} ms of CPU`);
  assert.equal(await msg(0), 'Length: That is too long to be one length.');
  assert.equal(await text('#sf-cost-msg'), 'Price: That is too long to be one number.');
  assert.equal((await area(0).locator('.sf-name input').inputValue()).length, 60);
  await page.waitForFunction(() => location.hash.length > 0);
  assert.ok((await page.evaluate(() => location.hash.length)) < 2000);

  // ---- A decimal-comma locale reads "1,234" as 1.234 and answers with commas. ----
  const de = await browser.newContext({ locale: 'de-DE' });
  const dp = await de.newPage();
  await dp.goto(url);
  await dp.selectOption('#sf-unit', 'm');
  await dp.click('#sf-clear');
  await dp.fill('.sf-area input[data-f="l"]', '4,2');
  await dp.fill('.sf-area input[data-f="w"]', '3,65');
  assert.equal(await dp.textContent('.sf-area .sf-sub'), `${X.metric_comma.room} m²`);
  await dp.click('#sf-add');
  await dp.fill('.sf-area >> nth=1 >> input[data-f="l"]', '2,5');
  await dp.fill('.sf-area >> nth=1 >> input[data-f="w"]', '1,2');
  const mc = X.metric_comma.total;
  assert.equal(await dp.textContent('#sf-big'), `${mc.sqm} m²`);
  assert.deepEqual(await stats(dp), mc);
  await dp.fill('.sf-area >> nth=1 >> input[data-f="l"]', '1,234');
  assert.equal(await dp.textContent('.sf-area >> nth=1 >> .sf-read'), 'Read as 1,234 m, with a decimal comma');
  // The flooring boxes say how they read such a number too.
  await dp.fill('#sf-cov', '1,250');
  assert.equal(await dp.textContent('#sf-cov-read'), 'Read as 1,25, with a decimal comma');
  // Its link shows the same in an English browser, where "1,234" alone would be 1234.
  await dp.waitForFunction(() => location.hash.includes('1%2C234'));
  const deLink = await dp.evaluate(() => location.href);
  const ep = await page.context().newPage();
  await ep.goto(deLink);
  assert.equal(await ep.textContent('#sf-big'), `${X.link_locale.sqm} m²`);
  assert.equal(await ep.textContent('.sf-area >> nth=1 >> .sf-read'), 'Read as 1,234 m, with a decimal comma');
  assert.equal(await ep.textContent('#sf-cov-read'), 'Read as 1,25, with a decimal comma');
  await ep.close();
  await de.close();
  // In English, "1,234" is one thousand two hundred and thirty-four, and "22,50" can only be a decimal.
  await page.selectOption('#sf-unit', 'm');
  await dim(0, 'l').fill('1,234');
  assert.equal(await reading(0, 'l'), 'Read as 1234 m, with a comma between thousands');
  // Other boxes hold decimal points, so answers keep the point.
  await dim(0, 'l').fill('22,50');
  assert.equal(await reading(0, 'l'), 'Read as 22.5 m');
  // A list typed with a decimal comma keeps it when the unit changes, and no converted length
  // reads as thousands: 10 ft is "3,0480" m, as "3,048" would be 3048 here.
  await page.goto(url);
  await page.click('#sf-clear');
  await dim(0, 'l').fill('10'); await dim(0, 'w').fill('15,5');
  assert.equal(await text('#sf-big'), `${X.comma_units.sqft} sq ft`);
  await page.selectOption('#sf-unit', 'm');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue()], [X.comma_units.l_m, X.comma_units.w_m]);
  assert.equal(await text('#sf-big'), `${X.comma_units.sqm} m²`);
  await page.selectOption('#sf-unit', 'yd');
  assert.equal(await text('#sf-big'), `${X.comma_units.sqft} sq ft`);
  // In English the flooring boxes read "1,250" as 1250, and say so.
  await page.fill('#sf-cov', '1,250');
  assert.equal(await text('#sf-cov-read'), 'Read as 1250, with a comma between thousands');
  await page.fill('#sf-price', '$1,250');
  assert.equal(await text('#sf-price-read'), 'Read as 1250, with a comma between thousands');
  await page.fill('#sf-cov', '23,4');
  assert.equal(await text('#sf-cov-read'), '');

  // ---- A phone with a touch screen. ----
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  const pp = await phone.newPage();
  const phoneErrors = [];
  pp.on('pageerror', e => phoneErrors.push(e.message));
  await pp.goto(url);
  assert.equal(await pp.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
  await pp.tap('.sf-area >> nth=0 >> input[data-f="l"]');
  await pp.keyboard.press('Control+A');
  await pp.keyboard.type('20');
  await pp.tap('.sf-area >> nth=0 >> input[data-f="w"]');
  await pp.keyboard.press('Control+A');
  await pp.keyboard.type(`10' 6"`);
  assert.equal(await pp.textContent('.sf-area .sf-sub'), '210 sq ft');
  await pp.tap('#sf-add');
  assert.equal(await pp.locator('.sf-area').count(), 4);
  await pp.tap('.sf-area >> nth=3 >> [data-act="up"]');
  assert.equal(await pp.textContent('.sf-area >> nth=2 >> h3'), '3. Area 3');
  assert.equal(await pp.textContent('#sf-big'), '339 sq ft');
  const sizes = await pp.$$eval('#sf input, #sf select, #sf button', els => els.filter(e => e.offsetParent).map(e => ({
    id: e.id || e.textContent, h: e.getBoundingClientRect().height, font: parseFloat(getComputedStyle(e).fontSize), tag: e.tagName })));
  for (const s of sizes) {
    assert.ok(s.h >= 44, `${s.id} is ${s.h}px tall`);
    if (s.tag !== 'BUTTON') assert.ok(s.font >= 16, `${s.id} has ${s.font}px text`);
  }
  // Select boxes are wide enough for their longest choice.
  for (const width of [320, 340, 390, 460, 540]) {
    await pp.setViewportSize({ width, height: 800 });
    for (const shape of ['sector', 'ring', 'lshape']) await pp.selectOption('.sf-area >> nth=0 >> .sf-shape select', shape);
    const cut = await pp.$$eval('#sf select', ss => ss.filter(s => s.offsetParent).map(s => {
      const c = document.createElement('canvas').getContext('2d'), cs = getComputedStyle(s);
      c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20;
      return [...s.options].filter(o => c.measureText(o.textContent).width > room).map(o => `${s.id}: ${o.textContent}`);
    }).flat());
    assert.deepEqual(cut, [], `cut off at ${width}px`);
    const clipped = await pp.$$eval('#sf button, #sf label', els => els.filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
    assert.deepEqual(clipped, [], `text wider than its button or label at ${width}px`);
    assert.equal(await pp.evaluate(w => document.documentElement.scrollWidth - w, width) <= 1, true, `sideways scroll at ${width}px`);
  }
  assert.deepEqual(phoneErrors, []);
  await phone.close();

  assert.deepEqual(thrown, []);
};
