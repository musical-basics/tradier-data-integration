import { NextResponse } from "next/server"
import { getMarketStatus } from "@/lib/market-calendar"
import { generateRealisticCandles } from "@/lib/simulated-data" // Import the generateRealisticCandles function

// Aggregate candles for larger timeframes
function aggregateCandles(candles: any[], factor: number) {
  const aggregatedCandles = []
  for (let i = 0; i < candles.length; i += factor) {
    const chunk = candles.slice(i, i + factor)
    if (chunk.length === 0) continue
    const open = chunk[0].open
    const high = Math.max(...chunk.map((c: any) => c.high))
    const low = Math.min(...chunk.map((c: any) => c.low))
    const close = chunk[chunk.length - 1].close
    const volume = chunk.reduce((sum: number, c: any) => sum + c.volume, 0)
    aggregatedCandles.push({ timestamp: chunk[0].timestamp, open, high, low, close, volume })
  }
  return aggregatedCandles
}

// Get interval minutes for resolution
function getIntervalMinutes(resolution: string) {
  const intervalMap: Record<string, number> = {
    "1": 1,
    "5": 5,
    "15": 15,
    "30": 30,
    "60": 60,
    "D": 1440,
    "W": 10080,
    "M": 43200,
  }
  return intervalMap[resolution] || 5
}

// Base prices for different tickers (used in simulated data) - Updated Jan 2026
const TICKER_BASE_PRICES: Record<string, number> = {
  SPX: 6050,
  SPY: 605,
  QQQ: 530,
  AAPL: 225,
  GOOGL: 198,
  TSLA: 415,
  NVDA: 138,
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const endpoint = searchParams.get("endpoint") || "quote"
  const symbol = searchParams.get("symbol") || "SPX"
  const tradierApiKey = process.env.TRADIER_API_KEY
  const finnhubApiKey = process.env.FINNHUB_API_KEY
  
  const marketStatus = getMarketStatus()
  const basePrice = TICKER_BASE_PRICES[symbol] || 100
  
  // Validate and clean the Finnhub API key (prevent malformed keys)
  const cleanFinnhubKey = finnhubApiKey?.trim() || ""
  const isValidFinnhubKey = cleanFinnhubKey.length > 10 && /^[a-zA-Z0-9]+$/.test(cleanFinnhubKey)

  console.log("[v0] Market data request:", { 
    endpoint,
    symbol,
    hasTradierKey: !!tradierApiKey, 
    hasFinnhubKey: !!finnhubApiKey,
    marketOpen: marketStatus.isOpen
  })

  try {
    // ========== QUOTE ENDPOINT ==========
    if (endpoint === "quote") {
      // Try Tradier first (works for after-hours quotes too)
      if (tradierApiKey) {
        try {
          const baseUrl = "https://api.tradier.com/v1/markets/quotes"
          const params = new URLSearchParams({
            symbols: symbol,
            greeks: "false",
            // Extended hours flag - this returns pre-market and after-hours data
          })

          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), 5000)

          const response = await fetch(`${baseUrl}?${params.toString()}`, {
            headers: {
              Authorization: `Bearer ${tradierApiKey}`,
              Accept: "application/json",
            },
            signal: controller.signal,
          })

          clearTimeout(timeoutId)

          if (response.ok) {
            const responseText = await response.text()
            
            if (!responseText.startsWith("Too Many") && responseText.trim().startsWith("{")) {
              const data = JSON.parse(responseText)
              const quote = data.quotes?.quote

              if (quote && quote.last) {
                console.log("[v0] Tradier quote:", { symbol, last: quote.last, change: quote.change })
                return NextResponse.json({
                  c: quote.last,
                  d: quote.change || 0,
                  dp: quote.change_percentage || 0,
                  h: quote.high || quote.last,
                  l: quote.low || quote.last,
                  o: quote.open || quote.last,
                  pc: quote.prevclose || quote.last - (quote.change || 0),
                  t: Math.floor(Date.now() / 1000),
                  source: "tradier",
                })
              }
            }
          }
          console.log("[v0] Tradier quote failed, trying Finnhub")
        } catch (e) {
          console.log("[v0] Tradier quote error:", e)
        }
      }

      // Try Finnhub as backup (provides after-hours data for US stocks)
      if (isValidFinnhubKey) {
        try {
          // Finnhub uses different symbols - map common ones
          const finnhubSymbol = symbol === "SPX" ? "^GSPC" : symbol
          
          const finnhubUrl = new URL("https://finnhub.io/api/v1/quote")
          finnhubUrl.searchParams.set("symbol", finnhubSymbol)
          finnhubUrl.searchParams.set("token", cleanFinnhubKey)
          
          const response = await fetch(finnhubUrl.toString(), { 
            next: { revalidate: 0 } 
          })

          if (response.ok) {
            const data = await response.json()
            if (data.c && data.c > 0 && !data.error) {
              console.log("[v0] Finnhub quote:", { symbol: finnhubSymbol, price: data.c })
              return NextResponse.json({
                c: data.c,
                d: data.d || 0,
                dp: data.dp || 0,
                h: data.h || data.c,
                l: data.l || data.c,
                o: data.o || data.c,
                pc: data.pc || data.c,
                t: Math.floor(Date.now() / 1000),
                source: "finnhub",
              })
            }
          }
          console.log("[v0] Finnhub quote failed")
        } catch (e) {
          console.log("[v0] Finnhub quote error:", e)
        }
      } else if (finnhubApiKey) {
        console.log("[v0] Skipping Finnhub - API key appears invalid")
      }

      // Try Yahoo Finance as final backup (public API, works after hours)
      try {
        const yahooSymbol = symbol === "SPX" ? "^GSPC" : symbol
        const response = await fetch(
          `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSymbol}?interval=1m&range=1d`,
          { 
            next: { revalidate: 0 },
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
          }
        )

        if (response.ok) {
          const data = await response.json()
          const result = data.chart?.result?.[0]
          const meta = result?.meta
          
          if (meta?.regularMarketPrice) {
            const price = meta.regularMarketPrice
            const prevClose = meta.previousClose || meta.chartPreviousClose || price
            const change = price - prevClose
            const changePercent = (change / prevClose) * 100
            
            console.log("[v0] Yahoo quote:", { symbol: yahooSymbol, price, afterHours: !marketStatus.isOpen })
            return NextResponse.json({
              c: price,
              d: change,
              dp: changePercent,
              h: meta.regularMarketDayHigh || price,
              l: meta.regularMarketDayLow || price,
              o: meta.regularMarketOpen || price,
              pc: prevClose,
              t: Math.floor(Date.now() / 1000),
              source: "yahoo",
              afterHours: !marketStatus.isOpen,
            })
          }
        }
        console.log("[v0] Yahoo quote failed")
      } catch (e) {
        console.log("[v0] Yahoo quote error:", e)
      }

      // Fallback to simulated data
      console.log("[v0] Using simulated quote for", symbol)
      const simulatedPrice = basePrice + (Math.random() - 0.5) * (basePrice * 0.003)
      const previousClose = basePrice * 0.998
      return NextResponse.json({
        c: simulatedPrice,
        d: simulatedPrice - previousClose,
        dp: ((simulatedPrice - previousClose) / previousClose) * 100,
        h: simulatedPrice + basePrice * 0.002,
        l: simulatedPrice - basePrice * 0.002,
        o: previousClose + basePrice * 0.001,
        pc: previousClose,
        t: Math.floor(Date.now() / 1000),
        source: "simulated",
      })
    }

    // ========== CANDLES ENDPOINT ==========
    if (endpoint === "candles") {
      const resolution = searchParams.get("resolution") || "5"
      const isIntraday = !["D", "W", "M"].includes(resolution)
      
      // Try Tradier for candles
      if (tradierApiKey) {
        try {
          const formatTradierDate = (date: Date) => {
            const year = date.getFullYear()
            const month = String(date.getMonth() + 1).padStart(2, "0")
            const day = String(date.getDate()).padStart(2, "0")
            const hours = String(date.getHours()).padStart(2, "0")
            const minutes = String(date.getMinutes()).padStart(2, "0")
            return `${year}-${month}-${day} ${hours}:${minutes}`
          }

          const formatTradierDateOnly = (date: Date) => {
            const year = date.getFullYear()
            const month = String(date.getMonth() + 1).padStart(2, "0")
            const day = String(date.getDate()).padStart(2, "0")
            return `${year}-${month}-${day}`
          }

          const endDate = new Date()
          let startDate: Date
          let baseUrl: string
          let params: URLSearchParams

          if (resolution === "D" || resolution === "W" || resolution === "M") {
            baseUrl = "https://api.tradier.com/v1/markets/history"
            
            if (resolution === "D") {
              startDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
            } else if (resolution === "W") {
              startDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)
            } else {
              startDate = new Date(Date.now() - 3 * 365 * 24 * 60 * 60 * 1000)
            }

            params = new URLSearchParams({
              symbol: symbol,
              interval: resolution === "D" ? "daily" : resolution === "W" ? "weekly" : "monthly",
              start: formatTradierDateOnly(startDate),
              end: formatTradierDateOnly(endDate),
            })
          } else {
            baseUrl = "https://api.tradier.com/v1/markets/timesales"
            
            const intervalMap: Record<string, string> = {
              "1": "1min",
              "5": "5min",
              "15": "15min",
              "30": "15min",
              "60": "15min",
              "240": "15min",
            }
            
            const tradierInterval = intervalMap[resolution] || "5min"
            const hoursBack = resolution === "1" ? 6 : resolution === "5" ? 12 : resolution === "240" ? 96 : 24
            startDate = new Date(Date.now() - hoursBack * 60 * 60 * 1000)

            params = new URLSearchParams({
              symbol: symbol,
              interval: tradierInterval,
              start: formatTradierDate(startDate),
              end: formatTradierDate(endDate),
            })
          }

          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), 5000)

          const response = await fetch(`${baseUrl}?${params.toString()}`, {
            headers: {
              Authorization: `Bearer ${tradierApiKey}`,
              Accept: "application/json",
            },
            signal: controller.signal,
          })

          clearTimeout(timeoutId)

          if (response.ok) {
            const responseText = await response.text()
            
            if (!responseText.startsWith("Too Many") && responseText.trim().startsWith("{")) {
              const data = JSON.parse(responseText)
              
              let rawCandles: any[] = []
              
              if (resolution === "D" || resolution === "W" || resolution === "M") {
                rawCandles = data.history?.day || []
              } else {
                rawCandles = data.series?.data || []
              }

              if (Array.isArray(rawCandles) && rawCandles.length > 0) {
                console.log("[v0] Tradier candles:", rawCandles.length, "for", symbol, resolution)
                
                let candles = rawCandles.map((item: any) => ({
                  timestamp: new Date(item.time || item.date).getTime(),
                  open: item.open,
                  high: item.high,
                  low: item.low,
                  close: item.close,
                  volume: item.volume || 0,
                }))

                if (resolution === "30" || resolution === "60") {
                  candles = aggregateCandles(candles, resolution === "30" ? 2 : 4)
                }

                return NextResponse.json({ candles, source: "tradier", resolution })
              }
            }
          }
          console.log("[v0] Tradier candles failed, trying Finnhub")
        } catch (e) {
          console.log("[v0] Tradier candles error:", e)
        }
      }

// Try Finnhub as backup for candles (only for daily+ timeframes)
      if (isValidFinnhubKey && !isIntraday) {
        try {
          const finnhubSymbol = symbol === "SPX" ? "^GSPC" : symbol
          const to = Math.floor(Date.now() / 1000)
          const from = to - 90 * 24 * 60 * 60 // 90 days

          const finnhubCandleUrl = new URL("https://finnhub.io/api/v1/stock/candle")
          finnhubCandleUrl.searchParams.set("symbol", finnhubSymbol)
          finnhubCandleUrl.searchParams.set("resolution", "D")
          finnhubCandleUrl.searchParams.set("from", from.toString())
          finnhubCandleUrl.searchParams.set("to", to.toString())
          finnhubCandleUrl.searchParams.set("token", cleanFinnhubKey)

          const response = await fetch(finnhubCandleUrl.toString(), { 
            next: { revalidate: 0 } 
          })

          if (response.ok) {
            const data = await response.json()
            if (data.s === "ok" && data.t && data.t.length > 0 && !data.error) {
              const candles = data.t.map((timestamp: number, i: number) => ({
                timestamp: timestamp * 1000,
                open: data.o[i],
                high: data.h[i],
                low: data.l[i],
                close: data.c[i],
                volume: data.v[i],
              }))
              console.log("[v0] Finnhub candles:", candles.length)
              return NextResponse.json({ candles, source: "finnhub", resolution })
            }
          }
          console.log("[v0] Finnhub candles failed")
        } catch (e) {
          console.log("[v0] Finnhub candles error:", e)
        }
      }

      // Try Yahoo Finance for candles (works after hours with extended hours data)
      try {
        const yahooSymbol = symbol === "SPX" ? "^GSPC" : symbol
        const intervalMap: Record<string, string> = {
          "1": "1m",
          "5": "5m",
          "15": "15m",
          "30": "30m",
          "60": "1h",
          "D": "1d",
          "W": "1wk",
          "M": "1mo",
        }
        const yahooInterval = intervalMap[resolution] || "5m"
        const rangeMap: Record<string, string> = {
          "1": "1d",
          "5": "5d",
          "15": "5d",
          "30": "1mo",
          "60": "1mo",
          "D": "6mo",
          "W": "2y",
          "M": "5y",
        }
        const yahooRange = rangeMap[resolution] || "5d"

        const response = await fetch(
          `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSymbol}?interval=${yahooInterval}&range=${yahooRange}&includePrePost=true`,
          { 
            next: { revalidate: 0 },
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
          }
        )

        if (response.ok) {
          const data = await response.json()
          const result = data.chart?.result?.[0]
          const timestamps = result?.timestamp
          const quote = result?.indicators?.quote?.[0]

          if (timestamps && quote && timestamps.length > 0) {
            const candles = timestamps.map((ts: number, i: number) => ({
              timestamp: ts * 1000,
              open: quote.open?.[i] || quote.close?.[i],
              high: quote.high?.[i] || quote.close?.[i],
              low: quote.low?.[i] || quote.close?.[i],
              close: quote.close?.[i],
              volume: quote.volume?.[i] || 0,
            })).filter((c: any) => c.close != null)

            if (candles.length > 0) {
              console.log("[v0] Yahoo candles:", candles.length, "for", symbol, "includePrePost=true")
              return NextResponse.json({ candles, source: "yahoo", resolution, afterHours: true })
            }
          }
        }
        console.log("[v0] Yahoo candles failed")
      } catch (e) {
        console.log("[v0] Yahoo candles error:", e)
      }

      // Fallback to simulated candles
      console.log("[v0] Using simulated candles for", symbol, resolution)
      const intervalMinutes = getIntervalMinutes(resolution)
      const candles = generateRealisticCandles(basePrice, 100, intervalMinutes)
      return NextResponse.json({ candles, source: "simulated", resolution })
    }

    return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 })
  } catch (error) {
    console.log("[v0] API error:", error)
    const candles = generateRealisticCandles(basePrice, 100, 5)
    return NextResponse.json({ candles, source: "simulated" })
  }
}
