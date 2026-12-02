const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

// Expected answers come from tests/fixtures/margin-calculator/expected.py, which works every
// case out with Python's fractions.Fraction from the textbook formulas and writes it the way
// the page documents it (expected.json is its output). Other values are worked out by hand in
// the comments next to them.
module.exports = async ({ page, open, assert, fixtures, url }) => {
  const expected = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  await open();
  const text = sel => page.textContent(sel);
  const attr = (sel, name) => page.getAttribute(sel, name);
  const val = sel => page.inputValue(sel);
  const steps = sel => page.$$eval(sel + ' li', els => els.map(e => e.textContent));
  const leave = sel => page.locator(sel).press('Tab');
  const tagOf = k => page.$eval(`#mc-${k}-tag`, e => (e.hidden ? '' : e.textContent));
  const KEYS = ['cost', 'price', 'profit', 'margin', 'markup'];
  const boxes = () => page.$$eval('.mc-boxes input', els => els.map(e => e.value));
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  // The clipboard is emptied first, so a copy from an earlier step cannot pass for this one.
  const copied = async (sel, want, label) => {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.click(sel);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) !== '', null, { timeout: 3000 });
    assert.equal(await clip(), want, label || sel);
  };
  const setup = async (given, { dp = '2', tax = '', inc = true } = {}) => {
    await page.selectOption('#mc-dp', dp);
    await page.fill('#mc-tax', tax);
    await page.check(inc ? '#mc-prices-inc' : '#mc-prices-exc');
    await page.click('#mc-clear');
    for (const [k, v] of given) await page.fill('#mc-' + k, v);
  };
  const paste = (sel, v) => page.$eval(sel, (e, t) => { e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const statsOf = () => page.$$eval('#mc-l-stats .stat', els => els.map(e => [e.children[0].textContent, e.children[1].textContent]));
  const rowsOf = sel => page.$$eval(sel + ' tbody tr', trs => trs.map(tr => [...tr.children].map(c => c.textContent)));

  // ===== The page opens with a worked example in each calculator =====
  assert.deepEqual(await boxes(), ['50', '80', '30.00', '37.5', '60']);
  assert.deepEqual(await Promise.all(KEYS.map(tagOf)), [', given', ', given', ', worked out', ', worked out', ', worked out']);
  assert.equal(await text('#mc-from'), 'Worked out from cost and selling price.');
  assert.equal(await text('#mc-answer'), 'Profit 30.00, margin 37.5%, markup 60%.');
  // 80 - 50 = 30; 30 / 80 = 37.5%; 30 / 50 = 60%.
  assert.deepEqual(await steps('#mc-steps'), [
    'Profit = price − cost = 80.00 − 50.00 = 30.00',
    'Margin = profit ÷ price × 100 = 30.00 ÷ 80.00 × 100 = 37.5%',
    'Markup = profit ÷ cost × 100 = 30.00 ÷ 50.00 × 100 = 60%',
  ]);
  assert.equal(await page.isVisible('#mc-taxes'), false);
  assert.match(await text('.mc-scope'), /profit margin .* not a trading or forex margin calculator/);
  // Worked-out boxes look different in more than colour: a dashed edge and the words.
  assert.equal(await page.$eval('#mc-margin', e => getComputedStyle(e).borderTopStyle), 'dashed');
  assert.equal(await page.$eval('#mc-cost', e => getComputedStyle(e).borderTopStyle), 'solid');
  // 50 / (1 - 0.4) = 83.333..., 40 / 60 = 66.666...%, 83.333... - 50 = 33.333...
  assert.equal(await text('#mc-t-answer'), 'Sell at about 83.33 for a 40% margin.');
  assert.equal(await text('#mc-t-sub'), 'That is a markup of about 66.67% on the cost, and about 33.33 profit on each sale.');
  assert.deepEqual(await steps('#mc-t-steps'), [
    'Selling price = cost ÷ (1 − margin ÷ 100) = 50.00 ÷ (1 − 40 ÷ 100) ≈ 83.33',
    'Markup = margin ÷ (100 − margin) × 100 = 40 ÷ (100 − 40) × 100 ≈ 66.67%',
    'Profit = price − cost = 83.33 − 50.00 ≈ 33.33',
  ]);
  const example = expected.lists[0];
  assert.deepEqual(await statsOf(), example.stats);
  assert.deepEqual(await rowsOf('#mc-l-table'), example.rows.map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7]]));
  // 767.18 / 1,160.88 = 66.087...%; the rows' own margins average 49.275...%.
  assert.equal(await text('#mc-l-why'), `Overall margin = total profit ÷ total revenue × 100 = 767.18 ÷ 1,160.88 × 100 ≈ ${example.margin}. An average of the rows’ margins would give about ${example.average} instead, because it counts every row the same, however much it sells and whatever it costs.`);
  assert.equal(await text('#mc-l-read'), 'Line 1 was read as column names.');
  // The guide's links go to pages of this site, and the FAQ answers are whole on the built page
  // (a " #" in a front matter value would have cut one short).
  assert.deepEqual(await page.$$eval('.prose a', as => as.map(a => a.getAttribute('href'))), ['/percentage-calculator/', '/invoice-generator/']);
  const faq = await page.$$eval('.faq details', ds => ds.map(d => [d.querySelector('summary').textContent, d.querySelector('.faq-answer').textContent.trim()]));
  assert.equal(faq.length, 5);
  assert.match(faq[3][1], /This page works out profit margin/);
  assert.match(faq[4][0], /uploaded or stored/);
  assert.match(faq[4][1], /As you type, the numbers of the first two calculators and the tax and rounding settings are kept in the page address after the # sign, which browsers do not send to the server, .* A pasted list never goes into the address\.$/);
  // The results are not live regions; one status line speaks for them.
  assert.equal(await page.$$eval('.mc-out, .mc-answer, #mc-l-stats', els => els.filter(e => e.getAttribute('aria-live') || e.getAttribute('role')).length), 0);
  assert.equal(await attr('#mc-status', 'role'), 'status');

  // ===== Every solver case of the Python reference =====
  for (const c of expected.solver) {
    await setup(c.given, c);
    const label = c.name;
    for (const [k, want] of Object.entries(c.boxes)) assert.equal(await val('#mc-' + k), want, `${label}: ${k}`);
    for (const [k] of c.given) assert.equal(await tagOf(k), ', given', `${label}: ${k} tag`);
    assert.equal(await text('#mc-answer'), c.answer, label);
    assert.equal(await text('#mc-from'), c.from, label);
    assert.equal(await text('#mc-solve-msg'), '', label);
    assert.deepEqual(await page.$$eval('#mc-taxes dt, #mc-taxes dd', els => els.map(e => e.textContent)), c.taxes, label);
    await copied('#mc-copy', c.copy, label);
  }
  // Undefined values say why, in the box and next to it.
  await setup([['cost', '50'], ['price', '0']]);
  assert.equal(await attr('#mc-margin', 'placeholder'), 'not defined');
  assert.equal(await text('#mc-margin-note'), 'Not defined: the price is 0.');
  assert.equal(await text('#mc-profit-note'), 'A loss.');
  await setup([['cost', '0'], ['price', '80']]);
  assert.equal(await text('#mc-markup-note'), 'Not defined: the cost is 0.');
  // The working with tax: 120 / 1.2 = 100 before tax; 8.25% on 80 is 6.60, so 86.60 in all.
  await setup([['cost', '50'], ['price', '120']], { tax: '20' });
  assert.equal(await text('#mc-price-tax'), ' (with tax)');
  assert.deepEqual(await steps('#mc-steps'), [
    'Price before tax = price ÷ (1 + tax rate ÷ 100) = 120.00 ÷ (1 + 20 ÷ 100) = 100.00',
    'Profit = price before tax − cost = 100.00 − 50.00 = 50.00',
    'Margin = profit ÷ price before tax × 100 = 50.00 ÷ 100.00 × 100 = 50%',
    'Markup = profit ÷ cost × 100 = 50.00 ÷ 50.00 × 100 = 100%',
  ]);
  await setup([['cost', '50'], ['price', '80']], { tax: '8.25', inc: false });
  assert.equal(await text('#mc-price-tax'), ' (before tax)');
  assert.equal((await steps('#mc-steps')).pop(), 'Customer pays = price × (1 + tax rate ÷ 100) = 80.00 × (1 + 8.25 ÷ 100) = 86.60');
  // A loss in the working: -30 / -25% = 120, 120 - (-30) = 150.
  await setup([['profit', '-30'], ['margin', '-25']]);
  assert.deepEqual(await steps('#mc-steps'), [
    'Selling price = profit ÷ (margin ÷ 100) = (-30.00) ÷ (-25 ÷ 100) = 120.00',
    'Cost = price − profit = 120.00 − (-30.00) = 150.00',
    'Markup = profit ÷ cost × 100 = (-30.00) ÷ 150.00 × 100 = -20%',
  ]);
  assert.equal(await text('#mc-profit-note'), 'A loss.');
  await copied('#mc-copy', 'Cost: 150.00\nSelling price: 120.00\nProfit: -30.00 (a loss)\nMargin: -25%\nMarkup: -20%\nWorked out from profit and margin');

  // ===== Which values are given and which are worked out =====
  await setup([['cost', '50'], ['price', '80']]);
  // A new margin, with a cost and a price given, works the price out again: 50 / 0.6.
  await page.fill('#mc-margin', '40');
  assert.deepEqual(await boxes(), ['50', '83.33', '33.33', '40', '66.67']);
  assert.deepEqual(await Promise.all(KEYS.map(tagOf)), [', given', ', worked out', ', worked out', ', given', ', worked out']);
  assert.equal(await text('#mc-from'), 'Worked out from cost and margin. The selling price you typed, “80”, is now worked out instead.');
  // A markup takes the margin's place, and so does a profit; the cost stays.
  await page.fill('#mc-markup', '25');
  assert.deepEqual(await boxes(), ['50', '62.50', '12.50', '20', '25']);
  await page.fill('#mc-profit', '10');
  assert.deepEqual(await boxes(), ['50', '60.00', '10', '16.67', '20']);
  assert.equal(await text('#mc-from'), 'Worked out from cost and profit. The markup you typed, “25”, is now worked out instead.');
  // A new price replaces the profit, keeping the cost: (90 - 50) / 90 = 44.44%.
  await page.fill('#mc-price', '90');
  assert.deepEqual(await boxes(), ['50', '90', '40.00', '44.44', '80']);
  assert.equal(await text('#mc-from'), 'Worked out from cost and selling price. The profit you typed, “10”, is now worked out instead.');
  // Clearing a box makes it worked out; with one value left, nothing else can be.
  await page.fill('#mc-cost', '');
  await leave('#mc-cost');
  assert.deepEqual(await boxes(), ['', '90', '', '', '']);
  assert.equal(await text('#mc-answer'), 'Enter one more value: any of the other four.');
  assert.equal(await page.isVisible('#mc-work'), false);
  // A margin on its own gives the markup, and says the amounts need one more value.
  await page.fill('#mc-price', '');
  await page.fill('#mc-margin', '20');
  assert.deepEqual(await boxes(), ['', '', '', '20', '25']);
  assert.equal(await text('#mc-answer'), 'Markup 25%. Margin and markup only fix the ratio of price to cost. Enter a cost, price or profit as well to work out the amounts.');
  assert.deepEqual(await steps('#mc-steps'), ['Markup = margin ÷ (100 − margin) × 100 = 20 ÷ (100 − 20) × 100 = 25%']);
  // A 50% markup is a 33.33% margin, as the guide says.
  await page.fill('#mc-markup', '50');
  assert.deepEqual(await boxes(), ['', '', '', '33.33', '50']);
  assert.equal(await tagOf('margin'), ', worked out');
  assert.equal(await text('#mc-answer'), 'Margin ≈ 33.33%. Margin and markup only fix the ratio of price to cost. Enter a cost, price or profit as well to work out the amounts.');
  await page.fill('#mc-markup', '100');
  assert.equal(await val('#mc-margin'), '50');
  await page.fill('#mc-cost', '30');
  assert.deepEqual(await boxes(), ['30', '60.00', '30.00', '50', '100']);
  // A box being emptied stays empty while it has the focus, and is filled again when left.
  await page.focus('#mc-price');
  await page.keyboard.press('Backspace');
  assert.equal(await val('#mc-price'), '');
  assert.equal(await val('#mc-profit'), '30.00');
  await leave('#mc-price');
  assert.equal(await val('#mc-price'), '60.00');
  // Clear empties every box and starts again from the cost.
  await page.click('#mc-clear');
  assert.deepEqual(await boxes(), ['', '', '', '', '']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-cost');
  assert.equal(await text('#mc-answer'), 'Type any two of the five values to work out the rest.');
  assert.deepEqual(await Promise.all(KEYS.map(tagOf)), ['', '', '', '', '']);
  await page.click('#mc-copy');
  await page.waitForFunction(() => document.querySelector('#mc-copy').textContent === 'Nothing to copy yet');

  // ===== Impossible values, contradictions and values that cannot decide the rest =====
  for (const k of KEYS) assert.equal(await attr('#mc-' + k, 'aria-describedby'), `mc-solve-msg mc-${k}-note`);
  assert.equal(await page.$eval('#mc-solve-msg', e => e.classList.contains('msg') && e.classList.contains('error')), true);
  const refuses = async (given, message, bad, opts) => {
    await setup(given, opts);
    await leave('#mc-' + given[given.length - 1][0]);
    const label = JSON.stringify(given);
    assert.equal(await text('#mc-solve-msg'), message, label);
    for (const k of KEYS) assert.equal(await attr('#mc-' + k, 'aria-invalid'), bad.includes(k) ? 'true' : null, `${label}: ${k}`);
    assert.equal(await text('#mc-answer'), '–', label);
    assert.equal(await page.isVisible('#mc-work'), false, label);
    for (const [k, v] of given) assert.equal(await val('#mc-' + k), v, `${label}: what was typed stays`);
    for (const k of KEYS) if (!given.some(g => g[0] === k)) assert.equal(await val('#mc-' + k), '', `${label}: ${k} is not filled in`);
  };
  await refuses([['cost', '50'], ['margin', '100']], 'A margin of 100% or more is impossible when the cost is above 0: the profit would have to be the whole selling price or more.', ['margin']);
  await refuses([['cost', '50'], ['margin', '150']], 'A margin of 100% or more is impossible when the cost is above 0: the profit would have to be the whole selling price or more.', ['margin']);
  await refuses([['margin', '100.5']], 'A margin above 100% is impossible: the cost would have to be below 0.', ['margin']);
  await refuses([['markup', '-150']], 'A markup below -100% is impossible: the selling price would be below 0.', ['markup']);
  await refuses([['cost', '50'], ['markup', '-101']], 'A markup below -100% is impossible: the selling price would be below 0.', ['markup']);
  await refuses([['price', '80'], ['margin', '120']], 'A margin above 100% is impossible: the cost would have to be below 0.', ['margin']);
  await refuses([['price', '80'], ['profit', '90']], 'A profit of 90.00 is more than the price of 80.00, so the cost would be below 0.', ['profit']);
  await refuses([['cost', '50'], ['profit', '-60']], 'A loss of 60.00 is more than the cost of 50.00, so the selling price would be below 0.', ['profit']);
  await refuses([['cost', '0'], ['markup', '50']], 'A markup is a percentage of the cost, so a cost of 0 cannot be marked up. Enter the selling price or the profit instead of the markup.', ['cost', 'markup']);
  await refuses([['cost', '0'], ['margin', '40']], 'A cost of 0 always gives a 100% margin, because the whole price is profit, so it cannot go with a margin of 40%.', ['cost', 'margin']);
  await refuses([['price', '0'], ['margin', '40']], 'A margin is a share of the selling price, so it cannot be worked out from a price of 0.', ['price', 'margin']);
  await refuses([['price', '80'], ['markup', '-100']], 'A -100% markup means a selling price of 0, so it cannot go with a price of 80.00.', ['price', 'markup']);
  await refuses([['price', '0'], ['markup', '50']], 'A selling price of 0 with a markup of 50% means a cost of 0 as well, so there is nothing to work out.', ['price', 'markup']);
  await refuses([['profit', '30'], ['margin', '-25']], 'A profit cannot come with a negative margin: a margin below 0 means a loss.', ['profit', 'margin']);
  await refuses([['profit', '-30'], ['margin', '25']], 'A loss cannot come with a margin above 0: a loss always gives a margin below 0.', ['profit', 'margin']);
  await refuses([['profit', '30'], ['margin', '0']], 'A 0% margin means no profit, so it cannot go with a profit of 30.00.', ['profit', 'margin']);
  await refuses([['profit', '0'], ['margin', '40']], 'No profit means a 0% margin, so a profit of 0 cannot go with a margin of 40%.', ['profit', 'margin']);
  await refuses([['profit', '30'], ['markup', '-20']], 'A profit cannot come with a negative markup: a markup below 0 means a loss.', ['profit', 'markup']);
  await refuses([['profit', '-5'], ['markup', '0']], 'A 0% markup means no profit, so it cannot go with a loss of 5.00.', ['profit', 'markup']);
  await refuses([['profit', '-30'], ['markup', '-150']], 'A markup below -100% is impossible: the selling price would be below 0.', ['markup']);
  // Values that cannot decide the rest are not errors: the page says what else it needs.
  const asks = async (given, prompt) => {
    await setup(given);
    await leave('#mc-' + given[given.length - 1][0]);
    assert.equal(await text('#mc-solve-msg'), '', JSON.stringify(given));
    assert.equal(await text('#mc-answer'), prompt, JSON.stringify(given));
    for (const k of KEYS) assert.equal(await attr('#mc-' + k, 'aria-invalid'), null);
  };
  await asks([['cost', '0'], ['margin', '100']], 'With a cost of 0, every selling price above 0 gives a 100% margin. Enter the selling price or the profit instead of the margin.');
  await asks([['profit', '0'], ['margin', '0']], 'A 0% margin means no profit at any price. Enter the cost or the selling price instead of the profit.');
  await asks([['profit', '0'], ['markup', '0']], 'A 0% markup means no profit at any price. Enter the cost or the selling price instead of the profit.');
  await asks([['price', '0'], ['markup', '-100']], 'A -100% markup means a selling price of 0, whatever the cost. Enter the cost instead of the markup.');
  await asks([['margin', '100']], 'Markup not defined (a 100% margin means a cost of 0). Margin and markup only fix the ratio of price to cost. Enter a cost, price or profit as well to work out the amounts.');
  // A new mistake is not flagged in the middle of typing, only once typing pauses, and the
  // error is then announced once.
  await setup([['cost', '50'], ['price', '80']]);
  assert.equal(await page.evaluate(() => {
    const el = document.querySelector('#mc-margin');
    el.value = '120';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return document.querySelector('#mc-solve-msg').textContent + '|' + el.getAttribute('aria-invalid');
  }), '|null');
  await page.waitForFunction(() => /impossible/.test(document.querySelector('#mc-solve-msg').textContent), null, { timeout: 3000 });
  assert.equal(await attr('#mc-margin', 'aria-invalid'), 'true');
  await page.waitForFunction(() => /^A margin of 100% or more is impossible/.test(document.querySelector('#mc-status').textContent), null, { timeout: 3000 });
  // Putting it right clears the message at once: 50 / 0.75 = 66.67.
  await page.fill('#mc-margin', '25');
  assert.equal(await text('#mc-solve-msg'), '');
  assert.equal(await attr('#mc-margin', 'aria-invalid'), null);
  assert.equal(await val('#mc-price'), '66.67');

  // ===== Numbers as people type and paste them =====
  // With a markup of 0 the price is the cost, shown to 4 places: what the cost box was read as.
  const READS = [
    ['1,250.50', '1250.5000'], ['1.250,50', '1250.5000'], ['1 250,50', '1250.5000'], ['1\u202F250,50', '1250.5000'], ["1'250.50", '1250.5000'],
    ['$1,250.50', '$1250.5000'], ['€ 1.250,50', '€ 1250.5000'], ['1250,5', '1250.5000'], ['1.250,50 €', '1250.5000 €'], ['USD 1 250,50', 'USD 1250.5000'],
    ['1250.50 eur', '1250.5000 EUR'], ['US$1,250.50', 'US$1250.5000'], ['R$ 1.250,50', 'R$ 1250.5000'], ['1 250 kr', '1250.0000 kr'], ['£12', '£12.0000'],
    ['22,50', '22.5000'], ['0,500', '0.5000'], ['0,125', '0.1250'], ['1,234,567', '1234567.0000'], ['1.234.567', '1234567.0000'], ['₹1,23,456.50', '₹123456.5000'],
    ['１２．５', '12.5000'], ['١٬٢٣٤', '1234.0000'], ['١٬٢٣٤٫٥', '1234.5000'], ['۱۲', '12.0000'],
    ['.5', '0.5000'], ['5.', '5.0000'], ['007', '7.0000'], ['  42  ', '42.0000'], ['0.12345', '0.1235'], ['+7', '7.0000'],
    // 1,234 groups thousands in an English browser; 1.234 is a decimal. Each says how it was read.
    ['1,234', '1234.0000'], ['1.234', '1.2340'], ['12,345', '12345.0000'],
  ];
  await setup([['markup', '0'], ['cost', '1']], { dp: '4' });
  for (const [typed, read] of READS) {
    await page.fill('#mc-cost', typed);
    assert.equal(await val('#mc-price'), read, JSON.stringify(typed));
    assert.equal(await text('#mc-solve-msg'), '', JSON.stringify(typed));
  }
  for (const [typed, note] of [['1,234', 'Read as 1234, with a thousands separator.'], ['1.234', 'Read as a decimal, between 1 and 2.'], ['999,999', 'Read as 999999, with a thousands separator.'], ['1,234.5', '']]) {
    await page.fill('#mc-cost', typed);
    assert.equal(await text('#mc-cost-note'), note, typed);
  }
  // Things that are not an amount are refused, and what was typed stays in the box. A raised
  // digit is not a digit, a tab sits between two pasted cells, a group of thousands never
  // starts with 0, and "50k" is not read as 50.
  for (const junk of ['abc', '1 2', '--5', '5-', '1.2.3', '1,2,3', '$', '.', '12abc', 'NaN', 'Infinity', '0x10', '(5)', '1e3', '5²', '1₂', '1\t250', '0 500', '0,500,000', '50k', '$50 USD', '1/2', '5 5', '<b>5</b>']) {
    await page.fill('#mc-cost', junk);
    await leave('#mc-cost');
    assert.equal(await text('#mc-solve-msg'), 'Cost must be an amount, such as 12.50, $1,250 or 1.250,00 €.', JSON.stringify(junk));
    assert.equal(await attr('#mc-cost', 'aria-invalid'), 'true', JSON.stringify(junk));
    assert.equal(await val('#mc-cost'), junk);
    assert.equal(await val('#mc-price'), '');
  }
  const amountErrors = [
    ['15%', 'Cost is an amount, not a percentage.'], ['-5', 'Cost cannot be below 0.'],
    ['1234567890123456', 'Cost is too long. Use at most 15 digits before the decimal point and 10 after it.'],
    ['0.12345678901', 'Cost is too long. Use at most 15 digits before the decimal point and 10 after it.'],
  ];
  for (const [typed, message] of amountErrors) {
    await page.fill('#mc-cost', typed);
    await leave('#mc-cost');
    assert.equal(await text('#mc-solve-msg'), message, typed);
    assert.equal(await attr('#mc-cost', 'aria-invalid'), 'true');
  }
  await page.fill('#mc-cost', '50');
  await page.fill('#mc-markup', '$5');
  await leave('#mc-markup');
  assert.equal(await text('#mc-solve-msg'), 'Markup is a percentage, so it takes no currency sign.');
  assert.deepEqual([await attr('#mc-markup', 'aria-invalid'), await attr('#mc-cost', 'aria-invalid')], ['true', null]);
  await page.fill('#mc-markup', '12.5%');
  assert.equal(await val('#mc-price'), '56.2500');
  // Amounts in different currencies are not converted, and the page says so.
  await setup([['cost', '$50'], ['price', '€80']]);
  assert.match(await text('#mc-from'), /different currency signs; nothing is converted\.$/);
  // A huge paste is answered at once, whatever is in it, in main-thread CPU time (not wall
  // time, which a busy machine stretches).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const threadMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
  for (const [pasted, message] of [['a' + ' '.repeat(40000) + 'a', 'must be an amount'], ['1' + ' '.repeat(40000) + '1', 'is too long'], ['lorem ipsum '.repeat(90000), 'must be an amount'], ['9'.repeat(1 << 20), 'is too long'], ['1,'.repeat(200000) + '5', 'is too long']]) {
    const t0 = await threadMs();
    await page.evaluate(v => {
      const el = document.querySelector('#mc-cost');
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, pasted);
    const took = (await threadMs()) - t0;
    assert.ok((await text('#mc-solve-msg')).includes(message), `${pasted.length} characters: ${await text('#mc-solve-msg')}`);
    assert.ok(took < 600, `a paste of ${pasted.length} characters took ${Math.round(took)} ms of CPU`);
  }
  await page.fill('#mc-cost', '50');
  assert.equal(await text('#mc-solve-msg'), '');

  // ===== The tax rate =====
  assert.equal(await attr('#mc-tax', 'aria-describedby'), 'mc-tax-msg mc-tax-note mc-tax-hint');
  for (const [typed, message] of [['abc', 'Tax rate must be a percentage, such as 25 or 12.5%.'], ['-1', 'Tax rate cannot be below 0.'], ['101', 'Tax rate cannot be above 100%.'], ['$5', 'Tax rate is a percentage, so it takes no currency sign.']]) {
    await page.fill('#mc-tax', typed);
    await leave('#mc-tax');
    assert.equal(await text('#mc-tax-msg'), message, typed);
    assert.equal(await attr('#mc-tax', 'aria-invalid'), 'true');
    assert.equal(await page.$eval('#mc-tax-msg', e => e.classList.contains('msg') && e.classList.contains('error')), true);
    // No result is shown for a rate that cannot be read.
    assert.equal(await text('#mc-answer'), 'Correct the tax rate above to see the results.');
    assert.equal(await text('#mc-t-answer'), 'Correct the tax rate above to see the results.');
    assert.equal(await text('#mc-l-read'), 'Correct the tax rate above to see the results.');
  }
  await page.fill('#mc-tax', '20%');
  assert.equal(await text('#mc-tax-msg'), '');
  assert.equal(await attr('#mc-tax', 'aria-invalid'), null);
  await page.fill('#mc-tax', '0');
  assert.equal(await page.isVisible('#mc-taxes'), false);
  assert.equal(await text('#mc-price-tax'), '');
  await page.fill('#mc-tax', '');

  // ===== Selling price for a target margin =====
  assert.deepEqual([await attr('#mc-t-cost', 'aria-describedby'), await attr('#mc-t-margin', 'aria-describedby')], ['mc-target-msg mc-t-cost-note', 'mc-target-msg mc-t-margin-note']);
  for (const c of expected.target) {
    await page.fill('#mc-tax', c.tax);
    await page.check(c.inc ? '#mc-prices-inc' : '#mc-prices-exc');
    await page.check(c.table === 'markup' ? '#mc-table-markup' : '#mc-table-margin');
    await page.fill('#mc-t-cost', c.cost);
    await page.fill('#mc-t-margin', c.margin);
    const label = `${c.cost} at ${c.margin}%`;
    assert.equal(await text('#mc-t-answer'), c.answer, label);
    assert.equal(await text('#mc-t-sub'), c.sub, label);
    assert.equal(await text('#mc-t-caption'), c.caption, label);
    assert.deepEqual(await page.$$eval('#mc-t-head th', els => els.map(e => e.textContent)), c.head, label);
    assert.deepEqual(await rowsOf('#mc-t-table'), c.rows, label);
    // The target row is marked in words, not only by its colour.
    assert.deepEqual(await page.$$eval('#mc-t-table tr.mc-mark th', els => els.map(e => e.textContent)), c.rows.filter(r => r[0].endsWith(' (target)')).map(r => r[0]), label);
    await copied('#mc-t-copy', c.copy, label);
  }
  // Copy table gives the caption, the header and the rows, tab-separated.
  const tsv = expected.target[expected.target.length - 1];
  await copied('#mc-t-tcopy', [tsv.caption, tsv.head.join('\t')].concat(tsv.rows.map(r => r.join('\t'))).join('\n'));
  await page.fill('#mc-tax', '');
  // The errors of the target calculator.
  const targetRefuses = async (cost, margin, message, bad) => {
    await page.fill('#mc-t-cost', cost);
    await page.fill('#mc-t-margin', margin);
    await leave('#mc-t-margin');
    assert.equal(await text('#mc-target-msg'), message, `${cost} at ${margin}`);
    assert.deepEqual([await attr('#mc-t-cost', 'aria-invalid'), await attr('#mc-t-margin', 'aria-invalid')], [bad === 'cost' ? 'true' : null, bad === 'margin' ? 'true' : null]);
    assert.equal(await text('#mc-t-answer'), '–');
    assert.equal(await page.isVisible('#mc-t-work'), false);
  };
  await page.check('#mc-table-margin');
  await targetRefuses('50', '100', 'A margin of 100% or more is impossible when the cost is above 0: the profit would have to be the whole selling price or more.', 'margin');
  // Without a price the table still converts margins to markups: 10% -> 11.11%.
  assert.equal(await text('#mc-t-caption'), 'Common margins and their markups');
  assert.deepEqual((await rowsOf('#mc-t-table'))[0], ['10%', '11.11%']);
  await targetRefuses('0', '40', 'With a cost of 0, every price above 0 gives a 100% margin, so there is no price to work out.', 'cost');
  await targetRefuses('abc', '40', 'Cost must be an amount, such as 12.50, $1,250 or 1.250,00 €.', 'cost');
  await targetRefuses('-50', '40', 'Cost cannot be below 0.', 'cost');
  await targetRefuses('50', '40 €', 'Target margin is a percentage, so it takes no currency sign.', 'margin');
  await page.fill('#mc-t-cost', '50');
  await page.fill('#mc-t-margin', '');
  assert.equal(await text('#mc-t-answer'), 'Enter the margin you want.');
  await page.fill('#mc-t-margin', '40');
  assert.equal(await text('#mc-target-msg'), '');

  // ===== Lists pasted from a spreadsheet =====
  assert.equal(await attr('#mc-l-text', 'aria-describedby'), 'mc-l-hint mc-list-msg');
  for (const L of expected.lists) {
    await page.fill('#mc-tax', L.tax);
    await page.check(L.inc ? '#mc-prices-inc' : '#mc-prices-exc');
    await paste('#mc-l-text', L.text);
    await page.waitForFunction(want => [...document.querySelectorAll('#mc-l-stats .stat b')].map(b => b.textContent).join('|') === want, L.stats.map(s => s[0]).join('|'), { timeout: 5000 });
    assert.deepEqual(await statsOf(), L.stats, L.name);
    const rows = await rowsOf('#mc-l-table');
    assert.deepEqual(rows, L.rows, L.name);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#mc-l-csv')]);
    assert.equal(dl.suggestedFilename(), 'margins.csv');
    const bytes = fs.readFileSync(await dl.path());
    // UTF-8 with a byte order mark, so that Excel shows symbols right.
    assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], L.name);
    assert.equal(bytes.subarray(3).toString('utf8'), L.csv, L.name);
    await page.waitForTimeout(1050); // one file per press: wait out the guard before the next download
  }
  await page.fill('#mc-tax', '');
  // The semicolon list writes decimals with commas, so its 1,234 is read as 1.234.
  await paste('#mc-l-text', expected.lists[1].text);
  await page.waitForFunction(() => /read as decimals, as the rest of the list writes them/.test(document.querySelector('#mc-l-read').textContent), null, { timeout: 5000 });
  assert.equal(await text('#mc-l-read'), 'Line 1 was read as column names. Numbers such as 1,234 were read as decimals, as the rest of the list writes them.');
  // The CSV with problems: the lines that cannot be read are listed with the reason, once
  // typing pauses, and the box is marked.
  await paste('#mc-l-text', expected.lists[2].text);
  await page.waitForFunction(() => document.querySelector('#mc-list-msg').textContent !== '', null, { timeout: 5000 });
  assert.equal(await page.$eval('#mc-list-msg', e => e.firstChild.textContent), '3 lines could not be read:');
  assert.deepEqual(await page.$$eval('#mc-list-msg li', els => els.map(e => e.textContent)), [
    'Line 5: the cost “abc” is not a number.', 'Line 6: there is no price.', 'Line 7: a quotation mark is not closed.',
  ]);
  assert.equal(await attr('#mc-l-text', 'aria-invalid'), 'true');
  assert.equal(await page.$eval('#mc-list-msg', e => e.classList.contains('msg') && e.classList.contains('error')), true);
  // Copy table gives tab-separated rows a spreadsheet can take back, formulas neutralised.
  await copied('#mc-l-copy', [
    'Line\tItem\tQuantity\tCost each ($)\tPrice each ($)\tRevenue ($)\tTotal cost ($)\tProfit ($)\tMargin %\tMarkup %',
    '2\tMug, large\t30\t4.20\t12.00\t360.00\t126.00\t234.00\t65\t185.71',
    '3\t\'=HYPERLINK("http://example.com")\t3\t1.00\t2.00\t6.00\t3.00\t3.00\t50\t100',
    '4\t\'@SUM(A1)\t10\t0.50\t0.45\t4.50\t5.00\t-0.50\t-11.11\t-10',
    '8\t\'-Minus\t4\t2.00\t3.00\t12.00\t8.00\t4.00\t33.33\t50',
    'Total\t\t47\t\t\t382.50\t142.00\t240.50\t62.88\t169.37',
  ].join('\n'));
  // A double click downloads one file, not two.
  let downloads = 0;
  const count = () => downloads++;
  page.on('download', count);
  await page.dblclick('#mc-l-csv');
  await page.waitForTimeout(800);
  page.off('download', count);
  assert.equal(downloads, 1);
  // Lines fixed: the message goes at once.
  await paste('#mc-l-text', 'Cost\tPrice\n4\t5');
  await page.waitForFunction(() => document.querySelector('#mc-list-msg').textContent === '' && document.querySelectorAll('#mc-l-table tbody tr').length === 1, null, { timeout: 5000 });
  assert.equal(await attr('#mc-l-text', 'aria-invalid'), null);
  // Without a name column the table has no Item column: 1 / 5 = 20%, 1 / 4 = 25%.
  assert.deepEqual(await page.$$eval('#mc-l-head th', els => els.map(e => e.textContent)), ['Line', 'Cost each', 'Price each', 'Profit', 'Margin', 'Markup']);
  assert.deepEqual(await rowsOf('#mc-l-table'), [['2', '4.00', '5.00', '1.00', '20%', '25%']]);
  // Columns chosen by hand: name, quantity, cost, price. 2 x 10 - 2 x 5 = 10 profit.
  await page.selectOption('#mc-l-cols', 'nqcp');
  await paste('#mc-l-text', 'Pens;2;5;10\nInk;1;3;4');
  await page.waitForFunction(() => document.querySelectorAll('#mc-l-table tbody tr').length === 2 && /^Pens/.test(document.querySelector('#mc-l-table tbody tr td:nth-child(2)').textContent), null, { timeout: 5000 });
  assert.deepEqual(await rowsOf('#mc-l-table'), [['1', 'Pens', '2', '5.00', '10.00', '10.00', '50%', '100%'], ['2', 'Ink', '1', '3.00', '4.00', '1.00', '25%', '33.33%']]);
  await page.selectOption('#mc-l-cols', 'auto');
  // Typed by hand with spaces between the columns: the words before the numbers are the name.
  await paste('#mc-l-text', 'Tote bag 3.40 14\nCap 2 9 10');
  await page.waitForFunction(() => document.querySelectorAll('#mc-l-table tbody tr').length === 2 && /Tote bag/.test(document.querySelector('#mc-l-table tbody').textContent), null, { timeout: 5000 });
  assert.deepEqual((await rowsOf('#mc-l-table')).map(r => r.slice(1)), [['Tote bag', '1', '3.40', '14.00', '10.60', '75.71%', '311.76%'], ['Cap', '10', '2.00', '9.00', '70.00', '77.78%', '350%']]);
  // More lists typed with spaces. A comma inside a number (4,20 or 1,234.50) does not split the
  // columns, a name may hold a number, and a header row with names of several words still says
  // which number is which. Each list is read whole, without a message, once typing pauses.
  const typedList = async (typed, want, status, label) => {
    await paste('#mc-l-text', typed);
    await page.waitForFunction(w => document.querySelector('#mc-status').textContent === w, status, { timeout: 6000 }).catch(() => {});
    assert.deepEqual(await rowsOf('#mc-l-table'), want, label);
    assert.equal(await text('#mc-list-msg'), '', label);
    assert.equal(await text('#mc-status'), status, label);
  };
  // 12 - 4.20 = 7.80 (65%, 185.71%); 19.50 - 24 = -4.50 (-23.08%, -18.75%); 3.30 / 31.50 = 10.48%.
  await typedList('Tasse 4,20 12,00\nLampe 24,00 19,50', [['1', 'Tasse', '4.20', '12.00', '7.80', '65%', '185.71%'], ['2', 'Lampe', '24.00', '19.50', '-4.50', '-23.08%', '-18.75%']],
    '2 products: overall margin 10.48%, total profit 3.30.', 'decimal commas between spaces');
  // 765.50 / 2,000 = 38.275% -> 38.28%, 765.50 / 1,234.50 = 62.01%; 775.50 / 2,020 = 38.39%.
  await typedList('1,234.50 2,000.00\n10 20', [['1', '1,234.50', '2,000.00', '765.50', '38.28%', '62.01%'], ['2', '10.00', '20.00', '10.00', '50%', '100%']],
    '2 products: overall margin 38.39%, total profit 775.50.', 'thousands separators between spaces');
  // 30 - 24 = 6 (20%, 25%); 13.80 / 42 = 32.86%.
  await typedList('Item, Cost, Price\nMug 4.20 12.00\nDesk lamp 24.00 30.00', [['2', 'Mug', '4.20', '12.00', '7.80', '65%', '185.71%'], ['3', 'Desk lamp', '24.00', '30.00', '6.00', '20%', '25%']],
    '2 products: overall margin 32.86%, total profit 13.80.', 'a header and a name of two words');
  // 5 x (14 - 3.40) = 53 (75.71%, 311.76%); 10 x (9 - 2) = 70; 123 / 160 = 76.875% -> 76.88%.
  await typedList('Item name Unit cost Sale price Units sold\nPack of 6 3.40 14 5\nTote bag 2 9 10', [['2', 'Pack of 6', '5', '3.40', '14.00', '53.00', '75.71%', '311.76%'], ['3', 'Tote bag', '10', '2.00', '9.00', '70.00', '77.78%', '350%']],
    '2 products: overall margin 76.88%, total profit 123.00.', 'a header of several words and a name with a number');
  await typedList('Size 10 shoes 4.20 12.00', [['1', 'Size 10 shoes', '4.20', '12.00', '7.80', '65%', '185.71%']], '1 product: overall margin 65%, total profit 7.80.', 'a name with a number, no header');
  // A name that ends in a number, with decimal commas and a quantity: four numbers end each line,
  // so the page asks, and the Columns setting sorts it out. 30 x (12 - 4.20) = 234 (65%, 185.71%);
  // 12 x (9 - 3.10) = 70.80 (65.56%, 190.32%); 304.80 / 468 = 65.13%.
  const fourNums = 'Item 1 4,20 12,00 30\nItem 2 3,10 9,00 12';
  await paste('#mc-l-text', fourNums);
  await page.waitForFunction(() => document.querySelectorAll('#mc-list-msg li').length === 2, null, { timeout: 4000 }).catch(() => {});
  assert.deepEqual(await page.$$eval('#mc-list-msg li', els => els.map(e => e.textContent)), ['Line 1: there are more than three numbers (cost, price and quantity).', 'Line 2: there are more than three numbers (cost, price and quantity).']);
  await page.selectOption('#mc-l-cols', 'ncpq');
  await typedList(fourNums, [['1', 'Item 1', '30', '4.20', '12.00', '234.00', '65%', '185.71%'], ['2', 'Item 2', '12', '3.10', '9.00', '70.80', '65.56%', '190.32%']],
    '2 products: overall margin 65.13%, total profit 304.80.', 'a name that ends in a number, decimal commas and a quantity');
  await page.selectOption('#mc-l-cols', 'auto');
  // A line that ends in a word still says which value is wrong.
  await paste('#mc-l-text', 'Mug 4.20 12.00 each');
  await page.waitForFunction(() => document.querySelectorAll('#mc-list-msg li').length === 1, null, { timeout: 4000 }).catch(() => {});
  assert.deepEqual(await page.$$eval('#mc-list-msg li', els => els.map(e => e.textContent)), ['Line 1: the quantity “each” is not a number.']);
  // Prices before tax: the tax rate changes nothing but the label. 8 - 5 = 3, 3 / 8 = 37.5%, 3 / 5 = 60%.
  await page.fill('#mc-tax', '8.25');
  await page.check('#mc-prices-exc');
  await typedList('Cost\tPrice\n5\t8', [['2', '5.00', '8.00', '3.00', '37.5%', '60%']], '1 product: overall margin 37.5%, total profit 3.00.', 'prices before tax');
  assert.deepEqual(await statsOf(), [['1', 'product'], ['8.00', 'Revenue before tax'], ['5.00', 'Total cost'], ['3.00', 'Total profit'], ['37.5%', 'Overall margin'], ['60%', 'Overall markup']]);
  assert.deepEqual(await page.$$eval('#mc-l-head th', els => els.map(e => e.textContent)), ['Line', 'Cost each', 'Price each', 'Profit', 'Margin', 'Markup']);
  await page.fill('#mc-tax', '');
  await page.check('#mc-prices-inc');
  // An empty list asks for one.
  await paste('#mc-l-text', '');
  await page.waitForFunction(() => document.querySelector('#mc-l-read').textContent === 'Paste a list of costs and prices.', null, { timeout: 5000 });
  assert.equal(await page.isVisible('#mc-l-wrap'), false);
  await page.click('#mc-l-copy');
  await page.waitForFunction(() => document.querySelector('#mc-l-copy').textContent === 'Nothing to copy yet');
  // A long list: 2,500 rows are cut to 2,000, the table shows 300, and it all stays quick.
  const big = ['Item\tCost\tPrice\tQty'].concat(Array.from({ length: 2500 }, (_, i) => `Item ${i + 1}\t${(i % 50) + 1}.25\t${(i % 50) + 3}.75\t${(i % 7) + 1}`)).join('\n');
  let t0 = await threadMs();
  await paste('#mc-l-text', big);
  await page.waitForFunction(() => /^2,000$/.test((document.querySelector('#mc-l-stats .stat b') || {}).textContent || ''), null, { timeout: 8000 });
  assert.ok((await threadMs()) - t0 < 2500, 'a 2,500-line list takes under 2.5 s of CPU');
  assert.equal(await page.$$eval('#mc-l-table tbody tr', els => els.length), 300);
  assert.equal(await text('#mc-l-more'), 'The table shows the first 300 of 2,000 products; the totals, Copy table and the CSV include them all.');
  assert.match(await text('#mc-l-read'), /Only the first 2,000 products are read\./);
  // A megabyte of text is cut, and a line too long to be a row is refused without a stall. Laying
  // out 300,000 lines in the box costs the browser itself about 2 s of CPU whatever the page does,
  // so the text goes in first and the page's own work is timed from the input event.
  await page.$eval('#mc-l-text', (e, t) => { e.value = t; }, 'x'.repeat(600) + '\n' + '1,2\n'.repeat(300000));
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  t0 = await threadMs();
  await page.$eval('#mc-l-text', e => e.dispatchEvent(new Event('input', { bubbles: true })));
  await page.waitForFunction(() => /Only the first 200,000 characters are read\./.test(document.querySelector('#mc-l-read').textContent), null, { timeout: 8000 });
  await page.waitForFunction(() => /Line 1: the line is longer than 500 characters\./.test(document.querySelector('#mc-list-msg').textContent), null, { timeout: 5000 });
  assert.ok((await threadMs()) - t0 < 1500, 'the page reads a megabyte of list in under 1.5 s of CPU');
  await paste('#mc-l-text', example.text);
  await page.waitForFunction(() => document.querySelectorAll('#mc-l-table tbody tr').length === 5, null, { timeout: 5000 });

  // ===== A link reproduces the calculation =====
  await setup([['cost', '€12,50'], ['margin', '35']], { dp: '3', tax: '19', inc: true });
  await page.fill('#mc-t-cost', '1.5');
  await page.fill('#mc-t-margin', '60');
  await page.check('#mc-table-markup');
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.click('#mc-link');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) !== '', null, { timeout: 3000 });
  const link = await clip();
  assert.equal(link, await page.evaluate(() => location.href));
  assert.ok(link.startsWith(url + '#v=1&'), link);
  const sent = { boxes: await boxes(), answer: await text('#mc-answer'), steps: await steps('#mc-steps'), t: await text('#mc-t-answer'), table: await rowsOf('#mc-t-table') };
  const other = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await other.newPage();
  await p2.goto(link, { waitUntil: 'load' });
  assert.deepEqual(await p2.$$eval('.mc-boxes input', els => els.map(e => e.value)), sent.boxes);
  assert.equal(await p2.textContent('#mc-answer'), sent.answer);
  assert.deepEqual(await p2.$$eval('#mc-steps li', els => els.map(e => e.textContent)), sent.steps);
  assert.equal(await p2.textContent('#mc-t-answer'), sent.t);
  assert.deepEqual(await p2.$$eval('#mc-t-table tbody tr', trs => trs.map(tr => [...tr.children].map(c => c.textContent))), sent.table);
  assert.deepEqual([await p2.inputValue('#mc-dp'), await p2.inputValue('#mc-tax'), await p2.isChecked('#mc-prices-inc'), await p2.isChecked('#mc-table-markup')], ['3', '19', true, true]);
  assert.deepEqual(await Promise.all(KEYS.map(k => p2.$eval(`#mc-${k}-tag`, e => (e.hidden ? '' : e.textContent)))), [', given', ', worked out', ', worked out', ', given', ', worked out']);
  // A browser that writes decimal commas reads the same numbers from the same link.
  const de = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-DE' });
  const pDe = await de.newPage();
  await pDe.goto(url + '#v=1&cost=1.234&price=2&dp=2', { waitUntil: 'load' });
  assert.equal(await pDe.inputValue('#mc-cost'), '1,234');
  // 2 - 1.234 = 0.766; 0.766 / 2 = 38.3%; 0.766 / 1.234 = 62.07...%.
  assert.equal(await pDe.textContent('#mc-answer'), 'Profit ≈ 0,77, margin 38,3%, markup ≈ 62,07%.');
  // In German 1,234 is a decimal and 1.234 a thousand; worked-out boxes take decimal commas.
  for (const [typed, note, price] of [['1,234', 'Read as a decimal, between 1 and 2.', '1,90'], ['1.234', 'Read as 1234, with a thousands separator.', '1898,46'], ['22,50', '', '34,62'], ['0,500', '', '0,77']]) {
    await pDe.fill('#mc-price', '');
    await pDe.fill('#mc-cost', typed);
    await pDe.fill('#mc-margin', '35');
    assert.equal(await pDe.textContent('#mc-cost-note'), note, typed);
    assert.equal(await pDe.inputValue('#mc-price'), price, typed);
  }
  // 1234 / 0.65 = 1,898.4615...: results use the German separators.
  await pDe.fill('#mc-cost', '1.234');
  assert.equal(await pDe.textContent('#mc-answer'), 'Selling price ≈ 1.898,46, profit ≈ 664,46, markup ≈ 53,85%.');
  // A link made here writes what German reads as 1,234 with a decimal point, so an English
  // browser gets the same answer from it: 1.234 / 0.65 = 1.8984..., 35 / 65 = 53.846...%.
  await pDe.fill('#mc-cost', '1,234');
  assert.equal(await pDe.textContent('#mc-answer'), 'Selling price ≈ 1,90, profit ≈ 0,66, markup ≈ 53,85%.');
  await pDe.waitForFunction(() => /[#&]cost=1\.234(&|$)/.test(location.hash) && /[#&]margin=35(&|$)/.test(location.hash) && !/price=/.test(location.hash), null, { timeout: 3000 });
  const pEn = await other.newPage();
  await pEn.goto(await pDe.evaluate(() => location.href), { waitUntil: 'load' });
  assert.equal(await pEn.inputValue('#mc-cost'), '1.234');
  assert.equal(await pEn.textContent('#mc-answer'), 'Selling price ≈ 1.90, profit ≈ 0.66, markup ≈ 53.85%.');
  await pEn.close();
  // A list with decimal points is read with decimal points even in German.
  await pDe.$eval('#mc-l-text', e => { e.value = 'Mug\t1,234\t2.50'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await pDe.waitForFunction(() => document.querySelectorAll('#mc-l-table tbody tr').length === 1, null, { timeout: 5000 });
  assert.deepEqual(await pDe.$$eval('#mc-l-table tbody tr', trs => trs.map(tr => [...tr.children].map(c => c.textContent))), [['1', 'Mug', '1.234,00', '2,50', '-1.231,50', '-49.260%', '-99,8%']]);
  await de.close();
  // A hand-edited or hostile address never breaks the page or adds markup to it.
  const thrown = [];
  p2.on('pageerror', e => thrown.push(e.message));
  for (const hash of ['#v=1&cost=<b>1</b>&price=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', '#v=1&cost=%E0%A4%A&price=80', '#v=1&cost=' + '9'.repeat(5000),
    '#v=1&cost=99999999999999999999&price=1', '#constructor=1&__proto__=2&v=1', '#v=1&' + 'cost=1&'.repeat(3000), '#v=1&dp=9&prices=x&table=<i>&tax=abc', '#v=1&margin=40&markup=50']) {
    await p2.goto('about:blank');
    await p2.goto(url + hash, { waitUntil: 'load' });
    assert.equal(await p2.$$eval('.mc b, .mc img, .mc i', els => els.filter(e => !e.closest('.stat')).length), 0, hash.slice(0, 60));
    assert.ok(await p2.evaluate(() => ['0', '1', '2', '3', '4'].includes(document.querySelector('#mc-dp').value)), hash.slice(0, 60));
  }
  // Typed text from the address shows as typed, with its message.
  await p2.goto('about:blank');
  await p2.goto(url + '#v=1&cost=%3Cb%3E1%3C%2Fb%3E&price=80', { waitUntil: 'load' });
  assert.equal(await p2.inputValue('#mc-cost'), '<b>1</b>');
  assert.equal(await p2.textContent('#mc-solve-msg'), 'Cost must be an amount, such as 12.50, $1,250 or 1.250,00 €.');
  // Margin and markup in one address: the later one stands, as if typed.
  await p2.goto('about:blank');
  await p2.goto(url + '#v=1&margin=40&markup=50', { waitUntil: 'load' });
  assert.deepEqual(await p2.$$eval('.mc-boxes input', els => els.map(e => e.value)), ['', '', '', '33.33', '50']);
  // An address without the state marker is not read: the example shows.
  await p2.goto('about:blank');
  await p2.goto(url + '#cost=1&price=2', { waitUntil: 'load' });
  assert.deepEqual(await p2.$$eval('.mc-boxes input', els => els.map(e => e.value)), ['50', '80', '30.00', '37.5', '60']);
  // A link to this page opened while it is already open changes only the part after the #,
  // without loading the page again: the page follows it. 40 - 10 = 30, 30 / 40 = 75%, 30 / 10 = 300%.
  await p2.evaluate(() => { location.hash = '#v=1&cost=10&price=40&tax=&tcost=8&tmargin=50'; });
  await p2.waitForFunction(() => document.querySelector('#mc-answer').textContent === 'Profit 30.00, margin 75%, markup 300%.', null, { timeout: 3000 }).catch(() => {});
  assert.equal(await p2.textContent('#mc-answer'), 'Profit 30.00, margin 75%, markup 300%.');
  assert.equal(await p2.textContent('#mc-t-answer'), 'Sell at 16.00 for a 50% margin.');
  assert.deepEqual(thrown, []);
  await other.close();
  // The address follows what is typed, without a new history entry for each change.
  const before = await page.evaluate(() => history.length);
  await page.fill('#mc-cost', '20');
  await page.waitForFunction(() => /cost=20/.test(location.hash), null, { timeout: 3000 });
  assert.equal(await page.evaluate(() => history.length), before);
  // As the FAQ says: the target calculator and the tax rate go in as they are typed, a pasted list never.
  await page.fill('#mc-t-cost', '77');
  await page.fill('#mc-tax', '5');
  await paste('#mc-l-text', 'Cost\tPrice\nZq9\t1\t2');
  await page.waitForFunction(() => /[#&]tcost=77(&|$)/.test(location.hash) && /[#&]tax=5(&|$)/.test(location.hash), null, { timeout: 3000 });
  assert.ok(!/Zq9/.test(decodeURIComponent(await page.evaluate(() => location.hash))), 'the list stays out of the address');
  await page.fill('#mc-tax', '');

  // ===== Back and Forward: the browser may put typed values back after the script ran =====
  await setup([['cost', '50'], ['price', '80']]);
  await page.evaluate(() => {
    document.querySelector('#mc-t-cost').value = '10';
    document.querySelector('#mc-t-margin').value = '40';
    document.querySelector('#mc-l-text').value = 'Cost\tPrice\n2\t4';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  // 10 / 0.6 = 16.666...; (4 - 2) / 4 = 50%.
  assert.equal(await text('#mc-t-answer'), 'Sell at about 16.67 for a 40% margin.');
  assert.deepEqual((await rowsOf('#mc-l-table'))[0], ['2', '2.00', '4.00', '2.00', '50%', '100%']);

  // ===== From the keyboard =====
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  await page.focus('#mc-dp');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-tax');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-prices-inc');
  await page.keyboard.press('Tab');
  // The example cost is selected, so typing replaces it.
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-cost');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.selectionStart, document.activeElement.selectionEnd]), [0, 2]);
  await page.keyboard.type('60');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-price');
  await page.keyboard.type('75');
  // (75 - 60) / 75 = 20%, 15 / 60 = 25%.
  assert.equal(await text('#mc-answer'), 'Profit 15.00, margin 20%, markup 25%.');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#mc-status').textContent === 'Worked out from cost and selling price: profit 15.00, margin 20%, markup 25%.', null, { timeout: 1000 });
  // A worked-out value is selected on entry, so typing replaces it: 60 / (1 - 0.4) = 100.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-margin');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.selectionStart, document.activeElement.selectionEnd]), [0, 2]);
  await page.keyboard.type('40');
  assert.deepEqual(await boxes(), ['60', '100.00', '40.00', '40', '66.67']);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mc-copy');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#mc-copy').textContent === 'Copied!');
  assert.equal(await clip(), 'Cost: 60.00\nSelling price: 100.00\nProfit: 40.00\nMargin: 40%\nMarkup: 66.67%\nWorked out from cost and margin');
  assert.equal(await page.$eval('#mc-copy', b => { const s = getComputedStyle(b); return s.outlineStyle + ' ' + s.outlineWidth; }), 'solid 2px');
  // The radio buttons and the table choice work from the keyboard too.
  await page.focus('#mc-table-margin');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.isChecked('#mc-table-markup'), true);
  assert.equal(await text('#mc-t-caption'), 'Prices for common markups on a cost of 50.00');
  // One line is announced after typing pauses, not one for every key.
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.__mcChanges = 0;
    new MutationObserver(() => window.__mcChanges++).observe(document.querySelector('#mc-status'), { childList: true, characterData: true, subtree: true });
  });
  await page.fill('#mc-t-margin', '');
  await page.locator('#mc-t-margin').pressSequentially('25', { delay: 40 });
  // 50 / 0.75 = 66.666...
  await page.waitForFunction(() => /^Sell at about 66\.67 for a 25% margin\./.test(document.querySelector('#mc-status').textContent), null, { timeout: 4000 });
  assert.equal(await page.evaluate(() => window.__mcChanges), 1);
  // Every button's accessible name is its visible text; the section heading describes it.
  const names = await page.$$eval('.mc button', bs => bs.map(b => [b.id, b.textContent, b.getAttribute('aria-label'), b.getAttribute('aria-labelledby'), b.getAttribute('aria-describedby')]));
  assert.equal(names.length, 7);
  for (const [id, , label, labelledby, describedby] of names) {
    assert.deepEqual([label, labelledby], [null, null], id);
    assert.ok(/^mc-(solve|target|list)-h$/.test(describedby), id);
  }
  // Every field has a label.
  assert.deepEqual(await page.$$eval('.mc input, .mc select, .mc textarea', els => els.filter(e => !e.labels || !e.labels.length).map(e => e.id)), []);

  // ===== A phone with a touch screen =====
  const phone = await page.context().browser().newContext({ ...devices['Pixel 7'] });
  const p = await phone.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(url, { waitUntil: 'load' });
  assert.equal(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
  await p.tap('#mc-cost');
  await p.keyboard.type('40');
  await p.tap('#mc-margin');
  await p.keyboard.type('20');
  // 40 / 0.8 = 50.
  assert.deepEqual(await p.$$eval('.mc-boxes input', els => els.map(e => e.value)), ['40', '50.00', '10.00', '20', '25']);
  await p.tap('#mc-prices-exc');
  assert.equal(await p.isChecked('#mc-prices-exc'), true);
  // Controls are at least 44 px tall and text fields at least 16 px, so iOS does not zoom in.
  const sizes = await p.$$eval('.mc input:not([type="radio"]), .mc select, .mc textarea, .mc button, .mc .check', els => els.map(e => ({ id: e.id || e.textContent.trim(), h: e.getBoundingClientRect().height, font: parseFloat(getComputedStyle(e).fontSize), tag: e.tagName })));
  // 8 text boxes, 2 selects, the list, 7 buttons and 4 radio rows.
  assert.equal(sizes.length, 22);
  for (const s of sizes) {
    assert.ok(s.h >= 44, `${s.id} is ${s.h}px tall`);
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(s.tag)) assert.ok(s.font >= 16, `${s.id} has ${s.font}px text`);
  }
  assert.deepEqual(await p.$$eval('.mc input[type="text"]', els => [...new Set(els.map(e => e.getAttribute('inputmode')))]), ['decimal']);
  // Long numbers wrap inside their boxes at 320 px instead of widening the page.
  await p.setViewportSize({ width: 320, height: 640 });
  await p.fill('#mc-cost', '999,999,999,999,999');
  await p.fill('#mc-margin', '99.9999999999');
  await p.fill('#mc-t-cost', '999999999999999.99');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, 'no sideways scroll with long numbers');
  // Every option of every select fits its box (text, padding, border and 22 px for the arrow),
  // and no button's words are cut, from phone to desktop widths.
  for (const width of [320, 340, 360, 375, 390, 412, 480, 540, 768, 1280]) {
    await p.setViewportSize({ width, height: 700 });
    const cut = await p.evaluate(() => {
      const cv = document.createElement('canvas').getContext('2d'), out = [];
      for (const e of document.querySelectorAll('.mc select')) {
        const cs = getComputedStyle(e);
        cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2 - 22;
        for (const o of e.options) if (cv.measureText(o.textContent).width > room) out.push(`${e.id} "${o.textContent}"`);
      }
      for (const b of document.querySelectorAll('.mc button')) if (b.scrollWidth > b.clientWidth + 1) out.push(b.id);
      return out;
    });
    assert.deepEqual(cut, [], `cut off at ${width}px`);
  }
  assert.deepEqual(errors, []);
  await phone.close();

  // ===== Negative numbers on an iPhone or iPad =====
  // Their number keypad has no minus key, so the boxes that may take a loss open the
  // ordinary keyboard there; elsewhere they keep the number keypad (checked above).
  for (const platform of ['iPhone', 'MacIntel']) {
    const ios = await page.context().browser().newContext({ ...devices['iPhone 13'] });
    await ios.addInitScript(pf => {
      Object.defineProperty(Navigator.prototype, 'platform', { get: () => pf });
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
    }, platform);
    const q = await ios.newPage();
    await q.goto(url, { waitUntil: 'load' });
    assert.deepEqual(await q.$$eval('#mc-profit, #mc-margin, #mc-markup, #mc-t-margin', els => els.map(e => e.inputMode)), ['text', 'text', 'text', 'text'], platform);
    assert.deepEqual(await q.$$eval('#mc-cost, #mc-price, #mc-tax, #mc-t-cost', els => els.map(e => e.inputMode)), ['decimal', 'decimal', 'decimal', 'decimal'], platform);
    await ios.close();
  }
};
