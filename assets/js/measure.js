/*
 * TTMeasure: exact lengths, areas and volumes for the measuring calculators
 * (window.TTMeasure). No dependencies, no DOM and nothing that belongs to one
 * page: each page keeps its own interface code and wording.
 *
 * Load it where it is needed:
 *   <script src="{{ '/assets/js/measure.js' | relative_url }}"></script>
 *
 * EXACT NUMBERS
 *   A rational is { n, d }: BigInt numerator and denominator, d > 0, in lowest
 *   terms. A length is a rational number of metres, an area of square metres
 *   and a volume of cubic metres. Every unit is an exact rational multiple of
 *   these (UNITS below), so conversions never round:
 *     1 in = 2.54 cm, 1 ft = 12 in = 0.3048 m, 1 yd = 3 ft = 0.9144 m,
 *     1 acre = 43,560 sq ft = 4,046.8564224 m², 1 ha = 10,000 m²,
 *     1 yd³ = 27 ft³ = 0.764554857984 m³, 1 L = 0.001 m³.
 *
 * HOW π (AND SQUARE ROOTS) ENTER
 *   An area or volume is an "exact sum" { q, p, r }: q + p·π + Σ c·√s, where q,
 *   p and each c are rationals and r = [{ c, s }] holds the root terms (s a
 *   whole number above 1 with no small square factor, sorted, no repeats). π
 *   stays a symbol: a circle 10 ft across has the exact area 25π sq ft. Roots
 *   come only from a triangle given by its three sides (Heron's formula). A sum
 *   whose π and root parts are zero is returned as a plain rational, so
 *   isRational() tells whether a result is exact.
 *   Nothing is evaluated until a value is rounded (round, format, floor, ceil,
 *   cmp, sign). Then π and each root are bounded between two decimals of
 *   places + 20 digits (24 digits for floor, ceil, cmp and sign; π from
 *   Machin's formula, roots from an integer square root), which gives an
 *   interval holding the true value. When both ends of
 *   the interval round to the same digits, those are the correctly rounded
 *   digits; if not, the bounds get twice the digits, up to 2,560, and it is
 *   tried again. So every digit shown is right for any number of places,
 *   unless a value lies within 10^-2560 of a halfway point, where the middle of
 *   the interval is rounded instead.
 *
 * API (every function also takes an exact sum where a rational is shown,
 * unless it says "rational", and a whole Number or BigInt as a rational;
 * results are rationals whenever they can be)
 *   Q(n[, d])                 rational n/d from integers (Number or BigInt)
 *   dec('12.5')               rational from a plain decimal string ("-0.125")
 *   add(a, b) sub(a, b) neg(a)
 *   mul(a, b)                 at least one of a and b must be rational
 *   div(a, b)                 b must be a rational other than 0
 *   pi(k)                     k·π for a rational k (pi() is π)
 *   sqrt(a)                   √a for a rational a >= 0, simplified
 *   isRational(x)             true for a rational
 *   cmp(a, b) -> -1|0|1   sign(a) -> -1|0|1   floor(a), ceil(a) -> BigInt
 *   bounds(x, digits) -> [lo, hi]   rationals with lo <= x <= hi
 *   toNumber(x)               nearest double: for drawing, never for results
 *
 *   UNITS.length / .area / .volume: null-prototype tables of
 *     { factor (rational, in metres, m² or m³), symbol, name }
 *     length: in ft yd m cm mm   area: sqin sqft sqyd acre sqmm sqcm sqm ha
 *     volume: in3 ft3 yd3 cm3 m3 L
 *   toUnit(x, kind, unit)      x (metres, m² or m³) in that unit
 *   fromUnit(x, kind, unit)    the reverse; kind is 'length', 'area' or 'volume'
 *                              (an unknown kind or unit throws a RangeError)
 *
 *   round(x, places) -> { units, places, exact }
 *     x rounded to places decimals (0 to 40), halves away from zero. units is
 *     a BigInt count of 10^-places; exact is true when nothing was lost.
 *   format(x, options) -> { text, exact }
 *     options: places (default 2); trim (default true: drop trailing zeros);
 *     comma (default false: write a decimal comma, and group with no-break
 *     spaces instead of commas); group (default true); minus (default "−",
 *     U+2212). Never writes "-0", NaN, Infinity or exponents.
 *   feetInches(length, options) -> { text, exact, feet, inches, num, den }
 *     A length (metres) to the nearest 1/16 in (options.denominator: 2 to 64),
 *     halves away from zero, carrying 12 in into a foot: "12 ft 6½ in",
 *     "6 3/16 in", "12 ft". options.marks: "12' 6½"" instead (which parseLength
 *     reads back); options.inchesOnly: "150½ in". ½ ¼ ¾ and eighths are
 *     written as single characters, sixteenths and finer as "3/16". For a
 *     negative length the text starts with "−" and feet is negative (or 0),
 *     while inches, num and den give the size of the rest.
 *
 *   parseNumber(text, options) -> null | { value, kind, comma, point, grouped,
 *                                 ambiguous, symbol, symbolAfter } | { error, message }
 *     One number: 12, 12.5, 12,5, 1,250.5, 1.250,5, 3/4, ¾, 6 1/2, 6-1/2, 6½.
 *     options: decimalComma (how "1,234" reads: true → 1.234, false → 1234);
 *     signed (accept a leading minus); percent (accept a trailing %); degrees
 *     (a trailing °); currency (a leading or trailing $ £ € ¥ ₹, returned as
 *     symbol); max (longest text, default 60). kind is 'int', 'dec', 'frac'
 *     or 'mixed'; comma/point tell which decimal mark was read; grouped that a
 *     thousands separator was read; ambiguous that the number looked like
 *     "1,234", which decimalComma decided (show the visitor how it was read).
 *     "12." and "12," read as 12: a number still being typed. Errors are
 *     those of parseLength below that can apply to one number, with messages
 *     that do not speak of lengths ("This cannot be negative.").
 *   parseLength(text, options) -> null | { value, parts, plain, comma, point,
 *                                 grouped, ambiguous, system } | { error, message }
 *     A length in metres from the forms people type: 12, 12.5, 12' 6",
 *     12 ft 6 in, 12'6-1/2", 12'-6", 12' 6 (inches after feet), 6 1/2", 6½",
 *     ¾, 3 m 20 cm, 350 cm, 4 yd, with ′ ″ ’ ” marks, '' for inches, a
 *     decimal comma, thousands separators and Arabic-Indic, Persian,
 *     Devanagari, Bengali or full-width digits. options: unit (the unit of a
 *     bare number: 'ft' (default), 'in', 'yd', 'm', 'cm' or 'mm'),
 *     decimalComma, max (default 60). parts: [{ value (rational, in that
 *     unit), unit, kind }] in the order typed; plain: a whole number with no
 *     unit, separator or fraction, read in options.unit; system: 'imperial' or
 *     'metric'.
 *     Errors (code: when): long (text over max), chars (a character that is no
 *     part of a length, such as ² or a tab), times (12 x 10: two lengths),
 *     negative, number (no number where one belongs), big (over 15 digits),
 *     slash (5//8, 1/2/3), zero (1/0), mixed (6 5/4: the fraction of a mixed
 *     number must be below 1), unit (12 6 or 12-6: a second number with no
 *     unit), word (an unknown unit word), system (feet with metres), repeat
 *     (12' 6" 3": a unit twice), order (6" 12': smaller unit first), part
 *     (12.5' 6": only the last part may have a decimal or fraction), over
 *     (12' 13", 1 m 150 cm, or 1'234 written with a Swiss thousands mark: a
 *     part must be less than one of the unit before it). message is an
 *     English sentence for the visitor.
 *
 *   area.rectangle(l, w)  area.square(s)  area.lShape(la, wa, lb, wb) (two
 *     rectangles that do not overlap)  area.circle(diameter)
 *     area.circleRadius(r)  area.triangle(base, height)
 *     area.triangleSides(a, b, c) (null when the sides make no triangle)
 *     area.trapezoid(a, b, height) (a and b the parallel sides)
 *     area.ring(outerDiameter, innerDiameter) (null unless inner < outer)
 *     area.border(outerL, outerW, innerL, innerW) (a rectangular border; null
 *     unless the inner rectangle fits inside and is smaller)
 *     area.sector(radius, degrees) (degrees rational, 0 < degrees <= 360, else
 *     null; 180 is a semicircle)
 *   volume.slab(l, w, thickness)  volume.footing(l, w, depth)
 *     volume.wall(l, height, thickness)  volume.prism(area, length)
 *     volume.cylinder(diameter, height)  volume.tube(outerD, innerD, height)
 *     (null unless inner < outer)  volume.steps(count, rise, run, width
 *     [, platform]) (a solid flight: step k from the bottom is k rises tall and
 *     one run deep; platform is the depth of a landing at the top, as tall as
 *     the flight)  volume.curbGutter(length, curbDepth, curbHeight,
 *     gutterWidth, flagThickness) (curb section curbDepth × curbHeight plus
 *     gutter flag gutterWidth × flagThickness)  volume.postHoles(count,
 *     holeDiameter, holeDepth, post, postSize, postDepth) (post: 'none',
 *     'round' (postSize a diameter) or 'square' (postSize a side), the post
 *     set postDepth into each hole; null when the post does not fit the hole
 *     or goes deeper than it)
 *   All lengths are rationals in metres (counts are whole numbers as BigInt,
 *   Number or rational), and results are exact sums or rationals in m² or m³.
 *
 * Misuse throws instead of guessing: a TypeError for a value that is not a
 * rational where one is needed (or a Number that is not a safe whole number),
 * a RangeError for a zero denominator, a division by zero or the root of a
 * negative number. Text from visitors never throws: it gives { error }.
 */
(function () {
  'use strict';

  // ---------- Rationals ----------
  function gcd(a, b) {
    if (a < 0n) a = -a;
    if (b < 0n) b = -b;
    while (b) { var t = a % b; a = b; b = t; }
    return a;
  }
  function big(x) {
    if (typeof x === 'bigint') return x;
    if (typeof x === 'number' && Number.isSafeInteger(x)) return BigInt(x);
    throw new TypeError('TTMeasure: expected a whole number');
  }
  function Q(n, d) {
    n = big(n);
    d = d === undefined ? 1n : big(d);
    if (d === 0n) throw new RangeError('TTMeasure: zero denominator');
    if (d < 0n) { n = -n; d = -d; }
    var g = gcd(n, d);
    if (g > 1n) { n /= g; d /= g; }
    return { n: n, d: d };
  }
  function isQ(v) { return v !== null && typeof v === 'object' && typeof v.n === 'bigint' && typeof v.d === 'bigint'; }
  function isX(v) { return v !== null && typeof v === 'object' && isQ(v.q) && isQ(v.p) && Array.isArray(v.r); }
  var ZERO = Q(0), ONE = Q(1);
  function pow10(k) { return 10n ** BigInt(k); }
  function qadd(a, b) { return Q(a.n * b.d + b.n * a.d, a.d * b.d); }
  function qsub(a, b) { return Q(a.n * b.d - b.n * a.d, a.d * b.d); }
  function qmul(a, b) { return Q(a.n * b.n, a.d * b.d); }
  function qdiv(a, b) {
    if (b.n === 0n) throw new RangeError('TTMeasure: division by zero');
    return Q(a.n * b.d, a.d * b.n);
  }
  function qneg(a) { return { n: -a.n, d: a.d }; }
  function qcmp(a, b) { var x = a.n * b.d, y = b.n * a.d; return x < y ? -1 : x > y ? 1 : 0; }
  function qfloor(a) {
    var f = a.n / a.d; // BigInt division truncates toward zero
    if (a.n < 0n && f * a.d !== a.n) f -= 1n;
    return f;
  }
  function qceil(a) { return -qfloor(qneg(a)); }
  // A plain decimal string, such as "-12.125", read exactly.
  function dec(text) {
    var m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(text));
    if (!m || !(m[2] + (m[3] || ''))) throw new RangeError('TTMeasure: not a decimal: ' + text);
    var f = m[3] || '', n = BigInt((m[2] || '0') + f);
    return Q(m[1] === '-' ? -n : n, pow10(f.length));
  }
  function toQ(v, what) {
    if (isQ(v)) return v;
    if (typeof v === 'bigint' || typeof v === 'number') return Q(v);
    if (isX(v) && !v.p.n && !v.r.length) return v.q;
    throw new TypeError('TTMeasure: ' + (what || 'value') + ' must be rational');
  }

  // ---------- Exact sums q + p·π + Σ c·√s ----------
  function X(q, p, r) { return { q: q, p: p, r: r }; }
  function lift(v) {
    if (isX(v)) return v;
    return X(toQ(v), ZERO, []);
  }
  // Down to a rational when no π or root part is left.
  function norm(x) { return !x.p.n && !x.r.length ? x.q : x; }
  function mergeRoots(a, b, sub) {
    var out = [], i = 0, j = 0;
    while (i < a.length || j < b.length) {
      var c = i >= a.length ? 1 : j >= b.length ? -1 : qcmp(a[i].s, b[j].s);
      if (c < 0) out.push(a[i++]);
      else if (c > 0) { var t = b[j++]; out.push({ c: sub ? qneg(t.c) : t.c, s: t.s }); }
      else {
        var cc = sub ? qsub(a[i].c, b[j].c) : qadd(a[i].c, b[j].c);
        if (cc.n) out.push({ c: cc, s: a[i].s });
        i++; j++;
      }
    }
    return out;
  }
  function add(a, b) {
    if (isQ(a) && isQ(b)) return qadd(a, b);
    a = lift(a); b = lift(b);
    return norm(X(qadd(a.q, b.q), qadd(a.p, b.p), mergeRoots(a.r, b.r, false)));
  }
  function sub(a, b) {
    if (isQ(a) && isQ(b)) return qsub(a, b);
    a = lift(a); b = lift(b);
    return norm(X(qsub(a.q, b.q), qsub(a.p, b.p), mergeRoots(a.r, b.r, true)));
  }
  function neg(a) {
    if (isQ(a)) return qneg(a);
    a = lift(a);
    return X(qneg(a.q), qneg(a.p), a.r.map(function (t) { return { c: qneg(t.c), s: t.s }; }));
  }
  function scale(x, k) { // x an exact sum, k rational
    if (!k.n) return ZERO;
    return norm(X(qmul(x.q, k), qmul(x.p, k), x.r.map(function (t) { return { c: qmul(t.c, k), s: t.s }; })));
  }
  function mul(a, b) {
    if (!isX(a) && !isX(b)) return qmul(toQ(a), toQ(b)); // rationals, or whole Numbers and BigInts
    if (isX(a) && isX(b)) {
      if (!b.p.n && !b.r.length) return scale(a, b.q);
      if (!a.p.n && !a.r.length) return scale(b, a.q);
      throw new TypeError('TTMeasure: mul needs at least one rational factor');
    }
    return isX(a) ? scale(a, toQ(b)) : scale(b, toQ(a));
  }
  function div(a, b) {
    b = toQ(b, 'divisor');
    if (!b.n) throw new RangeError('TTMeasure: division by zero');
    if (isQ(a)) return qdiv(a, b);
    return scale(lift(a), Q(b.d, b.n));
  }
  function pi(k) { k = k === undefined ? ONE : toQ(k); return k.n ? X(ZERO, k, []) : ZERO; }
  function isRational(v) {
    return isQ(v) || typeof v === 'bigint' || Number.isSafeInteger(v) || (isX(v) && !v.p.n && !v.r.length);
  }

  // Integer square root: the largest r with r² <= n.
  function isqrt(n) {
    if (n < 0n) throw new RangeError('TTMeasure: square root of a negative number');
    if (n < 2n) return n;
    var x = 1n << BigInt(Math.ceil(n.toString(2).length / 2)); // >= √n
    for (;;) {
      var y = (x + n / x) >> 1n;
      if (y >= x) return x;
      x = y;
    }
  }
  var PRIMES = (function () { // primes below 1000, to take square factors out of a root
    var out = [], sieve = new Uint8Array(1000);
    for (var i = 2; i < 1000; i++) {
      if (sieve[i]) continue;
      out.push(BigInt(i));
      for (var j = i * i; j < 1000; j += i) sieve[j] = 1;
    }
    return out;
  })();
  function sqrt(v) {
    v = toQ(v, 'the number under a square root');
    if (v.n < 0n) throw new RangeError('TTMeasure: square root of a negative number');
    if (!v.n) return ZERO;
    // √(n/d) = √(n·d) / d, then square factors come out: √(a²·b) = a·√b.
    var m = v.n * v.d, out = 1n;
    for (var i = 0; i < PRIMES.length; i++) {
      var p = PRIMES[i], pp = p * p;
      if (pp > m) break;
      while (m % pp === 0n) { m /= pp; out *= p; }
    }
    var root = isqrt(m);
    if (root * root === m) { out *= root; m = 1n; }
    var coef = Q(out, v.d);
    return m === 1n ? coef : X(ZERO, ZERO, [{ c: coef, s: Q(m) }]);
  }

  // ---------- Evaluation with certified bounds ----------
  var MAX_DIGITS = 2560;
  var piCache = Object.create(null);
  // floor(scale · arctan(1/x)) within a known error: each term is the exact floor
  // of scale / x^(2k+1) (floor of a floor quotient is the floor of the whole
  // quotient), so it and its division by 2k+1 lose under 2 units, and the
  // alternating tail after the last term is under 1 unit.
  function arctanInv(x, scaleInt) {
    var xx = BigInt(x * x), term = scaleInt / BigInt(x), sum = term, k = 1n, positive = false, terms = 1;
    while (term) {
      term /= xx;
      var t = term / (2n * k + 1n);
      sum = positive ? sum + t : sum - t;
      positive = !positive;
      k++;
      terms++;
    }
    return { sum: sum, err: BigInt(2 * terms + 1) };
  }
  // [lo, hi] whole numbers with lo <= π·10^P <= hi (Machin: π = 16·atan(1/5) − 4·atan(1/239)).
  function piInt(P) {
    if (piCache[P]) return piCache[P];
    var G = 12, S = pow10(P + G), a = arctanInv(5, S), b = arctanInv(239, S);
    var approx = 16n * a.sum - 4n * b.sum, err = 16n * a.err + 4n * b.err, g = pow10(G);
    var lo = qfloor(Q(approx - err, g)), hi = qceil(Q(approx + err, g));
    return (piCache[P] = [lo, hi]);
  }
  // [lo, hi] whole numbers with lo <= √s·10^P <= hi, for a rational s >= 0.
  function rootInt(s, P) {
    var t = s.n * pow10(2 * P) / s.d, r = isqrt(t);
    return [r, r + 1n];
  }
  function bounds(v, P) {
    var x = lift(v);
    P = Math.max(1, Math.min(MAX_DIGITS, P | 0));
    var S = pow10(P), lo = x.q, hi = x.q;
    function widen(c, range) {
      var a = Q(c.n * range[0], c.d * S), b = Q(c.n * range[1], c.d * S);
      if (c.n < 0n) { var t = a; a = b; b = t; }
      lo = qadd(lo, a);
      hi = qadd(hi, b);
    }
    if (x.p.n) widen(x.p, piInt(P));
    for (var i = 0; i < x.r.length; i++) widen(x.r[i].c, rootInt(x.r[i].s, P));
    return [lo, hi];
  }
  // Applies f (a monotonic map from rationals to BigInts) to an exact sum: the
  // answer for the true value, once both ends of its interval agree.
  function certify(x, f, start) {
    for (var P = start; ; P *= 2) {
      var b = bounds(x, P), a = f(b[0]), c = f(b[1]);
      if (a === c) return a;
      if (P >= MAX_DIGITS) return f(Q(b[0].n * b[1].d + b[1].n * b[0].d, 2n * b[0].d * b[1].d));
    }
  }
  function roundUnits(q, k) { // halves away from zero
    var neg = q.n < 0n, n = neg ? -q.n : q.n, v = (2n * n * pow10(k) + q.d) / (2n * q.d);
    return neg ? -v : v;
  }
  function round(v, places) {
    var k = Math.max(0, Math.min(40, places == null ? 2 : places | 0));
    if (isRational(v)) {
      var q = toQ(v), u = roundUnits(q, k);
      return { units: u, places: k, exact: u * q.d === q.n * pow10(k) };
    }
    var x = lift(v);
    return { units: certify(x, function (q) { return roundUnits(q, k); }, k + 20), places: k, exact: false };
  }
  function floor(v) { return isRational(v) ? qfloor(toQ(v)) : certify(lift(v), qfloor, 24); }
  function ceil(v) { return isRational(v) ? qceil(toQ(v)) : certify(lift(v), qceil, 24); }
  function sign(v) {
    if (isRational(v)) { var q = toQ(v); return q.n < 0n ? -1 : q.n > 0n ? 1 : 0; }
    var x = lift(v);
    for (var P = 24; P <= MAX_DIGITS; P *= 2) {
      var b = bounds(x, P);
      if (b[0].n > 0n) return 1;
      if (b[1].n < 0n) return -1;
    }
    return 0;
  }
  function cmp(a, b) { return sign(sub(a, b)); }
  // A double near a rational, for drawing only.
  function qnum(q) {
    var neg = q.n < 0n, n = neg ? -q.n : q.n, whole = n / q.d, rest = n % q.d;
    var v = Number(whole) + Number((rest * 10n ** 18n) / q.d) / 1e18;
    return neg ? -v : v;
  }
  function toNumber(v) {
    if (isRational(v)) return qnum(toQ(v));
    var b = bounds(v, 24);
    return qnum(Q(b[0].n * b[1].d + b[1].n * b[0].d, 2n * b[0].d * b[1].d));
  }

  // ---------- Units ----------
  function unit(factor, symbol, name) { return Object.freeze({ factor: factor, symbol: symbol, name: name }); }
  function table(o) { return Object.freeze(Object.assign(Object.create(null), o)); }
  var IN = Q(127, 5000), FT = Q(381, 1250), YD = Q(1143, 1250);
  var UNITS = table({
    length: table({
      'in': unit(IN, 'in', 'inches'), ft: unit(FT, 'ft', 'feet'), yd: unit(YD, 'yd', 'yards'),
      m: unit(ONE, 'm', 'metres'), cm: unit(Q(1, 100), 'cm', 'centimetres'), mm: unit(Q(1, 1000), 'mm', 'millimetres')
    }),
    area: table({
      sqin: unit(qmul(IN, IN), 'sq in', 'square inches'), sqft: unit(qmul(FT, FT), 'sq ft', 'square feet'),
      sqyd: unit(qmul(YD, YD), 'sq yd', 'square yards'), acre: unit(qmul(Q(43560), qmul(FT, FT)), 'acres', 'acres'),
      sqmm: unit(Q(1, 1000000), 'mm²', 'square millimetres'), sqcm: unit(Q(1, 10000), 'cm²', 'square centimetres'),
      sqm: unit(ONE, 'm²', 'square metres'),
      ha: unit(Q(10000), 'ha', 'hectares')
    }),
    volume: table({
      in3: unit(qmul(IN, qmul(IN, IN)), 'cu in', 'cubic inches'), ft3: unit(qmul(FT, qmul(FT, FT)), 'cu ft', 'cubic feet'),
      yd3: unit(qmul(YD, qmul(YD, YD)), 'cu yd', 'cubic yards'), cm3: unit(Q(1, 1000000), 'cm³', 'cubic centimetres'),
      m3: unit(ONE, 'm³', 'cubic metres'), L: unit(Q(1, 1000), 'L', 'litres')
    })
  });
  function unitOf(kind, name) {
    var t = UNITS[kind];
    var u = t && typeof name === 'string' ? t[name] : undefined;
    if (!u) throw new RangeError('TTMeasure: unknown ' + kind + ' unit ' + name);
    return u;
  }
  function toUnit(x, kind, name) { return div(x, unitOf(kind, name).factor); }
  function fromUnit(x, kind, name) { return mul(x, unitOf(kind, name).factor); }

  // ---------- Formatting ----------
  function groupDigits(s, sep) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      if (i && (s.length - i) % 3 === 0) out += sep;
      out += s[i];
    }
    return out;
  }
  function format(v, options) {
    var o = options || {}, r = round(v, o.places == null ? 2 : o.places), k = r.places, u = r.units, neg = u < 0n;
    if (neg) u = -u;
    var s = pow10(k), ip = (u / s).toString(), fp = k ? (u % s).toString().padStart(k, '0') : '';
    if (o.trim !== false) { var e = fp.length; while (e && fp[e - 1] === '0') e--; fp = fp.slice(0, e); }
    if (o.group !== false) ip = groupDigits(ip, o.comma ? '\u00A0' : ',');
    var text = ip + (fp ? (o.comma ? ',' : '.') + fp : '');
    return { text: (neg ? (o.minus == null ? '−' : o.minus) : '') + text, exact: r.exact };
  }
  var GLYPH = table({ '1/2': '½', '1/4': '¼', '3/4': '¾', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' });
  function feetInches(length, options) {
    var o = options || {}, den = BigInt(Math.max(2, Math.min(64, (o.denominator || 16) | 0)));
    var inches = div(length, IN), r = isRational(inches) ? null : true;
    // Count of 1/den inches, halves away from zero.
    var units = r ? certify(lift(inches), function (q) { return roundUnits(qmul(q, Q(den)), 0); }, 24) : roundUnits(qmul(inches, Q(den)), 0);
    var exact = !r && units * inches.d === inches.n * den;
    var neg = units < 0n;
    if (neg) units = -units;
    var feet = o.inchesOnly ? 0n : units / (12n * den), rest = units - feet * 12n * den;
    var whole = rest / den, num = rest % den, g = gcd(num, den) || 1n;
    var fr = num ? (num / g) + '/' + (den / g) : '', glyph = fr ? GLYPH[fr] : '';
    var inchText = (whole || !fr ? whole.toString() : '') + (glyph || (fr ? (whole ? ' ' : '') + fr : ''));
    var text;
    if (o.marks) text = feet && !rest ? feet + "'" : (feet ? feet + "' " : '') + inchText + '"';
    else text = feet && !rest ? feet + ' ft' : (feet ? feet + ' ft ' : '') + inchText + ' in';
    if (neg && units) text = '−' + text;
    return { text: text, exact: exact, feet: neg ? -feet : feet, inches: whole, num: num / g, den: num ? den / g : 1n };
  }

  // ---------- Reading what people type ----------
  var VULGAR = table({
    '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5',
    '⅙': '1/6', '⅚': '5/6', '⅐': '1/7', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8', '⅑': '1/9', '⅒': '1/10'
  });
  var MESSAGES = table({
    long: 'That is too long to be one length.',
    chars: 'is not part of a number.',
    times: 'That is two lengths: type one length in each box.',
    negative: 'A length cannot be negative.',
    number: 'Type a number, such as 12, 12.5 or 12 1/2.',
    big: 'That number has too many digits.',
    slash: 'A fraction has one slash, as in 5/8.',
    zero: 'A fraction cannot have 0 under the line.',
    mixed: 'The fraction after a whole number must be less than 1, as in 6 1/2.',
    unit: "Give the unit of each part, as in 12' 6\" or 12 ft 6 in.",
    word: 'Use ft, in, yd, m, cm or mm for the unit.',
    system: 'Use feet and inches, or metres and centimetres, not both.',
    repeat: 'come twice: give each unit only once.',
    order: "Give the larger unit first, as in 12' 6\".",
    part: "Only the last part can have a decimal or a fraction, as in 12' 6.5\" or 12.5'.",
    over: 'must be under'
  });
  // parseNumber reads prices and percentages too, so its messages do not speak of lengths.
  var NUMBER_MESSAGES = table({ long: 'That is too long to be one number.', negative: 'This cannot be negative.' });
  var UNIT_NAMES = table({ 'in': 'Inches', ft: 'Feet', yd: 'Yards', m: 'Metres', cm: 'Centimetres', mm: 'Millimetres' });
  function fail(code, detail) {
    var msg = MESSAGES[code];
    if (code === 'chars') msg = detail ? '“' + detail + '” ' + msg : 'Something in it ' + msg;
    if (code === 'repeat') msg = (UNIT_NAMES[detail] || 'Units') + ' ' + msg;
    // detail: [the smaller unit, the larger one before it, how many of the smaller make one larger]
    if (code === 'over') msg = UNIT_NAMES[detail[0]] + ' after ' + UNIT_NAMES[detail[1]].toLowerCase() + ' ' + msg + ' ' + detail[2] + '.';
    return { error: code, message: msg };
  }
  function failNumber(code, detail) {
    var f = fail(code, detail);
    if (NUMBER_MESSAGES[code]) f.message = NUMBER_MESSAGES[code];
    return f;
  }
  var MAX_TEXT = 60;
  function clean(raw, max) {
    var s = String(raw == null ? '' : raw);
    if (s.length > max) return fail('long');
    // A raised or lowered digit (as in 5²), a tab or a line break from pasted cells is not part of a number.
    var bad = /[\u00B2\u00B3\u00B9\u2070-\u209F\t\n\r\v\f]/.exec(s);
    if (bad) return fail('chars', bad[0] === '\t' ? 'Tab' : /[\n\r\v\f]/.test(bad[0]) ? 'Line break' : bad[0]);
    // Before NFKC, which would turn 6½ into 61⁄2 (sixty-one halves) and ″ into two primes.
    s = s.replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g, function (ch) { return ' ' + VULGAR[ch] + ' '; })
      .replace(/[\u2033\u201C\u201D\u02BA\u02DD\u3003]/g, '"')
      .replace(/[\u2032\u2018\u2019\u00B4\u02B9\u02BC`]/g, "'")
      .replace(/[\u2044\u2215]/g, '/')
      .normalize('NFKC')
      .replace(/[\u2212\u2010-\u2014]/g, '-')
      .replace(/\u066B/g, '.')
      .replace(/\u066C/g, '\u0001') // the Arabic thousands separator: only ever a group mark
      .replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF]/g, function (ch) {
        var c = ch.charCodeAt(0);
        return String(c - (c >= 0x09E6 ? 0x09E6 : c >= 0x0966 ? 0x0966 : c >= 0x06F0 ? 0x06F0 : 0x0660));
      })
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/''/g, '"');
    return { s: s };
  }
  // The digits and separators of one number, such as "1,250.5", read exactly.
  function readDigits(raw, decimalComma) {
    var out = { kind: 'int', comma: false, point: false, grouped: false, ambiguous: false }, s = raw;
    if (/^\d+$/.test(s)) { /* whole number */ }
    else if (/^[1-9]\d{0,2}(?:\u0001\d{3})+(?:\.\d+)?$/.test(s)) { s = s.replace(/\u0001/g, ''); out.grouped = true; }
    else if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(s)) { s = s.replace(/\./g, '').replace(',', '.'); out.grouped = true; out.comma = true; }
    else if (/^[1-9]\d{0,2}(?:\.\d{3}){2,}$/.test(s)) { s = s.replace(/\./g, ''); out.grouped = true; }
    else if (/^\d*,\d+$/.test(s)) {
      // "1,234" is a thousand and more in English and just over one with a decimal
      // comma; "0,500", "22,50" and "1,5" can only be decimals.
      out.ambiguous = /^[1-9]\d{0,2},\d{3}$/.test(s);
      if (decimalComma || !out.ambiguous) { s = s.replace(',', '.'); out.comma = true; }
      else { s = s.replace(',', ''); out.grouped = true; }
    }
    else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(s)) { s = s.replace(/,/g, ''); out.grouped = true; }
    else if (!/^\d*\.\d+$/.test(s)) return fail('number');
    var m = /^(\d*)(?:\.(\d+))?$/.exec(s);
    if (!m) return fail('number');
    var ip = m[1].replace(/^0+(?=\d)/, ''), fp = m[2] || '';
    if (ip.length + fp.length > 15) return fail('big');
    if (fp) { out.kind = 'dec'; if (!out.comma) out.point = true; }
    out.value = Q(BigInt((ip || '0') + fp), pow10(fp.length));
    return out;
  }
  var DIGITS = /\d+(?:[.,\u0001]\d+)*|[.,]\d+/y, INT = /\d+/y, MIXED_TAIL = /[ -](\d+)\/(\d+)/y;
  // One number at s[i]: whole, decimal, fraction or mixed number.
  function scanNumber(s, i, decimalComma) {
    DIGITS.lastIndex = i;
    var m = DIGITS.exec(s);
    if (!m) return null;
    var raw = m[0], end = i + raw.length;
    // "12." and "12," are 12: the decimal mark of a number still being typed.
    if ((s[end] === '.' || s[end] === ',') && /^\d+$/.test(raw) && !/\d/.test(s[end + 1] || '')) return Object.assign(readDigits(raw, false), { end: end + 1 });
    if (s[end] === '/') {
      if (!/^\d+$/.test(raw)) return fail('number');
      INT.lastIndex = end + 1;
      var d = INT.exec(s);
      if (!d) return fail(s[end + 1] === '/' ? 'slash' : 'number');
      if (raw.length > 9 || d[0].length > 9) return fail('big');
      if (/^0+$/.test(d[0])) return fail('zero');
      end += 1 + d[0].length;
      if (s[end] === '/' || /[\d.,]/.test(s[end] || '')) return fail('slash');
      return { value: Q(BigInt(raw), BigInt(d[0])), kind: 'frac', end: end, comma: false, point: false, grouped: false, ambiguous: false };
    }
    var v = readDigits(raw, decimalComma);
    if (v.error) return v;
    v.end = end;
    if (v.kind === 'int') {
      MIXED_TAIL.lastIndex = end;
      var t = MIXED_TAIL.exec(s);
      if (t) {
        if (t[1].length > 9 || t[2].length > 9) return fail('big');
        var num = BigInt(t[1]), den = BigInt(t[2]);
        if (den === 0n) return fail('zero');
        var after = end + t[0].length;
        if (s[after] === '/' || /[\d.,]/.test(s[after] || '')) return fail('slash');
        if (num >= den || num === 0n) return fail('mixed');
        v.value = qadd(v.value, Q(num, den));
        v.kind = 'mixed';
        v.end = after;
      }
    }
    return v;
  }
  var UNIT_WORDS = new Map([
    ['in', 'in'], ['ins', 'in'], ['inch', 'in'], ['inches', 'in'],
    ['ft', 'ft'], ['feet', 'ft'], ['foot', 'ft'],
    ['yd', 'yd'], ['yds', 'yd'], ['yard', 'yd'], ['yards', 'yd'],
    ['m', 'm'], ['metre', 'm'], ['metres', 'm'], ['meter', 'm'], ['meters', 'm'],
    ['cm', 'cm'], ['centimetre', 'cm'], ['centimetres', 'cm'], ['centimeter', 'cm'], ['centimeters', 'cm'],
    ['mm', 'mm'], ['millimetre', 'mm'], ['millimetres', 'mm'], ['millimeter', 'mm'], ['millimeters', 'mm']
  ]);
  var RANK = table({ yd: 3, ft: 2, 'in': 1, m: 3, cm: 2, mm: 1 });
  var IMPERIAL = table({ yd: true, ft: true, 'in': true });
  var WORD = /[a-z]+\.?/y;

  function parseNumber(text, options) {
    var o = options || {}, c = clean(text, o.max || MAX_TEXT);
    if (c.error) return c.error === 'long' ? failNumber('long') : c;
    var s = c.s;
    if (!s) return null;
    var negative = false, symbol = '', after = false, m;
    if (o.currency && (m = /^([$£€¥₹])\s?/.exec(s))) { symbol = m[1]; s = s.slice(m[0].length); }
    if (s[0] === '-' || s[0] === '+') {
      negative = s[0] === '-';
      s = s.slice(1).replace(/^ /, '');
      if (!symbol && o.currency && (m = /^([$£€¥₹])\s?/.exec(s))) { symbol = m[1]; s = s.slice(m[0].length); }
    }
    if (negative && !o.signed) return failNumber('negative');
    if (o.currency && !symbol && (m = /\s?([$£€¥₹])$/.exec(s))) { symbol = m[1]; after = true; s = s.slice(0, -m[0].length); }
    if (o.percent) s = s.replace(/\s?%$/, '');
    if (o.degrees) s = s.replace(/\s?°$/, '');
    var v = scanNumber(s, 0, !!o.decimalComma);
    if (!v) return fail(/^[a-z]/.test(s) ? 'number' : s ? 'chars' : 'number', s ? firstOdd(s) : '');
    if (v.error) return v;
    if (v.end !== s.length) return fail('chars', firstOdd(s.slice(v.end)) || s.slice(v.end).trim().slice(0, 8));
    return { value: negative ? qneg(v.value) : v.value, kind: v.kind, comma: v.comma, point: v.point, grouped: v.grouped, ambiguous: v.ambiguous, symbol: symbol, symbolAfter: after };
  }
  function firstOdd(s) {
    var m = /[^0-9 .,\/\-]/.exec(s);
    return m ? (m[0] === '\u0001' ? '\u066C' : m[0]) : '';
  }

  function parseLength(text, options) {
    var o = options || {}, c = clean(text, o.max || MAX_TEXT);
    if (c.error) return c;
    var s = c.s, bareUnit = o.unit && RANK[o.unit] ? o.unit : 'ft';
    if (!s) return null;
    if (/[×*]/.test(s) || /(?:^|[^a-z])(?:x|by)(?![a-z])/.test(s)) return fail('times');
    if (s[0] === '-') return fail('negative');
    if (s[0] === '+') s = s.slice(1).trim();
    var odd = /[^0-9a-z .,\/'"\-\u0001]/.exec(s);
    if (odd) return fail('chars', odd[0]);
    var parts = [], i = 0, comma = false, point = false, grouped = false, ambiguous = false;
    while (i < s.length) {
      if (s[i] === ' ') { i++; continue; }
      // A hyphen joins parts only after a unit, as in 12'-6".
      if (s[i] === '-' && parts.length && parts[parts.length - 1].unit) {
        i++;
        if (s[i] === ' ') i++;
      }
      var n = scanNumber(s, i, !!o.decimalComma);
      if (!n) {
        if (s[i] === '-') return fail(parts.length ? 'unit' : 'negative'); // 12-6: no units
        WORD.lastIndex = i;
        return fail(WORD.test(s) || s[i] === "'" || s[i] === '"' ? 'number' : 'chars', /[a-z'"]/.test(s[i]) ? '' : s[i]);
      }
      if (n.error) return n;
      comma = comma || n.comma; point = point || n.point; grouped = grouped || n.grouped; ambiguous = ambiguous || n.ambiguous;
      i = n.end;
      if (s[i] === ' ') i++;
      var u = null;
      if (s[i] === "'") { u = 'ft'; i++; }
      else if (s[i] === '"') { u = 'in'; i++; }
      else {
        WORD.lastIndex = i;
        var w = WORD.exec(s);
        if (w) {
          u = UNIT_WORDS.get(w[0].replace(/\.$/, ''));
          if (!u) return fail('word');
          i += w[0].length;
        }
      }
      parts.push({ value: n.value, unit: u, kind: n.kind });
      if (parts.length > 3) return fail(u && parts.some(function (p, k) { return k < parts.length - 1 && p.unit === u; }) ? 'repeat' : 'unit', u);
      if (i < s.length && s[i] !== ' ' && s[i] !== '-' && !/\d/.test(s[i])) return fail('chars', s[i]);
    }
    if (!parts.length) return fail('number');
    // A number with no unit: the bare unit when it stands alone, inches after feet.
    for (var k = 0; k < parts.length; k++) {
      var p = parts[k];
      if (p.unit) continue;
      if (parts.length === 1) p.unit = bareUnit;
      else if (k === parts.length - 1 && parts[k - 1].unit === 'ft') { p.unit = 'in'; p.after = true; }
      else return fail('unit');
    }
    var imperial = !!IMPERIAL[parts[0].unit];
    for (k = 0; k < parts.length; k++) {
      if (!!IMPERIAL[parts[k].unit] !== imperial) return fail('system');
      for (var j = 0; j < k; j++) if (parts[j].unit === parts[k].unit) return fail('repeat', parts[k].unit);
      if (k && RANK[parts[k].unit] > RANK[parts[k - 1].unit]) return fail('order');
      if (k < parts.length - 1 && parts[k].kind !== 'int') return fail('part');
      // Each part is less than one of the unit before it: 12' 13" and 1'234 (a Swiss 1234) are refused.
      if (k) {
        var big = UNITS.length[parts[k - 1].unit].factor, small = UNITS.length[parts[k].unit].factor;
        if (qcmp(qmul(parts[k].value, small), big) >= 0) return fail('over', [parts[k].unit, parts[k - 1].unit, format(qdiv(big, small), { places: 0 }).text]);
      }
    }
    var value = ZERO;
    parts.forEach(function (q) { value = qadd(value, qmul(q.value, UNITS.length[q.unit].factor)); });
    var plain = parts.length === 1 && /^\s*[0-9]+\s*$/.test(String(text));
    return {
      value: value, parts: parts.map(function (q) { return { value: q.value, unit: q.unit, kind: q.kind }; }),
      plain: plain, comma: comma, point: point, grouped: grouped, ambiguous: ambiguous, system: imperial ? 'imperial' : 'metric'
    };
  }

  // ---------- Shapes ----------
  function L(v) { return toQ(v, 'a length'); }
  function count(v) { return isQ(v) ? v : Q(v); }
  var HALF = Q(1, 2), QUARTER = Q(1, 4);
  function sq(a) { return qmul(a, a); }
  var area = Object.freeze({
    rectangle: function (l, w) { return qmul(L(l), L(w)); },
    square: function (s) { return sq(L(s)); },
    lShape: function (la, wa, lb, wb) { return qadd(qmul(L(la), L(wa)), qmul(L(lb), L(wb))); },
    circle: function (d) { return pi(qmul(sq(L(d)), QUARTER)); },
    circleRadius: function (r) { return pi(sq(L(r))); },
    triangle: function (b, h) { return qmul(qmul(L(b), L(h)), HALF); },
    // Heron: 16·A² = (a+b+c)(−a+b+c)(a−b+c)(a+b−c).
    triangleSides: function (a, b, c) {
      a = L(a); b = L(b); c = L(c);
      var f1 = qadd(qadd(a, b), c), f2 = qadd(qsub(b, a), c), f3 = qadd(qsub(a, b), c), f4 = qsub(qadd(a, b), c);
      if (f2.n <= 0n || f3.n <= 0n || f4.n <= 0n || a.n <= 0n || b.n <= 0n || c.n <= 0n) return null;
      return mul(sqrt(qmul(qmul(f1, f2), qmul(f3, f4))), QUARTER);
    },
    trapezoid: function (a, b, h) { return qmul(qmul(qadd(L(a), L(b)), L(h)), HALF); },
    ring: function (outer, inner) {
      var o = L(outer), i = L(inner);
      if (qcmp(i, o) >= 0 || i.n < 0n) return null;
      return pi(qmul(qsub(sq(o), sq(i)), QUARTER));
    },
    border: function (ol, ow, il, iw) {
      ol = L(ol); ow = L(ow); il = L(il); iw = L(iw);
      if (qcmp(il, ol) > 0 || qcmp(iw, ow) > 0 || il.n < 0n || iw.n < 0n) return null;
      var a = qsub(qmul(ol, ow), qmul(il, iw));
      return a.n > 0n ? a : null;
    },
    sector: function (r, degrees) {
      var deg = toQ(degrees, 'an angle');
      if (deg.n <= 0n || qcmp(deg, Q(360)) > 0) return null;
      return pi(qmul(sq(L(r)), qdiv(deg, Q(360))));
    }
  });
  var volume = Object.freeze({
    slab: function (l, w, t) { return qmul(qmul(L(l), L(w)), L(t)); },
    footing: function (l, w, d) { return qmul(qmul(L(l), L(w)), L(d)); },
    wall: function (l, h, t) { return qmul(qmul(L(l), L(h)), L(t)); },
    prism: function (a, l) { return mul(a, L(l)); },
    cylinder: function (d, h) { return mul(area.circle(d), L(h)); },
    tube: function (outer, inner, h) { var a = area.ring(outer, inner); return a === null ? null : mul(a, L(h)); },
    steps: function (n, rise, run, width, platform) {
      n = count(n);
      var flight = qmul(qmul(qmul(L(rise), L(run)), L(width)), qdiv(qmul(n, qadd(n, ONE)), Q(2)));
      if (platform === undefined || platform === null) return flight;
      return qadd(flight, qmul(qmul(L(platform), L(width)), qmul(n, L(rise))));
    },
    curbGutter: function (length, curbDepth, curbHeight, gutterWidth, flagThickness) {
      return qmul(L(length), qadd(qmul(L(curbDepth), L(curbHeight)), qmul(L(gutterWidth), L(flagThickness))));
    },
    postHoles: function (n, holeD, holeDepth, post, postSize, postDepth) {
      var hole = volume.cylinder(holeD, holeDepth), d = L(holeD);
      if (post === 'round' || post === 'square') {
        var s = L(postSize), pd = L(postDepth);
        if (qcmp(pd, L(holeDepth)) > 0 || pd.n < 0n || s.n < 0n) return null;
        // A square post fits when its diagonal is shorter than the hole: 2·s² < d².
        if (post === 'round' ? qcmp(s, d) >= 0 : qcmp(qmul(Q(2), sq(s)), sq(d)) >= 0) return null;
        hole = sub(hole, post === 'round' ? mul(area.circle(s), pd) : qmul(sq(s), pd));
      } else if (post !== undefined && post !== null && post !== 'none') {
        throw new RangeError('TTMeasure: post is none, round or square');
      }
      return mul(hole, count(n));
    }
  });

  window.TTMeasure = Object.freeze({
    Q: Q, dec: dec, add: add, sub: sub, neg: neg, mul: mul, div: div, pi: pi, sqrt: sqrt,
    isRational: isRational, cmp: cmp, sign: sign, floor: floor, ceil: ceil, bounds: bounds, toNumber: toNumber,
    UNITS: UNITS, toUnit: toUnit, fromUnit: fromUnit,
    round: round, format: format, feetInches: feetInches,
    parseNumber: parseNumber, parseLength: parseLength,
    area: area, volume: volume
  });
})();
