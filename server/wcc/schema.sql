-- No column here can hold a name, an account number, an address or free text
-- from a custodian file. Household and account ids are keyed hashes made in the
-- browser. `households.note` is the one free-text field and passes the Presidio
-- gate before it is written.
CREATE TABLE IF NOT EXISTS households (
  id VARCHAR PRIMARY KEY,
  note VARCHAR DEFAULT '',
  st_rate DOUBLE DEFAULT 0.408,
  lt_rate DOUBLE DEFAULT 0.238,
  ordinary_rate DOUBLE DEFAULT 0.37,
  ytd_st DOUBLE DEFAULT 0,
  ytd_lt DOUBLE DEFAULT 0,
  carry_st DOUBLE DEFAULT 0,
  carry_lt DOUBLE DEFAULT 0,
  synthetic BOOLEAN DEFAULT FALSE,
  tax_year INTEGER                 -- year the ytd figures belong to; NULL: none entered
);
CREATE TABLE IF NOT EXISTS accounts (
  id VARCHAR PRIMARY KEY,
  household_id VARCHAR NOT NULL,
  kind VARCHAR NOT NULL,           -- taxable | ira | roth | other_deferred
  cash DOUBLE DEFAULT 0,
  sweep_yield DOUBLE,              -- NULL: use the configured default
  cash_reserve DOUBLE,             -- NULL: use the configured percentage
  drip BOOLEAN DEFAULT FALSE,
  positions_as_of DATE,
  activity_from DATE,
  activity_to DATE
);
CREATE TABLE IF NOT EXISTS lots (
  id VARCHAR PRIMARY KEY,
  account_id VARCHAR NOT NULL,
  symbol VARCHAR NOT NULL,
  qty DOUBLE NOT NULL,
  basis DOUBLE,                    -- total cost; NULL when the file has none
  acquired DATE                    -- NULL when the file has none
);
CREATE TABLE IF NOT EXISTS activity (
  id VARCHAR PRIMARY KEY,
  account_id VARCHAR NOT NULL,
  trade_date DATE NOT NULL,
  side VARCHAR NOT NULL,           -- buy | sell
  symbol VARCHAR NOT NULL,
  qty DOUBLE NOT NULL,
  realized DOUBLE,                 -- NULL when the file has none
  reinvest BOOLEAN DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS quotes (
  symbol VARCHAR PRIMARY KEY,
  price DOUBLE NOT NULL,
  as_of TIMESTAMPTZ NOT NULL,
  source VARCHAR NOT NULL
);
CREATE TABLE IF NOT EXISTS closes (
  symbol VARCHAR NOT NULL,
  day DATE NOT NULL,
  close DOUBLE NOT NULL,           -- split adjusted
  adj_close DOUBLE NOT NULL,       -- split and dividend adjusted
  source VARCHAR NOT NULL,
  PRIMARY KEY (symbol, day)
);
CREATE TABLE IF NOT EXISTS nport_filings (
  symbol VARCHAR PRIMARY KEY,
  accession VARCHAR NOT NULL,
  report_date DATE NOT NULL,
  net_assets DOUBLE,
  fetched_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS nport_holdings (
  symbol VARCHAR NOT NULL,         -- the fund
  holding_key VARCHAR NOT NULL,    -- one security: ISIN (its CUSIP part if US or CA), else CUSIP, LEI, name
  lei VARCHAR,                     -- the issuer's legal entity identifier
  name VARCHAR,
  name_key VARCHAR,                -- name with punctuation and legal suffixes removed
  ticker VARCHAR,
  asset_cat VARCHAR,
  country VARCHAR,
  weight DOUBLE NOT NULL           -- fraction of fund net assets
);
CREATE TABLE IF NOT EXISTS issuers (symbol VARCHAR PRIMARY KEY, name VARCHAR NOT NULL);
CREATE TABLE IF NOT EXISTS scans (
  id VARCHAR PRIMARY KEY,
  ran_at TIMESTAMPTZ NOT NULL,
  as_of DATE NOT NULL,             -- trade date the findings assume
  trigger VARCHAR NOT NULL,
  households INTEGER NOT NULL,
  findings INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS findings (
  scan_id VARCHAR NOT NULL,
  household_id VARCHAR NOT NULL,
  account_id VARCHAR NOT NULL,
  kind VARCHAR NOT NULL,           -- harvest | cash
  symbol VARCHAR,
  status VARCHAR NOT NULL,         -- ready | locked | unverified
  value DOUBLE NOT NULL,           -- dollars: tax saved this year, or yield per year
  detail JSON NOT NULL
);
