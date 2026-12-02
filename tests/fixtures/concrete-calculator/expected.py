#!/usr/bin/env python3
"""Expected results for tests/tools/concrete-calculator.test.js, worked out with
exact fractions (fractions.Fraction) and, where a round pour needs π, with
mpmath at 60 digits, independently of the page's code.

  python3 -m pip install mpmath   (once)
  python3 expected.py > expected.json

Units are the exact international ones: 1 in = 0.0254 m, 1 ft = 12 in,
1 yd = 3 ft, so 1 yd³ = 27 ft³; 1 L = 0.001 m³; 1 lb = 0.45359237 kg. Bag
yields are the makers' stated figures: Quikrete Concrete Mix (No. 1101) 0.30,
0.375, 0.45 and 0.60 ft³ for 40, 50, 60 and 80 lb; Blue Circle Multi-Purpose
Concrete 0.01 m³ for 20 kg; Sakrete High-Strength Concrete Mix 0.012 m³ for
its 25 kg bag sold in Canada. Volumes are rounded once, halves away from zero: ft³ and yd³ to 2
decimal places, m³ to 3, trailing zeros dropped; weights to 1 place; money
keeps 2. Numbers of 1,000 and more are grouped with commas.
"""
import json
import math
from fractions import Fraction as F
import mpmath

mpmath.mp.dps = 60
PI = mpmath.pi
IN = F(254, 10000)          # metres
FT = 12 * IN
YD = 3 * FT
CM = F(1, 100)
FT3, YD3, L = FT ** 3, YD ** 3, F(1, 1000)
LB = F(45359237, 100000000)  # kg


def ft(feet=0, inches=0):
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


def P(x):
    return x if isinstance(x, PiSum) else PiSum(x)


def units(x, k):
    """x rounded to k decimals, halves away from zero, as an integer count of 10^-k."""
    if isinstance(x, PiSum) and x.p:
        v = x.mp() * 10 ** k
        n = int(mpmath.floor(abs(v) + mpmath.mpf(1) / 2))
        return -n if v < 0 else n
    if isinstance(x, PiSum):
        x = x.q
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
        sep = ' ' if comma else ','
        ip = '{:,}'.format(int(ip)).replace(',', sep)
    return ('−' if neg else '') + ip + ((',' if comma else '.') + fp if fp else '')


def ceil(x):
    if isinstance(x, PiSum) and x.p:
        return int(mpmath.ceil(x.mp()))
    x = P(x).q
    return -((-x.numerator) // x.denominator)


def vol(x):
    """A volume in m³ as the page writes it in ft³, yd³ and m³."""
    x = P(x)
    return {'ft3': fmt(x / FT3, 2), 'yd3': fmt(x / YD3, 2), 'm3': fmt(x, 3)}


def cyl(d, h):
    return PiSum(p=d * d / 4 * h)


out = {}

# ---- The example: a 12' × 10' × 4" patio and six 10" holes 30" deep, each with a 3½" square post. ----
slab = PiSum(ft(12) * ft(10) * ft(0, 4))
posts = (cyl(ft(0, 10), ft(0, 30)) - ft(0, F(7, 2)) ** 2 * ft(0, 30)) * 6
total = slab + posts
buy = total * F(11, 10)
yields = {'lb40': F(3, 10) * FT3, 'lb50': F(3, 8) * FT3, 'lb60': F(9, 20) * FT3, 'lb80': F(3, 5) * FT3, 'kg20': F(1, 100), 'kg25': F(12, 1000)}
weights = {'lb40': (40, 'lb'), 'lb50': (50, 'lb'), 'lb60': (60, 'lb'), 'lb80': (80, 'lb'), 'kg20': (20, 'kg'), 'kg25': (25, 'kg')}
sizes = {}
for k, y in yields.items():
    n = ceil(buy / y)
    w, wu = weights[k]
    sizes[k] = {'bags': str(n), 'weight': fmt(n * w, 1) + ' ' + wu, 'other': fmt(n * w * LB, 1) if wu == 'lb' else fmt(F(n * w) / LB, 1)}
out['example'] = {
    'slab': vol(slab), 'posts': vol(posts), 'total': vol(total), 'buy': vol(buy),
    'bags80_exact': fmt(buy / yields['lb80'], 2), 'bags40_exact': fmt(buy / yields['lb40'], 2), 'kg20_exact': fmt(buy / yields['kg20'], 2),
    'sizes': sizes,
}
# A 6 in patio instead of 4 in, as typed on a phone.
out['phone'] = vol(posts + ft(12) * ft(10) * ft(0, 6))
# The example plus a shed base of 8' × 6' 9" × 4", typed from the keyboard, and its 80 lb bags with 10% waste.
shed = total + ft(8) * ft(6, 9) * ft(0, 4)
out['keyboard'] = {'total': vol(shed), 'bags80': str(ceil(shed * F(11, 10) / yields['lb80']))}
# 1,25 m × 3 m × 12,5 cm, typed with decimal commas: 80 lb bags with 10% waste.
out['comma_bags80'] = str(ceil(F(125, 100) * 3 * F(125, 1000) * F(11, 10) / yields['lb80']))
# 50 round columns 10 in across and 4 ft high, the last one 5 ft.
out['columns50'] = vol(cyl(ft(0, 10), ft(4)) * 49 + cyl(ft(0, 10), ft(5)))

# ---- Every kind of pour, typed into the list in feet and inches. ----
kinds = {
    'footing_4': PiSum(ft(20) * ft(0, 16) * ft(0, 8) * 4),
    'wall': PiSum(ft(20) * ft(8) * ft(0, 8)),
    'column_4': cyl(ft(0, 10), ft(4)) * 4,
    'steps_landing': PiSum(ft(0, 7) * ft(0, 11) * ft(4) * F(3 * 4, 2) + ft(3) * ft(4) * (3 * ft(0, 7))),
    'steps': PiSum(ft(0, 7) * ft(0, 11) * ft(4) * F(3 * 4, 2)),
    'curb': PiSum(ft(60) * (ft(0, 6) * ft(0, 18) + ft(0, 24) * ft(0, 7))),
    'posts_round': (cyl(ft(0, 12), ft(0, 36)) - cyl(ft(0, 4), ft(0, 30))) * 4,
    'posts_none': cyl(ft(0, 12), ft(0, 48)) * 3,
    'slab_frac': PiSum(ft(12) * ft(10) * ft(0, F(9, 2))),
}
out['kinds'] = {k: vol(v) for k, v in kinds.items()}
# The square post of 3½ in is 3½·√2 ≈ 4.95 in across the corners: to the nearest 1/16 in, 4 15/16 in.
diag16 = int(mpmath.floor(mpmath.mpf(7) / 2 * mpmath.sqrt(2) * 16 + mpmath.mpf(1) / 2))
out['diag_sixteenths'] = diag16

# ---- Metric: 3.6 m × 3 m × 10 cm, and two columns 30 cm across and 1.2 m high. ----
out['metric'] = {
    'slab': vol(F(36, 10) * 3 * F(10, 100)),
    'columns': vol(cyl(F(30, 100), F(12, 10)) * 2),
    'example_total_m3': fmt(total, 3),
    'example_buy_m3': fmt(buy, 3),
    # 3,6 m × 3 m × 12,5 cm, written with a decimal comma.
    'comma_slab': fmt(F(36, 10) * 3 * F(125, 1000), 3, comma=True),
}

# ---- Bags of other yields for the example's 10% margin. ----
out['bags'] = {
    'y066': str(ceil(buy / (F(66, 100) * FT3))), 'y066_exact': fmt(buy / (F(66, 100) * FT3), 2),
    'l17': str(ceil(buy / (17 * L))), 'l17_exact': fmt(buy / (17 * L), 2),
    'other90': str(ceil(buy / (F(675, 1000) * FT3))), 'other90_exact': fmt(buy / (F(675, 1000) * FT3), 2),
    'other90_lb': fmt(ceil(buy / (F(675, 1000) * FT3)) * 90, 1), 'other90_kg': fmt(ceil(buy / (F(675, 1000) * FT3)) * 90 * LB, 1),
    'buy_L': fmt(buy / L, 1),
    'waste5_80': str(ceil(total * F(105, 100) / yields['lb80'])), 'waste0_80': str(ceil(total / yields['lb80'])),
    'buy5': vol(total * F(105, 100)), 'buy0': vol(total),
}

# ---- Bags against ready-mix: $6.98 a bag of 80 lb, ready-mix $165 a yard. ----
pb, rp, fee = F(698, 100), F(165), F(100)
n80 = ceil(buy / yields['lb80'])
b_per_yd3 = pb / F(3, 5) * 27                  # bags, per cubic yard
cost = {'bags': fmt(n80 * pb, 2, trim=False), 'b_per_yd3': fmt(b_per_yd3, 2, trim=False)}
buy_yd3 = buy / YD3
for name, mo in (('min1', F(1)), ('min3', F(3)), ('none', F(0))):
    order = buy_yd3 if buy_yd3.mp() >= mpmath.mpf(mo.numerator) / mo.denominator else PiSum(mo)
    rm = order * rp + fee
    diff = PiSum(n80 * pb) - rm
    # Where ready-mix becomes cheaper, with bags counted per part: bags cost b per yd³.
    b = b_per_yd3
    v1 = (rp * mo + fee) / b
    v = v1 if v1 <= mo else fee / (b - rp)
    cost[name] = {'rm': fmt(rm, 2, trim=False), 'diff': fmt(diff, 2, trim=False), 'even': fmt(v, 2),
                  'even_bags': str(units(v * 27 / F(3, 5), 0)), 'order': fmt(order, 2)}
# No fee and no minimum: ready-mix at $165 is cheaper at any size; at $400 bags stay cheaper.
rm0 = buy_yd3 * rp
cost['nofee'] = {'rm': fmt(rm0, 2, trim=False), 'diff': fmt(PiSum(n80 * pb) - rm0, 2, trim=False)}
cost['rm400'] = {'rm': fmt(buy_yd3 * 400 + fee, 2, trim=False), 'diff': fmt(buy_yd3 * 400 + fee - PiSum(n80 * pb), 2, trim=False)}
# The same bags against ready-mix priced per cubic metre: $216 a m³, the $100 fee and a 1 m³ minimum.
rp3, mo3 = F(216), F(1)
buy_m3 = buy
order3 = buy_m3 if buy_m3.mp() >= 1 else PiSum(mo3)
rm3 = order3 * rp3 + fee
b3 = pb / yields['lb80']                      # bags, per cubic metre
v1 = (rp3 * mo3 + fee) / b3
v3 = v1 if v1 <= mo3 else fee / (b3 - rp3)
cost['m3'] = {'rm': fmt(rm3, 2, trim=False), 'diff': fmt(PiSum(n80 * pb) - rm3, 2, trim=False), 'order': fmt(order3, 3),
              'even': fmt(v3, 3), 'even_bags': str(units(v3 / yields['lb80'], 0))}
out['cost'] = cost

# ---- Units: the example's lengths converted to metres and centimetres. ----
out['convert'] = {'slab': [fmt(ft(12) / 1, 4), fmt(ft(10), 4), fmt(ft(0, 4) / CM, 2)],
                  'posts': [fmt(ft(0, 10) / CM, 2), fmt(ft(0, 30) / CM, 2), fmt(ft(0, F(7, 2)) / CM, 2)]}
# 10 cm in inches, to the nearest 1/16: 3.937 in is 63 sixteenths.
out['cm10_sixteenths'] = units(F(10, 100) / IN * 16, 0)

print(json.dumps(out, indent=1, ensure_ascii=False, sort_keys=True))
