// /api/tradier/quote - Zero-cache, mark-first quotes
// Usage: GET /api/tradier/quote?symbols=SPY,AAPL,TSLA,GOOGL,NVDA,QQQ,SPX

import { NextResponse } from "next/server"
import {
  type TradierRawQuote,
  type NormalizedQuote,
  type QuoteApiResponse,
  getSymbolType,
  calculateDataHealth,
  calculateMarkPrice,
  sanitizeSymbols,
  validateTradierConfig,
  NO_CACHE_HEADERS,
  DEFAULT_WATCHLIST,
} from "@/lib/tradier-types"

// Force dynamic - no caching
export const dynamic = "force-dynamic"
export const fetchCache = "force-no-store"
export const revalidate = 0

// Normalize raw Tradier quote to our format
function normalizeQuote(raw: TradierRawQuote, includeRaw = false): NormalizedQuote {
  const symbolType = getSymbolType(raw.symbol)

  // Extract timestamps (Tradier uses Unix seconds, we convert to ms)
  const bidTime = raw.bid_date ? raw.bid_date * 1000 : raw.biddate ? raw.biddate * 1000 : null
  const askTime = raw.ask_date ? raw.ask_date * 1000 : raw.askdate ? raw.askdate * 1000 : null
  const tradeTime = raw.trade_date ? raw.trade_date * 1000 : null

  // Calculate mark-first pricing (CRITICAL for stable display)
  const { mark, displayPrice } = calculateMarkPrice(raw.bid, raw.ask, raw.last)

  // Calculate data health
  const { status, reason } = calculateDataHealth(bidTime, askTime, tradeTime, symbolType)

  // Get most recent timestamp
  const timestamps = [bidTime, askTime, tradeTime, Date.now()].filter((t): t is number => t !== null)
  const lastUpdated = Math.max(...timestamps)

  // Calculate change from prevclose
  const prevClose = raw.prevclose || raw.close || 0
  const change = raw.change ?? (displayPrice > 0 && prevClose > 0 ? displayPrice - prevClose : 0)
  const changePercent = raw.change_percentage ?? (prevClose > 0 ? (change / prevClose) * 100 : 0)

  return {
    symbol: raw.symbol,
    symbolType,
    type: raw.type,
    description: raw.description || raw.symbol,

    bid: raw.bid || 0,
    ask: raw.ask || 0,
    last: raw.last || 0,
    mark,
    displayPrice, // MARK-FIRST - this is the stable price

    change,
    changePercent,
    prevClose,

    open: raw.open,
    high: raw.high,
    low: raw.low,

    volume: raw.volume || 0,

    bidTime,
    askTime,
    tradeTime,
    lastUpdated,

    status,
    statusReason: reason,
    isIndex: symbolType === "index",

    ...(includeRaw ? { raw } : {}),
  }
}

export async function GET(request: Request) {
  // Validate Tradier config
  const config = validateTradierConfig()
  if (!config.valid) {
    return NextResponse.json({ error: config.error }, { status: 500, headers: NO_CACHE_HEADERS })
  }

  const { searchParams } = new URL(request.url)
  const symbolsParam = searchParams.get("symbols")
  const includeRaw = searchParams.get("raw") === "true"

  // Sanitize and default to watchlist if no symbols provided
  const symbols = symbolsParam ? sanitizeSymbols(symbolsParam) : [...DEFAULT_WATCHLIST]

  if (symbols.length === 0) {
    return NextResponse.json({ error: "No valid symbols provided" }, { status: 400, headers: NO_CACHE_HEADERS })
  }

  try {
    // Build URL with proper encoding
    const url = new URL(`${config.baseUrl}/markets/quotes`)
    url.searchParams.set("symbols", symbols.join(","))
    url.searchParams.set("greeks", "false")

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error("[Tradier Quote] API error:", response.status, errorText.slice(0, 300))
      return NextResponse.json(
        { error: `Tradier API error: ${response.status}`, details: errorText.slice(0, 300) },
        { status: response.status, headers: NO_CACHE_HEADERS }
      )
    }

    const data = await response.json()

    // Handle Tradier's response format (can be single quote or array)
    let rawQuotes: TradierRawQuote[] = []
    if (data.quotes?.quote) {
      rawQuotes = Array.isArray(data.quotes.quote) ? data.quotes.quote : [data.quotes.quote]
    }

    // Normalize all quotes with mark-first pricing
    const quotes: NormalizedQuote[] = rawQuotes.map((raw) => normalizeQuote(raw, includeRaw))

    const responseData: QuoteApiResponse = {
      quotes,
      timestamp: Date.now(),
      streamAvailable: true,
    }

    return NextResponse.json(responseData, { headers: NO_CACHE_HEADERS })
  } catch (error) {
    console.error("[Tradier Quote] Fetch error:", error)
    return NextResponse.json(
      { error: "Failed to fetch quotes", details: String(error) },
      { status: 500, headers: NO_CACHE_HEADERS }
    )
  }
}
