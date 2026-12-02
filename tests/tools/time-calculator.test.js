// Known answers come from tests/fixtures/time-calculator/expected.json, which
// expected.py there works out with exact fractions and Python's zoneinfo (tz
// 2026f), never with the page. Readings and messages are the page's own words.
const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

const MINUS = '−';
const ascii = s => s.replace(/−/g, '-');

module.exports = async ({ page, open, assert, fixtures, base, url }) => {
  const X = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  const browser = page.context().browser();
  const problems = [];

  // Contexts of this test's own (time zones, locales, a phone) get the runner's checks too.
  async function newPage(options = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', ...options });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const p = await ctx.newPage();
    await p.route('**/*', r => {
      const u = r.request().url();
      if (u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
      problems.push(`external request: ${u}`);
      return r.abort();
    });
    p.on('pageerror', e => problems.push(`page error: ${e.message}`));
    p.on('console', m => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`); });
    return p;
  }
  const line = (p, n) => p.locator('#tc-lines .tc-line').nth(n - 1);
  const text = (p, sel) => p.locator(sel).textContent();
  async function results(p) {
    return {
      main: await text(p, '#tc-total'), words: await text(p, '#tc-words'), hms: await text(p, '#tc-hms'),
      dec: await text(p, '#tc-dec'), min: await text(p, '#tc-min'), sec: await text(p, '#tc-sec'),
    };
  }
  const want = k => { const { seconds, ...rest } = X.sums[k]; return rest; };
  // Clear the tape and type it line by line, choosing each line's sign and pressing Enter.
  async function typeTape(p, items) {
    await p.click('#tc-clear');
    for (let i = 0; i < items.length; i++) {
      const row = line(p, i + 1);
      await row.locator('.tc-op').selectOption(items[i][0]);
      await row.locator('.tc-in').fill(items[i][1]);
      if (i < items.length - 1) await row.locator('.tc-in').press('Enter');
    }
  }
  const reading = (p, n) => line(p, n).locator('.tc-read').textContent();
  const running = (p, n) => line(p, n).locator('.tc-run').textContent();
  const clip = p => p.evaluate(() => navigator.clipboard.readText());
  // Main-thread CPU time (Chrome's ThreadTime), not wall time, which a busy machine stretches.
  async function cpu(p) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Performance.enable');
    const ms = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
    return async action => { const t0 = await ms(); await action(); return (await ms()) - t0; };
  }
  const visibleText = p => p.locator('.tool-card').innerText();

  // ---------- The worked example on load ----------
  await open();
  await page.selectOption('#tc-format', '12');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 4);
  assert.deepEqual(await results(page), want('default'));
  assert.deepEqual([await reading(page, 1), await reading(page, 2), await reading(page, 3), await reading(page, 4)],
    ['1 h 45 min', '2 h 30 min', '1.5 h = 1 h 30 min', MINUS + '15 min']);
  assert.deepEqual([await running(page, 1), await running(page, 2), await running(page, 3), await running(page, 4)], ['1:45', '4:15', '5:45', '5:30']);
  assert.equal(await line(page, 4).locator('.tc-op').inputValue(), '-');
  assert.equal(await text(page, '#tc-explain'), '5:30:00 = 5 + 30 ÷ 60 = 5.5 hours.');
  assert.ok(await page.locator('#tc-clock-box').isHidden(), 'no clock time without a start time');
  assert.equal(await page.evaluate(() => location.hash), '', 'the example does not write the address');
  assert.equal(await page.getAttribute('#tc-top-hint a', 'href'), '/hours-calculator/', 'the hours calculator is linked for the time between two times');

  // ---------- Every way of typing a time ----------
  await typeTape(page, [['+', '1:45'], ['+', '1h 45m'], ['+', '1.75 h'], ['+', '105 min'], ['+', '01:45:30'], ['+', '2d 3h'], ['+', '45 s'], ['+', '1,5 h']]);
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(n => reading(page, n))), [
    '1 h 45 min', '1 h 45 min', '1.75 h = 1 h 45 min', '105 min = 1 h 45 min', '1 h 45 min 30 s', '2 d 3 h', '45 s', '1.5 h = 1 h 30 min']);
  assert.deepEqual(await results(page), want('formats'));
  assert.equal(await running(page, 8), X.sums.formats.main);
  // Words and long forms: 1 hr 45 min, 1 hour and 30 minutes, 1h30, 2 min 30 s as 2:30 min.
  await typeTape(page, [['+', '1 hr 45 min'], ['+', '1 hour and 30 minutes'], ['+', '1h30'], ['+', '2:30 min'], ['+', '1:30 h']]);
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(n => reading(page, n))),
    ['1 h 45 min', '1 h 30 min', '1 h 30 min', '2 min 30 s', '1 h 30 min']);
  assert.equal(await text(page, '#tc-total'), '6:17:30'); // 1:45 + 1:30 + 1:30 + 0:02:30 + 1:30
  // A fraction before a unit is a fraction of that unit: 30 + 30 + 45 minutes.
  await typeTape(page, [['+', '1/2 h'], ['+', '½ hour'], ['+', '3/4 h']]);
  assert.deepEqual(await Promise.all([1, 2, 3].map(n => reading(page, n))), ['1/2 h = 30 min', '1/2 h = 30 min', '3/4 h = 45 min']);
  assert.equal(await text(page, '#tc-total'), '1:45');

  // × and ÷: a count times a time on one line, and × or ÷ on its own line for the total so far.
  await typeTape(page, [['+', '7 × 8:15'], ['-', '0:45'], ['*', '2'], ['/', '4']]);
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(n => reading(page, n))),
    ['7 × 8 h 15 min = 2 d 9 h 45 min', MINUS + '45 min', '× 2', '÷ 4']);
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(n => running(page, n))), ['57:45', '57:00', '114:00', '28:30']);
  assert.deepEqual(await results(page), want('muldiv'));
  // A sign typed at the start of a line becomes the line's sign when the line is left.
  await line(page, 2).locator('.tc-op').selectOption('+');
  await line(page, 2).locator('.tc-in').fill('-0:45');
  await line(page, 2).locator('.tc-in').press('Tab');
  assert.equal(await line(page, 2).locator('.tc-op').inputValue(), '-');
  assert.equal(await line(page, 2).locator('.tc-in').inputValue(), '0:45');
  await line(page, 3).locator('.tc-op').selectOption('+');
  await line(page, 3).locator('.tc-in').fill('x2');
  await line(page, 3).locator('.tc-in').press('Tab');
  assert.equal(await line(page, 3).locator('.tc-op').inputValue(), '*');
  assert.deepEqual(await results(page), want('muldiv'));

  // ---------- Exact sums and rounding ----------
  await typeTape(page, [['+', '1:00 ÷ 7']]);
  assert.equal(await reading(page, 1), '1 h ÷ 7 ≈ 8 min 34.29 s');
  assert.equal(await running(page, 1), '≈ 0:08:34');
  assert.deepEqual(await results(page), want('seventh'));
  assert.equal(await text(page, '#tc-explain'), 'The total is 514.285714… seconds, not a whole number, so the times above are rounded to the nearest second, halves away from zero. In hours: 514.285714… ÷ 3,600 = 0.142857….');
  // Halves go away from zero: half a second shows as 1 second, minus half a second as minus 1 second.
  await typeTape(page, [['+', '1 s ÷ 2']]);
  assert.deepEqual(await results(page), want('half'));
  await line(page, 1).locator('.tc-op').selectOption('-');
  assert.deepEqual(await results(page), want('neghalf'));
  // 0.1 h + 0.2 h is exactly 18 minutes (in floating point 0.1 + 0.2 is 0.30000000000000004).
  await typeTape(page, [['+', '0.1 h'], ['+', '0.2 h']]);
  assert.deepEqual(await results(page), want('tenths'));
  // Exact fractions have a limit: a third division by a 12-digit number is refused, not rounded silently.
  await typeTape(page, [['+', '1 h'], ['/', '999999999999'], ['/', '999999999999'], ['/', '999999999999']]);
  await line(page, 4).locator('.tc-in').press('Tab');
  assert.equal(await line(page, 4).locator('.tc-err').textContent(), 'Too many divisions to keep the total exact. Round this line or remove a division.');
  assert.equal(await text(page, '#tc-left'), 'Line 4 is left out of the total: it cannot be read.');
  // A negative total is shown as such.
  await typeTape(page, [['+', '0:30'], ['-', '1:45']]);
  assert.deepEqual(await results(page), want('negative'));
  assert.equal(await text(page, '#tc-explain'), `${MINUS}1:15:00 = ${MINUS}(1 + 15 ÷ 60) = ${MINUS}1.25 hours.`);
  // Twelve-digit hours, written out in full; the total stops at 10^12 hours.
  await typeTape(page, [['+', '999999999999 h']]);
  assert.deepEqual(await results(page), want('big'));
  await line(page, 1).locator('.tc-in').press('Enter');
  await line(page, 2).locator('.tc-in').fill('1 h');
  await line(page, 2).locator('.tc-in').press('Enter');
  await line(page, 3).locator('.tc-in').fill('1 s');
  await line(page, 3).locator('.tc-in').press('Tab');
  assert.equal(await line(page, 3).locator('.tc-err').textContent(), 'This line would take the total over 1,000,000,000,000 hours.');
  assert.equal(await text(page, '#tc-total'), '1000000000000:00');
  assert.equal(await text(page, '#tc-left'), 'Line 3 is left out of the total: it cannot be read.');
  await line(page, 3).locator('.tc-in').fill('1234567890123 h');
  await line(page, 3).locator('.tc-in').press('Tab');
  assert.equal(await line(page, 3).locator('.tc-err').textContent(), 'That number is too long: use at most 12 digits before the decimal point and 9 after it.');
  assert.doesNotMatch(await visibleText(page), /NaN|Infinity|undefined|e\+\d|-0\b|−0:00\b/);

  // ---------- Messages for lines that cannot be read ----------
  const bad = [
    ['9:30 PM', '“9:30 PM” is a clock time. Put it in Start time, or type a length of time such as 9:30. For the time between two clock times, use the hours calculator.'],
    ['1:75', 'Minutes and seconds after a colon go up to 59: “1:75” would be 2:15.'],
    ['1:5', 'Write minutes and seconds with two digits after a colon, as in 1:05.'],
    ['5²', 'Raised or lowered digits, like ², are not part of a time.'],
    ['abc', '“abc” is not a unit. Use d, h, min or s, as in 1h 45m.'],
    ['constructor', '“constructor” is not a unit. Use d, h, min or s, as in 1h 45m.'],
    ['__proto__', '“_” is not part of a time. Try 1:45, 1h 45m or 1.75 h.'],
    ['8:15 × 1:00', 'A time can be multiplied only by a number, as in 7 × 8:15.'],
    ['1:00 ÷ 0', 'You cannot divide by zero.'],
    ['1s 30', 'Give the last number a unit, as in 1h 30m.'],
    ['1:00 2:00', 'Put + or − between two times, or press Enter to start a new line.'],
    ['1:00 +', 'Something is missing after “+”.'],
    ['1,5,5 h', '“1,5,5” is not a number. Write decimals as 1.5 or 1,5.'],
    ['1:00 ÷ 1:00', 'Divide a time by a number, as in 8:15 ÷ 2.'],
    ['1:30 s', 'Put h after hours and minutes (1:30 h), or min after minutes and seconds (2:30 min).'],
    ['1:02:03:04', 'Use at most hours:minutes:seconds, such as 26:03:04, or units, such as 1d 2h 3m.'],
    ['1 + + 2', 'Two signs in a row: remove one of them.'],
  ];
  await typeTape(page, [['+', '1:00'], ['+', '']]);
  const input2 = line(page, 2).locator('.tc-in'), err2 = line(page, 2).locator('.tc-err');
  const err2Id = await err2.getAttribute('id');
  for (const [typed, message] of bad) {
    await input2.fill(typed);
    await input2.press('Tab');
    assert.equal(await err2.textContent(), message, typed);
    assert.equal(await input2.getAttribute('aria-invalid'), 'true', typed);
    assert.ok((await input2.getAttribute('aria-describedby')).split(' ').includes(err2Id), typed);
    assert.equal(await text(page, '#tc-total'), '1:00', `${typed} is left out of the total`);
    assert.equal(await text(page, '#tc-left'), 'Line 2 is left out of the total: it cannot be read.');
    // A clock time typed into the tape points to the page that measures between two clock times.
    assert.equal(await err2.locator('a').count(), typed === '9:30 PM' ? 1 : 0, typed);
    if (typed === '9:30 PM') assert.equal(await err2.locator('a').getAttribute('href'), '/hours-calculator/');
  }
  // × or ÷ chosen for a line needs a number.
  await input2.fill('8:15');
  await line(page, 2).locator('.tc-op').selectOption('*');
  await input2.press('Tab');
  assert.equal(await err2.textContent(), 'After × or ÷ give one number, such as 7: it multiplies or divides the total so far.');
  // Fixing the line clears the message and the red edge at once.
  await input2.fill('3');
  assert.equal(await err2.textContent(), '');
  assert.equal(await input2.getAttribute('aria-invalid'), null);
  assert.equal(await text(page, '#tc-total'), '3:00');
  assert.equal(await text(page, '#tc-left'), '');
  // The start time: a message the field points at, and a red edge.
  await page.fill('#tc-start', '25:00');
  await page.press('#tc-start', 'Tab');
  assert.equal(await text(page, '#tc-start-msg'), 'The start time “25:00” is not a time of day. Try 9:30, 9:30 pm or 21:30.');
  assert.equal(await page.getAttribute('#tc-start', 'aria-invalid'), 'true');
  assert.ok((await page.getAttribute('#tc-start', 'aria-describedby')).split(' ').includes('tc-start-msg'));
  assert.ok(await page.locator('#tc-clock-box').isHidden());
  await page.fill('#tc-start', '');
  assert.equal(await text(page, '#tc-start-msg'), '');
  assert.equal(await page.getAttribute('#tc-start', 'aria-invalid'), null);
  // A half-typed date.
  await page.focus('#tc-date');
  await page.keyboard.type('11');
  await page.focus('#tc-start'); // Tab would only move to the next part of the date
  await page.waitForFunction(() => document.getElementById('tc-date-msg').textContent !== '');
  assert.equal(await text(page, '#tc-date-msg'), 'Enter a whole date between the years 1 and 9999, or clear the date.');
  assert.equal(await page.getAttribute('#tc-date', 'aria-invalid'), 'true');
  assert.ok((await page.getAttribute('#tc-date', 'aria-describedby')).split(' ').includes('tc-date-msg'));
  await page.fill('#tc-date', '2027-03-01');
  assert.equal(await text(page, '#tc-date-msg'), '');
  assert.equal(await page.getAttribute('#tc-date', 'aria-invalid'), null);
  await page.fill('#tc-date', '');

  // ---------- Minutes and seconds ----------
  await page.selectOption('#tc-read', 'ms');
  await typeTape(page, [['+', '3:45'], ['+', '4:10'], ['+', '2:58']]);
  assert.deepEqual(await Promise.all([1, 2, 3].map(n => reading(page, n))), ['3 min 45 s', '4 min 10 s', '2 min 58 s']);
  assert.deepEqual(await results(page), want('songs'));
  // Back to hours and minutes, the same lines read as 10 hours 53 minutes.
  await page.selectOption('#tc-read', 'hm');
  assert.equal(await reading(page, 1), '3 h 45 min');
  assert.equal(await text(page, '#tc-words'), '10 hours 53 minutes');

  // ---------- A clock time plus or minus the total ----------
  const clockCase = async (start, items, key, fmt = '12') => {
    await typeTape(page, items);
    await page.selectOption('#tc-format', fmt);
    await page.fill('#tc-start', start);
    await page.press('#tc-start', 'Tab');
    assert.equal(await text(page, '#tc-clock'), X.plain[key].time, key);
    assert.equal(await text(page, '#tc-clock-day'), X.plain[key].day, key);
  };
  await clockCase('11:30 pm', [['+', '2:45']], 'late');
  assert.equal(await page.inputValue('#tc-start'), '11:30 PM', 'the start time is tidied');
  assert.equal(await text(page, '#tc-clock-work'), `11:30 PM + 2:45 = ${X.plain.late.time}, ${X.plain.late.day}`);
  await clockCase('1am', [['-', '3 h']], 'early');
  assert.equal(await text(page, '#tc-clock-work'), `1:00 AM ${MINUS} 3:00 = ${X.plain.early.time}, ${X.plain.early.day}`);
  await clockCase('9:00 AM', [['+', '8:15'], ['*', '5']], 'shifts');
  await clockCase('23:30', [['+', '2:45']], 'h24', '24');
  assert.equal(await page.inputValue('#tc-start'), '23:30');
  await clockCase('noon', [['-', '12:00:01']], 'noon');
  await page.selectOption('#tc-format', '12');

  // ---------- Copying ----------
  await typeTape(page, [['+', '1:45'], ['+', '2h 30m'], ['+', '1.5 h'], ['-', '15 min']]);
  await page.fill('#tc-start', '9:00 AM');
  const copies = { main: '5:30', words: '5 hours 30 minutes', hms: '5:30:00', dec: '5.5', min: '330', sec: '19800', clock: '9:00 AM + 5:30 = 2:30 PM, the same day' };
  for (const [kind, expected] of Object.entries(copies)) {
    await page.click(`[data-tc-copy="${kind}"]`);
    assert.equal(await clip(page), expected, kind);
  }
  await page.click('#tc-copy-tape');
  assert.equal(await clip(page), [
    'Start: 9:00 AM',
    '+ 1:45  (1 h 45 min)  = 1:45',
    '+ 2h 30m  (2 h 30 min)  = 4:15',
    '+ 1.5 h  (1.5 h = 1 h 30 min)  = 5:45',
    '- 15 min  (-15 min)  = 5:30',
    'Total: 5:30 = 5 hours 30 minutes = 5.5 hours = 330 minutes = 19,800 seconds',
    'Clock time: 9:00 AM + 5:30 = 2:30 PM, the same day',
  ].join('\n'));
  // Copy acts on what is on screen now, without waiting for a pause in typing.
  await line(page, 1).locator('.tc-in').fill('1:46');
  await page.click('[data-tc-copy="main"]');
  assert.equal(await clip(page), '5:31');
  // Negative and rounded values are copied with a plain minus sign, without ≈ or grouping commas.
  await typeTape(page, [['+', '0:30'], ['-', '1:45'], ['-', '1 s ÷ 3'], ['+', '1000 h']]);
  assert.deepEqual(await results(page), want('copyround'));
  for (const kind of ['main', 'words', 'hms', 'dec', 'min', 'sec']) {
    await page.click(`[data-tc-copy="${kind}"]`);
    assert.equal(await clip(page), ascii(X.sums.copyround[kind].replace('≈ ', '')).replace(/(\d),(?=\d{3})/g, kind === 'words' ? '$1,' : '$1'), kind);
  }
  await typeTape(page, [['+', '0:30'], ['-', '1:45']]);
  for (const [kind, expected] of Object.entries({ main: '-1:15', words: '-1 hour 15 minutes', hms: '-1:15:00', dec: '-1.25', min: '-75', sec: '-4500' })) {
    await page.click(`[data-tc-copy="${kind}"]`);
    assert.equal(await clip(page), expected, kind);
  }

  // ---------- A link that brings the tape back ----------
  await typeTape(page, [['+', '7 × 8:15'], ['-', '0:45'], ['*', '2'], ['/', '4']]);
  await page.selectOption('#tc-read', 'ms');
  await page.selectOption('#tc-read', 'hm');
  await page.fill('#tc-start', '10:15 PM');
  await page.fill('#tc-date', '2027-11-06');
  await page.click('#tc-copy-link');
  const link = await clip(page);
  assert.ok(link.startsWith(url + '#'), link);
  assert.equal(link, await page.evaluate(() => location.href));
  const shared = await newPage({ timezoneId: 'America/New_York' });
  await shared.goto(link);
  assert.deepEqual(await shared.evaluate(() => [...document.querySelectorAll('.tc-line')].map(r => r.querySelector('.tc-op').value + r.querySelector('.tc-in').value)),
    ['+7 × 8:15', '-0:45', '*2', '/4']);
  assert.equal(await shared.inputValue('#tc-start'), '10:15 PM');
  assert.equal(await shared.inputValue('#tc-date'), '2027-11-06');
  assert.deepEqual(await results(shared), want('muldiv'));
  // 10:15 PM on 6 November 2027 + 28:30 crosses the night the clocks go back in New York.
  assert.equal(await text(shared, '#tc-clock'), X.dated.link.time);
  assert.equal(await text(shared, '#tc-clock-day'), `${X.dated.link.day}, ${X.dated.link.off1}`);
  await shared.context().close();

  // A hand-edited or hostile address: markup stays text, broken parts and extra lines are dropped.
  const hostile = await newPage();
  const many = Array.from({ length: 1500 }, () => 'l=+1').join('&');
  await hostile.goto(url + '#l=+%22%3E%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&l=%E0%A4%A&l=+2:00&s=%3Cb%3Ex%3C%2Fb%3E&d=2026-02-30&f=13&r=zz&' + many);
  assert.equal(await hostile.locator('#tc-lines .tc-line').count(), 1000);
  assert.equal(await hostile.locator('.tool-card img').count(), 0);
  assert.equal(await line(hostile, 1).locator('.tc-in').inputValue(), '"><img src=x onerror=alert(1)>');
  assert.equal(await line(hostile, 2).locator('.tc-in').inputValue(), '2:00');
  assert.equal(await hostile.inputValue('#tc-date'), '', 'an impossible date is dropped');
  assert.match(await text(hostile, '#tc-notice'), /The link holds more lines than the tape takes \(1,000\), so the last 502 were left out\. 1 part of the link could not be read and was left out\./);
  assert.equal(await text(hostile, '#tc-total'), '1000:00'); // 2:00 + 998 × 1 h; the markup line cannot be read
  // The link's messages show at once, as text.
  assert.equal(await text(hostile, '#tc-start-msg'), 'The start time “<b>x</b>” is not a time of day. Try 9:30, 9:30 pm or 21:30.');
  assert.equal(await hostile.locator('#tc-start-msg *').count(), 0);
  assert.equal(await line(hostile, 1).locator('.tc-err').textContent(), '“"” is not part of a time. Try 1:45, 1h 45m or 1.75 h.');
  const huge = 'l=+' + '9'.repeat(250000);
  await hostile.goto(url + '#' + huge + '&l=+1:00');
  await hostile.reload();
  assert.equal(await hostile.locator('#tc-lines .tc-line').count(), 1);
  assert.match(await text(hostile, '#tc-notice'), /cut short at 200,000 characters/);
  await hostile.context().close();

  // A tape too long for a link: the link holds the first lines, in order, and the page says so.
  const wide = '１２３４５６７８９０１２．１２３４５６７８９ ｈｏｕｒｓ'; // full-width characters take 9 characters each in a link
  await page.click('#tc-clear');
  await page.evaluate(t => navigator.clipboard.writeText(t), Array.from({ length: 1000 }, () => wide).join('\n'));
  await line(page, 1).locator('.tc-in').focus();
  await page.keyboard.press('Control+V');
  await page.waitForFunction(() => document.querySelectorAll('.tc-line').length === 1000);
  await page.click('#tc-copy-link');
  const m = /^The link holds the first ([\d,]+) lines of the tape: the last ([\d,]+) do not fit in a link\.$/.exec(await text(page, '#tc-notice'));
  assert.ok(m, await text(page, '#tc-notice'));
  const kept = Number(m[1].replace(/,/g, '')), dropped = Number(m[2].replace(/,/g, ''));
  assert.equal(kept + dropped, 1000);
  assert.ok(kept > 100 && dropped > 0, `${kept} kept, ${dropped} dropped`);
  const longLink = await clip(page);
  const reopened = await newPage();
  await reopened.goto(longLink);
  assert.equal(await reopened.locator('#tc-lines .tc-line').count(), kept);
  assert.ok(await reopened.evaluate(w => [...document.querySelectorAll('.tc-in')].every(i => i.value === w), wide), 'the lines in the link are the tape\'s lines');
  assert.doesNotMatch(await text(reopened, '#tc-notice'), /cut short/);
  await reopened.context().close();
  await page.click('#tc-clear');

  // ---------- Clock changes in the visitor's own time zone ----------
  const amount = s => { const a = Math.abs(s), h = Math.floor(a / 3600), m = Math.floor(a % 3600 / 60); return [h && `${h} hour${h === 1 ? '' : 's'}`, m && `${m} minute${m === 1 ? '' : 's'}`].filter(Boolean).join(' '); };
  const totals = { ny_back: '1 h', ny_back_second: '1 h', ny_forward: '2 h', ny_skipped: '', berlin_back: '2 h', sydney_forward: '1 h', lord_howe: '1 h', santiago: '1 h', havana: '2 h', kolkata: '2 h', ny_year: '8760 h' };
  const zonePages = new Map();
  for (const [key, total] of Object.entries(totals)) {
    const c = X.dated[key];
    if (!zonePages.has(c.zone)) zonePages.set(c.zone, await newPage({ timezoneId: c.zone }));
    const p = zonePages.get(c.zone);
    await p.goto(`${url}#f=12&r=hm&s=${encodeURIComponent(c.start)}&d=${c.date}${key.endsWith('second') ? '&2=1' : ''}&l=+${encodeURIComponent(total)}`);
    await p.reload();
    const note = await text(p, '#tc-clock-note');
    assert.equal(await text(p, '#tc-clock'), c.time, key);
    const offset = c.off0 !== c.off1 || c.repeated || c.skipped;
    assert.equal(await text(p, '#tc-clock-day'), c.day + (offset ? ', ' + c.off1 : ''), key);
    for (const ch of c.changes.slice(0, 3)) assert.ok(note.includes(`the clocks go ${ch.dir} ${ch.amount} at ${ch.at} on ${ch.date}`), `${key}: ${note}`);
    if (!c.changes.length) assert.doesNotMatch(note, /clocks go (forward|back) [^.]* at /, key);
    if (c.shift && c.changes.length) {
      assert.ok(note.includes(`would be ${c.naive}${c.naive_day !== c.day ? ' on ' + c.naive_day : ''}, ${amount(c.shift)} ${c.shift > 0 ? 'earlier' : 'later'}.`), `${key}: ${note}`);
    } else assert.doesNotMatch(note, /clock face/, key);
    if (c.skipped) assert.ok(note.includes(`${c.start} does not exist on ${c.day}`) && note.includes(`It is read as ${c.start_read} ${c.off0}`), `${key}: ${note}`);
    if (c.repeated) {
      assert.ok(await p.locator('#tc-second-wrap').isVisible(), key);
      assert.ok(note.includes(`${c.start} happens twice on ${c.day}`), `${key}: ${note}`);
    } else assert.ok(await p.locator('#tc-second-wrap').isHidden(), key);
  }
  // Ticking "the second 1:30 AM" moves the start an hour on.
  const ny = zonePages.get('America/New_York');
  await ny.goto(`${url}#f=12&r=hm&s=1:30%20AM&d=2027-11-07&l=+1%20h`);
  await ny.reload();
  assert.equal(await text(ny, '#tc-clock'), X.dated.ny_back.time);
  assert.equal(await text(ny, '#tc-second-text'), 'Use the second 1:30 AM (UTC−5), after the clocks go back');
  await ny.check('#tc-second');
  assert.equal(await text(ny, '#tc-clock'), X.dated.ny_back_second.time);
  // Now fills in the current time and date: at 5:30 UTC on 7 November 2027 it is 1:30 AM in New York.
  await ny.clock.setFixedTime(new Date('2027-11-07T05:30:20Z'));
  await ny.click('#tc-now');
  assert.equal(await ny.inputValue('#tc-start'), '1:30 AM');
  assert.equal(await ny.inputValue('#tc-date'), '2027-11-07');
  assert.equal(await text(ny, '#tc-clock'), X.dated.ny_back.time);
  assert.equal(await ny.isChecked('#tc-second'), false);
  // An hour later it is 1:30 AM again, after the clocks went back: Now picks the second 1:30 AM.
  await ny.clock.setFixedTime(new Date('2027-11-07T06:30:20Z'));
  await ny.click('#tc-now');
  assert.equal(await ny.inputValue('#tc-start'), '1:30 AM');
  assert.equal(await ny.isChecked('#tc-second'), true);
  assert.equal(await text(ny, '#tc-clock'), X.dated.ny_back_second.time);
  await ny.waitForFunction(() => /&2=1/.test(location.hash));
  // The date is shown in the order of the visitor's region.
  const uk = await newPage({ timezoneId: 'Europe/London', locale: 'en-GB' }), L = X.dated.london;
  await uk.goto(`${url}#f=24&r=hm&s=23:30&d=${L.date}&l=+2%20h`);
  assert.equal(await text(uk, '#tc-clock'), L.time24);
  assert.equal(await text(uk, '#tc-clock-day'), `${L.day_gb}, ${L.off1}`);
  assert.ok((await text(uk, '#tc-clock-note')).includes(`the clocks go forward 1 hour at 01:00 on ${L.day_gb}`));
  await uk.context().close();
  // A date that takes the end past the year 9999.
  await ny.goto(`${url}#f=12&r=hm&s=1:00%20AM&d=9999-12-31&l=+48%20h`);
  await ny.reload();
  assert.equal(await text(ny, '#tc-clock-work'), 'The end falls outside the years 1 to 9999, which is as far as the dates go.');
  for (const p of zonePages.values()) await p.context().close();

  // ---------- Decimal commas and other digits ----------
  const en = await newPage({ locale: 'en-US' });
  await en.goto(url);
  await typeTape(en, [['+', '1,234 h'], ['+', '0,500 h'], ['+', '22,50']]);
  assert.deepEqual(await Promise.all([1, 2, 3].map(n => reading(en, n))), ['1234 h = 51 d 10 h', '0.5 h = 30 min', '22.5 h = 22 h 30 min']);
  assert.deepEqual(await results(en), want('en_commas'));
  await typeTape(en, [['+', '١:٤٥'], ['+', '１：４５'], ['+', '١٫٥ h'], ['+', '١٬٢٣٤ min']]);
  assert.deepEqual(await results(en), want('digits'));
  await en.context().close();
  const de = await newPage({ locale: 'de-DE' });
  await de.goto(url);
  await typeTape(de, [['+', '1,234 h'], ['+', '0,500 h'], ['+', '22,50'], ['+', '1.000,5 min']]);
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(n => reading(de, n))),
    ['1.234 h = 1 h 14 min 2.4 s', '0.5 h = 30 min', '22.5 h = 22 h 30 min', '1000.5 min = 16 h 40 min 30 s']);
  assert.deepEqual(await results(de), want('de_commas'));
  // A German column pasted from a spreadsheet.
  await de.click('#tc-clear');
  await de.evaluate(() => navigator.clipboard.writeText('7,5\n8,25\n0,75\n'));
  await line(de, 1).locator('.tc-in').focus();
  await de.keyboard.press('Control+V');
  assert.deepEqual(await results(de), want('paste_de'));
  await de.context().close();

  // ---------- Pasting a column ----------
  const sheet = 'Day\tHours\r\nMon\t8:15\r\nTue\t7:45:30\r\nWed\t7.5\r\nThu\tn/a\r\nFri\t\r\nSat\t9:30 AM\r\nSun\t-0:30\r\nTotal\t31:00:30\r\n';
  await page.click('#tc-clear');
  await page.evaluate(t => navigator.clipboard.writeText(t), sheet);
  await line(page, 1).locator('.tc-in').focus();
  await page.keyboard.press('Control+V');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tc-line')].map(r => r.querySelector('.tc-op').value + r.querySelector('.tc-in').value)),
    ['+8:15', '+7:45:30', '+7.5', '-0:30']);
  assert.deepEqual(await results(page), want('paste'));
  assert.equal(await page.locator('#tc-notice').innerText(), [
    'Added 4 lines from the paste, from column 2 of 2. Skipped 4 lines:',
    'Line 1, “Hours”: a heading, not a time',
    'Line 5, “n/a”: not a time',
    'Line 7, “9:30 AM”: a clock time, not a length of time',
    'Line 9, “31:00:30”: a total row, left out so that it is not counted twice',
  ].join('\n'));
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelectorAll('.tc-in')[3]), true, 'focus ends on the last pasted line');
  await page.waitForFunction(() => /^Added 4 lines, 4 skipped\. Total 23 hours 30 seconds\.$/.test(document.getElementById('tc-status').textContent));
  // Pasted into a line that has a time, the column goes after it.
  await page.evaluate(() => navigator.clipboard.writeText('1:00\n2:00'));
  await line(page, 2).locator('.tc-in').focus();
  await page.keyboard.press('Control+V');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tc-line')].map(r => r.querySelector('.tc-in').value)),
    ['8:15', '7:45:30', '1:00', '2:00', '7.5', '0:30']);
  // A paste longer than the tape: the first lines fill it, and the page says how many were left out.
  await page.click('#tc-clear');
  const column = Array.from({ length: 1500 }, () => '0:01').join('\n');
  await page.evaluate(t => navigator.clipboard.writeText(t), column);
  await line(page, 1).locator('.tc-in').focus();
  const time = await cpu(page);
  const pasteMs = await time(async () => {
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => document.querySelectorAll('.tc-line').length === 1000);
  });
  assert.ok(pasteMs < 4000, `pasting 1,500 lines took ${Math.round(pasteMs)} ms of CPU`);
  assert.equal(await text(page, '#tc-total'), '16:40');
  assert.match(await text(page, '#tc-notice'), /^Added 1,000 lines from the paste\. The tape holds 1,000 lines, so the last 500 lines of the paste were left out\.$/);
  assert.equal(await page.isDisabled('#tc-add'), true);
  // Typing in a full tape stays quick.
  await line(page, 500).locator('.tc-in').press('End');
  const typeMs = await time(() => line(page, 500).locator('.tc-in').pressSequentially('0'));
  assert.ok(typeMs < 600, `a keystroke on a 1,000-line tape took ${Math.round(typeMs)} ms of CPU`);
  assert.equal(await text(page, '#tc-total'), '16:39'); // line 500 now reads 0:010, which is not a time
  await page.click('#tc-clear');

  // ---------- The whole flow from the keyboard ----------
  await page.focus('#tc-clear');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Time, line 1');
  await page.keyboard.type('1:45');
  await page.keyboard.press('Enter');
  await page.keyboard.type('-');
  assert.equal(await line(page, 2).locator('.tc-op').inputValue(), '-', 'a typed minus sets the sign');
  assert.equal(await line(page, 2).locator('.tc-in').inputValue(), '');
  await page.keyboard.type('0:20');
  await page.keyboard.press('Enter');
  await page.keyboard.type('x3');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2h 5m');
  assert.deepEqual(await results(page), want('keys'));
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(n => line(page, n).locator('.tc-op').inputValue())), ['+', '-', '*', '+']);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Time, line 3');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 5);
  // Enter on an empty line adds nothing; Backspace in it removes it.
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 5);
  await page.keyboard.press('Backspace');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 4);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Time, line 4');
  // Tab reaches Copy tape, and Enter copies.
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement.id === 'tc-copy-tape');
  }
  assert.ok(reached, 'Copy tape is reached with Tab');
  assert.ok(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'focus ring');
  await page.keyboard.press('Enter');
  assert.equal(await clip(page), [
    '+ 1:45  (1 h 45 min)  = 1:45',
    '- 0:20  (-20 min)  = 1:25',
    '× 3  (× 3)  = 4:15',
    '+ 2h 5m  (2 h 5 min)  = 6:20',
    `Total: 6:20 = 6 hours 20 minutes = ${X.sums.keys.dec.replace('≈ ', '')} hours = 380 minutes = 22,800 seconds (decimals rounded)`,
  ].join('\n'));

  // ---------- One announcement per pause, written only when it changes ----------
  await page.waitForFunction(() => document.getElementById('tc-status').textContent === 'Total 6 hours 20 minutes.');
  await page.evaluate(() => {
    window.__said = [];
    new MutationObserver(() => window.__said.push(document.getElementById('tc-status').textContent))
      .observe(document.getElementById('tc-status'), { childList: true, characterData: true, subtree: true });
  });
  await line(page, 4).locator('.tc-in').press('End');
  await line(page, 4).locator('.tc-in').pressSequentially(' 10s', { delay: 60 });
  await page.waitForFunction(() => window.__said.length > 0);
  await page.waitForTimeout(1500);
  assert.deepEqual(await page.evaluate(() => window.__said), ['Total 6 hours 20 minutes 10 seconds.']);

  // ---------- Double clicks ----------
  await page.dblclick('#tc-add');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 5, 'a double click adds one line');
  // Pressed again while the last line is empty, the button goes to that line instead of adding another.
  await page.click('#tc-add');
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 5, 'Add line does not stack up empty lines');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Time, line 5');
  await line(page, 2).locator('.tc-del').dblclick();
  assert.equal(await page.locator('#tc-lines .tc-line').count(), 4, 'a double click removes one line');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tc-line')].map(r => r.querySelector('.tc-in').value)), ['1:45', '3', '2h 5m 10s', '']);

  // ---------- Back and Forward ----------
  await typeTape(page, [['+', '1:45'], ['+', '2h 30m'], ['+', '1.5 h'], ['-', '15 min']]);
  await page.fill('#tc-start', '9:00 AM');
  await page.waitForFunction(() => /s=9:00/.test(location.hash));
  await page.goto(base + '/about/');
  await page.goBack();
  await page.waitForFunction(() => document.getElementById('tc-clock').textContent === '2:30 PM');
  assert.equal(await page.inputValue('#tc-start'), '9:00 AM');
  assert.deepEqual(await results(page), want('default'));

  // ---------- A phone, with touch ----------
  const phone = await newPage({ ...devices['Pixel 7'], locale: 'en-US' });
  await phone.goto(url);
  await phone.tap('#tc-clear');
  await line(phone, 1).locator('.tc-in').tap();
  await phone.keyboard.type('1:45');
  await phone.tap('#tc-add');
  await phone.keyboard.type('2h 30m');
  await line(phone, 2).locator('.tc-op').selectOption('-');
  assert.equal(await text(phone, '#tc-total'), `${MINUS}0:45`);
  await line(phone, 2).locator('.tc-del').tap();
  assert.equal(await text(phone, '#tc-total'), '1:45');
  const small = await phone.evaluate(() => [...document.querySelectorAll('.tool-card button, .tool-card select, .tool-card input')]
    .filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).map(e => e.id || e.className));
  assert.deepEqual(small, [], 'controls at least 44 px tall on a touch screen');
  assert.equal(await phone.evaluate(() => getComputedStyle(document.querySelector('.tc-in')).fontSize), '16px');
  // No text is cut off inside a list box or a button at any phone or tablet width.
  for (const width of [320, 340, 360, 375, 390, 414, 480, 540, 640, 768]) {
    await phone.setViewportSize({ width, height: 800 });
    const cut = await phone.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d'), out = [];
      for (const el of document.querySelectorAll('.tool-card select, .tool-card button')) {
        if (!el.getClientRects().length) continue;
        const cs = getComputedStyle(el);
        if (el.tagName === 'SELECT') {
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
          for (const o of el.options) if (ctx.measureText(o.text).width > room) out.push(`${el.id || el.className}: ${o.text}`);
        } else if (el.scrollWidth > el.clientWidth + 1) out.push(el.id || el.textContent);
      }
      return out;
    });
    assert.deepEqual(cut, [], `text cut off at ${width} px`);
    assert.ok(await phone.evaluate(w => document.documentElement.scrollWidth <= w, width), `sideways scroll at ${width} px`);
  }
  await phone.context().close();

  assert.deepEqual(problems, []);
};
