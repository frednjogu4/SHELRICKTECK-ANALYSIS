#!/usr/bin/env python3
"""Rebuild tests/fixtures/indicator-reference-extended.json.

Companion to scripts/make-indicator-reference.py (moving averages, RSI, ATR, MACD, Bollinger, ADX, Stochastic). This one
covers every other indicator the app calculates, on candles WITH volume and WITH a weekend gap, so
tests/platform/indicator-reference-extended.test.mjs can compare the app with somebody else's arithmetic:

  * TA-Lib (C library):          CCI, Williams %R, ROC, Momentum, Stoch RSI (fast %K), Aroon, Parabolic SAR, MFI, OBV,
                                 Donchian (MAX/MIN), Keltner (EMA + ATR), simple-average true range (SMA of TRANGE), WMA,
                                 population standard deviation (STDDEV),
                                 plus the core set again on this fixture. MFI is stored from exact decimal arithmetic
                                 after checking that TA-Lib agrees to 1e-9 on every candle.
  * `ta` (bukosabino, pandas):   Ichimoku conversion/base/span lines (unshifted), Chaikin Money Flow; pandas rolling
                                 sample standard deviation and volume-weighted moving average.
  * Written out from the published definition (NumPy, not app code):
      - Supertrend: TradingView's built-in ta.supertrend (Pine v5 reference manual), with the ATR of this app
        (Wilder RMA seeded with the mean of the first `period` true ranges, true range from the second candle).
      - Session VWAP reset at 00:00 UTC on typical price.
      - Close-to-close historical volatility: sample standard deviation of log returns x sqrt(periods per year).
  * Published worked example: Wilder RSI on the 33 closes (4 dp) of the StockCharts ChartSchool RSI spreadsheet
    (first value 70.53, last 37.77, all 19 values to 2 dp). The script refuses to write if TA-Lib disagrees.

The candles are seeded synthetic data; they are not market prices.

    pip install TA-Lib ta pandas numpy
    python3 scripts/make-indicator-reference-extended.py tests/fixtures/indicator-reference-extended.json
"""
import json, math, random, sys

import numpy as np
import pandas as pd
import talib
from ta.trend import IchimokuIndicator
from ta.volume import ChaikinMoneyFlowIndicator

N = 500
STEP = 900  # 15-minute candles
T0 = 1767571200  # 2026-01-05 00:00:00 UTC (Monday)

random.seed(20261225)
rows, t, x = [], T0, 1.2500
for i in range(N):
    o = x
    regime = 0.00025 * math.sin(i / 41) + (0.0004 if 180 <= i < 260 else 0) - (0.0005 if 330 <= i < 400 else 0)
    x = max(0.5, x + regime + random.gauss(0, 0.0011))
    h = max(o, x) + abs(random.gauss(0, 0.0006))
    l = min(o, x) - abs(random.gauss(0, 0.0006))
    v = int(800 + abs(random.gauss(0, 400)) + 900 * abs(x - o) / 0.0011)
    rows.append([t, round(o, 5), round(h, 5), round(l, 5), round(x, 5), v])
    t += STEP
    # Friday 22:00 UTC -> Sunday 22:00 UTC: a weekend gap like a forex feed
    if pd.Timestamp(t, unit="s").day_of_week == 4 and pd.Timestamp(t, unit="s").hour == 22:
        t += 48 * 3600

a = np.array([r[1:] for r in rows], dtype=float)
ts = np.array([r[0] for r in rows], dtype=np.int64)
o, h, l, c, v = a.T
nan = float("nan")


def rma_app(values, n):
    """Wilder smoothing seeded with the mean of the first n values (the app's ATR convention)."""
    out = np.full(len(values), nan)
    if len(values) < n:
        return out
    prev = float(np.mean(values[:n]))
    out[n - 1] = prev
    for i in range(n, len(values)):
        prev = (prev * (n - 1) + values[i]) / n
        out[i] = prev
    return out


def true_range_from_second(hh, ll, cc):
    tr = np.full(len(cc), nan)
    for i in range(1, len(cc)):
        tr[i] = max(hh[i] - ll[i], abs(hh[i] - cc[i - 1]), abs(ll[i] - cc[i - 1]))
    return tr


def supertrend(hh, ll, cc, period=10, factor=3.0):
    """TradingView ta.supertrend (Pine v5 manual). direction: +1 = up (Pine -1), -1 = down (Pine +1)."""
    tr = true_range_from_second(hh, ll, cc)
    atr = np.full(len(cc), nan)
    atr[1:] = rma_app(tr[1:], period)  # first ATR at index `period`
    line = np.full(len(cc), nan)
    direction = np.full(len(cc), nan)
    upper_prev = lower_prev = st_prev = None
    for i in range(len(cc)):
        if math.isnan(atr[i]):
            continue
        src = (hh[i] + ll[i]) / 2
        up, lo = src + factor * atr[i], src - factor * atr[i]
        if lower_prev is not None:
            lo = lo if (lo > lower_prev or cc[i - 1] < lower_prev) else lower_prev
            up = up if (up < upper_prev or cc[i - 1] > upper_prev) else upper_prev
        if st_prev is None:
            pine_dir = 1
        elif st_prev == upper_prev:
            pine_dir = -1 if cc[i] > up else 1
        else:
            pine_dir = 1 if cc[i] < lo else -1
        st = lo if pine_dir == -1 else up
        line[i], direction[i] = st, -pine_dir
        upper_prev, lower_prev, st_prev = up, lo, st
    return line, direction


def session_vwap(ts_, hh, ll, cc, vv):
    out = np.full(len(cc), nan)
    day, pv, vol = None, 0.0, 0.0
    for i in range(len(cc)):
        d = int(ts_[i] // 86400)
        if d != day:
            day, pv, vol = d, 0.0, 0.0
        tp = (hh[i] + ll[i] + cc[i]) / 3
        pv += tp * vv[i]
        vol += vv[i]
        out[i] = pv / vol if vol > 0 else nan
    return out


def hist_vol(cc, period=20, per_year=252):
    out = np.full(len(cc), nan)
    r = np.diff(np.log(cc))
    for i in range(period, len(cc)):
        out[i] = float(np.std(r[i - period:i], ddof=1)) * math.sqrt(per_year) * 100
    return out


frame = pd.DataFrame({"high": h, "low": l, "close": c, "volume": v})
ich = IchimokuIndicator(frame.high, frame.low, window1=9, window2=26, window3=52, visual=False, fillna=False)
cmf = ChaikinMoneyFlowIndicator(frame.high, frame.low, frame.close, frame.volume, window=20, fillna=False).chaikin_money_flow()
aroon_down, aroon_up = talib.AROON(h, l, 25)
stochrsi_fastk, _ = talib.STOCHRSI(c, timeperiod=14, fastk_period=14, fastd_period=3, fastd_matype=0)
st_line, st_dir = supertrend(h, l, c, 10, 3.0)
ema20, atr10 = talib.EMA(c, 20), talib.ATR(h, l, c, 10)
k, d = talib.STOCH(h, l, c, 14, 3, 0, 3, 0)
macd, macd_signal, macd_hist = talib.MACD(c, 12, 26, 9)
bb_u, bb_m, bb_l = talib.BBANDS(c, 20, 2, 2, 0)

series = {
    "sma20": talib.SMA(c, 20), "sma200": talib.SMA(c, 200), "ema9": talib.EMA(c, 9), "ema20": ema20, "ema50": talib.EMA(c, 50),
    "ema100": talib.EMA(c, 100), "ema200": talib.EMA(c, 200), "rsi14": talib.RSI(c, 14), "atr14": talib.ATR(h, l, c, 14),
    "bbUpper": bb_u, "bbMid": bb_m, "bbLower": bb_l, "macd": macd, "macdSignal": macd_signal, "macdHist": macd_hist,
    "stochK": k, "stochD": d, "adx14": talib.ADX(h, l, c, 14), "plusDI": talib.PLUS_DI(h, l, c, 14), "minusDI": talib.MINUS_DI(h, l, c, 14),
    "cci20": talib.CCI(h, l, c, 20), "willr14": talib.WILLR(h, l, c, 14), "roc12": talib.ROC(c, 12), "mom10": talib.MOM(c, 10),
    "stochRsiFastK": stochrsi_fastk, "aroonUp25": aroon_up, "aroonDown25": aroon_down, "sar": talib.SAR(h, l, 0.02, 0.2),
    "mfi14": talib.MFI(h, l, c, v, 14), "obv": talib.OBV(c, v), "donchianUpper20": talib.MAX(h, 20), "donchianLower20": talib.MIN(l, 20),
    "keltnerUpper": ema20 + 2 * atr10, "keltnerLower": ema20 - 2 * atr10,
    "tenkan9": ich.ichimoku_conversion_line().to_numpy(), "kijun26": ich.ichimoku_base_line().to_numpy(),
    "spanA": ich.ichimoku_a().to_numpy(), "spanB52": ich.ichimoku_b().to_numpy(), "cmf20": cmf.to_numpy(),
    "trAvg14": talib.SMA(talib.TRANGE(h, l, c), 14),
    "wma20": talib.WMA(c, 20), "stddev20": talib.STDDEV(c, 20, 1),
    "stddevSample20": frame.close.rolling(20).std(ddof=1).to_numpy(),
    "vwma20": ((frame.close * frame.volume).rolling(20).sum() / frame.volume.rolling(20).sum()).to_numpy(),
    "supertrend": st_line, "supertrendDir": st_dir, "vwapSession": session_vwap(ts, h, l, c, v), "hv20": hist_vol(c, 20, 252),
}

# MFI cross-check: TA-Lib must agree with exact decimal arithmetic. Typical prices that are equal in decimal can
# differ by one floating-point unit; a naive double comparison then books a tie as money flow (it happens at candle 290).
from decimal import Decimal as _D  # noqa: E402
def _mfi_decimal(i, n=14):
    tp = lambda k: (_D(str(rows[k][2])) + _D(str(rows[k][3])) + _D(str(rows[k][4]))) / 3
    pos = neg = _D(0)
    for j in range(i - n + 1, i + 1):
        if tp(j) > tp(j - 1): pos += tp(j) * rows[j][5]
        elif tp(j) < tp(j - 1): neg += tp(j) * rows[j][5]
    return 100.0 if neg == 0 else float(100 - 100 / (1 + pos / neg))
for _i in range(14, N):
    assert abs(series["mfi14"][_i] - _mfi_decimal(_i)) <= 1e-9, ("TA-Lib MFI disagrees with decimal arithmetic", _i)
series["mfi14"] = np.array([nan] * 14 + [_mfi_decimal(i) for i in range(14, N)])  # store the exact values

def clean(arr):
    return [None if (x is None or (isinstance(x, float) and math.isnan(x))) else float("%.12g" % x) for x in np.asarray(arr, dtype=float)]

# StockCharts ChartSchool "RSI" worked example (Wilder, 14 periods), closes as published.
wilder_closes = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931,
                 46.0328, 45.6140, 46.2820, 46.2820, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521,
                 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314]
wilder_published = {"14": 70.53, "15": 66.32, "16": 66.55, "17": 69.41, "18": 66.36, "19": 57.97, "20": 62.93, "21": 63.26,
                    "22": 56.06, "23": 62.38, "24": 54.71, "25": 50.42, "26": 39.99, "27": 41.46, "28": 41.87, "29": 45.46,
                    "30": 37.30, "31": 33.08, "32": 37.77}
wilder_talib = talib.RSI(np.array(wilder_closes), 14)
for i, want in wilder_published.items():
    assert abs(wilder_talib[int(i)] - want) <= 0.006, ("TA-Lib disagrees with the published example", i, wilder_talib[int(i)], want)

from importlib.metadata import version as _pkg_version  # noqa: E402
json.dump({
    "source": {
        "talib": f"TA-Lib {talib.__ta_version__.decode()} (Python wheel {talib.__version__})",
        "ta": f"ta {_pkg_version('ta')} (bukosabino); pandas {pd.__version__}; numpy {np.__version__}",
        "written": "Supertrend (TradingView ta.supertrend definition), session VWAP, historical volatility: NumPy in this script",
        "published": "StockCharts ChartSchool RSI worked example, values to 2 dp",
        "note": "candles are seeded synthetic data, not market prices; times are UTC with a Friday 22:00 -> Sunday 22:00 gap",
    },
    "stepSec": STEP,
    "candles": rows,
    "series": {name: clean(arr) for name, arr in series.items()},
    "wilderExample": {"closes": wilder_closes, "published": wilder_published},
}, open(sys.argv[1], "w"), separators=(",", ":"))
print("wrote", sys.argv[1], "candles", N, "series", len(series))
