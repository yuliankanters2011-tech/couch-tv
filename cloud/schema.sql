-- Couch TV (this fork): the small server behind the fork's own site.
-- Accounts, the TVs linked to them, designs, the household's details and the sends (a design on its way
-- to a TV). Applied by .github/workflows/cloud.yml on every deploy; every statement is safe to run again.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);

-- One TV of an account. link_hash is the SHA-256 of the link the TV keeps in its private store: the link
-- itself is never kept here.
CREATE TABLE IF NOT EXISTS tvs (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  name         TEXT NOT NULL,
  link_hash    TEXT NOT NULL UNIQUE,
  profile      TEXT NOT NULL DEFAULT '{}',
  design_id    TEXT,                       -- the design this TV is to get (designs.id)
  settings     TEXT NOT NULL DEFAULT '{}', -- this TV's own settings, as JSON text
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS tvs_user ON tvs (user_id);

-- A TV asking to be linked: it shows user_code, the person says yes on the site, the TV polls for its link.
CREATE TABLE IF NOT EXISTS link_requests (
  id          TEXT PRIMARY KEY,
  device_hash TEXT NOT NULL UNIQUE,
  user_code   TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL,
  user_id     TEXT,
  tv_id       TEXT,
  link        TEXT,
  profile     TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS link_requests_expires ON link_requests (expires_at);

-- Big JSON texts (a design, the household's details) in pieces small enough for one SQL statement.
-- A document is never changed once written: a new one is written and the old one is dropped.
CREATE TABLE IF NOT EXISTS docs (
  id         TEXT PRIMARY KEY,
  user_id    TEXT,
  kind       TEXT NOT NULL,
  n          INTEGER NOT NULL,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS docs_user ON docs (user_id);

CREATE TABLE IF NOT EXISTS doc_chunks (
  doc_id TEXT NOT NULL,
  i      INTEGER NOT NULL,
  body   TEXT NOT NULL,
  PRIMARY KEY (doc_id, i)
);

CREATE TABLE IF NOT EXISTS designs (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  doc_id     TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS designs_user ON designs (user_id, updated_at);

-- The household's details of an account (people, the town, the guest Wi-Fi), as the inner text of a
-- version 1 home pack. rev goes up with every save; a TV compares it with what it last took.
CREATE TABLE IF NOT EXISTS homes (
  user_id    TEXT PRIMARY KEY,
  doc_id     TEXT,
  rev        INTEGER NOT NULL DEFAULT 0,
  wipe       INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- The household's photo albums. The pictures themselves are documents (base64 JPEG text in pieces);
-- a TV is handed links to them that carry a signature and an end date, never the pictures themselves.
CREATE TABLE IF NOT EXISTS albums (
  id         TEXT PRIMARY KEY,             -- a UUID (36 characters with dashes)
  user_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS albums_user ON albums (user_id, created_at);

CREATE TABLE IF NOT EXISTS photos (
  id         TEXT PRIMARY KEY,             -- 24 hexadecimal characters
  user_id    TEXT NOT NULL,
  album_id   TEXT NOT NULL,
  taken      TEXT NOT NULL DEFAULT '',     -- the day it was taken, YYYY-MM-DD
  doc_id     TEXT NOT NULL,
  size       INTEGER NOT NULL,             -- characters of base64
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_user ON photos (user_id, created_at);
CREATE INDEX IF NOT EXISTS photos_album ON photos (album_id, created_at);

-- A design on its way to a TV. code is what the TV fetches with (CTV1-...); it owns copies of the design
-- and of the home pack as they were when it was sent, and of that TV's settings.
CREATE TABLE IF NOT EXISTS sends (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  tv_id        TEXT,
  code         TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  design_doc   TEXT NOT NULL,
  home_doc     TEXT,
  home_rev     INTEGER NOT NULL DEFAULT 0,
  home_wipe    INTEGER NOT NULL DEFAULT 0,
  home_pending INTEGER NOT NULL DEFAULT 0,
  tv_settings  TEXT NOT NULL DEFAULT '',   -- this TV's settings as they were when it was sent
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  fetched_at   INTEGER
);
CREATE INDEX IF NOT EXISTS sends_user ON sends (user_id, created_at);
CREATE INDEX IF NOT EXISTS sends_tv ON sends (tv_id, created_at);

CREATE TABLE IF NOT EXISTS inbox (
  id         TEXT PRIMARY KEY,
  tv_id      TEXT NOT NULL,
  send_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS inbox_tv ON inbox (tv_id, created_at);
CREATE INDEX IF NOT EXISTS inbox_send ON inbox (send_id);

CREATE TABLE IF NOT EXISTS throttle (
  key      TEXT PRIMARY KEY,
  n        INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
