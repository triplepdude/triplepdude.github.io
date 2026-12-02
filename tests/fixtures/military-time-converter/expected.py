"""Known answers for tests/tools/military-time-converter.test.js, worked out with Python's datetime,
zoneinfo, fractions and decimal, not by the page:

    python3 -I expected.py > expected.json

The conversions are read with datetime.strptime from a plain spelling of each test input, and the
spoken forms follow the rule in the page's guide (whole hours in hundreds, other times as two
numbers, a zero said on its own). Clock readings and zone examples come from the system's tz
database (tzdata 2026e or later), except Cuba's offset under tz 2026f, which is taken from the
STALE table of _tools/time-zone-converter.html: tz 2026f keeps Havana on UTC-4 from 1 November 2026
05:00 UTC to 14 March 2027 05:00 UTC, where older data gives UTC-5.
"""
import json
import zoneinfo
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction

UTC = timezone.utc
NY = zoneinfo.ZoneInfo('America/New_York')
NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
       'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
TENS = {2: 'twenty', 3: 'thirty', 4: 'forty', 5: 'fifty'}


def n(x):
    if x < 20:
        return NUM[x]
    t, u = divmod(x, 10)
    return TENS[t] + ('-' + NUM[u] if u else '')


def said(h, m, zero='zero'):
    if h == 0 and m == 0:
        return 'zero hundred'
    hw = 'zero zero' if h == 0 else (zero + ' ' + NUM[h] if h < 10 else n(h))
    if m == 0:
        return hw + ' hundred'
    return hw + ' ' + (zero + ' ' + NUM[m] if m < 10 else n(m))


def twelve(h, m):
    return datetime(2026, 1, 1, h % 24, m).strftime('%I:%M %p').lstrip('0')


# The day the main test runs on: Wednesday 2 December 2026, 14:35:07 in New York (UTC-5).
NOW = datetime(2026, 12, 2, 19, 35, 7, tzinfo=UTC)
TODAY = NOW.astimezone(NY).date()


def conv(typed, plain, fmt, zone=None, end=False):
    """typed: what the test types; plain + fmt: the same time as strptime reads it."""
    t = datetime.strptime(plain, fmt)
    h, m = t.hour, t.minute
    if end:                       # 2400: midnight at the end of the day
        h = 24
    mil = '%02d%02d' % (h, m)
    out = {'typed': typed, 'mil': mil + (zone or ''), 'h24': '%02d:%02d' % (h, m),
           'std': twelve(h, m), 'say': said(h, m) + (' ' + zone_name(zone) if zone else ' hours')}
    if (0 < h < 10) or (h and 0 < m < 10):
        out['oh'] = said(h, m, 'oh')
    wall = datetime.combine(TODAY, datetime.min.time()) + timedelta(hours=h, minutes=m)
    if zone in (None, 'J'):
        # Zulu at New York's offset on the test day (UTC-5 all of 2 December).
        z = wall.replace(tzinfo=NY).astimezone(UTC)
        out['zulu'] = z.strftime('%H%MZ')
        out['zuluNextDay'] = z.date() > TODAY
    elif zone == 'Z':
        loc = wall.replace(tzinfo=UTC).astimezone(NY)
        out['yours'] = loc.strftime('%H%M')
        out['yoursStd'] = twelve(loc.hour, loc.minute)
    else:
        off = ZONES[zone]
        z = wall - timedelta(minutes=off)
        out['zulu'] = z.strftime('%H%MZ')
        out['zuluNextDay'] = z.date() > TODAY
        loc = z.replace(tzinfo=UTC).astimezone(NY)
        out['yours'] = loc.strftime('%H%M')
    return out


# Letters: Bowditch (NGA Pub. 9) table 26 and NAVEDTRA 14269 appendix III; names as NATO spells them.
LETTERS = [('A', 'Alfa', 60), ('B', 'Bravo', 120), ('C', 'Charlie', 180), ('D', 'Delta', 240), ('E', 'Echo', 300),
           ('F', 'Foxtrot', 360), ('G', 'Golf', 420), ('H', 'Hotel', 480), ('I', 'India', 540), ('J', 'Juliett', None),
           ('K', 'Kilo', 600), ('L', 'Lima', 660), ('M', 'Mike', 720), ('N', 'November', -60), ('O', 'Oscar', -120),
           ('P', 'Papa', -180), ('Q', 'Quebec', -240), ('R', 'Romeo', -300), ('S', 'Sierra', -360), ('T', 'Tango', -420),
           ('U', 'Uniform', -480), ('V', 'Victor', -540), ('W', 'Whiskey', -600), ('X', 'X-ray', -660),
           ('Y', 'Yankee', -720), ('Z', 'Zulu', 0)]
ZONES = {l: o for l, _, o in LETTERS}


def zone_name(letter):
    return dict((l, nm) for l, nm, _ in LETTERS)[letter]


def off_text(o):
    if o is None:
        return 'local'
    if o == 0:
        return 'UTC+0'
    a = abs(o)
    return 'UTC' + ('+' if o > 0 else '−') + str(a // 60) + (':%02d' % (a % 60) if a % 60 else '')


# The examples in the page's zone table, each checked here in January and in July, or on the one
# date that fits "in winter" or "in summer" (which is January for Sydney and Auckland's summer).
EXAMPLES = {
    'A': ['Europe/Berlin@Jan', 'Africa/Lagos'], 'B': ['Europe/Berlin@Jul', 'Africa/Johannesburg'],
    'C': ['Europe/Moscow', 'Europe/Istanbul'], 'D': ['Asia/Dubai'], 'E': ['Asia/Karachi'], 'F': ['Asia/Dhaka'],
    'G': ['Asia/Bangkok', 'Asia/Ho_Chi_Minh'], 'H': ['Asia/Shanghai', 'Asia/Singapore', 'Australia/Perth'],
    'I': ['Asia/Tokyo', 'Asia/Seoul'], 'K': ['Australia/Sydney@Jul', 'Australia/Brisbane', 'Pacific/Guam'],
    'L': ['Australia/Sydney@Jan', 'Australia/Melbourne@Jan'], 'M': ['Pacific/Auckland@Jul', 'Pacific/Fiji'],
    'N': ['Atlantic/Cape_Verde', 'Atlantic/Azores@Jan'], 'O': ['Atlantic/South_Georgia', 'America/Noronha'],
    'P': ['America/Sao_Paulo', 'America/Argentina/Buenos_Aires'], 'Q': ['America/New_York@Jul', 'America/Puerto_Rico'],
    'R': ['America/New_York@Jan', 'America/Chicago@Jul'], 'S': ['America/Chicago@Jan', 'America/Denver@Jul'],
    'T': ['America/Denver@Jan', 'America/Phoenix', 'America/Los_Angeles@Jul'], 'U': ['America/Los_Angeles@Jan', 'America/Anchorage@Jul'],
    'V': ['America/Anchorage@Jan'], 'W': ['Pacific/Honolulu'], 'X': ['Pacific/Pago_Pago'],
    'Z': ['Europe/London@Jan', 'Atlantic/Reykjavik'],
}
DATES = {'Jan': datetime(2027, 1, 15, 12, tzinfo=UTC), 'Jul': datetime(2027, 7, 15, 12, tzinfo=UTC)}
for letter, zones in EXAMPLES.items():
    for z in zones:
        name, _, when = z.partition('@')
        for w in ([when] if when else ['Jan', 'Jul']):
            got = int(DATES[w].astimezone(zoneinfo.ZoneInfo(name)).utcoffset().total_seconds() // 60)
            assert got == ZONES[letter], (letter, z, got)


def clock(tz, iso, offset=None):
    t = datetime.fromisoformat(iso.replace('Z', '+00:00'))
    off = offset if offset is not None else int(t.astimezone(zoneinfo.ZoneInfo(tz)).utcoffset().total_seconds() // 60)
    loc = t + timedelta(minutes=off)
    letter, mid = '', []
    if off % 60 == 0 and -720 <= off <= 720:
        letter = [l for l, _, o in LETTERS if o == off][0]
    elif abs(off) % 60 == 30 and abs(off) < 720:
        # ACP 121(I), annex A to chapter 3, note 3: "For time midway between zones, both letters are
        # used." The zone nearer Greenwich is listed first.
        near = abs(off) // 60 * 60 * (1 if off > 0 else -1)
        mid = [[l for l, _, o in LETTERS if o == x][0] for x in (near, near + (60 if off > 0 else -60))]
    return {'tz': tz, 'utc': iso, 'local': loc.strftime('%H%M'), 'sec': loc.strftime(':%S'), 'zulu': t.strftime('%H%M'),
            'local24': loc.strftime('%H:%M:%S'), 'zulu24': t.strftime('%H:%M:%S'), 'offset': off_text(off), 'letter': letter,
            'mid': mid, 'midOffsets': [off_text(ZONES[x]) for x in mid],
            # ACP 121(I), annex A: "Letter N is also used to designate zone -13" (UTC+13).
            'n13': off == 780,
            'localDate': '%s %d %s %d' % (loc.strftime('%A'), loc.day, loc.strftime('%B'), loc.year),
            'zuluDate': '%s %d %s %d' % (t.strftime('%A'), t.day, t.strftime('%B'), t.year)}


def pay(a, b, fa='%H%M', fb='%H%M'):
    s, e = datetime.strptime(a.replace('2400', '0000'), fa), datetime.strptime(b.replace('2400', '0000'), fb)
    if b == '2400':
        e += timedelta(days=1)
    elif e < s:
        e += timedelta(days=1)
    mins = int((e - s).total_seconds() // 60)
    dec = Decimal(Fraction(mins, 60).numerator) / Decimal(Fraction(mins, 60).denominator)
    return {'in': a, 'out': b, 'minutes': mins, 'hm': '%d:%02d' % divmod(mins, 60),
            'dec': str(dec.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)), 'exact': Fraction(mins, 60) * 100 == int(Fraction(mins, 60) * 100)}


def stale(tz, iso, old, place):
    t = datetime.fromisoformat(iso.replace('Z', '+00:00'))
    new = int(t.astimezone(zoneinfo.ZoneInfo(tz)).utcoffset().total_seconds() // 60)
    assert new != old, (tz, iso)
    loc = t + timedelta(minutes=new)
    return {'tz': tz, 'utc': iso, 'old': old, 'new': new, 'local': loc.strftime('%H%M'), 'offset': off_text(new),
            'letter': [l for l, _, o in LETTERS if o == new][0], 'place': place}


out = {
    'now': NOW.isoformat().replace('+00:00', 'Z'),
    'conversions': [
        conv('1530', '15:30', '%H:%M'),
        conv('15:30', '15:30', '%H:%M'),
        conv('3:30 pm', '3:30 PM', '%I:%M %p'),
        conv('330p', '3:30 PM', '%I:%M %p'),
        conv('3.30 PM', '3:30 PM', '%I:%M %p'),
        conv('0000', '00:00', '%H:%M'),
        conv('2400', '00:00', '%H:%M', end=True),
        conv('1530 hours', '15:30', '%H:%M'),
        conv('noon', '12:00 PM', '%I:%M %p'),
        conv('midnight', '12:00 AM', '%I:%M %p'),
        conv('0605', '06:05', '%H:%M'),
        conv('2359', '23:59', '%H:%M'),
        conv('1000', '10:00', '%H:%M'),
        conv('12:30 am', '12:30 AM', '%I:%M %p'),
        conv('12 pm', '12 PM', '%I %p'),
        conv('0030', '00:30', '%H:%M'),
        conv('7:05 AM', '7:05 AM', '%I:%M %p'),
        conv('1:37 p.m.', '1:37 PM', '%I:%M %p'),
        conv('١٥٣٠', '15:30', '%H:%M'),
        conv('１５：３０', '15:30', '%H:%M'),
        conv('1530Z', '15:30', '%H:%M', zone='Z'),
        conv('2330R', '23:30', '%H:%M', zone='R'),
        conv('0900 Alpha', '09:00', '%H:%M', zone='A'),
        conv('1530 Juliett', '15:30', '%H:%M', zone='J'),
        # Minutes 01 to 09 after hours 10 to 23: "ten zero five", also "ten oh five".
        conv('1005', '10:05', '%H:%M'),
        conv('2108 hours', '21:08', '%H:%M'),
        # AM and PM with a space before the M: the M is not the zone letter Mike.
        conv('3:30 P M', '3:30 PM', '%I:%M %p'),
        conv('12 a m', '12 AM', '%I %p'),
        conv('3 p. m', '3 PM', '%I %p'),
        # Noon and midnight with a zone.
        conv('noon Z', '12:00 PM', '%I:%M %p', zone='Z'),
        conv('midnight Zulu', '12:00 AM', '%I:%M %p', zone='Z'),
    ],
    'hours': [{'id': '%02d00' % h, 'std': twelve(h, 0), 'mil': '%02d00' % h, 'say': said(h, 0) + ' hours'} for h in range(24)],
    'quarters': [{'hour': datetime(2026, 1, 1, h).strftime('%I %p').lstrip('0'), 'cells': ['%02d%02d' % (h, m) for m in (0, 15, 30, 45)]} for h in range(24)],
    'minutes': [{'m': m, 'dec': str((Decimal(m) / Decimal(60)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))} for m in range(1, 61)],
    'letters': [{'l': l, 'name': nm, 'offset': off_text(o)} for l, nm, o in LETTERS],
    'pay': [pay('0715', '1545'), pay('2200', '0630'), pay('0700', '1520'), pay('0000', '2400'), pay('0800', '0800'),
            pay('0659', '0700'), dict(pay('9:00 AM', '5:30 PM', '%I:%M %p', '%I:%M %p'), typedIn='9:00 am', typedOut='5:30 pm')],
    'clocks': [
        clock('America/New_York', '2026-12-02T19:35:07Z'),
        # Clock changes: the US, the EU, Australia (Sydney) and Chile (Santiago), a second either side.
        clock('America/New_York', '2027-03-14T06:59:59Z'), clock('America/New_York', '2027-03-14T07:00:00Z'),
        clock('America/New_York', '2027-11-07T05:59:59Z'), clock('America/New_York', '2027-11-07T06:00:00Z'),
        clock('Europe/Berlin', '2027-03-28T00:59:59Z'), clock('Europe/Berlin', '2027-03-28T01:00:00Z'),
        clock('Australia/Sydney', '2027-04-03T15:59:59Z'), clock('Australia/Sydney', '2027-04-03T16:00:00Z'),
        clock('America/Santiago', '2027-04-04T02:59:59Z'), clock('America/Santiago', '2027-04-04T03:00:00Z'),
        # Offsets that are not whole hours, or past UTC+12.
        clock('Asia/Kolkata', '2026-12-02T19:35:07Z'), clock('Asia/Kathmandu', '2026-12-02T19:35:07Z'),
        clock('Pacific/Chatham', '2026-12-02T19:35:07Z'), clock('Pacific/Kiritimati', '2026-12-02T19:35:07Z'),
        # Lord Howe Island moves its clocks by 30 minutes: UTC+11 in December, UTC+10:30 in June.
        clock('Australia/Lord_Howe', '2026-12-02T19:35:07Z'), clock('Australia/Lord_Howe', '2027-06-02T19:35:07Z'),
        clock('Europe/London', '2026-12-02T19:35:07Z'),
        # Half hours west of Greenwich, and UTC+13 (Tonga all year, New Zealand in summer).
        clock('America/St_Johns', '2026-12-02T19:35:07Z'), clock('Pacific/Tongatapu', '2026-12-02T19:35:07Z'),
        clock('Pacific/Auckland', '2026-12-02T19:35:07Z'),
        dict(clock('America/Havana', '2026-12-02T19:35:07Z', offset=-240), tz2026f=True),
    ],
    # Browsers whose time zone rules are older than tz 2026f: the offset such a browser gives (from the
    # STALE table of _tools/time-zone-converter.html) and the offset the page must show instead, which
    # the system's tz 2026e data already has for these zones. Moldova's older data moves its clocks an
    # hour early, at 00:00 UTC on the last Sundays of March and October.
    'stale': [stale(*x) for x in [
        ('America/Vancouver', '2026-12-02T19:35:07Z', -480, 'British Columbia'),
        ('America/Edmonton', '2026-12-02T19:35:07Z', -420, 'Alberta'),
        ('America/Inuvik', '2026-12-02T19:35:07Z', -420, 'the Northwest Territories'),
        ('America/Winnipeg', '2026-12-02T19:35:07Z', -360, 'Manitoba'),
        ('Africa/Casablanca', '2026-12-02T19:35:07Z', 60, 'Morocco'),
        ('Africa/El_Aaiun', '2026-12-02T19:35:07Z', 60, 'Western Sahara'),
        ('Europe/Chisinau', '2027-03-28T00:30:00Z', 180, 'Moldova'),
        ('Europe/Chisinau', '2027-10-31T00:30:00Z', 120, 'Moldova'),
    ]],
}
print(json.dumps(out, ensure_ascii=False, indent=1))
