#!/usr/bin/env python3
"""Expected answers for tests/tools/margin-calculator.test.js.

Every value is worked out here with fractions.Fraction, independently of the
page's JavaScript, from the textbook formulas (profit = price - cost, margin =
profit / price, markup = profit / cost, price before tax = price / (1 + rate)),
and written the way the page documents it for an English-language browser:

  * amounts are rounded to the chosen number of decimal places (2 unless a case
    says otherwise), halves away from zero, keeping trailing zeros; a value the
    visitor typed is shown in full;
  * percentages get at least 2 decimal places, halves away from zero, without
    trailing zeros;
  * results group thousands with commas; a value written into a field has no
    grouping; a CSV file has plain numbers;
  * a rounded value is marked with "≈" in the summary line.

Run:  python3 expected.py > expected.json
"""
import json
from fractions import Fraction as F


def places(q):
    """Decimal places needed to write q exactly, or None if it never ends."""
    d, twos, fives = q.denominator, 0, 0
    while d % 2 == 0:
        d //= 2
        twos += 1
    while d % 5 == 0:
        d //= 5
        fives += 1
    return max(twos, fives) if d == 1 else None


def rounded(q, k):
    """q in units of 10^-k, halves away from zero, and whether that changed it."""
    scaled = abs(q) * 10 ** k
    units = (2 * scaled.numerator + scaled.denominator) // (2 * scaled.denominator)
    return (-units if q < 0 else units), F(units, 10 ** k) != abs(q)


def write(units, k, group):
    sign = '-' if units < 0 else ''
    units = abs(units)
    whole = units // 10 ** k
    text = f'{whole:,}' if group else str(whole)
    if k:
        text += '.' + str(units % 10 ** k).rjust(k, '0')
    return sign + text


def amount(q, dp, typed=False, group=True):
    k = dp
    if typed and places(q) > dp:
        k = places(q)
    units, approx = rounded(q, k)
    return write(units, k, group), approx


def percent(q, dp, typed=False, group=True):
    k = max(dp, 2)
    if typed and places(q) > k:
        k = places(q)
    units, approx = rounded(q, k)
    text = write(units, k, group).rstrip('0').rstrip('.')
    return text, approx


def money(text, cur):
    """The currency the visitor typed, before or after the number."""
    if not cur:
        return text
    sym, pre, space = cur
    neg = text.startswith('-')
    body = text[1:] if neg else text
    gap = ' ' if space else ''
    return ('-' if neg else '') + (sym + gap + body if pre else body + gap + sym)


def solve(g, tax, inc):
    """The textbook formulas, for any two givens (not both margin and markup)."""
    rate = F(tax) / 100 if tax else F(0)
    factor = 1 + rate
    cost, price, profit = g.get('cost'), g.get('price'), g.get('profit')
    m = g['margin'] / 100 if 'margin' in g else None
    k = g['markup'] / 100 if 'markup' in g else None
    net = None if price is None else (price / factor if tax and inc else price)
    if cost is not None and net is not None:
        profit = net - cost
    elif cost is not None and profit is not None:
        net = cost + profit
    elif cost is not None and m is not None:
        net = cost / (1 - m)
        profit = net - cost
    elif cost is not None and k is not None:
        net = cost * (1 + k)
        profit = net - cost
    elif net is not None and profit is not None:
        cost = net - profit
    elif net is not None and m is not None:
        cost = net * (1 - m)
        profit = net - cost
    elif net is not None and k is not None:
        cost = net / (1 + k)
        profit = net - cost
    elif profit is not None and m is not None:
        net = profit / m
        cost = net - profit
    elif profit is not None and k is not None:
        cost = profit / k
        net = cost + profit
    if price is None:
        price = net * factor if tax and inc else net
    if m is None and net != 0:
        m = profit / net
    if k is None and cost != 0:
        k = profit / cost
    pay = net * factor if tax and not inc else None
    return {'cost': cost, 'price': price, 'net': net, 'profit': profit,
            'margin': None if m is None else m * 100, 'markup': None if k is None else k * 100, 'pay': pay}


KEYS = ['cost', 'price', 'profit', 'margin', 'markup']
NAME = {'cost': 'cost', 'price': 'selling price', 'profit': 'profit', 'margin': 'margin', 'markup': 'markup'}
LABEL = {'cost': 'Cost', 'price': 'Selling price', 'profit': 'Profit', 'margin': 'Margin', 'markup': 'Markup'}
WHY = {'margin': 'the price is 0', 'markup': 'the cost is 0'}

# Each case: the givens in the order they are typed (as typed, and their exact values),
# the tax rate and whether prices include it, the decimal places, and the currency
# the page should show (sign, before the number, with a space).
SOLVER = [
    {'name': 'cost and price', 'given': [('cost', '50', '50'), ('price', '80', '80')]},
    {'name': 'cost and margin', 'given': [('cost', '50', '50'), ('margin', '40', '40')]},
    {'name': 'cost and markup', 'given': [('cost', '50', '50'), ('markup', '50', '50')]},
    {'name': 'cost and profit', 'given': [('cost', '19.99', '19.99'), ('profit', '5.01', '5.01')]},
    {'name': 'price and profit', 'given': [('price', '80', '80'), ('profit', '30', '30')]},
    {'name': 'price and margin', 'given': [('price', '80', '80'), ('margin', '37.5', '37.5')]},
    {'name': 'price and markup', 'given': [('price', '80', '80'), ('markup', '60', '60')]},
    {'name': 'profit and margin', 'given': [('profit', '30', '30'), ('margin', '25', '25')]},
    {'name': 'profit and markup', 'given': [('profit', '30', '30'), ('markup', '20', '20')]},
    {'name': 'a loss', 'given': [('cost', '80', '80'), ('price', '50', '50')]},
    {'name': 'a loss from profit and margin', 'given': [('profit', '-30', '-30'), ('margin', '-25', '-25')]},
    {'name': 'price of 0', 'given': [('cost', '50', '50'), ('price', '0', '0')]},
    {'name': 'cost of 0', 'given': [('cost', '0', '0'), ('price', '80', '80')]},
    # Exact decimals: in floating point 0.1 + 0.2 is 0.30000000000000004, 1.005 rounds to
    # 1.00 and 4.35 * 100 is 434.99999999999994.
    {'name': '0.1 + 0.2', 'given': [('cost', '0.1', '0.1'), ('profit', '0.2', '0.2')]},
    {'name': 'half a cent up', 'given': [('cost', '1', '1'), ('markup', '0.5', '0.5')]},
    {'name': 'half a cent of loss', 'given': [('cost', '1.005', '1.005'), ('price', '1', '1')]},
    {'name': '4.35', 'given': [('cost', '95.65', '95.65'), ('price', '100', '100')]},
    {'name': 'whole amounts', 'dp': 0, 'given': [('cost', '50', '50'), ('margin', '40', '40')]},
    {'name': 'four places', 'dp': 4, 'given': [('cost', '1', '1'), ('margin', '30', '30')]},
    {'name': 'one place', 'dp': 1, 'given': [('cost', '2.25', '2.25'), ('markup', '10', '10')]},
    {'name': 'big numbers', 'given': [('cost', '999,999,999,999.99', '999999999999.99'), ('margin', '0.01', '0.01')]},
    {'name': 'price with 20% VAT', 'tax': '20', 'inc': True, 'given': [('cost', '50', '50'), ('price', '120', '120')]},
    {'name': 'the mug in the guide', 'tax': '20', 'inc': True, 'cur': ('£', True, False), 'given': [('cost', '£6', '6'), ('price', '£12', '12')]},
    {'name': 'VAT, price from margin', 'tax': '20', 'inc': True, 'given': [('cost', '50', '50'), ('margin', '40', '40')]},
    {'name': 'GST, cost from price and markup', 'tax': '10', 'inc': True, 'given': [('price', '99', '99'), ('markup', '50', '50')]},
    {'name': 'sales tax added', 'tax': '8.25', 'inc': False, 'given': [('cost', '50', '50'), ('price', '80', '80')]},
    {'name': 'sales tax, price from markup', 'tax': '7.25', 'inc': False, 'cur': ('$', True, False), 'given': [('cost', '$40', '40'), ('markup', '25', '25')]},
    {'name': 'dollars', 'cur': ('$', True, False), 'given': [('cost', '$1,250.50', '1250.50'), ('price', '$2,000.00', '2000')]},
    {'name': 'euros after the number', 'cur': ('€', False, True), 'given': [('cost', '12,50 €', '12.50'), ('margin', '35', '35')]},
    {'name': 'a currency code', 'cur': ('EUR', True, True), 'given': [('cost', 'EUR 1.234,50', '1234.50'), ('markup', '100', '100')]},
]


def solver_case(c):
    dp = c.get('dp', 2)
    tax, inc = c.get('tax'), c.get('inc', True)
    cur = c.get('cur')
    g = {k: F(exact) for k, _, exact in c['given']}
    given = [k for k, _, _ in c['given']]
    v = solve(g, tax, inc)
    shown = {}
    for k in KEYS:
        q = v[k]
        if q is None:
            continue
        if k in ('margin', 'markup'):
            text, approx = percent(q, dp, typed=k in g)
            box = percent(q, dp, typed=k in g, group=False)[0]
            shown[k] = {'s': text + '%', 'box': box, 'approx': approx}
        else:
            text, approx = amount(q, dp, typed=k in g)
            box = amount(q, dp, typed=k in g, group=False)[0]
            shown[k] = {'s': money(text, cur), 'box': money(box, cur), 'approx': approx}
    parts = []
    for k in KEYS:
        if k in g:
            continue
        if k not in shown:
            parts.append(f'{NAME[k]} not defined ({WHY[k]})')
            continue
        lead = '≈ ' if shown[k]['approx'] else ''
        if k == 'profit' and v['profit'] < 0:
            parts.append('loss ' + lead + money(amount(-v['profit'], dp)[0], cur))
        elif k == 'price' and tax:
            parts.append(('selling price with tax ' if inc else 'selling price before tax ') + lead + shown[k]['s'])
        else:
            parts.append(NAME[k] + ' ' + lead + shown[k]['s'])
    answer = ', '.join(parts)
    answer = answer[0].upper() + answer[1:] + '.'
    copy = []
    rate = percent(F(tax), dp, typed=True)[0] + '%' if tax else ''
    for k in KEYS:
        label = LABEL[k]
        if k == 'price' and tax:
            label = f'Selling price (with {rate} tax)' if inc else 'Selling price (before tax)'
        if k not in shown:
            copy.append(f'{label}: not defined ({WHY[k]})')
            continue
        copy.append(label + ': ' + shown[k]['s'] + (' (a loss)' if k == 'profit' and v['profit'] < 0 else ''))
        if k == 'price' and tax:
            if inc:
                copy.append('Price before tax: ' + money(amount(v['net'], dp)[0], cur))
                copy.append('Tax: ' + money(amount(v['price'] - v['net'], dp)[0], cur))
            else:
                copy.append(f'Tax at {rate}: ' + money(amount(v['pay'] - v['net'], dp)[0], cur))
                copy.append('Customer pays: ' + money(amount(v['pay'], dp)[0], cur))
    copy.append('Worked out from ' + ' and '.join(NAME[k] for k in given))
    taxes = []
    if tax:
        net = money(amount(v['net'], dp)[0], cur)
        if inc:
            taxes = ['Price before tax', net, f'Tax at {rate}', money(amount(v['price'] - v['net'], dp)[0], cur), 'Price with tax', money(amount(v['price'], dp)[0], cur)]
        else:
            taxes = ['Price before tax', net, f'Tax at {rate}', money(amount(v['pay'] - v['net'], dp)[0], cur), 'Customer pays', money(amount(v['pay'], dp)[0], cur)]
    return {'name': c['name'], 'dp': str(dp), 'tax': tax or '', 'inc': inc, 'given': [[k, typed] for k, typed, _ in c['given']],
            'boxes': {k: (shown[k]['box'] if k in shown else '') for k in KEYS if k not in g},
            'answer': answer, 'copy': '\n'.join(copy), 'taxes': taxes,
            'from': 'Worked out from ' + ' and '.join(NAME[k] for k in given) + '.'}


# Selling price for a target margin, and the table of common margins (or markups) for it.
MARGINS = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80]
MARKUPS = [10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 150, 200, 300]
TARGETS = [
    {'cost': '50', 'margin': '40', 'exact': ('50', '40')},
    {'cost': '12.50', 'margin': '35', 'exact': ('12.5', '35'), 'table': 'markup'},
    {'cost': '50', 'margin': '40', 'exact': ('50', '40'), 'tax': '20', 'inc': True},
    {'cost': '50', 'margin': '40', 'exact': ('50', '40'), 'tax': '7.25', 'inc': False},
    {'cost': '50', 'margin': '-10', 'exact': ('50', '-10')},
    {'cost': '80', 'margin': '33.333', 'exact': ('80', '33.333'), 'table': 'markup'},
]


def target_case(c):
    dp = 2
    cost, M = F(c['exact'][0]), F(c['exact'][1])
    m = M / 100
    tax, inc = c.get('tax'), c.get('inc', True)
    factor = 1 + F(tax) / 100 if tax else F(1)
    net = cost / (1 - m)
    gross = net * factor
    profit = net - cost
    markup = m / (1 - m) * 100

    def ab(q):
        return '' if not rounded(q, dp)[1] else 'about '
    dC = amount(cost, dp, typed=True)[0]
    dM = percent(M, dp, typed=True)[0] + '%'
    dN = amount(net, dp)[0]
    dP = amount(gross, dp)[0]
    rate = percent(F(tax), dp, typed=True)[0] + '%' if tax else ''
    if tax and inc:
        answer = f'Sell at {ab(gross)}{dP} including {rate} tax ({dN} before tax) for a {dM} margin.'
    elif tax:
        answer = f'Sell at {ab(net)}{dN} before tax for a {dM} margin; with {rate} tax the customer pays {dP}.'
    else:
        answer = f'Sell at {ab(net)}{dN} for a {dM} margin.'
    k_text, k_approx = percent(markup, dp)
    p_lead = 'about ' if rounded(profit, dp)[1] else ''
    profit_text = f'a loss of {p_lead}{amount(-profit, dp)[0]}' if profit < 0 else f'{p_lead}{amount(profit, dp)[0]} profit'
    sub = f'That is a markup of {"about " if k_approx else ""}{k_text}% on the cost, and {profit_text} on each sale.'
    copy = [f'Cost: {dC}', f'Target margin: {dM}']
    if tax and inc:
        copy += [f'Selling price (with {rate} tax): {dP}', f'Price before tax: {dN}']
    elif tax:
        copy += [f'Selling price (before tax): {dN}', f'Customer pays (with {rate} tax): {dP}']
    else:
        copy += [f'Selling price: {dN}']
    copy += [f'Markup: {k_text}%', f'Profit: {amount(profit, dp)[0]}' + (' (a loss)' if profit < 0 else '')]
    # The table: common values, with the target put in its place (or marked, if it is one).
    by_markup = c.get('table') == 'markup'
    rows = []
    for x in (MARKUPS if by_markup else MARGINS):
        q = F(x) / 100
        if by_markup:
            rows.append({'m': q / (1 + q), 'k': q, 'given': 'k'})
        else:
            rows.append({'m': q, 'k': q / (1 - q), 'given': 'm'})
    same = [r for r in rows if r['m'] == m]
    if same:
        same[0]['target'] = True
    else:
        rows.append({'m': m, 'k': m / (1 - m), 'given': 'm', 'target': True})
        rows.sort(key=lambda r: r['m'])
    table = []
    for r in rows:
        mm = percent(M, dp, typed=True)[0] if r.get('target') else percent(r['m'] * 100, dp, typed=r['given'] == 'm')[0]
        kk = percent(r['k'] * 100, dp, typed=r['given'] == 'k')[0]
        n2 = cost / (1 - r['m'])
        cells = [mm + '%' + (' (target)' if r.get('target') else ''), kk + '%']
        if tax and inc:
            cells += [amount(n2 * factor, dp)[0], amount(n2, dp)[0]]
        elif tax:
            cells += [amount(n2, dp)[0], amount(n2 * factor, dp)[0]]
        else:
            cells += [amount(n2, dp)[0]]
        cells.append(amount(n2 - cost, dp)[0])
        table.append(cells)
    head = ['Margin', 'Markup'] + (['Price with tax', 'Price before tax'] if tax and inc else ['Price before tax', 'Customer pays'] if tax else ['Selling price']) + ['Profit']
    caption = f'Prices for common {"markups" if by_markup else "margins"} on a cost of {dC}'
    return {'cost': c['cost'], 'margin': c['margin'], 'tax': tax or '', 'inc': inc, 'table': 'markup' if by_markup else 'margin',
            'answer': answer, 'sub': sub, 'copy': '\n'.join(copy), 'head': head, 'rows': table, 'caption': caption}


# Lists: the numbers each line is meant to hold (name, cost, price, quantity), worked
# out here row by row; the test pastes the text and checks what the page read.
LISTS = [
    {
        'name': 'the example',
        'text': 'Item\tCost\tPrice\tQty\nMug\t4.20\t12.00\t30\nT-shirt\t7.85\t19.99\t12\nPoster\t1.10\t8.50\t45\nNotebook\t2.60\t6.00\t20\nDesk lamp\t24.00\t19.50\t3',
        'rows': [(2, 'Mug', '4.20', '12.00', '30'), (3, 'T-shirt', '7.85', '19.99', '12'), (4, 'Poster', '1.10', '8.50', '45'),
                 (5, 'Notebook', '2.60', '6.00', '20'), (6, 'Desk lamp', '24.00', '19.50', '3')],
    },
    {
        # Semicolons and decimal commas, as a spreadsheet in a German, French or Spanish
        # language exports them; 1,234 then follows the list's own decimal comma.
        'name': 'semicolons and decimal commas',
        'text': 'Artikel;Einkaufspreis;Verkaufspreis;Menge\nTasse;4,20;12,00;30\nLampe;1.234,50;1.999,00;2\nKarte;1,234;2,5;100',
        'rows': [(2, 'Tasse', '4.20', '12.00', '30'), (3, 'Lampe', '1234.50', '1999.00', '2'), (4, 'Karte', '1.234', '2.5', '100')],
    },
    {
        # Commas between columns, quoted names, currency signs, a name that a spreadsheet
        # would run as a formula, and lines that cannot be read.
        'name': 'a CSV file with problems',
        'text': 'Product,Unit cost,Sale price,Units sold\n"Mug, large",$4.20,$12.00,30\n=HYPERLINK("http://example.com"),1,2,3\n@SUM(A1),$0.50,$0.45,10\nBad row,abc,12,1\nShort,5\n"Open quote,1,2,3\n-Minus,2,3,4',
        'rows': [(2, 'Mug, large', '4.20', '12.00', '30'), (3, '=HYPERLINK("http://example.com")', '1', '2', '3'),
                 (4, '@SUM(A1)', '0.50', '0.45', '10'), (8, '-Minus', '2', '3', '4')],
        'cur': ('$', True, False),
    },
]


def csv_cell(s):
    s = str(s)
    if s[:1] in ('=', '+', '-', '@', '\t', '\r'):
        try:
            float(s)
            plain_number = all(ch in '-0123456789.' for ch in s)
        except ValueError:
            plain_number = False
        if not plain_number:
            s = "'" + s
    if any(ch in s for ch in ',"\r\n'):
        s = '"' + s.replace('"', '""') + '"'
    return s


def list_case(c, tax=None, inc=True, dp=2):
    factor = 1 + F(tax) / 100 if tax else F(1)
    cur = c.get('cur')
    sym = f' ({cur[0]})' if cur else ''
    rows, tot_rev, tot_cost, tot_qty, margins = [], F(0), F(0), F(0), []
    for line, name, cost, price, qty in c['rows']:
        cost, price, qty = F(cost), F(price), F(qty)
        net = price / factor if tax and inc else price
        rev, cost_t = net * qty, cost * qty
        profit = rev - cost_t
        margin = None if net == 0 else (net - cost) / net * 100
        markup = None if cost == 0 else (net - cost) / cost * 100
        rows.append({'line': line, 'name': name, 'qty': qty, 'cost': cost, 'price': price, 'net': net, 'rev': rev, 'cost_t': cost_t,
                     'profit': profit, 'margin': margin, 'markup': markup})
        tot_rev += rev
        tot_cost += cost_t
        tot_qty += qty
        if margin is not None:
            margins.append(margin)
    tot_profit = tot_rev - tot_cost
    tot_margin = None if tot_rev == 0 else tot_profit / tot_rev * 100
    tot_markup = None if tot_cost == 0 else tot_profit / tot_cost * 100
    average = sum(margins) / len(margins)

    def a(q, typed=False, group=True):
        return money(amount(q, dp, typed, group)[0], cur) if group else amount(q, dp, typed, group)[0]

    def p(q, group=True):
        return '' if q is None else percent(q, dp, group=group)[0]
    shown = []
    for r in rows:
        shown.append([str(r['line']), r['name'], percent(r['qty'], dp, typed=True)[0], a(r['cost'], True), a(r['price'], True)]
                     + ([a(r['net'])] if tax and inc else [])
                     + [a(r['profit']), p(r['margin']) + '%' if r['margin'] is not None else '–', p(r['markup']) + '%' if r['markup'] is not None else '–'])
    head = ['Line', 'Item', 'Quantity', 'Cost each' + sym, ('Price each with tax' if tax and inc else 'Price each') + sym]
    if tax and inc:
        head.append('Price each before tax' + sym)
    head += ['Revenue' + (' before tax' if tax else '') + sym, 'Total cost' + sym, 'Profit' + sym, 'Margin %', 'Markup %']
    csv_rows = [head]
    for r in rows:
        line = [r['line'], r['name'], percent(r['qty'], dp, typed=True, group=False)[0], a(r['cost'], True, False), a(r['price'], True, False)]
        if tax and inc:
            line.append(a(r['net'], False, False))
        line += [a(r['rev'], False, False), a(r['cost_t'], False, False), a(r['profit'], False, False), p(r['margin'], False), p(r['markup'], False)]
        csv_rows.append(line)
    total = ['Total', '', percent(tot_qty, dp, typed=True, group=False)[0], '', '']
    if tax and inc:
        total.append('')
    total += [a(tot_rev, False, False), a(tot_cost, False, False), a(tot_profit, False, False), p(tot_margin, False), p(tot_markup, False)]
    csv_rows.append(total)
    csv = '\r\n'.join(','.join(csv_cell(x) for x in row) for row in csv_rows) + '\r\n'
    pr = tot_profit < 0
    stats = [[f'{len(rows):,}', ('product' if len(rows) == 1 else 'products') + ', ' + percent(tot_qty, dp, typed=True)[0] + ' sold'],
             [a(tot_rev), 'Revenue before tax' if tax else 'Revenue'], [a(tot_cost), 'Total cost'],
             [a(-tot_profit if pr else tot_profit), 'Total loss' if pr else 'Total profit'],
             [p(tot_margin) + '%', 'Overall margin'], [p(tot_markup) + '%', 'Overall markup']]
    m_text, m_approx = percent(tot_margin, dp)
    avg_text, avg_approx = percent(average, dp)
    return {'name': c['name'], 'text': c['text'], 'tax': tax or '', 'inc': inc, 'rows': shown, 'stats': stats, 'csv': csv,
            'margin': m_text + '%', 'margin_approx': m_approx, 'average': avg_text + '%', 'average_approx': avg_approx,
            'profit': a(tot_profit), 'revenue': a(tot_rev)}


out = {
    'solver': [solver_case(c) for c in SOLVER],
    'target': [target_case(c) for c in TARGETS],
    'lists': [list_case(LISTS[0]), list_case(LISTS[1]), list_case(LISTS[2]), dict(list_case(LISTS[0], tax='20', inc=True), name='the example with 20% VAT')],
}
print(json.dumps(out, ensure_ascii=False, indent=1))
