const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');

// Known answers (conversions, spoken forms, Zulu times, the charts, decimal hours and clock
// readings in many time zones) come from tests/fixtures/military-time-converter/expected.py,
// which works them out with Python's datetime, zoneinfo, fractions and decimal. The page runs on
// Playwright's test clock, in New York time, at 14:35:07 on Wednesday 2 December 2026.
module.exports = async ({ page, open, assert, fixtures, url }) => {
  const X = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  const NOW = Date.parse(X.now);
  const browser = page.context().browser();

  // Stand-ins for what headless Chromium lacks or what would open a dialog: the wake lock, and
  // window.print, which is counted.
  const INIT = () => {
    window.__wake = { requests: 0, held: 0 };
    const lock = { request(type) {
      window.__wake.requests++;
      const s = new EventTarget();
      s.type = type;
      s.released = false;
      s.release = () => { if (!s.released) { s.released = true; window.__wake.held--; s.dispatchEvent(new Event('release')); } return Promise.resolve(); };
      window.__wake.held++;
      return Promise.resolve(s);
    } };
    Object.defineProperty(Navigator.prototype, 'wakeLock', { get: () => lock, configurable: true });
    window.__printed = 0;
    window.print = () => { window.__printed++; };
  };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await cdp.send('Performance.enable');
  // Speed budgets are main-thread CPU time (Chrome's ThreadTime), not wall time, which a busy machine stretches.
  const threadMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
  const cpuMs = async action => { const t0 = await threadMs(); await action(); return (await threadMs()) - t0; };
  await page.addInitScript(INIT);
  await page.clock.install({ time: NOW - 2000 });
  await open();
  await page.clock.pauseAt(NOW);

  const text = s => page.locator(s).textContent();
  const shown = s => page.isVisible(s);
  const attr = (s, a) => page.getAttribute(s, a);
  const hash = () => page.evaluate(() => location.hash);
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  const setClip = v => page.evaluate(v => navigator.clipboard.writeText(v), v);
  const type = async (sel, v) => { await page.fill(sel, v); };
  const settle = () => page.clock.runFor(1500);
  const reopen = async h => { await page.goto('about:blank'); await page.goto(url + h); await page.clock.runFor(50); };
  const describedBy = async (sel, id) => ((await attr(sel, 'aria-describedby')) || '').split(/\s+/).includes(id);
  const NAME = Object.fromEntries(X.letters.map(l => [l.l, l.name]));

  // ---- Fresh page: the worked example 1530, the payroll example and the clock. ----
  assert.equal(await page.inputValue('#mt-in'), '1530');
  assert.equal((await text('#mt-eq')).replace(/\s+/g, ' ').trim(), '1530 is 3:30 PM');
  const c0 = X.conversions[0];
  assert.equal(await text('#mt-mil'), c0.mil);
  assert.equal(await text('#mt-std'), c0.std);
  assert.equal(await text('#mt-h24'), c0.h24);
  assert.equal(await text('#mt-say'), c0.say);
  assert.equal(await text('#mt-say-alt'), 'also “fifteen thirty”');
  assert.equal(await text('#mt-other-label'), 'Zulu (UTC)');
  assert.equal(await text('#mt-other'), c0.zulu);
  assert.match(await text('#mt-other-note'), /if 1530 is your local time, at your offset now, UTC−5$/);
  assert.equal(await text('#mt-work'), 'Hours 13 to 23 are PM: 15 − 12 = 3, so 1530 is 3:30 PM.');
  assert.equal(await text('#mt-in-err'), '');
  assert.equal(await attr('#mt-in', 'aria-invalid'), null);
  assert.equal(await describedBy('#mt-in', 'mt-in-err'), true);
  assert.equal(await page.inputValue('#mt-pin'), '0715');
  assert.equal(await page.inputValue('#mt-pout'), '1545');
  assert.equal(await text('#mt-pay-dec'), '8.50');
  assert.equal(await text('#mt-pay-hm'), '8:30');
  assert.equal(await text('#mt-pay-min'), '510');
  assert.equal(await text('#mt-pay-work'), '1545 − 0715 = 8 h 30 min. 30 ÷ 60 = 0.5, so that is exactly 8.50 hours.');
  assert.equal(await hash(), '', 'the example writes nothing into the address');
  const k0 = X.clocks[0];
  assert.equal(await text('#mt-l-hm'), k0.local);
  assert.equal(await text('#mt-l-s'), k0.sec);
  assert.equal(await text('#mt-z-hm'), k0.zulu);
  assert.equal(await text('#mt-z-s'), k0.sec);
  assert.equal(await text('#mt-l-sub'), `${k0.local24} · 2:35:07 PM · ${k0.localDate}`);
  assert.equal(await text('#mt-z-sub'), `${k0.zulu24} · 7:35:07 PM · ${k0.zuluDate}`);
  assert.equal(await text('#mt-local-label'), 'Your local time (R, Romeo)');
  assert.equal(await text('#mt-zone-line'), 'Your time zone is UTC−5 now, the letter R (Romeo), so local 1435 is written 1435R and is 1935Z.');
  assert.equal(await text('#mt-zone-now'), 'Your time zone now: R (Romeo), UTC−5.');
  // The clock is not a live region: it would be read out every second.
  assert.deepEqual(await page.$$eval('.mt-clock-time', els => els.map(e => [e.getAttribute('role'), e.getAttribute('aria-live')])), [['timer', null], ['timer', null]]);

  // ---- The charts, against the fixture, and the rows marked for now. ----
  const hours = await page.$$eval('#mt-hours tbody tr', rows => rows.map(r => ({ id: r.id, cells: [...r.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()), b: r.cells[1].querySelector('b').textContent })));
  assert.equal(hours.length, 24);
  hours.forEach((r, i) => {
    const e = X.hours[i];
    assert.equal(r.id, e.id);
    assert.ok(r.cells[0].startsWith(e.std), `${r.cells[0]} / ${e.std}`);
    assert.equal(r.b, e.mil);
    assert.equal(r.cells[2], e.say);
  });
  assert.equal(hours[0].cells[0], '12:00 AM midnight');
  assert.equal(hours[0].cells[1], '0000 or 2400 at the end of the day');
  assert.equal(hours[12].cells[0], '12:00 PM noon');
  assert.equal(hours[14].cells[0], '2:00 PM now', 'the current hour carries a "now" label, not colour alone');
  assert.deepEqual(await page.$$eval('#mt-hours tr.is-now', rs => rs.map(r => r.id)), ['1400']);
  const quarters = await page.$$eval('#mt-quarters tbody tr', rows => rows.map(r => [r.cells[0].textContent.trim(), ...[...r.cells].slice(1).map(c => c.textContent.trim())]));
  assert.deepEqual(quarters, X.quarters.map(q => [q.hour, ...q.cells]));
  assert.deepEqual(await page.$$eval('#mt-quarters td.is-now', cs => cs.map(c => c.textContent)), ['1430']);
  const zones = await page.$$eval('#mt-zones tbody tr', rows => rows.map(r => [r.dataset.l, r.cells[0].textContent.replace(/\s+/g, ' ').trim(), r.cells[1].textContent.trim()]));
  assert.deepEqual(zones.map(z => [z[0], z[1].replace(/ now$/, ''), z[2]]), X.letters.map(l => [l.l, `${l.l} ${l.name}`, l.offset]));
  assert.deepEqual(await page.$$eval('#mt-zones tr.is-now', rs => rs.map(r => r.dataset.l + ':' + r.cells[0].textContent.replace(/\s+/g, ' ').trim())), ['R:R Romeo now']);
  const mins = await page.$$eval('.mt-mins li', lis => lis.map(li => [li.querySelector('span').textContent, li.querySelector('b').textContent]));
  assert.deepEqual(mins, X.minutes.map(m => [`${m.m} min`, m.dec]));

  // ---- Every spelling of the task, both ways, with how it is said and Zulu. ----
  for (const c of X.conversions) {
    await type('#mt-in', c.typed);
    const L = c.mil.replace(/^\d{4}/, '');
    const eq = (await text('#mt-eq')).replace(/\s+/g, ' ').trim();
    const twelve = /\d\s*[ap](\.|\s*m|$)|noon|midnight/i.test(c.typed);
    if (twelve) assert.ok(eq.endsWith(` is ${c.mil}`), `${c.typed}: ${eq}`);
    else assert.ok(eq.startsWith(`${c.mil} is ${c.std}`), `${c.typed}: ${eq}`);
    assert.equal(await text('#mt-mil'), c.mil, c.typed);
    assert.ok((await text('#mt-std')).startsWith(c.std), `${c.typed}: ${await text('#mt-std')}`);
    assert.equal(await text('#mt-h24'), c.h24, c.typed);
    assert.equal(await text('#mt-say'), c.say, c.typed);
    if (c.oh) assert.ok((await text('#mt-say-alt')).includes(`“${c.oh}${L && L !== 'J' ? ' ' + NAME[L] : L === 'J' ? ' Juliett' : ' hours'}”`), `${c.typed}: ${await text('#mt-say-alt')}`);
    if (L === 'Z') {
      assert.equal(await text('#mt-other-label'), 'Your time');
      assert.equal(await text('#mt-other'), c.yours);
      assert.ok((await text('#mt-other-note')).startsWith(c.yoursStd), await text('#mt-other-note'));
    } else {
      assert.equal(await text('#mt-other-label'), 'Zulu (UTC)');
      assert.equal(await text('#mt-other'), c.zulu, c.typed);
      assert.equal((await text('#mt-other-note')).includes('the next day'), c.zuluNextDay, `${c.typed}: ${await text('#mt-other-note')}`);
    }
    if (L && L !== 'Z' && L !== 'J' && c.yours !== c.mil.slice(0, 4)) assert.ok((await text('#mt-local')).startsWith(c.yours), `${c.typed}: ${await text('#mt-local')}`);
    else assert.equal(await shown('#mt-local-item'), false, c.typed);
    assert.equal(await text('#mt-in-err'), '', c.typed);
  }
  // How an ambiguous time was read is said.
  await type('#mt-in', '9:30');
  assert.equal(await text('#mt-notes'), 'Read on the 24-hour clock as 0930, 9:30 AM. For the evening, type 9:30 pm or 2130.');
  await type('#mt-in', '0930');
  assert.equal(await text('#mt-notes'), '');
  await type('#mt-in', '15:30:45');
  assert.equal(await text('#mt-mil'), '1530');
  assert.equal(await text('#mt-notes'), 'The 45 seconds are left out: military time counts whole minutes.');
  await type('#mt-in', '00:30 am');
  assert.equal(await text('#mt-mil'), '0030');
  assert.match(await text('#mt-notes'), /^Read as 12:30 AM/);
  await type('#mt-in', 'midnight');
  assert.equal(await text('#mt-work'), 'Midnight is 0000 at the start of a day and 2400 at its end: the same moment.');
  await type('#mt-in', '2400');
  assert.equal(await text('#mt-std'), '12:00 AM (midnight, at the end of the day)');
  // A lone capital A, P or H after four digits, as in a date-time group, is read as AM, PM or
  // hours, and the result says how to type the zone Alfa, Papa or Hotel instead.
  await type('#mt-in', '0900A');
  assert.equal(await text('#mt-mil'), '0900');
  assert.equal(await text('#mt-notes'), 'The A is read as AM. For the Alfa time zone, UTC+1, type 0900 Alfa.');
  await type('#mt-in', '0900 P');
  assert.equal(await text('#mt-mil'), '2100');
  assert.equal(await text('#mt-notes'), 'The P is read as PM. For the Papa time zone, UTC−3, type 0900 Papa.');
  await type('#mt-in', '1530H');
  assert.equal(await text('#mt-mil'), '1530');
  assert.equal(await text('#mt-notes'), 'The H is read as hours. For the Hotel time zone, UTC+8, type 1530 Hotel.');
  for (const v of ['1530 hours', '1530h', '1030a']) {
    await type('#mt-in', v);
    assert.equal(await text('#mt-notes'), '', v);
  }
  // Zone words that are also places: India is zone I (UTC+9) here, not India Standard Time.
  await type('#mt-in', '1530 India');
  assert.equal(await text('#mt-mil'), '1530I');
  assert.equal(await text('#mt-other'), '0630Z');
  assert.equal(await text('#mt-notes'), 'India here is the military zone I, UTC+9, not India Standard Time, which is UTC+5:30.');
  await type('#mt-in', '1530 Lima');
  assert.equal(await text('#mt-notes'), 'Lima here is the military zone L, UTC+11, not the time in Lima, Peru, which is UTC−5 (R).');

  // ---- Errors: shown after a pause or when the box is left, with aria-invalid and describedby. ----
  const ERRORS = [
    ['2460', /^“2460” isn’t a time: the minutes go from 00 to 59, so they cannot be 60\. In military time the last two digits are the minutes\.$/],
    ['25:00', /^There is no hour 25: military time runs from 0000 to 2359, and 2400 is midnight at the end of the day\.$/],
    ['13:00 pm', /^“13:00 pm” mixes the two clocks: 13:00 is already 24-hour time, for 1:00 PM \(1300\)\. Leave out the PM, or type 1:00 pm\.$/],
    ['2401', /^2400 is the last time of a day, so “2401” does not exist\. 1 minute after midnight is 0001\.$/],
    ['24:00:01', /^2400 is the last time of a day, so “24:00:01” does not exist\.$/],
    ['3:3 pm', /^Write the minutes with two digits, such as 3:03 pm or 3:30 pm\.$/],
    ['1530A', /^“1530A” mixes the two clocks: 15:30 is already 24-hour time, for 3:30 PM \(1530\)\. Leave out the AM, or type 3:30 pm\. For the Alfa time zone, UTC\+1, type 1530 Alfa\.$/],
    ['0:30 pm', /isn’t a 12-hour time: the hour after midnight is 12 AM, so 0030 is 12:30 AM/],
    ['15:3', /^Write the minutes with two digits, such as 15:03 or 15:30\.$/],
    ['153045', /^“153045” has 6 digits\. A military time has four, such as 1530\.$/],
    ['abc', /^“abc” isn’t a time\. Type it like 1530, 15:30, 3:30 pm or noon\.$/],
    ['1530 a', /mixes the two clocks/],
    ['3²', /isn’t a time/],
    ['15\t30', /isn’t a time/],
    ['9'.repeat(61), /^That is too long to be a time/],
  ];
  for (const [v, re] of ERRORS) {
    await type('#mt-in', '1530');
    await page.$eval('#mt-in', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    // While typing, nothing is flagged yet; the result says there is no time.
    assert.equal(await text('#mt-in-err'), '', v);
    assert.equal(await attr('#mt-in', 'aria-invalid'), null, v);
    assert.equal(await text('#mt-eq'), 'Not a time yet');
    assert.equal(await shown('#mt-mil'), false, 'no stale result shows');
    await page.clock.runFor(1000);
    assert.match(await text('#mt-in-err'), re, v);
    assert.equal(await attr('#mt-in', 'aria-invalid'), 'true', v);
    assert.equal(await describedBy('#mt-in', 'mt-in-err'), true);
    assert.equal(await page.$eval('#mt-in-err', e => e.classList.contains('msg') && e.classList.contains('error')), true);
  }
  // A quoted paste is cut short and stays text, never markup.
  await type('#mt-in', '<img src=x onerror="window.__x=1">');
  await page.locator('#mt-in').blur();
  // Quoted up to 30 characters, then an ellipsis.
  assert.equal(await text('#mt-in-err'), '“<img src=x onerror="window.__x…” isn’t a time. Type it like 1530, 15:30, 3:30 pm or noon.');
  assert.equal(await page.locator('.mt img').count(), 0);
  // Fixing the box clears the message and the flag at once.
  await type('#mt-in', '1530');
  assert.equal(await text('#mt-in-err'), '');
  assert.equal(await attr('#mt-in', 'aria-invalid'), null);
  assert.equal(await shown('#mt-mil'), true);
  // An empty box asks for a time without an error.
  await type('#mt-in', '');
  await page.locator('#mt-in').blur();
  assert.equal(await text('#mt-eq'), 'Type a time to convert it');
  assert.equal(await text('#mt-in-err'), '');
  assert.equal(await attr('#mt-in', 'aria-invalid'), null);
  // A megabyte paste is refused before any pattern runs.
  let cpu = await cpuMs(() => page.$eval('#mt-in', el => { el.value = '1'.repeat(1 << 20); el.dispatchEvent(new Event('input', { bubbles: true })); }));
  assert.ok(cpu < 300, `a megabyte paste took ${cpu} ms of CPU`);
  await page.clock.runFor(1000);
  assert.match(await text('#mt-in-err'), /^That is too long to be a time/);

  // ---- Copy: each value, the link and the hours, always from what the boxes hold now. ----
  await type('#mt-in', '1530');
  for (const [btn, want] of [['#mt-copy-mil', '1530'], ['#mt-copy-std', '3:30 PM'], ['#mt-copy-h24', '15:30'], ['#mt-copy-say', 'fifteen thirty hours'], ['#mt-copy-other', '2030Z']]) {
    await setClip('');
    await page.click(btn);
    await page.waitForFunction(b => document.querySelector(b).textContent === 'Copied!', btn);
    assert.equal(await clip(), want, btn);
    assert.ok((await attr(btn, 'aria-label')).startsWith('Copy'), 'the name starts with the visible text');
  }
  await page.clock.runFor(1500);
  assert.equal(await text('#mt-copy-mil'), 'Copy');
  // A box the browser filled back in without an input event is read again before copying.
  await page.$eval('#mt-in', el => { el.value = '2200'; });
  await page.click('#mt-copy-std');
  assert.equal(await clip(), '10:00 PM');
  assert.equal(await text('#mt-eq'), '2200 is 10:00 PM');
  await type('#mt-in', '1530Z');
  await page.click('#mt-copy-other');
  assert.equal(await clip(), '1030');
  assert.equal(await attr('#mt-copy-other', 'aria-label'), 'Copy your time');
  await page.click('#mt-copy-mil');
  assert.equal(await clip(), '1530Z');
  // A time in another zone also shows, and copies, the visitor's own time.
  await type('#mt-in', '0900 Alpha');
  assert.equal(await shown('#mt-copy-local'), true);
  await page.click('#mt-copy-local');
  assert.equal(await clip(), X.conversions.find(c => c.typed === '0900 Alpha').yours);
  // A mistake hides the copy buttons; one put in the box without an input event (as the browser
  // does after Back) is caught when Copy is pressed, and nothing stale is copied.
  await type('#mt-in', '25:00');
  assert.equal(await shown('#mt-copy-mil'), false);
  await type('#mt-in', '1530');
  await page.$eval('#mt-in', el => { el.value = '25:00'; });
  await setClip('unchanged');
  await page.click('#mt-copy-mil');
  assert.equal(await clip(), 'unchanged', 'nothing is copied for a mistake');
  assert.equal(await text('#mt-copy-mil'), 'Nothing to copy');
  assert.equal(await text('#mt-in-err'), 'There is no hour 25: military time runs from 0000 to 2359, and 2400 is midnight at the end of the day.');
  assert.equal(await shown('#mt-copy-mil'), false);
  await page.clock.runFor(1500);
  await page.click('#mt-pay-copy');
  assert.equal(await clip(), '0715 to 1545: 8:30 = 8.50 decimal hours (510 minutes)');
  await page.clock.setSystemTime(NOW);
  await page.click('#mt-copy-now');
  assert.equal(await clip(), '1435R = 1935Z on Wednesday 2 December 2026');
  // A double click copies the same thing.
  await type('#mt-in', '0605');
  await page.dblclick('#mt-copy-say');
  assert.equal(await clip(), 'zero six zero five hours');

  // ---- The address: a link that reproduces the conversion. ----
  await type('#mt-in', '3:30 pm');
  await page.clock.runFor(500);
  assert.equal(await hash(), '#t=3:30%20pm');
  await page.click('#mt-copy-link');
  assert.equal(await clip(), url + '#t=3:30%20pm');
  await reopen('#t=3:30%20pm');
  assert.equal(await page.inputValue('#mt-in'), '3:30 pm');
  assert.equal((await text('#mt-eq')).replace(/\s+/g, ' ').trim(), '3:30 PM is 1530');
  await type('#mt-pin', '2200');
  await type('#mt-pout', '0630');
  await page.clock.runFor(500);
  assert.equal(await hash(), '#t=3:30%20pm&in=2200&out=0630');
  await reopen('#t=3:30%20pm&in=2200&out=0630');
  assert.equal(await page.inputValue('#mt-pin'), '2200');
  assert.equal(await page.inputValue('#mt-pout'), '0630');
  assert.equal(await text('#mt-pay-dec'), '8.50');
  assert.match(await text('#mt-pay-work'), /ending the next day/);
  // Back to the example values, the address is clean again.
  await type('#mt-in', '1530');
  await type('#mt-pin', '0715');
  await type('#mt-pout', '1545');
  await page.clock.runFor(500);
  assert.equal(await hash(), '');
  // A link with a mistake shows it at once.
  await reopen('#t=2460');
  assert.match(await text('#mt-in-err'), /^“2460” isn’t a time/);
  assert.equal(await attr('#mt-in', 'aria-invalid'), 'true');
  // A chart row's anchor, #1600, opens that row and converts it.
  await reopen('#1600');
  assert.equal(await page.inputValue('#mt-in'), '1600');
  assert.equal((await text('#mt-eq')).replace(/\s+/g, ' ').trim(), '1600 is 4:00 PM');
  assert.equal(await page.evaluate(() => document.querySelector(':target') && document.querySelector(':target').id), '1600');
  // The browser scrolls to the row (smoothly, unless reduced motion is asked for).
  await page.waitForFunction(() => { const b = document.getElementById('1600').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; });
  // Another element's id, broken percent-encoding, unknown keys and markup change nothing else.
  await reopen('#mt-zones-h');
  assert.equal(await page.inputValue('#mt-in'), '1530');
  await reopen('#t=%E0%A4%A');
  assert.equal(await page.inputValue('#mt-in'), '1530');
  await reopen('#constructor=1&__proto__=x&toString=y&t=0605');
  assert.equal(await page.inputValue('#mt-in'), '0605');
  assert.equal(await text('#mt-say'), 'zero six zero five hours');
  await reopen('#t=' + encodeURIComponent('<b>x</b>"\'&') + '&in=%3Cscript%3E');
  assert.equal(await page.inputValue('#mt-in'), '<b>x</b>"\'&');
  assert.equal(await page.locator('.mt b:text-is("x")').count(), 0);
  assert.match(await text('#mt-pay-err'), /^Start: “<script>” isn’t a time/);
  await reopen('#t=' + '1'.repeat(500));
  assert.equal(await page.inputValue('#mt-in'), '1530', 'an over-long address is not read');
  await reopen('#t=' + '1'.repeat(200).slice(0, 61));
  assert.match(await text('#mt-in-err'), /^That is too long to be a time/);
  cpu = await cpuMs(async () => {
    await page.evaluate(() => { location.hash = '#t=' + '9'.repeat(1 << 20); });
    await page.clock.runFor(50);
  });
  assert.ok(cpu < 500, `a megabyte address took ${cpu} ms of CPU`);
  // A new link while the page is open is followed.
  await reopen('');
  await page.evaluate(() => { location.hash = '#t=0605&in=0700&out=1520'; });
  await page.waitForFunction(() => document.querySelector('#mt-in').value === '0605');
  assert.equal(await text('#mt-mil'), '0605');
  assert.equal(await text('#mt-pay-dec'), '8.33');
  // Fields the browser puts back after Back are read again on pageshow.
  await page.evaluate(() => {
    document.querySelector('#mt-in').value = '2330';
    document.querySelector('#mt-pout').value = '1545';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  assert.equal(await text('#mt-mil'), '2330');
  assert.equal(await text('#mt-pay-dec'), '8.75');

  // ---- Decimal hours for payroll. ----
  await reopen('');
  for (const p of X.pay) {
    await type('#mt-pin', p.typedIn || p.in);
    await type('#mt-pout', p.typedOut || p.out);
    assert.equal(await text('#mt-pay-dec'), p.dec, `${p.in}-${p.out}`);
    assert.equal(await text('#mt-pay-hm'), p.hm, `${p.in}-${p.out}`);
    assert.equal(await text('#mt-pay-min'), String(p.minutes), `${p.in}-${p.out}`);
    const work = await text('#mt-pay-work');
    if (!p.minutes) assert.equal(work, 'The start and end are the same, so no time is counted. For a full 24-hour shift, enter 0000 to 2400.');
    else if (p.exact) assert.ok(work.includes(`exactly ${p.dec} hours`), work);
    else assert.ok(work.includes(`${p.dec} rounded to two decimal places`), work);
  }
  await type('#mt-pin', '0700');
  await type('#mt-pout', '1520');
  assert.equal(await text('#mt-pay-work'), '1520 − 0700 = 8 h 20 min. 20 ÷ 60 = 0.3333…, so that is 8.3333… hours, 8.33 rounded to two decimal places.');
  for (const [inV, outV, field, re] of [['2460', '1545', '#mt-pin', /^Start: “2460” isn’t a time/], ['0715', '1530Z', '#mt-pout', /^End: Leave out the time zone letter here/], ['0715', '', '#mt-pout', /^Enter an end time, such as 1545\.$/]]) {
    await type('#mt-pin', inV);
    await type('#mt-pout', outV);
    await page.locator(field).blur();
    await page.clock.runFor(1000);
    assert.match(await text('#mt-pay-err'), re);
    assert.equal(await attr(field, 'aria-invalid'), 'true', field);
    assert.equal(await describedBy(field, 'mt-pay-err'), true);
    assert.equal(await text('#mt-pay-dec'), '–');
  }
  await type('#mt-pout', '1545');
  assert.equal(await text('#mt-pay-err'), '');
  assert.equal(await attr('#mt-pout', 'aria-invalid'), null);
  // Enter in the start box moves to the end box, like a timesheet.
  await page.focus('#mt-pin');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mt-pout');

  // ---- Announcements: once, when typing pauses, and only when the line changes. ----
  await reopen('');
  await page.evaluate(() => {
    window.__writes = [];
    new MutationObserver(() => window.__writes.push(document.querySelector('#mt-status').textContent))
      .observe(document.querySelector('#mt-status'), { childList: true, characterData: true, subtree: true });
  });
  await page.click('#mt-in', { clickCount: 3 });
  await page.keyboard.type('0605', { delay: 30 });
  assert.deepEqual(await page.evaluate(() => window.__writes), [], 'nothing is read out while typing');
  await page.clock.runFor(1100);
  assert.deepEqual(await page.evaluate(() => window.__writes), ['0605 is 6:05 AM, said zero six zero five hours.']);
  await page.keyboard.press('Enter');
  await page.clock.runFor(1100);
  assert.equal((await page.evaluate(() => window.__writes)).length, 1, 'the same line is not written again');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('6');
  await page.clock.runFor(1100);
  assert.deepEqual(await page.evaluate(() => window.__writes), ['0605 is 6:05 AM, said zero six zero five hours.', '0606 is 6:06 AM, said zero six zero six hours.']);
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await page.clock.runFor(10);
  assert.equal(await page.evaluate(() => window.__writes.slice(-1)[0]), '“06069” has 5 digits. A military time has four, such as 1530.');
  // How a time was read is part of what is read out.
  await page.click('#mt-in', { clickCount: 3 });
  await page.keyboard.type('1530 India');
  await page.clock.runFor(1100);
  assert.equal(await page.evaluate(() => window.__writes.slice(-1)[0]), '1530I is 3:30 PM India time, said fifteen thirty India. India here is the military zone I, UTC+9, not India Standard Time, which is UTC+5:30.');
  assert.equal(await text('#mt-pay-status'), '');

  // ---- The live clock keeps time from Date.now(), on the second, cheaply. ----
  await page.clock.setSystemTime(NOW);
  await reopen('');
  await page.clock.runFor(1000);
  assert.equal(await text('#mt-l-s'), ':08');
  cpu = await cpuMs(() => page.clock.runFor(60000));
  assert.ok(cpu < 400, `a minute of clock ticks took ${cpu} ms of CPU`);
  assert.equal(await text('#mt-l-hm'), '1436');
  assert.equal(await text('#mt-l-s'), ':08');
  // Coming back to a tab that the browser held back shows the right time at once.
  await page.clock.setSystemTime(NOW + 3 * 3600e3);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await text('#mt-l-hm'), '1735');
  assert.equal(await text('#mt-z-hm'), '2235');
  assert.deepEqual(await page.$$eval('#mt-hours tr.is-now', rs => rs.map(r => r.id)), ['1700']);
  // The clocks change in New York while the page is open: the letter and the converter follow.
  await page.clock.setSystemTime(Date.parse('2027-03-14T06:59:58Z'));
  await page.clock.runFor(1100);
  assert.equal(await text('#mt-l-hm'), '0159');
  assert.equal(await text('#mt-other'), '2030Z');
  await page.clock.runFor(2000);
  assert.equal(await text('#mt-l-hm'), '0300');
  assert.equal(await text('#mt-local-label'), 'Your local time (Q, Quebec)');
  assert.equal(await text('#mt-other'), '1930Z');
  assert.match(await text('#mt-other-note'), /UTC−4$/);

  // ---- Full screen keeps the screen on, and leaves it again. ----
  await reopen('');
  await page.focus('#mt-full');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.fullscreenElement && document.fullscreenElement.id === 'mt-clockbox');
  // The button follows the fullscreenchange event, which comes a moment later.
  await page.waitForFunction(() => document.querySelector('#mt-full').textContent === 'Exit full screen');
  await page.waitForFunction(() => window.__wake.held === 1);
  await page.clock.runFor(700);
  await page.click('#mt-full');
  await page.waitForFunction(() => !document.fullscreenElement && document.querySelector('#mt-full').textContent === 'Full screen');
  await page.waitForFunction(() => window.__wake.held === 0);
  // A double click does not go in and straight out again.
  await page.clock.runFor(700);
  await page.dblclick('#mt-full');
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.clock.runFor(300);
  assert.ok(await page.evaluate(() => !!document.fullscreenElement));
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement && window.__wake.held === 0);

  // ---- Printing: the chart, the letters and the minutes on one page of A4 or US Letter. ----
  await page.click('#mt-print');
  await page.clock.runFor(1100);
  await page.dblclick('#mt-print');
  assert.equal(await page.evaluate(() => window.__printed), 2, 'a double click prints once');
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  const printed = await page.evaluate(() => {
    const vis = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    return { conv: vis('.mt-conv'), clock: vis('.mt-now'), hours: vis('#mt-hours'), quarters: vis('#mt-quarters'), zones: vis('#mt-zones'),
      mins: vis('.mt-mins'), payInputs: vis('#mt-pin'), guide: vis('.prose'), faq: vis('.faq'), h1: vis('h1'), header: vis('.site-header'), buttons: vis('#mt-print'),
      color: getComputedStyle(document.querySelector('#mt-hours td')).color, bg: getComputedStyle(document.body).backgroundColor };
  });
  assert.deepEqual(printed, { conv: false, clock: false, hours: true, quarters: true, zones: true, mins: true, payInputs: false, guide: false, faq: false, h1: false, header: false, buttons: false, color: 'rgb(0, 0, 0)', bg: 'rgb(255, 255, 255)' });
  // Nothing reaches past the printable width of A4 or US Letter (less the 10 mm margins), where
  // the browser would shrink the whole chart to fit.
  const viewport = page.viewportSize();
  for (const [format, mm] of [['A4', 190], ['Letter', 195.9]]) {
    const width = Math.floor(mm / 25.4 * 96);
    await page.setViewportSize({ width, height: 1000 });
    const past = await page.evaluate(() => [...document.querySelectorAll('.mt *')]
      .filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.id || e.className || e.tagName).slice(0, 5));
    assert.deepEqual(past, [], `printed ${format} reaches past the page`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `printed ${format} is wider than the page`);
    // ...and no chart spills out of its own column over the one beside it.
    const spill = await page.evaluate(() => [...document.querySelectorAll('.mt-sec, .mt .table-wrap, .mt table, .mt-mins')]
      .filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className));
    assert.deepEqual(spill, [], `printed ${format}: a chart spills out of its column`);
  }
  await page.setViewportSize(viewport);
  await page.emulateMedia({ media: null, colorScheme: null });
  for (const format of ['A4', 'Letter']) {
    const pdf = (await page.pdf({ format })).toString('latin1');
    const pages = (pdf.match(/\/Type\s*\/Page(?!s)/g) || []).length;
    assert.equal(pages, 1, `the printed chart takes ${pages} pages of ${format}`);
    assert.ok(pdf.length > 20000, `${format} PDF has content`);
  }

  // ---- Keyboard only: reach the box, convert, copy. ----
  await reopen('');
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement && document.activeElement.id === 'mt-in');
  }
  assert.ok(reached, 'Tab reaches the converter');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('10 pm');
  await page.keyboard.press('Enter');
  assert.equal(await text('#mt-mil'), '2200');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mt-copy-mil');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none', 'a focus ring shows');
  await page.keyboard.press('Enter');
  assert.equal(await clip(), '2200');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  assert.equal(await clip(), '10:00 PM');

  // ---- Time zones: the clock and the letter, against zoneinfo, including clock-change seconds. ----
  for (const k of X.clocks) {
    const ctx = await browser.newContext({ timezoneId: k.tz, viewport: { width: 1000, height: 800 } });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.clock.install({ time: Date.parse(k.utc) - 1000 });
    await p.goto(url);
    await p.clock.pauseAt(Date.parse(k.utc));
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const t = s => p.locator(s).textContent();
    const tag = `${k.tz} at ${k.utc}`;
    assert.equal(await t('#mt-l-hm'), k.local, tag);
    assert.equal(await t('#mt-l-s'), k.sec, tag);
    assert.equal(await t('#mt-z-hm'), k.zulu, tag);
    assert.ok((await t('#mt-l-sub')).startsWith(k.local24) && (await t('#mt-l-sub')).endsWith(k.localDate), `${tag}: ${await t('#mt-l-sub')}`);
    assert.ok((await t('#mt-z-sub')).endsWith(k.zuluDate), tag);
    const line = await t('#mt-zone-line');
    assert.ok(line.startsWith(`Your time zone is ${k.offset} now`), `${tag}: ${line}`);
    if (k.letter) assert.equal(await t('#mt-local-label'), `Your local time (${k.letter}, ${NAME[k.letter]})`, tag);
    else {
      assert.equal(await t('#mt-local-label'), 'Your local time', tag);
      assert.ok(line.includes(`local ${k.local} is ${k.zulu}Z.`), `${tag}: ${line}`);
      // ACP 121: both letters for a half-hour zone, N for UTC+13, and no letter for the rest.
      if (k.mid.length) {
        assert.ok(line.includes(`midway between ${k.mid[0]} (${NAME[k.mid[0]]}, ${k.midOffsets[0]}) and ${k.mid[1]} (${NAME[k.mid[1]]}, ${k.midOffsets[1]})`), `${tag}: ${line}`);
        assert.equal(await t('#mt-zone-now'), `Your time zone now, ${k.offset}, is midway between ${k.mid[0]} (${NAME[k.mid[0]]}) and ${k.mid[1]} (${NAME[k.mid[1]]}).`, tag);
      } else if (k.n13) assert.match(line, /writes it N, a letter that otherwise means UTC−1/, tag);
      else { assert.match(line, /No letter fits/, tag); assert.equal(await t('#mt-zone-now'), `Your time zone now, ${k.offset}, has no letter.`, tag); }
    }
    // The zone rows marked "now": the visitor's letter, or both letters of a half-hour zone.
    assert.deepEqual(await p.$$eval('#mt-zones tr.is-now', rs => rs.map(r => r.dataset.l + ':' + r.cells[0].textContent.replace(/\s+/g, ' ').trim())),
      (k.letter ? [k.letter] : k.mid).map(l => `${l}:${l} ${NAME[l]} now`), tag);
    if (k.tz2026f) {
      const raw = await p.evaluate(() => -new Date().getTimezoneOffset());
      assert.equal(line.includes('older than tz 2026f'), raw !== -240, `${tag}: the correction is noted exactly when the browser needed it`);
    }
    assert.deepEqual(errors, [], tag);
    await ctx.close();
  }
  // A browser with time zone rules older than tz 2026f, made by giving the offset older data gives:
  // the page shows the tz 2026f time and says that it corrected it.
  for (const k of X.stale) {
    const ctx = await browser.newContext({ timezoneId: k.tz });
    await ctx.addInitScript(([oldOff, newOff]) => {
      const real = Date.prototype.getTimezoneOffset;
      Date.prototype.getTimezoneOffset = function () { const v = real.call(this); return v === -newOff ? -oldOff : v; };
    }, [k.old, k.new]);
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.clock.install({ time: Date.parse(k.utc) - 1000 });
    await p.goto(url);
    await p.clock.pauseAt(Date.parse(k.utc));
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const tag = `${k.tz} at ${k.utc} with older rules`;
    assert.equal(await p.evaluate(() => -new Date().getTimezoneOffset()), k.old, `${tag}: the stand-in for older data`);
    assert.equal(await p.locator('#mt-l-hm').textContent(), k.local, tag);
    assert.equal(await p.locator('#mt-local-label').textContent(), `Your local time (${k.letter}, ${NAME[k.letter]})`, tag);
    const line = await p.locator('#mt-zone-line').textContent();
    assert.ok(line.startsWith(`Your time zone is ${k.offset} now`), `${tag}: ${line}`);
    assert.ok(line.endsWith(`Your browser’s time zone rules for ${k.place} are older than tz 2026f, so the page corrects them.`), `${tag}: ${line}`);
    assert.deepEqual(errors, [], tag);
    await ctx.close();
  }

  // ---- A phone with a touch screen. ----
  const phone = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'America/New_York' });
  await phone.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
  const m = await phone.newPage();
  const mErrors = [];
  m.on('pageerror', e => mErrors.push(e.message));
  await m.clock.install({ time: NOW - 1000 });
  await m.goto(url);
  await m.clock.pauseAt(NOW);
  await m.tap('#mt-in');
  await m.fill('#mt-in', '330p');
  assert.equal(await m.locator('#mt-mil').textContent(), '1530');
  await m.tap('#mt-copy-mil');
  assert.equal(await m.evaluate(() => navigator.clipboard.readText()), '1530');
  await m.tap('#mt-pout');
  await m.fill('#mt-pout', '1600');
  assert.equal(await m.locator('#mt-pay-dec').textContent(), '8.75');
  const small = await m.$$eval('.mt button:not([hidden]), .mt input', els => els.filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).map(e => e.id || e.textContent));
  assert.deepEqual(small, [], 'controls are at least 44 px tall on a touch screen');
  const tiny = await m.$$eval('.mt input', els => els.filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id));
  assert.deepEqual(tiny, []);
  // No text cut off in a button or table, and no sideways scroll, at widths from 320 to 540 px.
  for (const w of [320, 340, 360, 400, 460, 540]) {
    await m.setViewportSize({ width: w, height: 800 });
    const cut = await m.$$eval('.mt button, .mt-tab th, .mt-tab td, .mt-val', els => els.filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.textContent.trim().slice(0, 20)));
    assert.deepEqual(cut, [], `text cut off at ${w} px`);
    const wraps = await m.$$eval('.mt .table-wrap', els => els.filter(e => e.scrollWidth > e.clientWidth + 1).length);
    assert.equal(wraps, 0, `a table scrolls sideways at ${w} px`);
    assert.ok(await m.evaluate(w => document.documentElement.scrollWidth <= w, w), `page scrolls sideways at ${w} px`);
  }
  assert.deepEqual(mErrors, []);
  await phone.close();

  // Leave the main page with a result and an error on screen for the runner's phone-width check.
  await reopen('#t=2330R&in=2460&out=1545');
  await page.clock.runFor(1000);
};
