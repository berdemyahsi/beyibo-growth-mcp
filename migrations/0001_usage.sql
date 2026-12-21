CREATE TABLE api_keys (
  key_hash TEXT PRIMARY KEY,
  license_id TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL,
  credits INTEGER NOT NULL CHECK (credits >= 0)
);
CREATE TABLE daily (
  bucket TEXT PRIMARY KEY,
  used INTEGER NOT NULL
);
CREATE TABLE calls (
  license_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  token TEXT NOT NULL,
  reserved INTEGER NOT NULL,
  response TEXT,
  PRIMARY KEY (license_id, request_key)
);
