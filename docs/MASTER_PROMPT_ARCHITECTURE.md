# Master Implementation Prompt — Architecture (Phase 1)

Date: 23 November 2026 (Nairobi). Base: `main` at `d1312f2`.
Two diagrams: the system as it is today, and the target after Phases 2–9. Both are Mermaid, so GitHub renders them.
See [`MASTER_PROMPT_REPOSITORY_AUDIT.md`](MASTER_PROMPT_REPOSITORY_AUDIT.md) and
[`MASTER_PROMPT_SECURITY_AUDIT.md`](MASTER_PROMPT_SECURITY_AUDIT.md) for the evidence behind each box.

## 1. Today

```mermaid
flowchart LR
  subgraph Providers["External providers (read)"]
    DERIV[(Deriv public WS)]
    YAHOO[(Yahoo chart: NDX, DJI, GSPC)]
    FF[(ForexFactory weekly calendar)]
    TE[(Trading Economics API, optional)]
    RSS[(RSS headlines)]
  end

  subgraph Hosted["Hosted — read-only"]
    CF["Cloudflare Worker<br/>allowlist of 17 analysis routes<br/>/api/deriv, /api/risk, /api/ctl → 403"]
    RENDER["Render: server/server.js<br/>(same server/app.js as PC)<br/>read-only via release file + token"]
  end

  subgraph PC["Owner PC (127.0.0.1)"]
    UI["Browser app (src/)<br/>Dashboard · Scanner · Signal Analyzer · Watchlist<br/>Pro Scalper · Sniper Entry/Alerts · AI Intel · Market State"]
    API["server/app.js :8788<br/>localSecurity · release mutation gate"]
    V2["server/v2 market-analysis<br/>(own signals.js, not Wilder)"]
    GATES["#147 gates<br/>tfevaluation · signalgates · rrpolicy<br/>gateddecision · closedcandles · localdecision"]
    STORES[("server/data JSON + SQLite<br/>sniper signals · sniper sim · paper replay · v2 journal")]
    BRIDGE["MT5 bridge (Python)<br/>manual v2 · autotrader · demosniper · ordermanagement"]
    JOURNALS[("bridge/*.jsonl journals")]
  end

  MT5[(Exness MT5 terminal)]

  DERIV --> CF & API
  YAHOO --> API
  FF --> CF & API
  TE --> API
  RSS --> CF & API
  UI -->|analysis| API
  UI -->|PC-local app only, preview + confirm| BRIDGE
  API --> GATES
  API --> STORES
  V2 --> STORES
  BRIDGE -->|candles| API
  BRIDGE -->|/api/autotrade/signal, gated| API
  BRIDGE -->|order_send| MT5
  BRIDGE --> JOURNALS
  CF -.->|UI on the website| UI
```

Observations, with details in the audit:

- At least six decision engines. #147 put the final BUY/SELL/WAIT gate under Dashboard, Signal Analyzer and Sniper
  Entry.
- Each surface fetches its own candles. There is no shared validated snapshot.
- Render runs the PC server code, and its read-only status is indirect (SEC-01).
- News is displayed next to signals but is not evidence in them.

## 2. Target (after Phases 2–9)

```mermaid
flowchart TB
  subgraph Providers["Providers (read)"]
    P1[(Deriv)]
    P2[(Exness MT5 candles — PC)]
    P3[(Yahoo indices)]
    P4[(Calendar: ForexFactory / Trading Economics)]
    P5[(Sentiment: Myfxbook + IG — PC only)]
  end

  subgraph Guard["Phase 2 — hosted read-only guard"]
    HG["hostedguard.js<br/>403 HOSTED_READ_ONLY for order / modify / close / pending /<br/>deposit / withdraw / transfer / broker session<br/>(Worker + Render, independent of release file)"]
  end

  subgraph Data["Phase 3 — one market-data service"]
    SNAP["Validated snapshot<br/>instrumentId · provider · fetchedAt<br/>last closed candle per TF (1D 4H 2H 1H 15M 5M 1M)<br/>freshness · completeness"]
  end

  subgraph Evidence["Evidence builders (pure, no I/O)"]
    IND["Phase 4 — indicators<br/>single reference, Wilder RSI/ATR<br/>value · interpretation · TF · time · valid · warm-up · family"]
    STR["Structure / liquidity / S-R<br/>(existing strategy + SMC modules)"]
    NEWS["Phase 5 — news evidence<br/>category · currency relevance · importance<br/>verification status · Nairobi time"]
    SENT["Phase 6 — sentiment evidence<br/>crowding class only, never overrides price"]
  end

  ENGINE["Phase 3 — Universal Signal Engine<br/>built on the #147 gates<br/>BUY / SELL / WAIT + evidence, missing, conflicting,<br/>confidence explanation, invalidation, expiry<br/>WAIT on conflict, stale or missing data, unresolved news"]

  REC[("signal store (new SQLite)<br/>snapshots · indicator calcs · events · sources<br/>signal evidence · history")]

  subgraph Surfaces["Every surface reads the same record"]
    CARD["One SignalCard → opens the record in Signal Analyzer"]
    S1[Dashboard]
    S2[Scanner]
    S3[Signal Analyzer]
    S4[Watchlist]
    S5[Pro Scalper]
    S6[Sniper Entry]
    S7[Sniper Alerts]
    S8[AI Market Intelligence]
    S9["Phase 7 — Market Analysis"]
  end

  SETTINGS["Phase 8 — Settings A–F<br/>mode · data connections · indicators · news · risk simulation · security"]

  SIM["Phase 9 — Paper simulation service<br/>own SQLite: sessions · positions · performance<br/>no broker module importable<br/>'No financial transaction occurred'"]

  subgraph PCOnly["PC only — unchanged (keep_pc)"]
    BR["MT5 bridge: manual v2 (preview + confirm),<br/>DEMO / Sniper AUTO behind the gates"]
  end

  P1 & P2 & P3 --> SNAP
  P4 --> NEWS
  P5 --> SENT
  SNAP --> IND & STR
  IND & STR & NEWS & SENT --> ENGINE
  ENGINE --> REC
  REC --> CARD
  CARD --> S1 & S2 & S3 & S4 & S5 & S6 & S7 & S8 & S9
  SETTINGS --> IND & NEWS & SENT & SIM
  REC --> SIM
  REC -->|same gated decision| BR
  HG -.->|guards| Data
  HG -.->|guards| SIM
```

## 3. Signal record (Phase 3 contract, draft)

```text
SignalRecord {
  id, schemaVersion, instrumentId, category, timeframe,
  decision: 'BUY' | 'SELL' | 'WAIT',
  createdAt, expiresAt, source: { engine, version, provider },
  snapshot: { id, fetchedAt, lastClosedCandle, freshness, completeness },
  evidence: { indicators[], structure[], news[], sentiment[] },
  families: { trend, momentum, volatility, structure, news, sentiment },  // counted once each
  confluence: { supporting[], opposing[] },
  missing[], conflicting[],
  confidence: { label, explanation },     // words, never a bare score
  invalidation: { price, rule },
  gates: <#147 gated decision, unchanged>
}
```

Rules carried into the engine:

- No record from stale or incomplete data. The record is still written, as `WAIT` with the reasons in `missing[]`.
- The indicator count alone never makes BUY or SELL. Families are counted once, and the #147 gates must pass.
- Any entry in `conflicting[]`, an unresolved high-impact event inside the news window, or unconfirmed structure
  makes the decision `WAIT`.

## 4. Data stores (additive)

| Store | Phase | File | Tables |
| --- | --- | --- | --- |
| Signals | 3 | `server/data/signals.sqlite` | `schema`, `snapshots`, `indicator_calcs`, `signals`, `signal_evidence`, `signal_history` |
| News | 5 | same file | `economic_events`, `news_sources` |
| Sentiment | 6 | `server/data/sentiment.sqlite` (PC only) | `schema`, `readings` |
| Simulation | 9 | `server/data/simulation.sqlite` | `schema`, `sessions`, `positions`, `performance` |

All tables use `CREATE TABLE IF NOT EXISTS`, and each store has a schema-version row. The existing stores are not
touched: `store.json`, sniper signals, sniper simulation, paper replay, the v2 journal, Postgres shell/hybrid tables,
Supabase migrations and bridge journals.
