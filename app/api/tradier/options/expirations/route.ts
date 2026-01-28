// /api/tradier/options/expirations - Get available expirations for a symbol
// Usage: GET /api/tradier/options/expirations?symbol=SPY

import { NextResponse } from "next/server"
import {
  type ExpirationsResponse,
  sanitizeSymbol,
  validateTradierConfig,
  NO_CACHE_HEADERS,
} from "@/lib/tradier-types"

// Force dynamic - no caching
export const dynamic = "force-dynamic"
export const fetchCache = "force-no-store"
export const revalidate = 0

export async function GET(request: Request) {
  const config = validateTradierConfig()
  if (!config.valid) {
    return NextResponse.json({ error: config.error }, { status: 500, headers: NO_CACHE_HEADERS })
  }

  const { searchParams } = new URL(request.url)
  const symbolParam = searchParams.get("symbol")

  if (!symbolParam) {
    return NextResponse.json(
      { error: "symbol parameter is required" },
      { status: 400, headers: NO_CACHE_HEADERS }
    )
  }

  const symbol = sanitizeSymbol(symbolParam)

  try {
    const url = new URL(`${config.baseUrl}/markets/options/expirations`)
    url.searchParams.set("symbol", symbol)
    url.searchParams.set("includeAllRoots", "true")
    url.searchParams.set("strikes", "false")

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
      console.error("[Tradier Expirations] API error:", response.status, errorText.slice(0, 300))
      return NextResponse.json(
        { error: `Tradier API error: ${response.status}`, details: errorText.slice(0, 300) },
        { status: response.status, headers: NO_CACHE_HEADERS }
      )
    }

    const data = await response.json()

    // Extract expirations
    let expirations: string[] = []
    if (data.expirations?.date) {
      expirations = Array.isArray(data.expirations.date) ? data.expirations.date : [data.expirations.date]
    }

    const responseData: ExpirationsResponse = {
      symbol,
      expirations,
    }

    return NextResponse.json(responseData, { headers: NO_CACHE_HEADERS })
  } catch (error) {
    console.error("[Tradier Expirations] Fetch error:", error)
    return NextResponse.json(
      { error: "Failed to fetch expirations", details: String(error) },
      { status: 500, headers: NO_CACHE_HEADERS }
    )
  }
}
