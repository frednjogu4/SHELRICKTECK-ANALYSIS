#!/usr/bin/env python3
"""Rebuild tests/fixtures/indicator-reference-talib.json.

The expected values come from TA-Lib, a separate, widely used C library, not from this application, so
tests/platform/indicator-talib-reference.test.mjs compares the app with somebody else's arithmetic.
The candles are seeded synthetic data; they are not market prices.

    pip install TA-Lib numpy
    python3 scripts/make-indicator-reference.py tests/fixtures/indicator-reference-talib.json
"""
import json, random, sys

import numpy as np
import talib

random.seed(20261224)
x=1.1; rows=[]
for i in range(400):
    o=x; drift=0.00012*np.sin(i/37); x=max(0.5,x+drift+random.gauss(0,0.0009))
    h=max(o,x)+abs(random.gauss(0,0.0005)); l=min(o,x)-abs(random.gauss(0,0.0005))
    rows.append([round(v,5) for v in (o,h,l,x)])
a=np.array(rows); o,h,l,c=a.T
m,s,hi=talib.MACD(c,12,26,9); u,mid,lo=talib.BBANDS(c,20,2,2)
k,d=talib.STOCH(h,l,c,14,3,0,3,0)
out=dict(ema20=talib.EMA(c,20),ema50=talib.EMA(c,50),ema200=talib.EMA(c,200),sma50=talib.SMA(c,50),rsi14=talib.RSI(c,14),atr14=talib.ATR(h,l,c,14),macd=m,macdSignal=s,macdHist=hi,bbUpper=u,bbMid=mid,bbLower=lo,adx14=talib.ADX(h,l,c,14),plusDI=talib.PLUS_DI(h,l,c,14),minusDI=talib.MINUS_DI(h,l,c,14),stochK=k,stochD=d)
first={n:int(np.argmax(~np.isnan(v))) for n,v in out.items()}
idx=[14,19,33,49,99,199,250,299,349,399]
json.dump(dict(source=f"TA-Lib {talib.__ta_version__.decode()} (Python wheel {talib.__version__}); candles are seeded synthetic data, not market prices",firstIndex=first,at={n:{str(i):(None if np.isnan(v[i]) else float(v[i])) for i in idx} for n,v in out.items()},candles=rows),open(sys.argv[1],'w'),separators=(',',':'))
