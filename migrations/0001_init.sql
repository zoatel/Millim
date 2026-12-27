-- Raw SMS, exactly as received. Everything else can be recomputed from these.
CREATE TABLE sms (
  id          TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,              -- Cairo local time, YYYY-MM-DDTHH:MM:SS
  text        TEXT NOT NULL,
  parsed      TEXT NOT NULL,              -- ParsedSms JSON (re-parse any time the parser improves)
  consumed    INTEGER NOT NULL DEFAULT 0, -- 1 = already covered by a bank statement (frozen month)
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sms_received ON sms(received_at);

-- Final entries for months closed by a bank statement.
CREATE TABLE frozen_entries (
  id       TEXT PRIMARY KEY,
  date     TEXT NOT NULL,
  month    TEXT NOT NULL,
  account  TEXT NOT NULL,
  type     TEXT NOT NULL,
  amount   REAL NOT NULL,
  category TEXT NOT NULL,
  merchant TEXT NOT NULL,
  one_off  INTEGER NOT NULL DEFAULT 0,
  data     TEXT NOT NULL                  -- full Entry JSON
);
CREATE INDEX frozen_month ON frozen_entries(month, type, category);

-- Small state: coverage, anchors, rules, household carry, holdings, stats.
CREATE TABLE kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
