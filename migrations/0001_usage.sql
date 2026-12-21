CREATE TABLE api_keys (
  key_hash TEXT PRIMARY KEY,
  license_id TEXT NOT NULL,
  expires INTEGER NOT NULL,
  credits INTEGER NOT NULL CHECK (credits >= 0)
);
CREATE INDEX api_keys_license ON api_keys(license_id);
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  payload TEXT NOT NULL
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
CREATE INDEX calls_month ON calls(license_id, reserved);
