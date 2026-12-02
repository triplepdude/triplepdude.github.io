const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

// Expected volumes, bag counts and costs come from tests/fixtures/concrete-calculator/
// expected.py, which works them out with Python's fractions and mpmath, never from this
// page's code. Exact volumes of the module's pours below are worked out by hand from the
// formulas in the guide (slab l × w × t, cylinder π d²/4 × h, and so on).
module.exports = async ({ page, open, assert, fixtures, url, base }) => {
  const X = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  const browser = page.context().browser();
  await open();
  const text = (s, p = page) => p.locator(s).textContent();
  const pour = (i, p = page) => p.locator('.cc-pour').nth(i);
  const dim = (i, f, p = page) => pour(i, p).locator(`input[data-f="${f}"]`);
  const sub = (i, p = page) => pour(i, p).locator('.cc-sub').textContent();
  const formula = i => pour(i).locator('.cc-formula').textContent();
  const reading = (i, f) => pour(i).locator(`input[data-f="${f}"] + .cc-read`).textContent();
  const msg = i => pour(i).locator('.msg.error').textContent();
  const typeSel = i => pour(i).locator('.cc-type select');
  const modeSel = i => pour(i).locator('select.cc-mode');
  const alt = i => pour(i).locator('svg').getAttribute('aria-label');
  const count = (p = page) => p.locator('.cc-pour').count();
  const stats = async (p = page) => ({ ft3: await p.textContent('#cc-ft3'), yd3: await p.textContent('#cc-yd3'), m3: await p.textContent('#cc-m3') });
  const lines = (sel, p = page) => p.$$eval(sel + ' li', ls => ls.map(l => [l.id, l.querySelector('b').textContent, (l.querySelector('.cc-w') || {}).textContent || '']));
  const sizes = (p = page) => p.$$eval('#cc-sizes tr', rs => rs.map(r => [...r.children].map(c => c.textContent)));
  const waitText = async (sel, want, p = page) => {
    await p.waitForFunction(([s, w]) => { const e = document.querySelector(s); return e && e.textContent === w; }, [sel, want], { timeout: 15000 })
      .catch(async () => assert.equal(await p.textContent(sel), want, sel));
  };
  const invalid = (loc) => loc.evaluate(e => [e.getAttribute('aria-invalid'), e.getAttribute('aria-describedby')]);
  // Speed budgets are main-thread CPU time (Chrome's ThreadTime), never wall time.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const threadMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
  const cpuMs = async action => { const t0 = await threadMs(); await action(); return (await threadMs()) - t0; };
  const E = X.example, B = X.bags, C = X.cost;

  // ---- The example explains itself: a patio and six fence posts. ----
  assert.equal(await count(), 2);
  assert.equal(await page.inputValue('#cc-unit'), 'ft');
  assert.equal(await pour(0).locator('h3').textContent(), '1. Patio');
  assert.equal(await sub(0), `${E.slab.yd3} yd³`);
  assert.equal(await sub(1), `${E.posts.yd3} yd³`);
  assert.equal(await formula(0), `12 ft × 10 ft × 4 in = 40 ft³ ≈ ${E.slab.yd3} yd³`);
  assert.equal(await formula(1), `6 × (π × (10 in ÷ 2)² × 30 in − 3½ in × 3½ in × 30 in) ≈ ${E.posts.ft3} ft³ ≈ ${E.posts.yd3} yd³`);
  assert.equal(await text('#cc-big'), `${E.total.yd3} yd³`);
  assert.equal(await text('#cc-work'), `${E.slab.yd3} + ${E.posts.yd3} ≈ ${E.total.yd3} yd³`);
  assert.deepEqual(await stats(), E.total);
  assert.equal(await reading(0, 'l'), '');
  assert.equal(await reading(1, 'ps'), 'Read as 3½ in');
  // Sketches follow the sizes and say them in words.
  assert.equal(await alt(0), 'Sketch. Slab 12 ft long, 10 ft wide and 4 in thick.');
  assert.equal(await alt(1), 'Sketch. Post holes: 6 holes 10 in across and 30 in deep, each with a square post 3½ in wide set 30 in deep.');
  assert.deepEqual(await pour(0).locator('svg text').allTextContents(), ['12 ft', '4 in', '10 ft']);
  // The waste margin, the bags and every bag size.
  assert.deepEqual(await lines('#cc-waste-out'), [['cc-buy', `${E.buy.yd3} yd³`, `${E.total.yd3} yd³ × 1.1; ${E.buy.ft3} ft³ = ${E.buy.m3} m³`]]);
  assert.equal(await page.getAttribute('.cc-presets [data-w="10"]', 'aria-pressed'), 'true');
  assert.equal(await page.inputValue('#cc-yield'), '0.60');
  assert.equal(await page.inputValue('#cc-yield-u'), 'ft3');
  assert.equal(await text('#cc-yield-src'), 'Quikrete’s data sheet for its Concrete Mix (No. 1101): 0.60 ft³ per 80 lb bag. Sakrete High-Strength Concrete Mix states the same.');
  assert.deepEqual(await lines('#cc-bag-out'), [
    ['cc-bags-n', E.sizes.lb80.bags, `${E.buy.ft3} ft³ ÷ 0.6 ft³ ≈ ${E.bags80_exact}, rounded up`],
    ['cc-weight', `${E.sizes.lb80.weight} (${E.sizes.lb80.other} kg)`, `${E.sizes.lb80.bags} × 80 lb, before the water goes in`]]);
  assert.equal(await text('#cc-bags-n'), `Bags of 80 lb: ${E.sizes.lb80.bags}${E.buy.ft3} ft³ ÷ 0.6 ft³ ≈ ${E.bags80_exact}, rounded up`);
  const S = E.sizes;
  assert.deepEqual(await sizes(), [['40 lb', '0.3 ft³', S.lb40.bags, S.lb40.weight], ['50 lb', '0.375 ft³', S.lb50.bags, S.lb50.weight],
    ['60 lb', '0.45 ft³', S.lb60.bags, S.lb60.weight], ['80 lb', '0.6 ft³', S.lb80.bags, S.lb80.weight],
    ['20 kg', '0.01 m³', S.kg20.bags, S.kg20.weight], ['25 kg', '0.012 m³', S.kg25.bags, S.kg25.weight]]);
  assert.equal(await page.getAttribute('#cc-sizes tr:nth-child(4)', 'class'), 'cc-now');
  assert.deepEqual(await lines('#cc-cost-out'), []);
  // A first visit keeps a clean address.
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => location.hash), '');
  // Every box has a label of its own, and every button's name starts with its text.
  assert.deepEqual(await pour(1).locator('label').allTextContents(), ['Name, pour 2', 'Pour, pour 2', 'Post in each hole, pour 2', 'Number of posts, pour 2',
    'Hole diameter (in), pour 2', 'Hole depth (in), pour 2', 'Post width (in), pour 2', 'Post depth (in), pour 2']);
  for (const b of await page.$$eval('#cc button', bs => bs.filter(b => b.offsetParent).map(b => [b.textContent.trim(), b.getAttribute('aria-label') || b.textContent.trim()]))) {
    assert.ok(b[1].startsWith(b[0]), `button "${b[0]}" is named "${b[1]}"`);
  }
  assert.equal(await pour(1).locator('[data-act="dup"]').getAttribute('aria-label'), 'Duplicate: 2. Fence posts');
  assert.deepEqual([await dim(0, 'l').getAttribute('inputmode'), await dim(1, 'n').getAttribute('inputmode'), await page.getAttribute('#cc-yield', 'inputmode')], ['text', 'numeric', 'decimal']);

  // ---- The module's pours, exactly: rationals as n/d, π as a symbol. ----
  const mod = await page.evaluate(() => {
    const M = TTMeasure, Q = M.Q, s = v => v === null ? null : M.isRational(v) ? `${v.n}/${v.d}` : `${v.q.n}/${v.q.d}+${v.p.n}/${v.p.d}π`;
    const V = M.volume;
    return [s(V.slab(Q(3), Q(4), Q(1, 10))), s(V.footing(Q(5), Q(1, 2), Q(3, 10))), s(V.wall(Q(10), Q(2), Q(1, 5))), s(V.cylinder(Q(2), Q(3))),
      s(V.tube(Q(2), Q(1), Q(4))), s(V.steps(3, Q(1, 5), Q(3, 10), Q(1))), s(V.steps(3n, Q(1, 5), Q(3, 10), Q(1), Q(1))),
      s(V.curbGutter(Q(10), Q(3, 20), Q(9, 20), Q(3, 5), Q(3, 20))), s(V.postHoles(4, Q(1, 4), Q(1), 'none')),
      s(V.postHoles(2, Q(1, 4), Q(1), 'square', Q(1, 10), Q(1, 2))), s(V.postHoles(2, Q(1, 4), Q(1), 'round', Q(1, 10), Q(1))),
      s(V.postHoles(1, Q(1, 4), Q(1), 'square', Q(1, 5), Q(1))), s(V.postHoles(1, Q(1, 4), Q(1), 'round', Q(1, 10), Q(2))), s(V.tube(Q(1), Q(1), Q(1))),
      s(M.mul(V.cylinder(Q(2), Q(3)), 4n)), M.ceil(M.div(V.cylinder(Q(2), Q(3)), Q(1, 100))).toString()];
  });
  // 3 × 4 × 0.1; 5 × 0.5 × 0.3; 10 × 2 × 0.2; π × 2²/4 × 3; π(2² − 1²)/4 × 4; 0.2 × 0.3 × 1 × 3 × 4 ÷ 2;
  // the same plus a landing 1 deep and 3 × 0.2 high; 10 × (0.15 × 0.45 + 0.6 × 0.15); 4 × π × 0.25²/4;
  // 2 × (π/64 − 0.1² × 0.5); 2 × (π/64 − π × 0.1²/4); a square post 0.2 wide is 0.28 across the corners,
  // too wide for a 0.25 hole; a post deeper than its hole; a tube with no wall; 4 × 3π; 3π ÷ 0.01 = 942.48 → 943.
  assert.deepEqual(mod, ['6/5', '3/4', '4/1', '0/1+3/1π', '0/1+3/1π', '9/25', '24/25', '63/40', '0/1+1/16π', '-1/100+1/32π', '0/1+21/800π',
    null, null, null, '0/1+12/1π', '943']);

  // ---- Every kind of pour, typed into a new pour. ----
  await page.click('#cc-add');
  assert.equal(await count(), 3);
  assert.equal(await page.evaluate(() => document.activeElement.closest('.cc-name') !== null), true, 'focus on the new name box');
  assert.equal(await sub(2), 'Not counted yet: enter the length, width and thickness');
  assert.equal(await text('#cc-total-note'), 'Not counted yet: Pour 3.');
  await dim(2, 'l').fill(`12'`); await dim(2, 'w').fill(`10'`); await dim(2, 't').fill('4 1/2');
  assert.equal(await sub(2), `${X.kinds.slab_frac.yd3} yd³`);
  assert.equal(await reading(2, 't'), 'Read as 4½ in');
  assert.equal(await formula(2), `12 ft × 10 ft × 4½ in = ${X.kinds.slab_frac.ft3} ft³ ≈ ${X.kinds.slab_frac.yd3} yd³`);
  for (const t of ['4½', '4-1/2"', `0' 4.5"`, '11.43 cm']) {
    await dim(2, 't').fill(t);
    assert.equal(await sub(2), `${X.kinds.slab_frac.yd3} yd³`, t);
    assert.equal(await reading(2, 't'), 'Read as 4½ in', t);
  }
  await typeSel(2).selectOption('footing');
  assert.equal(await sub(2), 'Not counted yet: enter the length, width and depth');
  await dim(2, 'l').fill(`20'`); await dim(2, 'w').fill('16'); await dim(2, 'd').fill('8');
  assert.equal(await dim(2, 'n').getAttribute('placeholder'), '1');
  await dim(2, 'n').fill('4');
  assert.equal(await sub(2), `${X.kinds.footing_4.yd3} yd³`);
  assert.equal(await formula(2), `20 ft × 16 in × 8 in × 4 ≈ ${X.kinds.footing_4.ft3} ft³ ≈ ${X.kinds.footing_4.yd3} yd³`);
  assert.equal(await alt(2), 'Sketch. 4 footings, each 20 ft long, 16 in wide and 8 in deep.');
  await typeSel(2).selectOption('wall');
  await dim(2, 'l').fill(`20'`); await dim(2, 'h').fill(`8'`); await dim(2, 't').fill('8');
  assert.equal(await formula(2), `20 ft × 8 ft × 8 in ≈ ${X.kinds.wall.ft3} ft³ ≈ ${X.kinds.wall.yd3} yd³`);
  // Every box is named by its own label, also the Height box, whose id must not be the pour heading's.
  const unlabelled = () => page.$$eval('#cc label', ls => ls.filter(l => !l.control).map(l => l.textContent));
  const ids = () => page.$$eval('[id]', es => es.map(e => e.id).filter((id, k, all) => all.indexOf(id) !== k));
  assert.deepEqual(await unlabelled(), []);
  assert.deepEqual(await ids(), [], 'no id twice');
  assert.equal(await page.getByLabel('Height (ft), pour 3', { exact: true }).inputValue(), `8'`);
  await typeSel(2).selectOption('column');
  assert.deepEqual(await pour(2).locator('.cc-tubes button').allTextContents(), ['6 in', '8 in', '10 in', '12 in', '14 in', '16 in', '18 in', '24 in']);
  await pour(2).locator('[data-tube="10"]').click();
  assert.equal(await dim(2, 'd').inputValue(), '10');
  assert.equal(await pour(2).locator('[data-tube="10"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await pour(2).locator('[data-tube="12"]').getAttribute('aria-pressed'), 'false');
  await dim(2, 'h').fill(`4'`); await dim(2, 'n').fill('4');
  assert.equal(await sub(2), `${X.kinds.column_4.yd3} yd³`);
  assert.equal(await formula(2), `π × (10 in ÷ 2)² × 4 ft × 4 ≈ ${X.kinds.column_4.ft3} ft³ ≈ ${X.kinds.column_4.yd3} yd³`);
  assert.equal(await alt(2), 'Sketch. 4 round columns, each 10 in across and 4 ft high.');
  assert.deepEqual(await unlabelled(), []);
  assert.deepEqual(await ids(), [], 'no id twice');
  assert.equal(await page.getByLabel('Height (ft), pour 3', { exact: true }).inputValue(), `4'`);
  await typeSel(2).selectOption('steps');
  await dim(2, 'n').fill('3'); await dim(2, 'r').fill('7'); await dim(2, 'u').fill('11'); await dim(2, 'w').fill(`4'`); await dim(2, 'p').fill(`3'`);
  assert.equal(await sub(2), `${X.kinds.steps_landing.yd3} yd³`);
  assert.equal(await formula(2), `7 in × 11 in × 4 ft × (3 × 4 ÷ 2) + 3 ft × 4 ft × (3 × 7 in) ≈ ${X.kinds.steps_landing.ft3} ft³ ≈ ${X.kinds.steps_landing.yd3} yd³`);
  await dim(2, 'p').fill('');
  assert.equal(await formula(2), `7 in × 11 in × 4 ft × (3 × 4 ÷ 2) ≈ ${X.kinds.steps.ft3} ft³ ≈ ${X.kinds.steps.yd3} yd³`);
  await dim(2, 'p').fill('0');
  assert.equal(await formula(2), `7 in × 11 in × 4 ft × (3 × 4 ÷ 2) ≈ ${X.kinds.steps.ft3} ft³ ≈ ${X.kinds.steps.yd3} yd³`, 'a landing of 0 is none');
  await dim(2, 'p').fill('');
  assert.equal(await alt(2), 'Sketch. Steps: 3 steps, each 7 in high and 11 in deep, 4 ft wide, with no landing.');
  await typeSel(2).selectOption('curb');
  await dim(2, 'l').fill(`60'`); await dim(2, 'cd').fill('6'); await dim(2, 'ch').fill('18'); await dim(2, 'gw').fill('24'); await dim(2, 'gt').fill('7');
  assert.equal(await formula(2), `60 ft × (6 in × 18 in + 24 in × 7 in) = ${X.kinds.curb.ft3} ft³ ≈ ${X.kinds.curb.yd3} yd³`);
  assert.equal(await sub(2), `${X.kinds.curb.yd3} yd³`);
  assert.equal(await alt(2), 'Sketch. Kerb and gutter 60 ft long: kerb 6 in deep and 18 in high, gutter 24 in wide and 7 in thick.');
  assert.deepEqual(await pour(2).locator('label').allTextContents(), ['Name, pour 3', 'Pour, pour 3', 'Length (ft), pour 3', 'Kerb depth (in), pour 3',
    'Kerb height (in), pour 3', 'Gutter width (in), pour 3', 'Flag thickness (in), pour 3']);
  await typeSel(2).selectOption('posts');
  await modeSel(2).selectOption('rd');
  assert.equal(await pour(2).locator('label[for$="-ps"]').textContent(), 'Post diameter (in), pour 3');
  await dim(2, 'n').fill('4'); await dim(2, 'hd').fill('12'); await dim(2, 'dp').fill('36'); await dim(2, 'ps').fill('4'); await dim(2, 'pd').fill('30');
  assert.equal(await sub(2), `${X.kinds.posts_round.yd3} yd³`);
  assert.equal(await formula(2), `4 × (π × (12 in ÷ 2)² × 36 in − π × (4 in ÷ 2)² × 30 in) ≈ ${X.kinds.posts_round.ft3} ft³ ≈ ${X.kinds.posts_round.yd3} yd³`);
  await modeSel(2).selectOption('no');
  assert.equal(await pour(2).locator('input[data-f="ps"]').count(), 0);
  await dim(2, 'n').fill('3'); await dim(2, 'dp').fill('48');
  assert.equal(await formula(2), `3 × π × (12 in ÷ 2)² × 48 in ≈ ${X.kinds.posts_none.ft3} ft³ ≈ ${X.kinds.posts_none.yd3} yd³`);
  assert.equal(await alt(2), 'Sketch. Post holes: 3 holes 12 in across and 48 in deep, with no post.');
  // Each kind keeps what was typed for it.
  await typeSel(2).selectOption('slab');
  assert.equal(await dim(2, 't').inputValue(), '11.43 cm');
  assert.equal(await sub(2), `${X.kinds.slab_frac.yd3} yd³`);

  // ---- Mistakes: shown once typing pauses, or at once with Enter, and tied to their box. ----
  await typeSel(2).selectOption('posts');
  await modeSel(2).selectOption('sq');
  await dim(2, 'ps').fill('');
  assert.equal(await sub(2), 'Not counted yet: enter the post width');
  await dim(2, 'ps').fill('3½'); await dim(2, 'hd').fill('4');
  assert.equal(await sub(2), 'Not counted yet');
  const errorText = `A square post 3½ in wide is 4 ${X.diag_sixteenths - 64}/16 in across the corners, so it does not fit a hole 4 in across.`;
  await waitText('.cc-pour:nth-child(3) .msg.error', errorText);
  assert.equal(await sub(2), 'Not counted until the mistake is fixed');
  const msgId = await pour(2).locator('.msg.error').getAttribute('id');
  for (const f of ['ps', 'hd']) {
    const [inv, desc] = await invalid(dim(2, f));
    assert.equal(inv, 'true', f);
    assert.ok(desc.split(' ').includes(msgId), `${f} points at the message`);
  }
  assert.equal(await dim(2, 'dp').getAttribute('aria-invalid'), null);
  assert.equal(await text('#cc-total-msg'), 'Not counted until its mistake is fixed: Pour 3.');
  await dim(2, 'hd').fill('12'); await dim(2, 'pd').fill('50');
  await dim(2, 'pd').press('Enter');
  assert.equal(await msg(2), 'The post cannot go deeper (50 in) than the hole (48 in).');
  assert.equal(await dim(2, 'pd').getAttribute('aria-invalid'), 'true');
  assert.equal(await dim(2, 'ps').getAttribute('aria-invalid'), null);
  await dim(2, 'pd').fill('');
  for (const n of ['2.5', '0', '10001']) {
    await dim(2, 'n').fill(n);
    await dim(2, 'n').press('Enter');
    assert.equal(await msg(2), 'Number of posts must be a whole number from 1 to 10,000.', n);
  }
  await dim(2, 'n').fill('3');
  await dim(2, 'n').press('Enter');
  assert.equal(await msg(2), '');
  assert.equal(await dim(2, 'n').getAttribute('aria-invalid'), null);
  await typeSel(2).selectOption('slab');
  await dim(2, 'l').fill('12 x 10');
  await dim(2, 'l').press('Enter');
  assert.equal(await msg(2), 'Length: That is two lengths: type one length in each box.');
  await dim(2, 'l').fill(`12'`); await dim(2, 't').fill('0');
  await dim(2, 't').press('Enter');
  assert.equal(await msg(2), 'Thickness must be more than 0.');
  assert.equal(await text('#cc-big'), `${E.total.yd3} yd³`);
  await page.click('#cc-copy');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('\nNot counted: '));
  const partial = (await page.evaluate(() => navigator.clipboard.readText())).split('\n');
  assert.deepEqual([partial[3], partial[5]], ['3. Pour 3: slab 12 ft × 10 ft × 0 (not counted)', 'Not counted: Pour 3']);
  await pour(2).locator('[data-act="del"]').click();
  assert.equal(await count(), 2);
  assert.equal(await text('#cc-total-msg'), '');

  // ---- The waste margin: presets with their reasons, and a box that can be emptied. ----
  await page.click('.cc-presets [data-w="5"]');
  assert.equal((await lines('#cc-waste-out'))[0][1], `${B.buy5.yd3} yd³`);
  assert.equal(await text('#cc-bags-n b'), B.waste5_80);
  await page.click('.cc-presets [data-w="0"]');
  assert.deepEqual(await lines('#cc-waste-out'), [['cc-buy', `${B.buy0.yd3} yd³`, `${E.total.yd3} yd³ × 1; ${B.buy0.ft3} ft³ = ${B.buy0.m3} m³`]]);
  assert.equal(await text('#cc-bags-n b'), B.waste0_80);
  assert.equal(await page.getAttribute('.cc-presets [data-w="0"]', 'aria-pressed'), 'true');
  await page.fill('#cc-waste', '150');
  await page.press('#cc-waste', 'Enter');
  assert.equal(await text('#cc-waste-msg'), 'The waste margin must be between 0 and 100%.');
  assert.deepEqual(await invalid(page.locator('#cc-waste')), ['true', 'cc-waste-read cc-waste-msg']);
  assert.deepEqual(await lines('#cc-bag-out'), []);
  await page.fill('#cc-waste', '');
  assert.equal(await text('#cc-bags-n b'), B.waste0_80, 'an empty box means no margin');
  assert.equal(await page.getAttribute('#cc-waste', 'aria-invalid'), null);
  await page.fill('#cc-waste', '10%');
  assert.equal(await text('#cc-bags-n b'), S.lb80.bags);

  // ---- Bags: the makers' yields, the visitor's own, and any bag. ----
  await page.selectOption('#cc-bag', 'lb40');
  assert.deepEqual([await page.inputValue('#cc-yield'), await page.inputValue('#cc-yield-u')], ['0.30', 'ft3']);
  assert.deepEqual((await lines('#cc-bag-out'))[0], ['cc-bags-n', S.lb40.bags, `${E.buy.ft3} ft³ ÷ 0.3 ft³ ≈ ${E.bags40_exact}, rounded up`]);
  await page.selectOption('#cc-bag', 'kg20');
  assert.deepEqual([await page.inputValue('#cc-yield'), await page.inputValue('#cc-yield-u')], ['0.01', 'm3']);
  assert.deepEqual(await lines('#cc-bag-out'), [
    ['cc-bags-n', S.kg20.bags, `${E.buy.m3} m³ ÷ 0.01 m³ ≈ ${E.kg20_exact}, rounded up`],
    ['cc-weight', `${S.kg20.weight} (${S.kg20.other} lb)`, `${S.kg20.bags} × 20 kg, before the water goes in`]]);
  assert.equal(await text('#cc-yield-src'), 'Tarmac’s data sheet for Blue Circle Multi-Purpose Concrete (UK): about 0.01 m³ per 20 kg bag. Heidelberg Materials states 0.008 m³ for its 40N Concrete.');
  assert.equal(await page.getAttribute('#cc-sizes tr:nth-child(5)', 'class'), 'cc-now');
  // A 25 kg bag holds more than a 20 kg one: Sakrete's 0.012 m³ (Kilsaran's table: 40 bags make about 0.5 m³).
  await page.selectOption('#cc-bag', 'kg25');
  assert.deepEqual([await page.inputValue('#cc-yield'), await page.inputValue('#cc-yield-u')], ['0.012', 'm3']);
  assert.equal(await text('#cc-bags-n b'), S.kg25.bags);
  assert.equal(await text('#cc-yield-src'), 'Sakrete’s data sheet for its High-Strength Concrete Mix: 0.012 m³ (0.41 ft³) per 25 kg bag sold in Canada. Kilsaran’s table for KPRO Multi-Purpose Concrete (Ireland) gives about 0.5 m³ from 40 bags.');
  await page.selectOption('#cc-bag', 'lb80');
  await page.fill('#cc-yield', '0.66');
  assert.deepEqual((await lines('#cc-bag-out'))[0], ['cc-bags-n', B.y066, `${E.buy.ft3} ft³ ÷ 0.66 ft³ ≈ ${B.y066_exact}, rounded up`]);
  assert.ok((await text('#cc-yield-src')).startsWith('Your yield. Quikrete’s data sheet'));
  await page.selectOption('#cc-bag', 'lb60');
  assert.equal(await page.inputValue('#cc-yield'), '0.45');
  await page.selectOption('#cc-bag', 'lb80');
  assert.equal(await page.inputValue('#cc-yield'), '0.66', 'what was typed for a bag comes back with it');
  await page.fill('#cc-yield', '17');
  await page.selectOption('#cc-yield-u', 'L');
  assert.deepEqual((await lines('#cc-bag-out'))[0], ['cc-bags-n', B.l17, `${B.buy_L} L ÷ 17 L ≈ ${B.l17_exact}, rounded up`]);
  await page.fill('#cc-yield', '0');
  await page.press('#cc-yield', 'Enter');
  assert.equal(await text('#cc-bag-msg'), 'The yield per bag must be more than 0.');
  assert.deepEqual(await invalid(page.locator('#cc-yield')), ['true', 'cc-yield-read cc-yield-src cc-bag-msg']);
  await page.fill('#cc-yield', '2000');
  await page.press('#cc-yield', 'Enter');
  assert.equal(await text('#cc-bag-msg'), 'That yield is more than a cubic metre: check the unit.');
  await page.fill('#cc-yield', '0.60');
  await page.selectOption('#cc-yield-u', 'ft3');
  assert.equal(await text('#cc-bag-msg'), '');
  assert.ok((await text('#cc-yield-src')).startsWith('Quikrete’s data sheet'), 'the maker’s yield typed back is not called yours');
  await page.selectOption('#cc-bag', 'other');
  assert.equal(await page.isVisible('#cc-bw'), true);
  assert.deepEqual(await lines('#cc-bag-out'), [['cc-bags-n', '–', 'Type the weight and the yield of your bag.']]);
  await page.fill('#cc-bw', '90'); await page.fill('#cc-yield', '0.675');
  assert.deepEqual(await lines('#cc-bag-out'), [
    ['cc-bags-n', B.other90, `${E.buy.ft3} ft³ ÷ 0.675 ft³ ≈ ${B.other90_exact}, rounded up`],
    ['cc-weight', `${B.other90_lb} lb (${B.other90_kg} kg)`, `${B.other90} × 90 lb, before the water goes in`]]);
  assert.equal(await text('#cc-bags-n'), `Bags of 90 lb: ${B.other90}${E.buy.ft3} ft³ ÷ 0.675 ft³ ≈ ${B.other90_exact}, rounded up`);
  await page.fill('#cc-bw', '9000');
  await page.press('#cc-bw', 'Enter');
  assert.equal(await text('#cc-bag-msg'), 'The bag weight must be at most 2,000 kg (4,409 lb).');
  assert.equal(await page.getAttribute('#cc-bw', 'aria-invalid'), 'true');
  await page.fill('#cc-bw', '90');
  await page.selectOption('#cc-bag', 'lb80');
  assert.equal(await page.isVisible('#cc-bw'), false);
  assert.equal(await text('#cc-bags-n b'), S.lb80.bags);

  // ---- Bags against ready-mix, with a fee, a minimum order and the point where ready-mix wins. ----
  await page.fill('#cc-pb', '$6.98');
  assert.deepEqual(await lines('#cc-cost-out'), [['cc-cost-bags', `$${C.bags}`, `${S.lb80.bags} × $6.98`]]);
  await page.fill('#cc-rp', '165'); await page.fill('#cc-fee', '100'); await page.fill('#cc-min', '1');
  const costWith = (o, order) => [
    ['cc-cost-bags', `$${C.bags}`, `${S.lb80.bags} × $6.98`],
    ['cc-cost-rm', `$${o.rm}`, `${order} yd³ × $165.00 + $100.00 fee`],
    ['cc-cost-verdict', `Ready-mix costs $${o.diff} less.`, ''],
    ['cc-cost-even', `Ready-mix becomes cheaper from about ${o.even} yd³ (about ${o.even_bags} bags of 80 lb) at these prices.`, '']];
  assert.deepEqual(await lines('#cc-cost-out'), costWith(C.min1, C.min1.order));
  await page.fill('#cc-min', '3');
  assert.deepEqual(await lines('#cc-cost-out'), costWith(C.min3, 'the minimum order, ' + C.min3.order));
  await page.fill('#cc-min', '');
  assert.deepEqual(await lines('#cc-cost-out'), costWith(C.none, C.none.order));
  await page.fill('#cc-fee', '');
  assert.deepEqual((await lines('#cc-cost-out')).slice(1), [
    ['cc-cost-rm', `$${C.nofee.rm}`, `${C.none.order} yd³ × $165.00`],
    ['cc-cost-verdict', `Ready-mix costs $${C.nofee.diff} less.`, ''],
    ['cc-cost-even', `At these prices ready-mix is cheaper at any size: $165.00 per yd³, against $${C.b_per_yd3} in bags.`, '']]);
  await page.fill('#cc-fee', '100'); await page.fill('#cc-rp', '400');
  assert.deepEqual((await lines('#cc-cost-out')).slice(1), [
    ['cc-cost-rm', `$${C.rm400.rm}`, `${C.none.order} yd³ × $400.00 + $100.00 fee`],
    ['cc-cost-verdict', `Bags cost $${C.rm400.diff} less.`, ''],
    ['cc-cost-even', `At these prices bags stay cheaper at any size: $${C.b_per_yd3} per yd³ in bags, against $400.00 for ready-mix.`, '']]);
  // Two currencies are refused, and the box with the second one is marked.
  await page.fill('#cc-fee', '£100');
  await page.press('#cc-fee', 'Enter');
  assert.equal(await text('#cc-cost-msg'), 'The prices use two currency signs, $ and £: use one currency.');
  await waitText('#cc-status', `Total ${E.total.yd3} cubic yards. ${S.lb80.bags} bags of 80 lb with the waste margin. The prices use two currency signs, $ and £: use one currency.`);
  assert.deepEqual(await invalid(page.locator('#cc-fee')), ['true', 'cc-fee-read cc-cost-msg']);
  assert.equal(await page.getAttribute('#cc-pb', 'aria-invalid'), null);
  await page.fill('#cc-fee', '100'); await page.fill('#cc-rp', '165'); await page.fill('#cc-min', '1');
  await page.press('#cc-min', 'Enter');
  assert.equal(await text('#cc-cost-msg'), '');
  assert.deepEqual(await lines('#cc-cost-out'), costWith(C.min1, C.min1.order));
  await waitText('#cc-status', `Total ${E.total.yd3} cubic yards. ${S.lb80.bags} bags of 80 lb with the waste margin. Ready-mix costs $${C.min1.diff} less.`);

  // ---- Copy, the CSV and a link all bring the result up to date first. ----
  await page.click('#cc-copy');
  const summary = [
    'Concrete, measured in feet and inches:',
    `1. Patio: slab 12 ft × 10 ft × 4 in = 40 ft³ (${E.slab.yd3} yd³)`,
    `2. Fence posts: 6 post holes 10 in across and 30 in deep, square posts 3½ in wide set 30 in deep = ${E.posts.ft3} ft³ (${E.posts.yd3} yd³)`,
    `Total: ${E.total.ft3} ft³ = ${E.total.yd3} yd³ = ${E.total.m3} m³`,
    `With 10% waste: ${E.buy.ft3} ft³ = ${E.buy.yd3} yd³ = ${E.buy.m3} m³`,
    `Bags of 80 lb at 0.6 ft³ each (Quikrete Concrete Mix No. 1101): ${S.lb80.bags}, ${S.lb80.weight} (${S.lb80.other} kg) to carry`,
    `Cost of bags: $${C.bags} (${S.lb80.bags} × $6.98)`,
    `Cost of ready-mix: $${C.min1.rm} (${C.min1.order} yd³ × $165.00 + $100.00 fee)`,
    `Ready-mix costs $${C.min1.diff} less.`,
    `Ready-mix becomes cheaper from about ${C.min1.even} yd³ (about ${C.min1.even_bags} bags of 80 lb) at these prices.`,
  ].join('\n');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), summary);
  let downloads = 0;
  page.on('download', () => { downloads++; });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#cc-csv')]);
  assert.equal(dl.suggestedFilename(), 'concrete.csv');
  const csvText = [
    'Pour,Name,Kind,Sizes (feet and inches),Volume (ft³),Volume (yd³),Volume (m³)',
    `1,Patio,Slab,12 ft × 10 ft × 4 in,40,${E.slab.yd3},${E.slab.m3}`,
    `2,Fence posts,Post holes,"6 post holes 10 in across and 30 in deep, square posts 3½ in wide set 30 in deep",${E.posts.ft3},${E.posts.yd3},${E.posts.m3}`,
    `,Total,,,${E.total.ft3},${E.total.yd3},${E.total.m3}`, '', 'Item,Value,Unit', 'Waste margin,10,%',
    `Volume with waste,${E.buy.ft3},ft³`, `Volume with waste,${E.buy.yd3},yd³`, `Volume with waste,${E.buy.m3},m³`,
    'Bag,80,lb', 'Yield per bag,0.6,ft³', `Bags,${S.lb80.bags},bags`, `Weight to carry,${S.lb80.weight.replace(/,| lb/g, '')},lb`, `Weight to carry,${S.lb80.other.replace(/,/g, '')},kg`,
    `Bags of 40 lb at 0.3 ft³,${S.lb40.bags},bags`, `Bags of 50 lb at 0.375 ft³,${S.lb50.bags},bags`, `Bags of 60 lb at 0.45 ft³,${S.lb60.bags},bags`,
    `Bags of 80 lb at 0.6 ft³,${S.lb80.bags},bags`, `Bags of 20 kg at 0.01 m³,${S.kg20.bags},bags`, `Bags of 25 kg at 0.012 m³,${S.kg25.bags},bags`,
    'Price per bag,6.98,$', 'Ready-mix price,165,$ per yd³', 'Delivery or short-load fee,100,$', 'Minimum order,1,yd³',
    `Cost of bags,${C.bags},$`, `Cost of ready-mix,${C.min1.rm},$`, `Ready-mix cheaper from,${C.min1.even},yd³`, '',
  ].join('\r\n');
  assert.deepEqual(fs.readFileSync(await dl.path()), Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(csvText, 'utf8')]));
  // A double click downloads once: counted when the next download arrives after it.
  await page.dblclick('#cc-csv');
  // Names that a spreadsheet would run as a formula are made plain text.
  await pour(0).locator('.cc-name input').fill('=HYPERLINK("x")');
  await pour(1).locator('.cc-name input').fill('-Posts, east');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#cc-csv')]);
  const lines2 = fs.readFileSync(await dl2.path(), 'utf8').split('\r\n');
  assert.equal(downloads, 3, 'the double click downloaded once');
  assert.equal(lines2[1], `1,"'=HYPERLINK(""x"")",Slab,12 ft × 10 ft × 4 in,40,${E.slab.yd3},${E.slab.m3}`);
  assert.ok(lines2[2].startsWith(`2,"'-Posts, east",Post holes,`), lines2[2]);
  await pour(0).locator('.cc-name input').fill('Patio');
  await pour(1).locator('.cc-name input').fill('Fence posts');

  // ---- Ready-mix priced per cubic metre: the order, the cost and the break-even in m³. ----
  await page.selectOption('#cc-ru', 'm3'); await page.fill('#cc-rp', '216');
  assert.equal(await text('#cc-min-l'), 'Minimum order (m³)');
  assert.deepEqual((await lines('#cc-cost-out')).slice(1), [
    ['cc-cost-rm', `$${C.m3.rm}`, `${C.m3.order} m³ × $216.00 + $100.00 fee`],
    ['cc-cost-verdict', `Ready-mix costs $${C.m3.diff} less.`, ''],
    ['cc-cost-even', `Ready-mix becomes cheaper from about ${C.m3.even} m³ (about ${C.m3.even_bags} bags of 80 lb) at these prices.`, '']]);

  // ---- The link brings back exactly what was on screen. ----
  await page.click('#cc-link');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(url + "#v=1&u=ft&p=Patio,s,,12'"), link);
  const p2 = await page.context().newPage();
  await p2.goto(link);
  assert.equal(await count(p2), 2);
  assert.equal(await text('#cc-big', p2), `${E.total.yd3} yd³`);
  assert.deepEqual(await stats(p2), await stats());
  for (const sel of ['#cc-waste-out', '#cc-bag-out', '#cc-cost-out']) assert.deepEqual(await lines(sel, p2), await lines(sel), sel);
  assert.deepEqual(await sizes(p2), await sizes());
  assert.equal(await p2.inputValue('#cc-pb'), '$6.98');
  assert.equal(await p2.inputValue('#cc-ru'), 'm3');
  assert.equal(await dim(1, 'ps', p2).inputValue(), '3½');
  await p2.close();
  await page.selectOption('#cc-ru', 'yd3'); await page.fill('#cc-rp', '165');

  // ---- Units: switching converts what was typed, and switching straight back restores it. ----
  await page.selectOption('#cc-unit', 'm');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 'w').inputValue(), await dim(0, 't').inputValue()], X.convert.slab);
  assert.deepEqual([await dim(1, 'hd').inputValue(), await dim(1, 'dp').inputValue(), await dim(1, 'ps').inputValue()], X.convert.posts);
  assert.equal(await dim(1, 'pd').inputValue(), '');
  assert.equal(await text('#cc-convert-note'), 'Converted 6 lengths to metres and centimetres.');
  assert.equal(await text('#cc-big'), `${X.metric.example_total_m3} m³`);
  assert.equal(await formula(0), `3.6576 m × 3.048 m × 10.16 cm ≈ ${E.slab.m3} m³`);
  assert.equal(await pour(0).locator('label[for$="-t"]').textContent(), 'Thickness (cm), pour 1');
  assert.equal(await dim(0, 'l').getAttribute('inputmode'), 'decimal');
  assert.equal(await page.inputValue('#cc-ru'), 'yd3', 'a ready-mix price already typed keeps its unit');
  assert.equal(await text('#cc-bags-n b'), S.lb80.bags);
  await page.selectOption('#cc-unit', 'ft');
  assert.deepEqual([await dim(0, 'l').inputValue(), await dim(0, 't').inputValue(), await dim(1, 'ps').inputValue()], [`12'`, '4', '3½']);
  assert.equal(await text('#cc-convert-note'), 'Back to feet and inches, as you typed them.');
  // A metric list: exact where it can be, form tubes in centimetres.
  await page.fill('#cc-rp', ''); await page.fill('#cc-min', '');
  await page.selectOption('#cc-unit', 'm');
  assert.equal(await page.inputValue('#cc-ru'), 'm3');
  assert.equal(await text('#cc-min-l'), 'Minimum order (m³)');
  await page.click('#cc-clear');
  await dim(0, 'l').fill('3.6'); await dim(0, 'w').fill('3'); await dim(0, 't').fill('10');
  assert.equal(await formula(0), `3.6 m × 3 m × 10 cm = ${X.metric.slab.m3} m³`);
  await page.click('#cc-add');
  await typeSel(1).selectOption('column');
  assert.equal(await pour(1).locator('.cc-tubes button').first().textContent(), '15 cm');
  await pour(1).locator('[data-tube="30"]').click();
  await dim(1, 'h').fill('1.2'); await dim(1, 'n').fill('2');
  assert.equal(await sub(1), `${X.metric.columns.m3} m³`);
  assert.equal(await pour(1).locator('[data-tube="30"]').getAttribute('aria-pressed'), 'true');
  await page.selectOption('#cc-unit', 'ft');
  assert.equal(await dim(0, 't').inputValue(), `3 ${X.cm10_sixteenths - 48}/16`);
  assert.equal(await text('#cc-convert-note'), 'Converted 5 lengths to feet and inches. 5 were rounded to the nearest 1/16 in; switch back to metres and centimetres to get what you typed.');
  await page.selectOption('#cc-unit', 'm');
  assert.equal(await dim(0, 't').inputValue(), '10');
  // A pour removed before the unit changed comes back in the new unit: 10 (cm) is 3 15/16 in, not 10 in.
  await pour(1).locator('[data-act="del"]').click();
  await page.selectOption('#cc-unit', 'ft');
  await page.click('#cc-undo-btn');
  assert.equal(await count(), 2);
  assert.equal(await dim(1, 'd').inputValue(), '11 13/16');
  await page.click('#cc-clear');
  await page.selectOption('#cc-unit', 'm');
  await page.click('#cc-undo-btn');
  assert.equal(await dim(0, 't').inputValue(), '10');
  assert.equal(await sub(0), `${X.metric.slab.m3} m³`);

  // ---- The keyboard: add, fill, move, duplicate, remove and undo without a mouse. ----
  await page.goto(url);
  await page.focus('#cc-add');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 3);
  await page.keyboard.type('Shed base');
  await page.keyboard.press('Tab');           // kind of pour
  await page.keyboard.press('Tab');           // length
  await page.keyboard.type(`8'`);
  await page.keyboard.press('Tab');           // width
  await page.keyboard.type(`6' 9"`);
  await page.keyboard.press('Tab');           // thickness
  await page.keyboard.type('4');
  assert.equal(await sub(2), '0.67 yd³');
  await waitText('#cc-big', `${X.keyboard.total.yd3} yd³`);
  // The total is announced once typing pauses, and written once.
  const announced = `Total ${X.keyboard.total.yd3} cubic yards. ${X.keyboard.bags80} bags of 80 lb with the waste margin.`;
  await page.waitForFunction(t => document.querySelector('#cc-status').textContent === t, announced);
  const writes = await page.evaluate(() => new Promise(resolve => {
    let n = 0;
    const o = new MutationObserver(() => { n++; });
    o.observe(document.querySelector('#cc-status'), { childList: true, characterData: true, subtree: true });
    setTimeout(() => { o.disconnect(); resolve(n); }, 1600);
  }));
  assert.equal(writes, 0, 'no repeat announcement');
  // Enter asks for the result at once, but the same result is not said again.
  const again = await page.evaluate(() => new Promise(resolve => {
    let n = 0;
    const o = new MutationObserver(() => { n++; });
    o.observe(document.querySelector('#cc-status'), { childList: true, characterData: true, subtree: true });
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    setTimeout(() => { o.disconnect(); resolve(n); }, 600);
  }));
  assert.equal(again, 0, 'Enter does not repeat the same announcement');
  await page.keyboard.press('Tab');           // Move up
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Move up');
  await page.keyboard.press('Enter');
  assert.equal(await pour(1).locator('h3').textContent(), '2. Shed base');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Move up: 2. Shed base');
  await page.keyboard.press('Tab');           // Move down
  await page.keyboard.press('Tab');           // Duplicate
  await page.keyboard.press('Space');
  assert.equal(await count(), 4);
  assert.equal(await page.evaluate(() => document.activeElement.value), 'Shed base (copy)');
  assert.deepEqual([await dim(2, 'l').inputValue(), await dim(2, 'w').inputValue(), await dim(2, 't').inputValue(), await sub(2)], [`8'`, `6' 9"`, '4', '0.67 yd³']);
  await page.focus('.cc-pour >> nth=2 >> [data-act="del"]');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 3);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '3. Fence posts');
  assert.equal(await text('#cc-undo-text'), 'Removed Shed base (copy).');
  await page.focus('#cc-undo-btn');
  await page.keyboard.press('Enter');
  assert.equal(await count(), 4);
  assert.equal(await page.isVisible('#cc-undo'), false);
  // The bag box and the presets work from the keyboard too.
  await page.focus('#cc-bag');
  await page.keyboard.press('ArrowUp');       // 60 lb
  assert.equal(await page.inputValue('#cc-yield'), '0.45');
  await page.focus('.cc-presets [data-w="15"]');
  await page.keyboard.press('Enter');
  assert.equal(await page.inputValue('#cc-waste'), '15');
  // A double click adds one pour, also when both clicks reach the button (detail 1, then 2).
  await page.locator('#cc-add').evaluate(b => { for (const d of [1, 2]) b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: d })); });
  assert.equal(await count(), 5);
  await page.click('#cc-clear');
  assert.equal(await count(), 1);
  assert.equal(await text('#cc-big'), '–');
  assert.deepEqual(await lines('#cc-bag-out'), []);
  await page.click('#cc-undo-btn');
  assert.equal(await count(), 5);

  // ---- Back and Forward show results for what the boxes hold. ----
  await page.goto(url);
  await dim(0, 't').fill('6');
  await waitText('#cc-big', `${X.phone.yd3} yd³`);
  await page.waitForFunction(() => /^#v=1&u=ft&p=Patio,s,,12('|%27),10('|%27),6;/.test(location.hash));
  await page.goto(base + '/');
  await page.goBack();
  await page.waitForSelector('.cc-pour');
  assert.equal(await dim(0, 't').inputValue(), '6');
  assert.equal(await text('#cc-big'), `${X.phone.yd3} yd³`);
  // A browser that fills the boxes in again after the script ran (without input events)
  // and then shows the page: the results follow the boxes.
  await page.evaluate(() => {
    document.querySelector('.cc-pour input[data-f="t"]').value = '4';
    document.querySelector('.cc-pour .cc-name input').value = 'Terrace';
    document.querySelector('#cc-unit').value = 'm';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  assert.equal(await text('#cc-big'), `${E.total.yd3} yd³`);
  assert.equal(await pour(0).locator('h3').textContent(), '1. Terrace');
  assert.equal(await page.inputValue('#cc-unit'), 'ft');

  // ---- A hostile or broken address never breaks the page or adds markup. ----
  const hostile = '#v=1&u=constructor&p=' + encodeURIComponent('<img src=x onerror=alert(1)>') + ',s,__proto__,%E0%A4%A,' + '9'.repeat(400) +
    ';__proto__,zz,q,1e309,NaN;,c,a,-0&w=%ZZ&b=__proto__&y=1e999&yu=constructor&pb=Infinity&ru=__proto__&f=<b>&mo=-1&d=__proto__';
  await page.goto(url + hostile);
  await page.waitForSelector('.cc-pour');
  assert.equal(await page.locator('#cc img, #cc b img').count(), 0);
  assert.equal(await pour(0).locator('.cc-name input').inputValue(), '<img src=x onerror=alert(1)>');
  assert.equal(await page.inputValue('#cc-unit'), 'ft');
  assert.equal(await count(), 3);
  assert.equal(await typeSel(1).inputValue(), 'slab');
  assert.equal(await page.inputValue('#cc-bag'), 'lb80');
  assert.equal(await page.inputValue('#cc-ru'), 'yd3');
  await page.press('#cc-pb', 'Enter');
  assert.equal(await text('#cc-big'), '–');
  assert.ok((await text('#cc-cost-msg')).length > 0);
  // Thousands of pours: 50 are taken. An address over the limit is not read at all.
  await page.goto(url + '#v=1&u=ft&p=' + "x,c,,10,4',1;".repeat(1000));
  await page.waitForSelector('.cc-pour');
  assert.equal(await count(), 50);
  assert.equal(await page.isDisabled('#cc-add'), true);
  assert.equal(await page.isVisible('#cc-max'), true);
  // Typing with 50 round columns on the page stays quick.
  const busy = await cpuMs(async () => { await dim(49, 'h').fill(`5'`); await waitText('#cc-big', `${X.columns50.yd3} yd³`); });
  assert.ok(busy < 1200, `typing with 50 pours took ${Math.round(busy)} ms of CPU`);
  await page.goto(url + '#v=1&u=ft&p=' + "x,s,,1,1,1;".repeat(3000));
  await page.waitForSelector('.cc-pour');
  assert.equal(await count(), 2);
  assert.equal(await text('#cc-hash-note'), 'The page address holds more than this page can read, so the example is shown instead.');

  // A list whose pours were all removed comes back empty from its link.
  await page.goto(url);
  await pour(0).locator('[data-act="del"]').click();
  await pour(0).locator('[data-act="del"]').click();
  assert.equal(await count(), 0);
  await page.click('#cc-link');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('&p=&'));
  const emptyLink = await page.evaluate(() => navigator.clipboard.readText());
  const p3 = await page.context().newPage();
  await p3.goto(emptyLink);
  await p3.waitForSelector('#cc-add');
  assert.equal(await count(p3), 0);
  assert.equal(await text('#cc-big', p3), '–');
  await p3.close();
  // One bag is one bag, also where ready-mix becomes cheaper (from 2 ÷ (315 − 180) yd³, about 0.67 of a bag).
  await page.goto(url + "#v=1&u=ft&p=a,s,,3',1',2&w=10&b=lb80&pb=%247&rp=180&f=2&d=p");
  await page.press('#cc-waste', 'Enter');
  assert.equal(await text('#cc-cost-even b'), 'Ready-mix becomes cheaper from about 0.01 yd³ (about 1 bag of 80 lb) at these prices.');
  await waitText('#cc-status', 'Total 0.02 cubic yards. 1 bag of 80 lb with the waste margin. Ready-mix costs $1.33 less.');

  // ---- A megabyte pasted into a box is refused at once. ----
  await page.goto(url);
  const pasted = await cpuMs(async () => {
    await page.$eval('.cc-pour input[data-f="l"]', el => { el.value = '1'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('.cc-pour .cc-name input', el => { el.value = 'n'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#cc-pb', el => { el.value = '9'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.press('.cc-pour input[data-f="l"]', 'Enter');
  });
  assert.ok(pasted < 1500, `a megabyte paste took ${Math.round(pasted)} ms of CPU`);
  assert.equal(await msg(0), 'Length: That is too long to be one length.');
  assert.equal(await text('#cc-cost-msg'), 'Price per bag: That is too long to be one number.');
  assert.equal((await pour(0).locator('.cc-name input').inputValue()).length, 60);
  await page.waitForFunction(() => location.hash.length > 0);
  assert.ok((await page.evaluate(() => location.hash.length)) < 2000);

  // ---- A decimal-comma locale reads "1,234" as 1.234 and answers with commas; its link
  // shows the same in an English browser. ----
  const de = await browser.newContext({ locale: 'de-DE' });
  const dp = await de.newPage();
  await dp.goto(url);
  assert.equal(await dp.inputValue('#cc-yield'), '0,60');
  await dp.selectOption('#cc-unit', 'm');
  await dp.click('#cc-clear');
  await dim(0, 'l', dp).fill('3,6'); await dim(0, 'w', dp).fill('3'); await dim(0, 't', dp).fill('12,5');
  assert.equal(await sub(0, dp), `${X.metric.comma_slab} m³`);
  assert.equal(await dp.locator('.cc-pour input[data-f="l"] + .cc-read').textContent(), 'Read as 3,6 m');
  await dim(0, 'l', dp).fill('1,250');
  assert.equal(await dp.locator('.cc-pour input[data-f="l"] + .cc-read').textContent(), 'Read as 1,25 m, with a decimal comma');
  assert.equal(await sub(0, dp), '0,469 m³');
  assert.equal(await dp.textContent('#cc-bags-n b'), X.comma_bags80);
  await dp.fill('#cc-pb', '1,250');
  assert.equal(await dp.textContent('#cc-pb-read'), 'Read as 1,25, with a decimal comma');
  await dp.fill('#cc-pb', '');
  await dp.waitForFunction(() => /&d=c$/.test(location.hash));
  const deLink = await dp.evaluate(() => location.href);
  await de.close();
  const en = await browser.newContext({ locale: 'en-US' });
  const ep = await en.newPage();
  await ep.goto(deLink);
  assert.equal(await sub(0, ep), '0,469 m³');
  assert.equal(await ep.locator('.cc-pour input[data-f="l"] + .cc-read').textContent(), 'Read as 1,25 m, with a decimal comma');
  // In English, "1,250" is one thousand two hundred and fifty.
  await ep.goto(url);
  await ep.selectOption('#cc-unit', 'm');
  await ep.click('#cc-clear');
  await dim(0, 'l', ep).fill('1,250'); await dim(0, 'w', ep).fill('1'); await dim(0, 't', ep).fill('10');
  assert.equal(await ep.locator('.cc-pour input[data-f="l"] + .cc-read').textContent(), 'Read as 1250 m, with a comma between thousands');
  assert.equal(await sub(0, ep), '125 m³');
  await ep.fill('#cc-pb', '1,250');
  assert.equal(await ep.textContent('#cc-pb-read'), 'Read as 1250, with a comma between thousands');
  await en.close();

  // ---- A phone with touch: tap, type and read the answer; targets are big enough. ----
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  const pp = await phone.newPage();
  const pageErrors = [];
  pp.on('pageerror', e => pageErrors.push(e.message));
  await pp.goto(url);
  await pp.tap('.cc-pour >> nth=0 >> input[data-f="t"]');
  await pp.keyboard.press('Control+A');
  await pp.keyboard.type('6');
  assert.equal(await pp.textContent('#cc-big'), `${X.phone.yd3} yd³`);
  await pp.tap('.cc-presets [data-w="5"]');
  assert.equal(await pp.inputValue('#cc-waste'), '5');
  await pp.tap('#cc-add');
  assert.equal(await count(pp), 3);
  await pour(2, pp).locator('.cc-type select').selectOption('column');
  await pp.tap('.cc-pour >> nth=2 >> [data-tube="12"]');
  assert.equal(await dim(2, 'd', pp).inputValue(), '12');
  const small = await pp.$$eval('.cc-presets .btn, .cc-tubes .btn, .cc-tools .btn, #cc-undo-btn', bs => bs.filter(b => b.offsetParent).map(b => b.getBoundingClientRect().height).filter(h => h < 44));
  assert.deepEqual(small, [], 'every button is at least 44 px tall on a touch screen');
  const fonts = await pp.$$eval('#cc input, #cc select', es => es.map(e => parseFloat(getComputedStyle(e).fontSize)).filter(s => s < 16));
  assert.deepEqual(fonts, [], 'no text field under 16 px on a touch screen');
  assert.deepEqual(pageErrors, []);
  await phone.close();
};
