const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

// Expected answers come from tests/fixtures/salary-to-hourly-calculator/expected.py, which works
// every case out with Python's fractions.Fraction from the pay formulas the page states, rounds
// with the decimal module and writes the result the way the page documents it (expected.json is
// its output). Other values are worked out by hand in the comments next to them.
module.exports = async ({ page, open, assert, fixtures, url }) => {
  const expected = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  await open();
  const KEYS = ['hourly', 'daily', 'weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly'];
  const SETTINGS = { hours: '40', days: '5', weeks: '52', paid: '0', 'unpaid-weeks': '0', 'unpaid-days': '0' };
  const text = sel => page.textContent(sel);
  const attr = (sel, name) => page.getAttribute(sel, name);
  const val = sel => page.inputValue(sel);
  const items = sel => page.$$eval(sel + ' li', els => els.map(e => e.textContent));
  const boxes = () => page.$$eval('.st-boxes input', els => els.map(e => e.value));
  const leave = sel => page.locator(sel).press('Tab');
  const tagOf = k => page.$eval(`#st-${k}-tag`, e => (e.hidden ? '' : e.textContent));
  const rowsOf = () => page.$$eval('#st-tbody tr', trs => trs.map(tr => [...tr.children].map(c => c.textContent)));
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  // The clipboard is emptied first, so a copy from an earlier step cannot pass for this one.
  const copied = async (sel, want, label) => {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.click(sel);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) !== '', null, { timeout: 3000 });
    assert.equal(await clip(), want, label || sel);
  };
  const settle = async s => {
    for (const [key, def] of Object.entries(SETTINGS)) {
      const want = s[key] === undefined ? def : s[key];
      if ((await val('#st-' + key)) !== want) await page.fill('#st-' + key, want);
    }
    if ((await page.isChecked('#st-ot')) !== (s.overtime !== false)) await page.click('#st-ot');
    await page.selectOption('#st-dp', String(s.dp === undefined ? 2 : s.dp));
  };
  const setup = async c => {
    await settle(c.settings);
    await page.click('#st-clear');
    await page.fill('#st-' + c.given, c.typed);
  };
  const paste = (sel, v) => page.$eval(sel, (e, t) => { e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const invalid = () => page.$$eval('[aria-invalid="true"]', els => els.map(e => e.id + ' > ' + e.getAttribute('aria-describedby')));

  // ===== The page opens with a worked example =====
  const first = expected.cases[0];
  assert.deepEqual(await boxes(), [...KEYS.slice(0, 6).map(k => first.boxes[k]), '60000']);
  assert.equal(await text('#st-answer'), first.answer);
  assert.equal(await text('#st-answer'), '60,000 a year is about 28.85 an hour.');
  assert.equal(await page.$eval('#st-answer b', b => b.textContent), '28.85');
  assert.equal(await text('#st-basis'), 'Based on 40 hours a week over 5 days and 52 weeks a year: 2,080 paid hours a year.');
  // 60,000 / 2,080 = 28.846...; / 260 = 230.769...; / 52 = 1,153.846...; / 26 = 2,307.692...
  assert.deepEqual(await items('#st-steps'), first.steps);
  assert.equal((await items('#st-steps'))[1], 'Hourly = 60,000 ÷ 2,080 hours ≈ 28.85');
  assert.deepEqual(await items('#st-notes'), []);
  assert.match(await text('.st-tax'), /^Before tax: income tax, social security and other deductions depend on your country, your state and your own situation, so none are taken off\.$/);
  // Only the box typed in carries a visible tag; worked-out boxes have a dashed edge, and say so
  // to screen readers.
  assert.deepEqual(await Promise.all(KEYS.map(tagOf)), [', worked out', ', worked out', ', worked out', ', worked out', ', worked out', ', worked out', ', given']);
  assert.equal(await page.$eval('#st-hourly-tag', e => e.className), 'visually-hidden');
  assert.equal(await page.$eval('#st-yearly-tag', e => e.className), 'st-tag st-given');
  assert.equal(await page.$eval('#st-hourly', e => getComputedStyle(e).borderTopStyle), 'dashed');
  assert.equal(await page.$eval('#st-yearly', e => getComputedStyle(e).borderTopStyle), 'solid');
  assert.equal(await page.$eval('label[for="st-hourly"]', l => l.textContent.replace(/\s+/g, ' ').trim()), 'Hourly , worked out');
  assert.deepEqual(await rowsOf(), expected.tables[0].rows);
  assert.equal(await text('#st-caption'), 'Common hourly rates, at 40 hours a week, 52 weeks a year, before tax');
  assert.equal(await page.$eval('#st-tbody tr th', th => th.scope), 'row');
  // The guide links to examples on this page and to pages of this site; the FAQ answers are
  // whole on the built page (a " #" in a front matter value would have cut one short).
  const links = await page.$$eval('.prose a', as => as.map(a => a.getAttribute('href')));
  assert.deepEqual(links.filter(h => !/^https:/.test(h)), ['#yearly=60000&paid=25', '#hourly=20&unpaid-weeks=2', '#hourly=20&hours=50', '#weekly=405&hours=45', '/time-card-calculator/', '/hours-calculator/']);
  assert.deepEqual(links.filter(h => /^https:/.test(h)).map(h => new URL(h).host), ['www.opm.gov', 'www.dol.gov', 'www.dol.gov', 'www.dol.gov', 'www.dol.gov', 'www.dir.ca.gov']);
  // The FLSA statements say whose rule they are: the Act requires no paid holidays (the DOL page
  // names federal contracts that do), and a salary for a longer week does not cover overtime.
  const guide = (await text('.prose')).replace(/\s+/g, ' ');
  assert.match(guide, /The US Fair Labor Standards Act does not require paid holidays or vacation/);
  assert.match(guide, /A salary or day rate for a longer week pays only straight time, so half the rate is owed on top: 405 a week for 45 hours is 9 an hour, plus 5 × 4\.50 = 22\.50 a week/);
  const faq = await page.$$eval('.faq details', ds => ds.map(d => [d.querySelector('summary').textContent, d.querySelector('.faq-answer').textContent.trim()]));
  assert.equal(faq.length, 5);
  assert.match(faq[0][1], /a salary of 60,000 is 2,307\.69 every two weeks but 2,500 twice a month\.$/);
  assert.match(faq[1][1], /^Multiply the monthly pay by 12, then divide by the hours you are paid for in a year: 2,080/);
  assert.match(faq[4][0], /sent anywhere or stored/);
  assert.match(faq[4][1], /kept in the page address after the # sign, which browsers do not send to the server, so that Copy link can share them; like any address, it stays in your browser history until you clear it\.$/);
  // The results are not live regions; one status line speaks for them.
  assert.equal(await page.$$eval('.st-out, #st-answer, #st-steps, .st-boxes', els => els.filter(e => e.getAttribute('aria-live') || e.getAttribute('role')).length), 0);
  assert.equal(await attr('#st-status', 'role'), 'status');

  // ===== Every case of the Python reference =====
  for (const c of expected.cases) {
    await setup(c);
    const label = c.name;
    for (const k of KEYS) assert.equal(await val('#st-' + k), k === c.given ? c.typed : c.boxes[k], `${label}: ${k}`);
    assert.equal(await text('#st-answer'), c.answer, label);
    assert.equal(await text('#st-basis'), c.basis, label);
    assert.deepEqual(await items('#st-notes'), c.notes, label);
    assert.deepEqual(await items('#st-steps'), c.steps, label);
    assert.equal(await text(`#st-${c.given}-note`), c.note || '', label);
    assert.equal(await tagOf(c.given), ', given', label);
    assert.deepEqual(await invalid(), [], label);
    assert.equal(await text('#st-pay-msg'), '', label);
    if (/overtime|unpaid weeks and days|and unpaid|kronor|yen/.test(label)) await copied('#st-copy', c.copy, label);
  }
  // The copied results of the example, written out: the list in box order, the basis, before tax.
  await setup(expected.cases[0]);
  await copied('#st-copy', '60,000 a year is about 28.85 an hour.\nHourly: 28.85\nDaily: 230.77\nWeekly: 1,153.85\nEvery two weeks: 2,307.69\n' +
    'Twice a month: 2,500.00\nMonthly: 5,000.00\nYearly: 60,000.00\nBased on 40 hours a week over 5 days and 52 weeks a year: 2,080 paid hours a year.\n' +
    'Before tax and deductions.');
  // Federal pay: OPM divides by 2,087 hours, so 89,033 a year is 42.66 an hour.
  await setup(expected.cases.find(c => c.name === 'OPM 2,087 hours'));
  assert.equal(await val('#st-hourly'), '42.66');
  // Huge amounts are written out in full, never as 1e+21, NaN or Infinity.
  await setup({ given: 'yearly', typed: '999999999999999', settings: {} });
  // 999,999,999,999,999 / 2,080 = 480,769,230,769.2303...
  assert.equal(await val('#st-hourly'), '480,769,230,769.23');
  await setup({ given: 'hourly', typed: '999999999999999.99', settings: {} });
  // x 2,080 = 2,079,999,999,999,999,979.20
  assert.equal(await val('#st-yearly'), '2,079,999,999,999,999,979.20');
  assert.ok(!/e\+|NaN|Infinity|-0\b/.test((await boxes()).join(' ') + await text('.st-out') + await text('#st-steps')));
  // 0 is a valid amount.
  await setup({ given: 'monthly', typed: '0', settings: {} });
  assert.equal(await text('#st-answer'), '0 a month is 0 an hour and 0 a year.');

  // ===== Tables of common rates =====
  for (const t of expected.tables) {
    await settle(t.settings);
    await page.click('#st-clear');
    if (t.cur) await page.fill('#st-yearly', t.cur[0] + '1');
    await page.check(t.which === 'yearly' ? '#st-table-yearly' : '#st-table-hourly');
    assert.deepEqual(await rowsOf(), t.rows, t.name);
    assert.deepEqual(await page.$$eval('#st-thead th', ths => ths.map(th => th.textContent)), t.tsv.split('\n')[0].split('\t').map(h => h.replace(/ \(.*\)$/, '')), t.name);
    await copied('#st-tcopy', t.tsv, t.name);
  }
  assert.equal(await text('#st-caption'), 'Common hourly rates, at 45 hours a week, 52 weeks a year, overtime over 40 hours at 1.5 times, before tax');
  await settle({ hours: '37.5', 'unpaid-weeks': '2' });
  await page.click('#st-clear');
  await page.check('#st-table-yearly');
  assert.equal(await text('#st-caption'), 'Common yearly salaries, at 37.5 hours a week, 52 weeks a year, less unpaid time off, before tax');
  // 30,000 / (37.5 x 50) = 16.
  assert.equal((await rowsOf())[0].at(-1), '16.00');
  // While the hours are wrong, the table says why and there is nothing to copy.
  await page.fill('#st-hours', '');
  await leave('#st-hours');
  assert.deepEqual(await rowsOf(), []);
  assert.equal(await text('#st-table-note'), 'Correct the hours and time off above to see the table.');
  await page.evaluate(() => navigator.clipboard.writeText('unchanged'));
  await page.click('#st-tcopy');
  await page.waitForFunction(() => document.querySelector('#st-tcopy').textContent === 'Nothing to copy yet');
  assert.equal(await clip(), 'unchanged');
  await settle({});
  await page.check('#st-table-hourly');

  // ===== Mistakes are named next to their field =====
  await setup(expected.cases[0]);
  const settingErrors = [
    ['hours', '', 'Enter the hours you work in a week, such as 40.'],
    ['hours', 'abc', 'Hours a week must be a number, such as 40, 37.5 or 37:30.'],
    ['hours', '0', 'Hours a week must be more than 0.'],
    ['hours', '-5', 'Hours a week cannot be below 0.'],
    ['hours', '170', 'Hours a week can be at most 168, the hours in a week.'],
    ['hours', '1'.repeat(16), 'Hours a week is too long. Use at most 15 digits before the decimal point and 10 after it.'],
    ['days', '', 'Enter the days you work in a week, such as 5.'],
    ['days', '0', 'Days a week must be more than 0 and no more than 7.'],
    ['days', '8', 'Days a week must be more than 0 and no more than 7.'],
    ['days', 'five', 'Days a week must be a number, such as 5 or 4.5.'],
    ['weeks', '', 'Enter the weeks in a year, usually 52.'],
    ['weeks', '54', 'Weeks a year must be more than 0 and no more than 53.'],
    ['weeks', '52 1/2', 'Weeks a year must be a number, such as 52.'],
    ['paid', '-1', 'Paid holiday and vacation days cannot be below 0.'],
    ['paid', '260', 'Paid holiday and vacation days must be fewer than the year’s 260 paid days.'],
    ['paid', 'ten', 'Paid holiday and vacation days must be a number, such as 10.'],
    ['unpaid-weeks', '52', 'Unpaid weeks must be fewer than the 52 weeks of the year.'],
    ['unpaid-weeks', 'x', 'Unpaid weeks must be a number, such as 2.'],
    ['unpaid-days', '260', 'Unpaid days must be fewer than 260 working days: 5 days × 52 weeks.'],
    ['unpaid-days', '1e3', 'Unpaid days must be a number, such as 2.'],
    ['hours', '④⓪', 'Hours a week must be a number, such as 40, 37.5 or 37:30.'],
  ];
  for (const [key, typed, message] of settingErrors) {
    await page.fill('#st-' + key, typed);
    await leave('#st-' + key);
    assert.equal(await text(`#st-${key}-msg`), message, `${key} ${typed}`);
    assert.deepEqual(await invalid(), [`st-${key} > st-${key}-hint st-${key}-note st-${key}-msg`], `${key} ${typed}`);
    assert.equal(await val('#st-' + key), typed, 'what was typed stays');
    assert.equal(await val('#st-hourly'), '', `${key} ${typed}: no result`);
    assert.equal(await text('#st-answer'), '–');
    assert.equal(await page.isVisible('#st-work'), false, 'no working without a result');
    await page.fill('#st-' + key, SETTINGS[key]);
    assert.equal(await text(`#st-${key}-msg`), '', `${key}: the message goes once it is right`);
    assert.deepEqual(await invalid(), []);
  }
  // Hours a day are checked against the days: 40 hours in 1 day.
  await page.fill('#st-days', '1');
  await leave('#st-days');
  assert.equal(await text('#st-hours-msg'), 'Hours a week must fit in 1 day a week: 40 hours is more than 24 hours a day.');
  await page.fill('#st-days', '5');
  // Pay that is not an amount, or names another period, is refused next to the box; what was
  // typed stays. A raised digit is not a digit, a tab sits between two pasted cells, a group of
  // thousands never starts with 0, and "50m" is not read as 50.
  // A k ends a number (6k5 is not 65,000), and circled digits are not digits either.
  for (const junk of ['abc', '1 2', '--5', '5-', '1.2.3', '1,2,3', '$', '.', '12abc', 'NaN', 'Infinity', '0x10', '(5)', '1e3', '5²', '1₂', '1\t250', '0 500', '0,500,000', '50m', '$50 USD', '1/2', '5 5', '<b>5</b>', '60kk', 'k60',
    '6k5', '60k5', '1k,000', '60 k 000', '60k000', '①②', '⑴', '⒈5', '❺', '🄁5']) {
    await page.fill('#st-yearly', junk);
    await leave('#st-yearly');
    assert.equal(await text('#st-pay-msg'), 'Yearly pay must be an amount, such as 22.50, 60k or $60,000.', JSON.stringify(junk));
    assert.deepEqual(await invalid(), ['st-yearly > st-yearly-note st-pay-msg'], JSON.stringify(junk));
    assert.equal(await val('#st-yearly'), junk);
    assert.equal(await val('#st-hourly'), '');
  }
  const payErrors = [
    ['yearly', '$25/hr', 'That is hourly pay: type it in the Hourly box.'],
    ['hourly', '60k a year', 'That is yearly pay: type it in the Yearly box.'],
    ['monthly', '1600 every two weeks', 'That is pay every two weeks: type it in the Every two weeks box.'],
    ['weekly', '-800', 'Weekly pay cannot be below 0.'],
    ['daily', '15%', 'Daily pay is an amount, not a percentage.'],
    ['biweekly', '1234567890123456', 'Pay every two weeks is too long. Use at most 15 digits before the decimal point and 10 after it.'],
    ['semimonthly', '0.12345678901', 'Pay twice a month is too long. Use at most 15 digits before the decimal point and 10 after it.'],
  ];
  for (const [k, typed, message] of payErrors) {
    await page.click('#st-clear');
    await page.fill('#st-' + k, typed);
    await leave('#st-' + k);
    assert.equal(await text('#st-pay-msg'), message, typed);
    assert.deepEqual(await invalid(), [`st-${k} > st-${k}-note st-pay-msg`], typed);
  }
  // A message waits while typing goes on, and an empty box asks for pay.
  await page.click('#st-clear');
  assert.equal(await text('#st-answer'), 'Type your pay in any box to see the rest.');
  assert.deepEqual(await boxes(), ['', '', '', '', '', '', '']);
  await page.locator('#st-hourly').pressSequentially('2x', { delay: 20 });
  assert.equal(await text('#st-pay-msg'), '', 'no message while typing');
  await page.waitForFunction(() => document.querySelector('#st-pay-msg').textContent !== '', null, { timeout: 3000 });
  assert.equal(await text('#st-pay-msg'), 'Hourly pay must be an amount, such as 22.50, 60k or $60,000.');
  await page.locator('#st-hourly').press('Backspace');
  assert.equal(await text('#st-pay-msg'), '', 'a message goes at once when it is fixed');
  assert.equal(await val('#st-yearly'), '4,160.00');

  // ===== Amounts as people type and paste them =====
  // Each is read as 60,000 a year, so the monthly box shows 5,000.
  const READS = [
    ['60000', '5,000.00'], ['60,000', '5,000.00'], ['60k', '5,000.00'], ['60K', '5,000.00'], ['60 k', '5,000.00'], ['$60,000', '$5,000.00'], ['$60k', '$5,000.00'],
    ['60,000.00', '5,000.00'], ['60.000,00', '5,000.00'], ['60 000', '5,000.00'], ['60 000,00 €', '5,000.00 €'], ["60'000", '5,000.00'], ['€60k', '€5,000.00'],
    ['60k€', '5,000.00€'], ['USD 60000', 'USD 5,000.00'], ['60000 usd', '5,000.00 USD'], ['£60,000', '£5,000.00'], ['60,000 kr', '5,000.00 kr'], ['60 000 Kč', '5,000.00 Kč'],
    ['60k a year', '5,000.00'], ['60000/yr', '5,000.00'], ['60,000 per year', '5,000.00'], ['$60k per annum', '$5,000.00'], ['60000 p.a.', '5,000.00'], ['60,000 yearly', '5,000.00'],
    ['60.5k', '5,041.67'], ['  60000  ', '5,000.00'], ['+60000', '5,000.00'], ['６００００', '5,000.00'], ['٦٠٬٠٠٠', '5,000.00'], ['۶۰۰۰۰', '5,000.00'], ['60,000.', '5,000.00'],
    ['0060000', '5,000.00'], ['6,00,000', '50,000.00'], ['60000,', '5,000.00'],
  ];
  for (const [typed, monthly] of READS) {
    await page.fill('#st-yearly', typed);
    assert.equal(await val('#st-monthly'), monthly, JSON.stringify(typed));
    assert.equal(await text('#st-pay-msg'), '', JSON.stringify(typed));
  }
  // 22,50 is a decimal in any language; 1,234 groups thousands in an English browser and 1.234 is
  // a decimal. Each says how it was read.
  for (const [k, typed, note, yearly] of [['hourly', '22,50', '', '46,800.00'], ['hourly', '22.5', '', '46,800.00'], ['hourly', '0,500', '', '1,040.00'],
    ['monthly', '1,234', 'Read as 1234, with a thousands separator.', '14,808.00'], ['hourly', '1.234', 'Read as a decimal, between 1 and 2.', '2,566.72'], ['hourly', '1.000', 'Read as a decimal, equal to 1.', '2,080.00'],
    ['hourly', '25/hr', '', '52,000.00'], ['hourly', '25 an hour', '', '52,000.00'], ['weekly', '800 a week', '', '41,600.00'], ['biweekly', '1600 biweekly', '', '41,600.00'],
    ['biweekly', '1,600 every 2 weeks', 'Read as 1600, with a thousands separator.', '41,600.00'], ['semimonthly', '2000 twice a month', '', '48,000.00'], ['monthly', '4000/mo', '', '48,000.00'], ['daily', '200 a day', '', '52,000.00'],
    ['yearly', '1.5k', 'Read as 1,500.', '']]) {
    await page.click('#st-clear');
    await page.fill('#st-' + k, typed);
    assert.equal(await text(`#st-${k}-note`), note, typed);
    if (yearly) assert.equal(await val('#st-yearly'), yearly, typed);
    assert.equal(await text('#st-pay-msg'), '', typed);
  }
  // Counts of hours, days and weeks: decimals with either separator, a unit, and hours as h:mm.
  await setup(expected.cases[0]);
  for (const [key, typed, note, hourly] of [['hours', '37,5', '', '30.77'], ['hours', '37.5 hours', '', '30.77'], ['hours', '37:30', 'Read as 37.5 hours.', '30.77'], ['hours', '40h', '', '28.85'],
    ['weeks', '52,175', 'Read as a decimal, between 52 and 53.', '28.75'], ['weeks', '52.175', '', '28.75'], ['weeks', '52 weeks', '', '28.85'], ['days', '4,5', '', '28.85'], ['days', '5 days', '', '28.85']]) {
    await page.fill('#st-' + key, typed);
    assert.equal(await text(`#st-${key}-note`), note, typed);
    // 60,000 / 1,950 = 30.769...; 60,000 / 2,087 = 28.749...
    assert.equal(await val('#st-hourly'), hourly, typed);
    await page.fill('#st-' + key, SETTINGS[key]);
  }
  // A huge paste is answered at once, whatever is in it, in main-thread CPU time (not wall time,
  // which a busy machine stretches).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const threadMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
  for (const [sel, pasted, message] of [['#st-yearly', 'a' + ' '.repeat(40000) + 'a', 'must be an amount'], ['#st-yearly', '1' + ' '.repeat(40000) + '1', 'is too long'],
    ['#st-yearly', 'lorem ipsum '.repeat(90000), 'must be an amount'], ['#st-yearly', '9'.repeat(1 << 20), 'is too long'], ['#st-yearly', '1,'.repeat(200000) + '5', 'is too long'],
    ['#st-yearly', '5 a year '.repeat(100000), 'must be an amount'], ['#st-hours', '4'.repeat(1 << 20), 'is too long'], ['#st-hours', '1:'.repeat(300000), 'must be a number']]) {
    const t0 = await threadMs();
    await paste(sel, pasted);
    const took = (await threadMs()) - t0;
    const msg = await text(sel === '#st-yearly' ? '#st-pay-msg' : '#st-hours-msg');
    assert.ok(msg.includes(message), `${pasted.length} characters: ${msg}`);
    assert.ok(took < 600, `a paste of ${pasted.length} characters took ${Math.round(took)} ms of CPU`);
    await page.fill(sel, sel === '#st-yearly' ? '60000' : '40');
  }
  assert.equal(await text('#st-pay-msg'), '');
  assert.equal(await val('#st-hourly'), '28.85');

  // ===== A link reproduces the calculation =====
  await settle({ hours: '45', days: '4,5', paid: '12', 'unpaid-weeks': '1', overtime: true, dp: 2 });
  await page.check('#st-table-yearly');
  await page.click('#st-clear');
  await page.fill('#st-biweekly', '€2.400,50');
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.click('#st-link');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) !== '', null, { timeout: 3000 });
  const link = await clip();
  assert.equal(link, await page.evaluate(() => location.href));
  assert.equal(link, url + '#biweekly=%E2%82%AC2.400%2C50&hours=45&days=4%2C5&paid=12&unpaid-weeks=1&table=salaries');
  const snap = async p => ({
    boxes: await p.$$eval('.st-boxes input', els => els.map(e => e.value)), answer: await p.textContent('#st-answer'), basis: await p.textContent('#st-basis'),
    notes: await p.$$eval('#st-notes li', els => els.map(e => e.textContent)), steps: await p.$$eval('#st-steps li', els => els.map(e => e.textContent)),
    settings: await p.$$eval('.st-grid input', els => els.map(e => e.value)), ot: await p.isChecked('#st-ot'), dp: await p.inputValue('#st-dp'),
    table: await p.$$eval('#st-tbody tr', trs => trs.map(tr => [...tr.children].map(c => c.textContent))), caption: await p.textContent('#st-caption'),
  });
  const sent = await snap(page);
  // 2,400.50 x 26 = 62,413; a salary pays straight time for every hour: 45 h x 51 paid weeks = 2,295,
  // and 62,413 / 2,295 = 27.195... (overtime is owed on top).
  assert.equal(sent.answer, '€2,400.50 every two weeks is about €27.20 an hour and €62,413 a year.');
  const other = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await other.newPage();
  await p2.goto(link, { waitUntil: 'load' });
  assert.deepEqual(await snap(p2), sent);
  assert.equal(await p2.$eval('#st-biweekly-tag', e => e.textContent), ', given');
  // Overtime off and whole numbers go in the address too.
  await page.click('#st-ot');
  await page.selectOption('#st-dp', '0');
  await page.click('#st-link');
  await page.waitForFunction(() => /overtime=no&round=whole/.test(location.hash), null, { timeout: 3000 });
  const link2 = await page.evaluate(() => location.href);
  const sent2 = await snap(page);
  await p2.goto('about:blank');
  await p2.goto(link2, { waitUntil: 'load' });
  assert.deepEqual(await snap(p2), sent2);
  assert.equal(sent2.ot, false);
  // A browser that writes decimal commas reads the same numbers from the same link, and shows
  // its results with its own separators.
  const de = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-DE' });
  const pDe = await de.newPage();
  await pDe.goto(link, { waitUntil: 'load' });
  assert.equal(await pDe.textContent('#st-answer'), '€2.400,50 every two weeks is about €27,20 an hour and €62.413 a year.');
  assert.equal(await pDe.inputValue('#st-days'), '4,5');
  // In German, 22,50 is a decimal and 1.234 a thousand; 1,234 is a decimal.
  for (const [k, typed, note, yearly] of [['hourly', '22,50', '', '46.800,00'], ['monthly', '1.234', 'Read as 1234, with a thousands separator.', '14.808,00'],
    ['hourly', '1,234', 'Read as a decimal, between 1 and 2.', '2.566,72'], ['yearly', '60.000', 'Read as 60000, with a thousands separator.', '']]) {
    await pDe.goto(url, { waitUntil: 'load' });
    await pDe.fill('#st-' + k, typed);
    assert.equal(await pDe.textContent(`#st-${k}-note`), note, typed);
    if (yearly) assert.equal(await pDe.inputValue('#st-yearly'), yearly, typed);
  }
  // 60,000 / 2,080 = 28.846...: the German way.
  assert.equal(await pDe.inputValue('#st-hourly'), '28,85');
  assert.equal(await pDe.textContent('#st-answer'), '60.000 a year is about 28,85 an hour.');
  // A link made here writes what German reads as 1,234 with a decimal point, and 60.000 as
  // 60000, so an English browser gets the same answer from it.
  await pDe.fill('#st-hourly', '1,234');
  await pDe.fill('#st-weeks', '52,175');
  await pDe.waitForFunction(() => location.hash === '#hourly=1.234&weeks=52%2C175', null, { timeout: 3000 });
  const pEn = await other.newPage();
  await pEn.goto(await pDe.evaluate(() => location.href), { waitUntil: 'load' });
  assert.equal(await pEn.inputValue('#st-hourly'), '1.234');
  // 1.234 x 2,087 = 2,575.358
  assert.equal(await pEn.inputValue('#st-yearly'), '2,575.36');
  assert.equal(await pDe.inputValue('#st-yearly'), '2.575,36');
  await pEn.close();
  await de.close();
  // A hand-edited or hostile address never breaks the page or adds markup to it.
  const thrown = [];
  p2.on('pageerror', e => thrown.push(e.message));
  for (const hash of ['#yearly=<b>1</b>&hours=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', '#yearly=%E0%A4%A&hours=40', '#yearly=' + '9'.repeat(5000), '#hourly=99999999999999999999',
    '#constructor=1&__proto__=2&toString=3', '#' + 'hours=1&'.repeat(3000), '#round=9&overtime=x&table=<i>&days=abc', '#hourly=1&yearly=2&daily=3', '#hours=0&weeks=-1']) {
    await p2.goto('about:blank');
    await p2.goto(url + hash, { waitUntil: 'load' });
    assert.equal(await p2.$$eval('.st b, .st img, .st i', els => els.filter(e => e.parentElement.id !== 'st-answer').length), 0, hash.slice(0, 60));
    assert.ok(['0', '2'].includes(await p2.inputValue('#st-dp')), hash.slice(0, 60));
  }
  // Typed text from the address shows as typed, with its message; the last pay in it stands.
  await p2.goto('about:blank');
  await p2.goto(url + '#yearly=%3Cb%3E1%3C%2Fb%3E', { waitUntil: 'load' });
  assert.equal(await p2.inputValue('#st-yearly'), '<b>1</b>');
  assert.equal(await p2.textContent('#st-pay-msg'), 'Yearly pay must be an amount, such as 22.50, 60k or $60,000.');
  await p2.goto('about:blank');
  await p2.goto(url + '#hourly=1&yearly=2&daily=30', { waitUntil: 'load' });
  // 30 a day x 260 days = 7,800 a year.
  assert.equal(await p2.inputValue('#st-yearly'), '7,800.00');
  assert.equal(await p2.$eval('#st-daily-tag', e => e.textContent), ', given');
  await p2.goto('about:blank');
  await p2.goto(url + '#hours=0&weeks=-1', { waitUntil: 'load' });
  assert.equal(await p2.textContent('#st-hours-msg'), 'Hours a week must be more than 0.');
  assert.equal(await p2.textContent('#st-weeks-msg'), 'Weeks a year cannot be below 0.');
  // An address that is not this page's, such as a heading's id, is left alone: the example shows.
  await p2.goto('about:blank');
  await p2.goto(url + '#how-to-convert-a-salary-to-an-hourly-rate', { waitUntil: 'load' });
  assert.equal(await p2.textContent('#st-answer'), '60,000 a year is about 28.85 an hour.');
  // A link to this page opened while it is already open changes only the part after the #,
  // without loading the page again: the page follows it. 30 x 45 h with 5 overtime: 30 x 47.5 x 52.
  await p2.evaluate(() => { location.hash = '#hourly=30&hours=45'; });
  await p2.waitForFunction(() => document.querySelector('#st-yearly').value === '74,100.00', null, { timeout: 3000 });
  assert.equal(await p2.textContent('#st-answer'), '30 an hour is 74,100 a year.');
  // The examples in the guide fill the calculator and bring it into view.
  await p2.goto('about:blank');
  await p2.goto(url, { waitUntil: 'load' });
  await p2.click('.prose a[href="#hourly=20&unpaid-weeks=2"]');
  await p2.waitForFunction(() => document.querySelector('#st-yearly').value === '40,000.00', null, { timeout: 3000 });
  assert.equal(await p2.inputValue('#st-unpaid-weeks'), '2');
  assert.equal(await p2.evaluate(() => document.activeElement.id), 'st-answer');
  // The page may glide there (smooth scrolling), so wait for it to arrive.
  await p2.waitForFunction(() => Math.abs(document.querySelector('#st-pay').getBoundingClientRect().top) <= 1, null, { timeout: 3000 });
  // The same example clicked again after a change is followed again.
  await p2.fill('#st-hourly', '30');
  await p2.waitForFunction(() => /hourly=30/.test(location.hash), null, { timeout: 3000 });
  await p2.click('.prose a[href="#hourly=20&unpaid-weeks=2"]');
  await p2.waitForFunction(() => document.querySelector('#st-hourly').value === '20', null, { timeout: 3000 });
  // Also at once after typing, before the address has caught up with what was typed.
  await p2.evaluate(() => {
    const h = document.querySelector('#st-hourly');
    h.value = '35';
    h.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.prose a[href="#hourly=20&unpaid-weeks=2"]').click();
  });
  await p2.waitForFunction(() => document.querySelector('#st-hourly').value === '20', null, { timeout: 3000 });
  assert.equal(await p2.inputValue('#st-yearly'), '40,000.00');
  // The address is written now (as when leaving the page), not with the 35 typed before the click.
  await p2.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
  assert.equal(await p2.evaluate(() => location.hash), '#hourly=20&unpaid-weeks=2', 'the typed value does not come back');
  // Fact Sheet 23's example: a salary of 405 for 45 hours is 9.00 an hour, with 22.50 a week on top.
  await p2.click('.prose a[href="#weekly=405&hours=45"]');
  await p2.waitForFunction(() => document.querySelector('#st-hourly').value === '9.00', null, { timeout: 3000 });
  assert.match(await p2.textContent('#st-notes'), /^Overtime: a salary pays straight time for all 45 hours\. Unless the employee is exempt, US federal law requires half the hourly rate again, 4\.50, for each hour over 40: 22\.50 a full week, so 22,230 a year in all\./);
  await p2.click('.prose a[href="#yearly=60000&paid=25"]');
  await p2.waitForFunction(() => document.querySelector('#st-hourly').value === '28.85', null, { timeout: 3000 });
  assert.equal(await p2.textContent('#st-notes'), 'Paid holidays and vacation: the 25 days off (200 hours) are paid as usual, so they do not change the pay. They raise the pay per hour actually worked to about 31.91.');
  assert.equal(await p2.inputValue('#st-unpaid-weeks'), '0', 'a link sets every setting');
  await p2.click('.prose a[href="#hourly=20&hours=50"]');
  await p2.waitForFunction(() => document.querySelector('#st-weekly').value === '1,100.00', null, { timeout: 3000 });
  await p2.waitForFunction(() => Math.abs(document.querySelector('#st-pay').getBoundingClientRect().top) <= 1, null, { timeout: 5000 });
  // A link from a hint to a heading of the guide goes there, and leaves the calculator as it is.
  await p2.click('#st-ot-hint a');
  // (A test build has only this page, so its end may stop the heading short of the top.)
  const inView = sel => p2.waitForFunction(s => { const t = document.querySelector(s).getBoundingClientRect().top; return t >= -1 && t < innerHeight / 3; }, sel, { timeout: 5000 });
  await inView('#overtime');
  assert.equal(await p2.inputValue('#st-weekly'), '1,100.00');
  assert.equal(await p2.inputValue('#st-hours'), '50');
  await p2.click('#st-weeks-hint a');
  await inView('#why-2080-hours-and-years-with-27-paydays');
  assert.deepEqual(thrown, []);
  await other.close();
  // The address follows what is typed, without a new history entry for each change.
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  const before = await page.evaluate(() => history.length);
  await page.fill('#st-hourly', '21');
  await page.waitForFunction(() => location.hash === '#hourly=21', null, { timeout: 3000 });
  await page.fill('#st-hours', '30');
  await page.waitForFunction(() => location.hash === '#hourly=21&hours=30', null, { timeout: 3000 });
  assert.equal(await page.evaluate(() => history.length), before);

  // ===== Back and Forward: the browser may put typed values back after the script ran =====
  await page.evaluate(() => {
    document.querySelector('#st-monthly').value = '3000';
    document.querySelector('#st-hours').value = '40';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  // The monthly box no longer holds what the page wrote there, so it was typed in: 36,000 / 2,080.
  assert.equal(await val('#st-hourly'), '17.31');
  assert.equal(await text('#st-answer'), '3,000 a month is about 17.31 an hour and 36,000 a year.');

  // ===== From the keyboard =====
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  // From the breadcrumb, the next stop is the first pay box.
  await page.focus('.crumbs a:last-of-type');
  await page.keyboard.press('Tab');
  // A worked-out value is selected when its box is entered, so typing replaces it.
  assert.equal(await page.evaluate(() => document.activeElement.id), 'st-hourly');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.selectionStart, document.activeElement.selectionEnd]), [0, 5]);
  await page.keyboard.type('25');
  // 25 x 2,080 = 52,000.
  assert.equal(await val('#st-yearly'), '52,000.00');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#st-status').textContent === '25 an hour is 52,000 a year. Based on 40 hours a week over 5 days and 52 weeks a year: 2,080 paid hours a year.', null, { timeout: 1000 });
  const order = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement.id || document.activeElement.tagName.toLowerCase() + ': ' + document.activeElement.textContent));
  }
  assert.deepEqual(order, ['st-daily', 'st-weekly', 'st-biweekly', 'st-semimonthly', 'st-monthly', 'st-yearly', 'st-hours', 'st-days', 'st-weeks', 'a: why', 'st-paid', 'st-unpaid-weeks',
    'st-unpaid-days', 'st-ot', 'a: More about overtime', 'st-dp', 'st-copy', 'st-link', 'st-clear', 'st-table-hourly']);
  await page.focus('#st-hours');
  // The example is selected too.
  assert.deepEqual(await page.evaluate(() => [document.activeElement.selectionStart, document.activeElement.selectionEnd]), [0, 2]);
  await page.keyboard.type('50');
  await page.focus('#st-ot');
  await page.keyboard.press('Space');
  assert.equal(await page.isChecked('#st-ot'), false);
  // Without overtime: 25 x 50 x 52 = 65,000.
  assert.equal(await val('#st-yearly'), '65,000.00');
  await page.keyboard.press('Space');
  // With it: 25 x 55 x 52 = 71,500.
  assert.equal(await val('#st-yearly'), '71,500.00');
  await page.focus('#st-copy');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#st-copy').textContent === 'Copied!');
  assert.match(await clip(), /^25 an hour is 71,500 a year\.\nHourly: 25\.00\n/);
  assert.equal(await page.$eval('#st-copy', b => { const s = getComputedStyle(b); return s.outlineStyle + ' ' + s.outlineWidth; }), 'solid 2px');
  await page.focus('#st-table-hourly');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.isChecked('#st-table-yearly'), true);
  // A salary's overtime is owed on top, so it is not in the table of salaries.
  assert.equal(await text('#st-caption'), 'Common yearly salaries, at 50 hours a week, 52 weeks a year, before tax and overtime');
  // One line is announced after typing pauses, not one for every key, and only when it changes.
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.__stChanges = 0;
    new MutationObserver(() => window.__stChanges++).observe(document.querySelector('#st-status'), { childList: true, characterData: true, subtree: true });
  });
  await page.fill('#st-hourly', '');
  await page.locator('#st-hourly').pressSequentially('30', { delay: 40 });
  // 30 x 55 x 52 = 85,800
  await page.waitForFunction(() => /^30 an hour is 85,800 a year\./.test(document.querySelector('#st-status').textContent), null, { timeout: 4000 });
  assert.equal(await page.evaluate(() => window.__stChanges), 1);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__stChanges), 1, 'the same line is not written again');
  // Every button's accessible name is its visible text, and every field has a label.
  assert.deepEqual(await page.$$eval('.st button', bs => bs.filter(b => b.getAttribute('aria-label') || b.getAttribute('aria-labelledby')).map(b => b.id)), []);
  assert.deepEqual(await page.$$eval('.st input, .st select', els => els.filter(e => !e.labels || !e.labels.length).map(e => e.id)), []);

  // ===== A phone with a touch screen =====
  const phone = await page.context().browser().newContext({ ...devices['Pixel 7'] });
  const p = await phone.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(url, { waitUntil: 'load' });
  assert.equal(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
  await p.tap('#st-hourly');
  await p.keyboard.type('20');
  assert.equal(await p.inputValue('#st-yearly'), '41,600.00');
  await p.tap('#st-unpaid-weeks');
  await p.keyboard.type('2');
  assert.equal(await p.inputValue('#st-yearly'), '40,000.00');
  await p.tap('label.st-ot');
  assert.equal(await p.isChecked('#st-ot'), false);
  await p.tap('#st-table-yearly');
  assert.equal(await p.isChecked('#st-table-yearly'), true);
  // Controls are at least 44 px tall and text fields at least 16 px, so iOS does not zoom in.
  const sizes = await p.$$eval('.st input:not([type="radio"]):not([type="checkbox"]), .st select, .st button, .st .check', els => els.map(e => ({ id: e.id || e.textContent.trim(), h: e.getBoundingClientRect().height, font: parseFloat(getComputedStyle(e).fontSize), tag: e.tagName })));
  // 13 text boxes, a select, 4 buttons and 3 checkbox or radio rows.
  assert.equal(sizes.length, 21);
  for (const s of sizes) {
    assert.ok(s.h >= 44, `${s.id} is ${s.h}px tall`);
    if (['INPUT', 'SELECT'].includes(s.tag)) assert.ok(s.font >= 16, `${s.id} has ${s.font}px text`);
  }
  assert.deepEqual(await p.$$eval('.st input[type="text"]', els => [...new Set(els.map(e => e.getAttribute('inputmode')))]), ['decimal']);
  // Long numbers stay inside their boxes at 320 px instead of widening the page.
  await p.setViewportSize({ width: 320, height: 640 });
  await p.fill('#st-hourly', '999999999999999.99');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, 'no sideways scroll with long numbers');
  // Every option of the select fits its box (text, padding, border and 22 px for the arrow),
  // and no button's or label's words are cut, from phone to desktop widths.
  for (const width of [320, 340, 360, 375, 390, 412, 480, 540, 768, 1280]) {
    await p.setViewportSize({ width, height: 700 });
    const cut = await p.evaluate(() => {
      const cv = document.createElement('canvas').getContext('2d'), out = [];
      for (const e of document.querySelectorAll('.st select')) {
        const cs = getComputedStyle(e);
        cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2 - 22;
        for (const o of e.options) if (cv.measureText(o.textContent).width > room) out.push(`${e.id} "${o.textContent}"`);
      }
      for (const b of document.querySelectorAll('.st button, .st label, .st legend')) if (b.scrollWidth > b.clientWidth + 1) out.push(b.id || b.textContent.trim());
      return out;
    });
    assert.deepEqual(cut, [], `cut off at ${width}px`);
  }
  assert.deepEqual(errors, []);
  await phone.close();
};
