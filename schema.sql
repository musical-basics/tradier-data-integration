-- Create alerts table
CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  title TEXT NOT NULL,
  message TEXT,
  subtitle TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  dismissed BOOLEAN NOT NULL DEFAULT false,
  signals TEXT[],
  full_alert JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Create trades table (Trade Archive)
CREATE TABLE IF NOT EXISTS trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  date DATE NOT NULL,
  time TEXT NOT NULL,
  symbol TEXT NOT NULL,
  strike NUMERIC NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('CALL', 'PUT')),
  entry NUMERIC NOT NULL,
  exit NUMERIC NOT NULL,
  pnl_percent NUMERIC NOT NULL,
  pnl_dollar NUMERIC,
  
  -- Indicator readings
  adx NUMERIC,
  adx_trend TEXT,
  ewo NUMERIC,
  rsi NUMERIC,
  rvol NUMERIC,
  macd_histogram NUMERIC,
  vwap_position TEXT,
  
  -- SuperTrend data
  super_trend_signal TEXT,
  super_trend_timeframe TEXT,
  super_trend_flip_time TEXT,
  super_trend_delay NUMERIC,
  
  -- Pivot points
  pivot_r3 NUMERIC,
  pivot_r2 NUMERIC,
  pivot_r1 NUMERIC,
  pivot_p NUMERIC,
  pivot_s1 NUMERIC,
  pivot_s2 NUMERIC,
  pivot_s3 NUMERIC,
  
  notes TEXT,
  tags TEXT[],
  source TEXT DEFAULT 'manual',
  
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row Level Security (RLS)
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE trades ENABLE ROW LEVEL SECURITY;

-- Create policies for public access (since no Auth is implemented yet)
-- WARNING: These policies allow anyone to read/write. Tweak these for production.

-- Alerts Policies
CREATE POLICY "Allow public read access on alerts" ON alerts
  FOR SELECT USING (true);

CREATE POLICY "Allow public insert access on alerts" ON alerts
  FOR INSERT WITH CHECK (true);

CREATE POLICY "Allow public update access on alerts" ON alerts
  FOR UPDATE USING (true);

-- Trades Policies
CREATE POLICY "Allow public read access on trades" ON trades
  FOR SELECT USING (true);

CREATE POLICY "Allow public insert access on trades" ON trades
  FOR INSERT WITH CHECK (true);

CREATE POLICY "Allow public update access on trades" ON trades
  FOR UPDATE USING (true);

-- Create simple indexes for common queries
CREATE INDEX IF NOT EXISTS idx_alerts_timestamp ON alerts(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_trades_date ON trades(date DESC);
CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol);
