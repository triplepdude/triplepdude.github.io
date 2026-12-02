#!/usr/bin/env python3
"""Expected results for tests/tools/square-footage-calculator.test.js, worked
out with exact fractions (fractions.Fraction) and, where a circle needs π,
with mpmath at 60 digits, independently of the page's code.

  python3 -m pip install mpmath   (once)
  python3 expected.py > expected.json

Units are the exact international ones: 1 in = 0.0254 m, 1 ft = 12 in,
1 yd = 3 ft, 1 acre = 43,560 sq ft, 1 ha = 10,000 m². Areas are rounded once,
halves away from zero: sq ft, m² and sq yd to 2 decimal places, acres and
hectares to 4, and trailing zeros dropped; money keeps 2 decimals. Numbers of
1,000 and more are grouped with commas.
"""
import json
from fractions import Fraction as F
import mpmath

mpmath.mp.dps = 60
PI = mpmath.pi
IN = F(254, 10000)          # metres
FT = 12 * IN
YD = 3 * FT
SQFT = FT * FT
SQYD = YD * YD
ACRE = 43560 * SQFT
HA = F(10000)


def ft(feet=0, inches=0):
    """A length in metres from feet and inches (each may be a Fraction)."""
    return F(feet) * FT + F(inches) * IN


class PiSum:
    """q + p·π with exact rationals; evaluated with mpmath only to round."""
    def __init__(self, q=F(0), p=F(0)):
        self.q, self.p = F(q), F(p)

    def __add__(self, o):
        o = o if isinstance(o, PiSum) else PiSum(o)
        return PiSum(self.q + o.q, self.p + o.p)

    def __sub__(self, o):
        o = o if isinstance(o, PiSum) else PiSum(o)
        return PiSum(self.q - o.q, self.p - o.p)

    def __mul__(self, k):
        return PiSum(self.q * k, self.p * k)

    def __truediv__(self, k):
        return PiSum(self.q / k, self.p / k)

    def mp(self):
        return mpmath.mpf(self.q.numerator) / self.q.denominator + mpmath.mpf(self.p.numerator) / self.p.denominator * PI


def units(x, k):
    """x rounded to k decimals, halves away from zero, as an integer count of 10^-k."""
    if isinstance(x, PiSum) and x.p:
        x = x.mp()
    if isinstance(x, mpmath.mpf):
        v = x * 10 ** k
        n = int(mpmath.floor(abs(v) + mpmath.mpf(1) / 2))
        return -n if v < 0 else n
    if isinstance(x, PiSum):
        x = x.q
    if not isinstance(x, F):
        x = F(x)
    n = (abs(x) * 10 ** k + F(1, 2)).__floor__()
    return -n if x < 0 else n


def fmt(x, k=2, trim=True, group=True, comma=False):
    u = units(x, k)
    neg, u = u < 0, abs(u)
    ip, fp = str(u // 10 ** k), (str(u % 10 ** k).rjust(k, '0') if k else '')
    if trim:
        fp = fp.rstrip('0')
    if group:
        sep = '\u00a0' if comma else ','
        ip = '{:,}'.format(int(ip)).replace(',', sep)
    return ('−' if neg else '') + ip + ((',' if comma else '.') + fp if fp else '')


def area_texts(a_m2, comma=False):
    """The total as the page shows it: sq ft, m², sq yd, acres, ha."""
    def conv(f):
        return a_m2 / f if isinstance(a_m2, PiSum) else F(a_m2) / f
    return {
        'sqft': fmt(conv(SQFT), 2, comma=comma), 'sqm': fmt(conv(F(1)), 2, comma=comma),
        'sqyd': fmt(conv(SQYD), 2, comma=comma), 'acre': fmt(conv(ACRE), 4, comma=comma),
        'ha': fmt(conv(HA), 4, comma=comma),
    }


def rect(l, w):
    return PiSum(l * w)


def heron(a, b, c):
    s = (a + b + c) / 2
    v = s * (s - a) * (s - b) * (s - c)
    return mpmath.sqrt(mpmath.mpf(v.numerator) / v.denominator)


out = {}

# ---- The example: 15' 6" × 12', an L of 12' × 10' and 6' × 4' 6", less a 6' × 3' island. ----
living, kitchen, island = ft(15, 6) * ft(12), ft(12) * ft(10) + ft(6) * ft(4, 6), ft(6) * ft(3)
total = living + kitchen - island
out['example'] = {
    'living': fmt(living / SQFT), 'kitchen': fmt(kitchen / SQFT), 'island': fmt(island / SQFT),
    'total': area_texts(total),
    'living_m2': fmt(living), 'kitchen_m2': fmt(kitchen), 'island_m2': fmt(island),
}
buy = total * F(110, 100)
cov = F(234, 10) * SQFT
boxes = -((-buy) // cov)                       # ceiling
price = F(349, 100)                            # per sq ft
out['cost'] = {
    'buy': fmt(buy / SQFT), 'boxes': str(boxes), 'exact_boxes': fmt(buy / cov), 'covered': fmt(boxes * cov / SQFT),
    'left': fmt((boxes * cov - buy) / SQFT),
    'cost_area': fmt(buy / SQFT * price, 2, trim=False), 'cost_boxes': fmt(boxes * cov / SQFT * price, 2, trim=False),
    # 346.5 sq ft × 3.49 = 1,209.285 exactly: a half, which floating point gets wrong.
    'cost_area_raw': str(buy / SQFT * price),
    'per_box': fmt(boxes * F(5299, 100), 2, trim=False),
    'sqyd': fmt(buy / SQYD), 'cost_sqyd': fmt(buy / SQYD * F(2999, 100), 2, trim=False), 'cost_sqyd_raw': str(buy / SQYD * F(2999, 100)),
}
cov_m2 = F(222, 100)
bm = -((-buy) // cov_m2)
out['cost_metric_box'] = {'boxes': str(bm), 'exact_boxes': fmt(buy / cov_m2), 'buy_m2': fmt(buy), 'covered': fmt(bm * cov_m2), 'left': fmt(bm * cov_m2 - buy)}

# ---- Every shape, typed into one area of a list in feet and inches. ----
shapes = {
    'square_12': PiSum(ft(12) ** 2),
    'circle_d10': PiSum(p=ft(10) ** 2 / 4),
    'circle_r7_3': PiSum(p=ft(7, 3) ** 2),
    'tri_12_8': PiSum(ft(12) * ft(8) / 2),
    'tri_3_4_5': PiSum(ft(3) * ft(4) / 2),
    'trap_10_6_5': PiSum((ft(10) + ft(6)) / 2 * ft(5)),
    'ring_16_10': PiSum(p=(ft(16) ** 2 - ft(10) ** 2) / 4),
    'border_12_9_8_5': PiSum(ft(12) * ft(9) - ft(8) * ft(5)),
    'semicircle_3': PiSum(p=ft(3) ** 2 / 2),
    'sector_4_6_120': PiSum(p=ft(4, 6) ** 2 * F(120, 360)),
    'l_fractions': PiSum(ft(20, F(9, 2)) * ft(11, F(39, 4)) + ft(7, F(3, 8)) * ft(5, F(33, 16))),
}
out['shapes'] = {k: fmt(v / SQFT) for k, v in shapes.items()}
# Heron with three sides of 8, 9 and 10 ft: √1169.4375 sq ft.
out['shapes']['tri_8_9_10'] = fmt(heron(F(8), F(9), F(10)), 2)
out['shapes']['tri_8_9_10_digits'] = mpmath.nstr(heron(F(8), F(9), F(10)), 20)
# The L-shape's parts, as the formula shows them in decimal feet (4 places).
out['l_parts'] = [fmt(F(20) + F(9, 2) / 12, 4), fmt(F(11) + F(39, 4) / 12, 4), fmt(F(7) + F(3, 8) / 12, 4), fmt(F(5) + F(33, 16) / 12, 4)]

# ---- An acre and a hectare. ----
out['acre_side'] = area_texts(ft(F(20871, 100)) ** 2)
out['hectare'] = area_texts(F(100) * F(100))

# ---- A list in metres typed with decimal commas (de-DE): 4,2 × 3,65 plus 2,5 × 1,2. ----
dm = F(42, 10) * F(365, 100) + F(25, 10) * F(12, 10)
out['metric_comma'] = {'room': fmt(F(42, 10) * F(365, 100), comma=True), 'total': area_texts(dm, comma=True)}

# ---- Converting the example's lengths. ----
out['convert'] = {
    'm': [fmt(ft(15, 6) / 1, 4), fmt(ft(4, 6), 4)],
    'cm': [fmt(ft(15, 6) * 100, 2), fmt(ft(12) * 100, 2)],
    'in': ['186', '144'],
    'yd': [fmt(ft(15, 6) / YD, 4), fmt(ft(12) / YD, 4)],
    'yd_exact': [ft(15, 6) / YD == F(units(ft(15, 6) / YD, 4), 10 ** 4), ft(12) / YD == F(units(ft(12) / YD, 4), 10 ** 4)],
}

# ---- Review additions. ----
# English page, 10 ft by 15,5 ft (a decimal comma), then the list switched to metres:
# 10 ft is exactly 3.048 m, written "3,0480" so that it cannot read as 3048.
out['comma_units'] = {'sqft': fmt(ft(10) * ft(F(31, 2)) / SQFT), 'sqm': fmt(ft(10) * ft(F(31, 2)), comma=True),
                      'l_m': fmt(ft(10), 4, trim=False, comma=True), 'w_m': fmt(ft(F(31, 2)), 4, comma=True)}
# The German list above with its second length changed to 1,234 (1.234 m there), opened
# from its link in an English browser, where "1,234" alone would be 1234.
out['link_locale'] = {'sqm': fmt(F(42, 10) * F(365, 100) + F(1234, 1000) * F(12, 10), comma=True)}
# Exact values (metres, as n/d) of lengths the parser takes, for the module check.
out['parse_more'] = {t: '{}/{}'.format(v.numerator, v.denominator) for t, v in [
    ("12' 11.99\"", ft(12, F(1199, 100))), ('1 m 999 mm', F(1999, 1000)), ("11' 11 15/16\"", ft(11, F(191, 16))),
    ('12,', F(12)), ('5/16˝', F(5, 16) * IN)]}
# The example's first area set to 12 by 10 (feet), removed, the list switched to metres,
# then Undo: the area comes back as 3.6576 m by 3.048 m.
out['undo_units'] = {'area_m2': fmt(ft(12) * ft(10)), 'l_m': fmt(ft(12), 4), 'w_m': fmt(ft(10), 4),
                     'list_m2': fmt(ft(12) * ft(10) + kitchen - island)}
# The example with an empty waste box (no waste), 23.4 sq ft boxes at 3.49 per sq ft.
nw_boxes = -((-total) // cov)
out['no_waste'] = {'buy': fmt(total / SQFT), 'boxes': str(nw_boxes), 'cost_area': fmt(total / SQFT * price, 2, trim=False),
                   'cost_boxes': fmt(nw_boxes * cov / SQFT * price, 2, trim=False)}

# ---- Digits of π and of 25π for the module check. ----
# floor(π × 10^60): π lies between this and one more, over 10^60.
out['pi60'] = str(int(mpmath.floor(PI * mpmath.mpf(10) ** 60)))
out['pi25_10'] = fmt(PiSum(p=F(25)), 10)
out['pi25_30'] = fmt(PiSum(p=F(25)), 30)

print(json.dumps(out, ensure_ascii=False, indent=1, sort_keys=True))
