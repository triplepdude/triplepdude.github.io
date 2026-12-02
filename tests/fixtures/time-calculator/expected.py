"""Known answers for tests/tools/time-calculator.test.js, worked out here with
exact fractions and Python's zoneinfo, never with the page or the browser:

  zic -d ZONEINFO africa antarctica asia australasia europe northamerica \
      southamerica etcetera backward          (tzdata2026f.tar.gz from IANA)
  python3 -I expected.py ZONEINFO > expected.json

Durations are fractions of a second. Rounding is to the nearest unit with
halves away from zero (decimal.ROUND_HALF_UP), and text is written the way the
page states it shows results: h:mm, h:mm:ss, words, at most four decimals.
"""
import json, sys, zoneinfo
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction as F

zoneinfo.reset_tzpath([sys.argv[1]])
UTC = timezone.utc
H, M, D = 3600, 60, 86400
MINUS = '−'


def rnd(x):
    """A fraction to a whole number, halves away from zero."""
    return int((Decimal(x.numerator) / Decimal(x.denominator)).quantize(Decimal(1), rounding=ROUND_HALF_UP)) if x.denominator > 1 else int(x)


def group(n):
    return f'{n:,}'


def hm(sec, ms=False):
    r = rnd(sec)
    a = abs(r)
    sign = MINUS if r < 0 else ''
    if ms:
        return f'{sign}{a // 60}:{a % 60:02d}'
    h, m, s = a // H, a % H // M, a % M
    return f'{sign}{h}:{m:02d}' + (f':{s:02d}' if s else '')


def hms(sec):
    r = rnd(sec)
    a = abs(r)
    return f'{MINUS if r < 0 else ""}{a // H}:{a % H // M:02d}:{a % M:02d}'


def words(sec):
    r = rnd(sec)
    a = abs(r)
    out = []
    for size, one in ((D, 'day'), (H, 'hour'), (M, 'minute'), (1, 'second')):
        n = a // size if size == D else a % (D if size == H else H if size == M else M) // size
        if n:
            out.append(f'{group(n)} {one}' + ('' if n == 1 else 's'))
    return (MINUS if r < 0 else '') + ' '.join(out) if out else '0 minutes'


def dec(x, k=4):
    """At most k decimals; '≈ ' in front when x does not end within k places."""
    q = Decimal(x.numerator) / Decimal(x.denominator) if x.denominator > 1 else Decimal(x.numerator)
    exact = (x * 10 ** k).denominator == 1
    v = q.quantize(Decimal(1).scaleb(-k), rounding=ROUND_HALF_UP)
    whole, _, frac = f'{abs(v):f}'.partition('.')
    frac = frac.rstrip('0')
    text = group(int(whole)) + ('.' + frac if frac else '')
    if v < 0 and (int(whole) or frac):
        text = MINUS + text
    return ('' if exact else '≈ ') + text


def totals(sec, ms=False):
    return {'main': hm(sec, ms), 'words': words(sec), 'hms': hms(sec), 'dec': dec(sec / H),
            'min': dec(sec / M), 'sec': dec(sec), 'seconds': str(sec)}


# ---------- Sums: each case lists its lines and their values, worked out by hand ----------
h = lambda x: F(x) * H
m = lambda x: F(x) * M
sums = {
    # 1:45 + 2h 30m + 1.5 h - 15 min
    'default': h(1) + m(45) + h(2) + m(30) + h('1.5') - m(15),
    # 1:45, 1h 45m, 1.75 h, 105 min, 01:45:30, 2d 3h, 45 s, 1,5 h
    'formats': 4 * (h(1) + m(45)) + (h(1) + m(45) + 30) + (2 * D + h(3)) + 45 + h('1.5'),
    # (7 × 8:15 - 0:45) × 2 ÷ 4
    'muldiv': (7 * (h(8) + m(15)) - m(45)) * 2 / 4,
    # 1:00 ÷ 7
    'seventh': h(1) / 7,
    # 1 s ÷ 2 and its negative: halves round away from zero
    'half': F(1, 2),
    'neghalf': -F(1, 2),
    # 0.1 h + 0.2 h (0.1 + 0.2 is not 0.3 in floating point)
    'tenths': h('0.1') + h('0.2'),
    # 0:30 - 1:45
    'negative': m(30) - (h(1) + m(45)),
    # 999,999,999,999 h, the largest whole number of hours a line takes
    'big': h(999999999999),
    # 3:45 + 4:10 + 2:58 read as minutes and seconds
    'songs': (m(3) + 45) + (m(4) + 10) + (m(2) + 58),
    # English: 1,234 h + 0,500 h + 22,50 (1,234 groups thousands; the others have a decimal comma)
    'en_commas': h(1234) + h('0.5') + h('22.5'),
    # German: 1,234 h + 0,500 h + 22,50 + 1.000,5 min (every comma is a decimal comma)
    'de_commas': h('1.234') + h('0.5') + h('22.5') + m('1000.5'),
    # Arabic-Indic 1:45, full-width 1:45, Arabic decimal separator 1.5 h, Arabic thousands separator 1234 min
    'digits': 2 * (h(1) + m(45)) + h('1.5') + m(1234),
    # The pasted sheet: 8:15 + 7:45:30 + 7.5 - 0:30 (Hours heading, n/a, 9:30 AM and the Total row skipped)
    'paste': h(8) + m(15) + (h(7) + m(45) + 30) + h('7.5') - m(30),
    # German paste: 7,5 + 8,25 + 0,75
    'paste_de': h('7.5') + h('8.25') + h('0.75'),
    # Keyboard flow: 1:45 - 0:20, × 3, + 2h 5m
    'keys': (h(1) + m(45) - m(20)) * 3 + h(2) + m(5),
    # Copied values: 0:30 - 1:45 - (1 s ÷ 3) + 1000 h
    'copyround': m(30) - (h(1) + m(45)) - F(1, 3) + h(1000),
}
out = {'sums': {k: totals(v, ms=(k == 'songs')) for k, v in sums.items()}}


# ---------- A clock time plus a duration, without a date ----------
def clock12(sec):
    hh, mm, ss = sec // H, sec % H // M, sec % M
    return f'{hh % 12 or 12}:{mm:02d}' + (f':{ss:02d}' if ss else '') + (' AM' if hh < 12 else ' PM')


def clock24(sec):
    return f'{sec // H:02d}:{sec % H // M:02d}' + (f':{sec % M:02d}' if sec % M else '')


def day_word(n):
    return {0: 'the same day', 1: 'the next day', -1: 'the day before'}.get(n) or f'{group(abs(n))} days ' + ('later' if n > 0 else 'earlier')


plain = {}
base = datetime(2001, 1, 1)
for name, start, total, fmt in [
    ('late', 23 * H + 30 * M, 2 * H + 45 * M, 12),          # 11:30 PM + 2:45
    ('early', 1 * H, -3 * H, 12),                            # 1:00 AM - 3 h
    ('shifts', 9 * H, 5 * (8 * H + 15 * M), 12),             # 9:00 AM + 8:15 × 5
    ('h24', 23 * H + 30 * M, 2 * H + 45 * M, 24),            # 23:30 + 2:45
    ('noon', 12 * H, -(12 * H + 1), 12),                     # 12:00 PM - 12:00:01
]:
    t = base + timedelta(seconds=start + total)
    days = (t.date() - base.date()).days
    sec = t.hour * H + t.minute * M + t.second
    plain[name] = {'time': (clock12 if fmt == 12 else clock24)(sec), 'day': day_word(days)}
out['plain'] = plain


# ---------- With a date: elapsed time in the visitor's own time zone ----------
MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']


def long_date(d):
    return f'{d.strftime("%A")}, {MONTHS[d.month - 1]} {d.day}, {d.year}'   # en-US writes the month first


def off_text(td):
    s = int(td.total_seconds())
    if not s:
        return 'UTC'
    a = abs(s)
    return 'UTC' + ('+' if s > 0 else MINUS) + str(a // H) + (f':{a % H // M:02d}' if a % H else '')


def amount(s):
    a, parts = abs(s), []
    if a // H:
        parts.append(f'{a // H} hour' + ('' if a // H == 1 else 's'))
    if a % H // M:
        parts.append(f'{a % H // M} minute' + ('' if a % H // M == 1 else 's'))
    return ' '.join(parts)


def changes(zone, a, b):
    """Clock changes between two instants, found minute by minute."""
    z, found, t = zoneinfo.ZoneInfo(zone), [], a
    prev = t.astimezone(z).utcoffset()
    while t < b:
        n = min(t + timedelta(minutes=1), b)
        o = n.astimezone(z).utcoffset()
        if o != prev:
            old_wall = (n.replace(tzinfo=None) + prev)
            found.append({'at': clock12(old_wall.hour * H + old_wall.minute * M), 'date': long_date(old_wall),
                          'dir': 'forward' if o > prev else 'back', 'amount': amount(int((o - prev).total_seconds()))})
            prev = o
        t = n
    return found


dated = {}
for name, zone, ymd, hms_, total, fold in [
    ('ny_back', 'America/New_York', (2027, 11, 7), (1, 30, 0), H, 0),
    ('ny_back_second', 'America/New_York', (2027, 11, 7), (1, 30, 0), H, 1),
    ('ny_forward', 'America/New_York', (2027, 3, 14), (1, 0, 0), 2 * H, 0),
    ('ny_skipped', 'America/New_York', (2027, 3, 14), (2, 30, 0), 0, 0),
    ('berlin_back', 'Europe/Berlin', (2026, 10, 25), (1, 30, 0), 2 * H, 0),
    ('sydney_forward', 'Australia/Sydney', (2026, 10, 4), (1, 30, 0), H, 0),
    ('lord_howe', 'Australia/Lord_Howe', (2026, 10, 4), (1, 30, 0), H, 0),
    ('santiago', 'America/Santiago', (2026, 9, 5), (23, 30, 0), H, 0),
    ('havana', 'America/Havana', (2026, 11, 1), (0, 30, 0), 2 * H, 0),
    ('kolkata', 'Asia/Kolkata', (2026, 12, 31), (23, 0, 0), 2 * H, 0),
    ('ny_year', 'America/New_York', (2026, 1, 1), (0, 0, 0), 8760 * H, 0),
    ('link', 'America/New_York', (2027, 11, 6), (22, 15, 0), 28 * H + 30 * M, 0),
    ('london', 'Europe/London', (2027, 3, 27), (23, 30, 0), 2 * H, 0),
]:
    z = zoneinfo.ZoneInfo(zone)
    wall = datetime(*ymd, *hms_, fold=fold)
    start = wall.replace(tzinfo=z)
    t0 = start.astimezone(UTC)
    # A wall time that does not exist: fold=0 uses the offset before the change, as the page does.
    skipped = t0.astimezone(z).replace(tzinfo=None) != wall
    repeated = datetime(*ymd, *hms_, fold=1).replace(tzinfo=z).utcoffset() != datetime(*ymd, *hms_, fold=0).replace(tzinfo=z).utcoffset() and not skipped
    t1 = t0 + timedelta(seconds=total)
    end = t1.astimezone(z)
    naive = wall + timedelta(seconds=total)
    lo, hi = min(t0, t1), max(t0, t1)
    o0, o1 = t0.astimezone(z).utcoffset(), end.utcoffset()
    dated[name] = {
        'zone': zone, 'date': '%04d-%02d-%02d' % ymd, 'start': clock12(hms_[0] * H + hms_[1] * M + hms_[2]),
        'time': clock12(end.hour * H + end.minute * M + end.second), 'day': long_date(end),
        'off0': off_text(o0), 'off1': off_text(o1), 'skipped': skipped, 'repeated': repeated,
        'start_read': clock12(t0.astimezone(z).hour * H + t0.astimezone(z).minute * M),
        'naive': clock12(naive.hour * H + naive.minute * M + naive.second), 'naive_day': long_date(naive),
        'shift': int(((end.replace(tzinfo=None) - naive).total_seconds())),
        'changes': changes(zone, lo, hi),
        # British order, for a visitor whose region writes the day first: Sunday 28 March 2027 at 02:30.
        'day_gb': f'{end.strftime("%A")} {end.day} {MONTHS[end.month - 1]} {end.year}', 'time24': clock24(end.hour * H + end.minute * M),
    }
out['dated'] = dated
print(json.dumps(out, indent=1, ensure_ascii=False))
