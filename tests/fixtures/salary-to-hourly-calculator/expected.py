#!/usr/bin/env python3
"""Expected answers for tests/tools/salary-to-hourly-calculator.test.js.

Every case is worked out here with exact fractions (fractions.Fraction) from the pay
formulas the page states, and rounded with the decimal module (ROUND_HALF_UP, which rounds
halves away from zero), then written the way the page documents it: an English browser's
separators (1,234.56), amounts in boxes to the places chosen, worked-out amounts in
sentences without decimals when they are whole.

    Paid weeks          = weeks a year - unpaid weeks - unpaid days / days a week
    Hours of pay a year = (hours a week + half of the hours over 40, with overtime) x paid weeks
    Yearly              = hourly x hours of pay = daily x paid days = weekly x weeks a year
                        = biweekly x weeks a year / 2 = semimonthly x 24 = monthly x 12

An hourly rate's pay includes overtime. A salary or day rate pays straight time for every hour
and overtime is owed on top (US Department of Labor, Fact Sheet 23: 405 for a 45-hour week is
9.00 an hour, plus 5 x 4.50 = 22.50), so its hourly rate is yearly / (hours a week x paid weeks).

Run it to rewrite expected.json:  python3 expected.py
Some figures are also checked against published ones: OPM's 89,033 / 2,087 = 42.66, and
the FLSA example of the time card calculator, 40 x 20 + 10 x 30 = 1,100 a week.
"""
import json
import os
from decimal import Decimal, ROUND_HALF_UP, localcontext
from fractions import Fraction as F

KEYS = ['hourly', 'daily', 'weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly']
LABEL = {'hourly': 'Hourly', 'daily': 'Daily', 'weekly': 'Weekly', 'biweekly': 'Every two weeks',
         'semimonthly': 'Twice a month', 'monthly': 'Monthly', 'yearly': 'Yearly'}
PER = {'hourly': 'an hour', 'daily': 'a day', 'weekly': 'a week', 'biweekly': 'every two weeks',
       'semimonthly': 'twice a month', 'monthly': 'a month', 'yearly': 'a year'}
SALARY = {'weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly'}


def term_decimals(q):
    d, twos, fives = q.denominator, 0, 0
    while d % 2 == 0:
        d //= 2
        twos += 1
    while d % 5 == 0:
        d //= 5
        fives += 1
    return max(twos, fives) if d == 1 else -1


def group(int_digits):
    out = ''
    while len(int_digits) > 3:
        out = ',' + int_digits[-3:] + out
        int_digits = int_digits[:-3]
    return int_digits + out


def fixed(q, k):
    """q rounded to k places, halves away from zero: (text, exact)."""
    with localcontext() as ctx:
        ctx.prec = 120
        d = (Decimal(q.numerator) / Decimal(q.denominator)).quantize(Decimal(1).scaleb(-k), rounding=ROUND_HALF_UP)
    exact = F(d) == q
    sign, digits, exp = d.as_tuple()
    s = ''.join(map(str, digits)).rjust(k + 1, '0')
    ip, fp = (s[:-k], s[-k:]) if k else (s, '')
    ip = ip.lstrip('0') or '0'
    return ('-' if sign and F(d) != 0 else '') + group(ip) + ('.' + fp if k else ''), exact


def qty(q):
    t = term_decimals(q)
    if 0 <= t <= 4:
        return fixed(q, t)[0], True
    return fixed(q, 2)


class Fmt:
    def __init__(self, dp, cur):
        self.dp, self.cur = dp, cur  # cur: (sign, before, space) or None

    def c(self, s):
        if not self.cur:
            return s
        sym, pre, sp = self.cur
        return (sym + (' ' if sp else '') + s) if pre else (s + (' ' if sp else '') + sym)

    def box(self, q):
        return self.c(fixed(q, self.dp)[0])

    def money(self, q, typed=False):
        t = term_decimals(q)
        if typed:
            k = 0 if t == 0 else max(t, self.dp)
        else:
            k = 0 if t == 0 else self.dp
        s, x = fixed(q, k)
        return self.c(s), (True if typed else x)


def about(f):
    return ('' if f[1] else 'about ') + f[0]


def eq(left, f):
    return left + (' = ' if f[1] else ' ≈ ') + f[0]


def plural(f, one, many):
    return f[0] + ' ' + (one if f[1] and f[0] == '1' else many)


def about_plural(f, one, many):
    return ('' if f[1] else 'about ') + plural(f, one, many)


def work(case):
    s = case['settings']
    H, D, W = F(s.get('hours', '40')), F(s.get('days', '5')), F(s.get('weeks', '52'))
    P, UW, UD = F(s.get('paid', '0')), F(s.get('unpaid-weeks', '0')), F(s.get('unpaid-days', '0'))
    ot, dp = s.get('overtime', True), s.get('dp', 2)
    g, q = case['given'], F(case['value'])
    fm = Fmt(dp, case.get('cur'))
    hd = H / D
    otH = H - 40 if ot and H > 40 else F(0)
    week_units = 40 + otH * F(3, 2) if otH else H
    paid_weeks = W - UW - UD / D
    paid_hours, pay_units, paid_days = H * paid_weeks, week_units * paid_weeks, D * paid_weeks
    worked_hours = paid_hours - P * hd
    unpaid = UW != 0 or UD != 0
    per = {'hourly': pay_units, 'daily': paid_days, 'weekly': W, 'biweekly': W / 2,
           'semimonthly': F(24), 'monthly': F(12), 'yearly': F(1)}
    Y = q * per[g]
    V = {k: (q if k == g else Y / (paid_hours if k == 'hourly' else per[k])) for k in KEYS}
    hourly = V['hourly']

    # The boxes and the answer
    boxes = {k: fm.box(V[k]) for k in KEYS if k != g}
    G = fm.money(q, True)
    r = fm.money(hourly, g == 'hourly')
    y = fm.money(Y, g == 'yearly')
    if g == 'yearly':
        answer = G[0] + ' a year is ' + about(r) + ' an hour.'
    elif g == 'hourly':
        answer = G[0] + ' an hour is ' + about(y) + ' a year.'
    else:
        answer = G[0] + ' ' + PER[g] + ' is ' + about(r) + ' an hour and ' + about(y) + ' a year.'
    basis = 'Based on ' + plural(qty(H), 'hour', 'hours') + ' a week'
    if otH:
        basis += ' (' + qty(otH)[0] + ' of them overtime)'
    basis += ' over ' + plural(qty(D), 'day', 'days') + ' and ' + plural(qty(W), 'week', 'weeks') + ' a year'
    if unpaid:
        off = []
        if UW:
            off.append(plural(qty(UW), 'unpaid week', 'unpaid weeks'))
        if UD:
            off.append(plural(qty(UD), 'unpaid day', 'unpaid days'))
        basis += ', less ' + ' and '.join(off)
    basis += ': ' + about_plural(qty(paid_hours), 'paid hour', 'paid hours') + ' a year.'

    notes = []
    on_top = hourly / 2 * otH * paid_weeks  # overtime owed on top of a salary or day rate
    if otH:
        if g == 'hourly':
            n = ('Overtime: hours over 40 are paid at 1.5 times the hourly rate, ' + about(fm.money(hourly * F(3, 2)))
                 + ', so a full week pays ' + about(fm.money(hourly * week_units)) + '.')
        else:
            n = ('Overtime: ' + ('a day rate' if g == 'daily' else 'a salary') + ' pays straight time for all ' + qty(H)[0]
                 + ' hours. Unless the employee is exempt, US federal law requires half the hourly rate again, '
                 + about(fm.money(hourly / 2)) + ', for each hour over 40: ' + about(fm.money(hourly / 2 * otH))
                 + ' a full week, so ' + about(fm.money(Y + on_top)) + ' a year in all.')
        if P or unpaid:
            n += ' Each day off counts as an average day, overtime included, though a week with a day off may have fewer overtime hours.'
        if g in SALARY:
            n += ' Exempt salaried employees are not owed overtime.'
        if g != 'hourly':
            n += ' If ' + G[0] + ' already includes overtime, as an hourly worker’s pay would, the rate is ' + about(fm.money(Y / pay_units)) + ' an hour.'
        notes.append(n)
    elif H > 40:
        notes.append('No overtime: all ' + qty(H)[0] + ' hours are paid at the same rate. Under US federal law, most employees '
                     'who are not exempt must get 1.5 times their rate for hours over 40 a week; tick Overtime to include it.')
    if P:
        notes.append('Paid holidays and vacation: the ' + plural(qty(P), 'day', 'days') + ' off ('
                     + about_plural(qty(P * hd), 'hour', 'hours') + ') are paid as usual, so they do not change the pay. '
                     'They raise the pay per hour actually worked to ' + about(fm.money(Y / worked_hours)) + '.')
    if unpaid:
        full_units = (week_units if g == 'hourly' else H) * W
        n = 'Unpaid time off leaves ' + about_plural(qty(paid_hours), 'paid hour', 'paid hours') + ' of ' + about(qty(H * W))
        if g in ('hourly', 'daily'):
            n += ', so the year’s pay is ' + about(y) + ', not ' + about(fm.money(hourly * full_units)) + '.'
        else:
            n += ', so earning ' + y[0] + ' takes ' + about(fm.money(hourly)) + ' an hour, not ' + about(fm.money(Y / full_units)) + '.'
        n += ' The weekly, biweekly, semimonthly and monthly amounts are averages over the year'
        n += '.' if otH else '; a full week pays ' + about(fm.money(hourly * week_units)) + '.'
        if g not in ('hourly', 'daily', 'yearly'):
            # The year if the pay typed is what a period without unpaid time off pays.
            n += (' If ' + G[0] + ' is the usual pay for a period with no unpaid time off, the year comes to '
                  + about(fm.money(q * per[g] * paid_weeks / W)) + '.')
        notes.append(n)

    # The working
    steps = []
    Wt = qty(W)[0]
    if unpaid:
        left = 'Paid weeks = ' + Wt
        if UW:
            left += ' − ' + plural(qty(UW), 'unpaid week', 'unpaid weeks')
        if UD:
            left += ' − ' + plural(qty(UD), 'unpaid day', 'unpaid days') + ' ÷ ' + plural(qty(D), 'day', 'days') + ' a week'
        steps.append(eq(left, qty(paid_weeks)))
        weeks = plural(qty(paid_weeks), 'paid week', 'paid weeks')
    else:
        weeks = plural(qty(W), 'week', 'weeks')
    ot_pay = otH and g == 'hourly'  # only an hourly rate's pay has the overtime in it
    if ot_pay:
        steps.append(eq('Hours of pay a year = (40 + ' + plural(qty(otH), 'overtime hour', 'overtime hours') + ' × 1.5) × ' + weeks, qty(pay_units)))
    else:
        steps.append(eq('Paid hours a year = ' + plural(qty(H), 'hour', 'hours') + ' × ' + weeks, qty(paid_hours)))
    days_of = (plural(qty(paid_days), 'paid day', 'paid days') + ' (' + plural(qty(D), 'day', 'days') + ' × '
               + plural(qty(paid_weeks) if unpaid else qty(W), 'week', 'weeks') + ')')
    factor = {'hourly': plural(qty(pay_units), 'hour of pay', 'hours of pay') if ot_pay else plural(qty(paid_hours), 'hour', 'hours'),
              'daily': days_of, 'weekly': plural(qty(W), 'week', 'weeks'), 'biweekly': plural(qty(W / 2), 'payday', 'paydays'),
              'semimonthly': '24 paydays', 'monthly': '12 months'}
    if g != 'yearly':
        steps.append(eq('Yearly = ' + G[0] + ' × ' + factor[g], y))
    for k in KEYS:
        if k in (g, 'yearly'):
            continue
        steps.append(eq(LABEL[k] + ' = ' + y[0] + ' ÷ ' + factor[k], fm.money(V[k])))
    if otH:
        ot_rate = fm.money(hourly * F(3, 2))
        steps.append('Overtime rate = ' + r[0] + ' × 1.5' + (' = ' if r[1] and ot_rate[1] else ' ≈ ') + ot_rate[0])
        if not ot_pay:
            hours, half, owed = qty(otH * paid_weeks), fm.money(hourly / 2), fm.money(on_top)
            steps.append('Overtime on top = ' + plural(hours, 'overtime hour', 'overtime hours') + ' × ' + half[0]
                         + (' = ' if hours[1] and half[1] and owed[1] else ' ≈ ') + owed[0])
    if P:
        steps.append(eq('Hours worked a year = ' + qty(paid_hours)[0] + ' − ' + plural(qty(P), 'paid day off', 'paid days off') + ' × '
                        + plural(qty(hd), 'hour', 'hours'), qty(worked_hours)))
        steps.append(eq('Pay per hour worked = ' + y[0] + ' ÷ ' + plural(qty(worked_hours), 'hour', 'hours'), fm.money(Y / worked_hours)))

    copy = [answer] + [LABEL[k] + ': ' + fm.box(V[k]) for k in KEYS] + [basis] + notes + ['Before tax and deductions.']
    return {'boxes': boxes, 'answer': answer, 'basis': basis, 'notes': notes, 'steps': steps, 'copy': '\n'.join(copy),
            'Y': str(Y), 'hourly': str(hourly)}


HOURLY_ROWS = [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 35, 38, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]
YEARLY_ROWS = [30000, 35000, 40000, 45000, 50000, 55000, 60000, 65000, 70000, 75000, 80000, 85000, 90000, 95000,
               100000, 110000, 120000, 125000, 130000, 140000, 150000, 160000, 175000, 180000, 200000]


def table(t):
    rows, tsv = [], []
    cols = list(reversed(KEYS)) if t['which'] == 'yearly' else KEYS
    cur = t.get('cur')
    tsv.append('\t'.join(LABEL[k] + (' (' + cur[0] + ')' if cur else '') for k in cols))
    for n in (YEARLY_ROWS if t['which'] == 'yearly' else HOURLY_ROWS):
        fm = Fmt(t['settings'].get('dp', 2), cur)
        s = t['settings']
        # The values, again from the formulas, for each column.
        H, D, W = F(s.get('hours', '40')), F(s.get('days', '5')), F(s.get('weeks', '52'))
        UW, UD = F(s.get('unpaid-weeks', '0')), F(s.get('unpaid-days', '0'))
        ot = s.get('overtime', True)
        otH = H - 40 if ot and H > 40 else F(0)
        units = (40 + otH * F(3, 2) if otH else H) * (W - UW - UD / D)
        per = {'hourly': units, 'daily': D * (W - UW - UD / D), 'weekly': W, 'biweekly': W / 2,
               'semimonthly': F(24), 'monthly': F(12), 'yearly': F(1)}
        Y = F(n) * per[t['which']]
        # A salary's hourly rate is the salary over the paid hours; overtime is owed on top.
        paid_hours = H * (W - UW - UD / D)
        div = {k: (paid_hours if k == 'hourly' and t['which'] != 'hourly' else per[k]) for k in KEYS}
        row = [fm.box(Y / div[k]) for k in cols]
        rows.append(row)
        tsv.append('\t'.join(fixed(Y / div[k], fm.dp)[0].replace(',', '') for k in cols))
    return {'rows': rows, 'tsv': '\n'.join(tsv)}


CASES = [
    {'name': 'the example, 60,000 a year', 'given': 'yearly', 'typed': '60000', 'value': '60000', 'settings': {}},
    {'name': '20 an hour', 'given': 'hourly', 'typed': '20', 'value': '20', 'settings': {}},
    {'name': '60k a year', 'given': 'yearly', 'typed': '60k', 'value': '60000', 'settings': {}, 'note': 'Read as 60,000.'},
    {'name': 'overtime, 20 an hour for 50 hours', 'given': 'hourly', 'typed': '20', 'value': '20', 'settings': {'hours': '50'}},
    {'name': 'overtime on a salary', 'given': 'yearly', 'typed': '60000', 'value': '60000', 'settings': {'hours': '50'}},
    {'name': 'no overtime over 40 hours', 'given': 'yearly', 'typed': '60000', 'value': '60000', 'settings': {'hours': '50', 'overtime': False}},
    {'name': 'paid days off', 'given': 'yearly', 'typed': '60000', 'value': '60000', 'settings': {'paid': '25'}},
    {'name': 'two unpaid weeks', 'given': 'hourly', 'typed': '20', 'value': '20', 'settings': {'unpaid-weeks': '2'}},
    {'name': 'unpaid weeks and days', 'given': 'hourly', 'typed': '20', 'value': '20', 'settings': {'unpaid-weeks': '2', 'unpaid-days': '3'}},
    {'name': 'weekly pay and unpaid weeks', 'given': 'weekly', 'typed': '800', 'value': '800', 'settings': {'unpaid-weeks': '2'}},
    {'name': 'a monthly salary and unpaid days', 'given': 'monthly', 'typed': '4000', 'value': '4000', 'settings': {'unpaid-days': '5'}},
    {'name': 'a freelancer’s yearly target', 'given': 'yearly', 'typed': '100000', 'value': '100000', 'settings': {'unpaid-weeks': '6'}},
    {'name': 'OPM 2,087 hours', 'given': 'yearly', 'typed': '89033', 'value': '89033', 'settings': {'weeks': '52.175'}},
    {'name': 'a monthly salary', 'given': 'monthly', 'typed': '4000', 'value': '4000', 'settings': {}},
    {'name': 'part time', 'given': 'yearly', 'typed': '30000', 'value': '30000', 'settings': {'hours': '24'}},
    {'name': 'biweekly, 37.5 hours over 4.5 days', 'given': 'biweekly', 'typed': '1600', 'value': '1600', 'settings': {'hours': '37.5', 'days': '4.5'}},
    {'name': 'a day rate', 'given': 'daily', 'typed': '200', 'value': '200', 'settings': {'hours': '32', 'days': '4'}},
    {'name': 'twice a month', 'given': 'semimonthly', 'typed': '2500', 'value': '2500', 'settings': {}},
    {'name': 'a weekly amount with cents', 'given': 'weekly', 'typed': '1,153.85', 'value': '1153.85', 'settings': {}},
    {'name': 'yen in whole numbers', 'given': 'monthly', 'typed': '¥300,000', 'value': '300000', 'settings': {'dp': 0}, 'cur': ['¥', True, False],
     'note': 'Read as 300000, with a thousands separator.'},
    {'name': 'a decimal comma and a euro sign', 'given': 'hourly', 'typed': '€22,50', 'value': '22.5', 'settings': {}, 'cur': ['€', True, False]},
    {'name': 'a dollar sign and a k', 'given': 'yearly', 'typed': '$60k', 'value': '60000', 'settings': {}, 'cur': ['$', True, False], 'note': 'Read as $60,000.'},
    {'name': 'kronor after the amount', 'given': 'yearly', 'typed': '450 000 kr', 'value': '450000', 'settings': {}, 'cur': ['kr', False, True]},
    {'name': 'overtime, paid and unpaid days together', 'given': 'hourly', 'typed': '25', 'value': '25', 'settings': {'hours': '45', 'paid': '10', 'unpaid-days': '5'}},
    {'name': 'hours a day that never end', 'given': 'yearly', 'typed': '52000', 'value': '52000', 'settings': {'days': '3', 'paid': '2', 'unpaid-days': '1'}},
    {'name': 'one hour, one day, one week', 'given': 'weekly', 'typed': '15', 'value': '15', 'settings': {'hours': '1', 'days': '1', 'weeks': '1'}},
    # 18.375 could group thousands in a browser that writes decimal commas; in English it is a decimal.
    {'name': 'a rate with three decimals', 'given': 'hourly', 'typed': '18.375', 'value': '18.375', 'settings': {},
     'note': 'Read as a decimal, between 18 and 19.'},
    # Fact Sheet 23's own example: a fixed salary of 405 for a 45-hour week.
    {'name': 'overtime on top of a salary, Fact Sheet 23', 'given': 'weekly', 'typed': '405', 'value': '405', 'settings': {'hours': '45'}},
    # 29 CFR 778.112: a day rate pays straight time for every hour too.
    {'name': 'overtime on top of a day rate', 'given': 'daily', 'typed': '200', 'value': '200', 'settings': {'hours': '45'}},
    # 60,000 / 2,250 = 26.666...: a rounded rate times 1.5 is only about the overtime rate of 40.
    {'name': 'overtime on a salary with paid and unpaid time off', 'given': 'yearly', 'typed': '60000', 'value': '60000',
     'settings': {'hours': '45', 'paid': '10', 'unpaid-weeks': '2'}},
]

TABLES = [
    {'name': 'hourly rates, the defaults', 'which': 'hourly', 'settings': {}},
    {'name': 'yearly salaries at 37.5 hours', 'which': 'yearly', 'settings': {'hours': '37.5'}},
    # A salary's hourly rate is the salary over all 45 hours: overtime is owed on top, not taken out of it.
    {'name': 'yearly salaries at 45 hours with overtime', 'which': 'yearly', 'settings': {'hours': '45'}},
    {'name': 'hourly rates with overtime in whole dollars', 'which': 'hourly', 'settings': {'hours': '45', 'dp': 0}, 'cur': ['$', True, False]},
]


def main():
    out = {'cases': [], 'tables': []}
    for c in CASES:
        r = work(c)
        out['cases'].append({**c, **r})
    for t in TABLES:
        out['tables'].append({**t, **table(t)})
    # Published figures the formulas must give.
    opm = next(c for c in out['cases'] if c['name'] == 'OPM 2,087 hours')
    assert opm['boxes']['hourly'] == '42.66', opm['boxes']['hourly']  # OPM: $89,033 / 2,087 = $42.66
    ot = next(c for c in out['cases'] if c['name'] == 'overtime, 20 an hour for 50 hours')
    assert ot['boxes']['weekly'] == '1,100.00'  # 40 x 20 + 10 x 30
    # Fact Sheet 23: 405 / 45 = 9.00 an hour, and 5 overtime hours x 4.50 = 22.50 a week on top.
    fs23 = next(c for c in out['cases'] if c['name'] == 'overtime on top of a salary, Fact Sheet 23')
    assert fs23['boxes']['hourly'] == '9.00', fs23['boxes']['hourly']
    assert 'half the hourly rate again, 4.50, for each hour over 40: 22.50 a full week' in fs23['notes'][0], fs23['notes'][0]
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, 'expected.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write('\n')


if __name__ == '__main__':
    main()
