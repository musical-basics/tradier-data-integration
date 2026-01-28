// /api/tradier/options/roots - Get available option roots for a symbol
// Usage: GET /api/tradier/options/roots?underlying=SPX
// Returns available roots (e.g., SPX, SPXW) with preferred root selection

import { NextResponse } from "next/server"
import {
  type OptionsRootsResponse,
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
  const underlyingParam = searchParams.get("underlying") || searchParams.get("symbol")

  if (!underlyingParam) {
    return NextResponse.json(
      { error: "underlying parameter is required" },
      { status: 400, headers: NO_CACHE_HEADERS }
    )
  }

  const underlying = sanitizeSymbol(underlyingParam)

  try {
    // Use Tradier's options lookup endpoint to find available roots
    const url = new URL(`${config.baseUrl}/markets/options/lookup`)
    url.searchParams.set("underlying", underlying)

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    })

    if (!response.ok) {
      // If lookup fails, fall back to using the underlying symbol as the only root
      console.warn(`[Tradier Roots] Lookup failed for ${underlying}, falling back to [${underlying}]`)
      const fallbackResponse: OptionsRootsResponse = {
        underlying,
        roots: [underlying],
        preferredRoot: underlying,
      }
      return NextResponse.json(fallbackResponse, { headers: NO_CACHE_HEADERS })
    }

    const data = await response.json()

    // Extract roots from response
    let roots: string[] = []

    if (data.symbols) {
      // Tradier returns symbols array with root_symbol field
      const symbolsArray = Array.isArray(data.symbols) ? data.symbols : [data.symbols]
      const rootSet = new Set<string>()

      for (const sym of symbolsArray) {
        if (sym.root_symbol) {
          rootSet.add(sym.root_symbol)
        }
      }

      roots = Array.from(rootSet)
    }

    // If no roots found, fall back to underlying
    if (roots.length === 0) {
      roots = [underlying]
    }

    // Determine preferred root
    // For SPX: prefer SPXW (weekly) over SPX (monthly) for more frequent expirations
    let preferredRoot = underlying
    if (underlying === "SPX") {
      if (roots.includes("SPXW")) {
        preferredRoot = "SPXW"
      } else if (roots.includes("SPX")) {
        preferredRoot = "SPX"
      }
    } else {
      // For other symbols, prefer the underlying itself if available
      preferredRoot = roots.includes(underlying) ? underlying : roots[0]
    }

    const responseData: OptionsRootsResponse = {
      underlying,
      roots,
      preferredRoot,
    }

    return NextResponse.json(responseData, { headers: NO_CACHE_HEADERS })
  } catch (error) {
    console.error("[Tradier Roots] Fetch error:", error)

    // Fall back to underlying on error
    const fallbackResponse: OptionsRootsResponse = {
      underlying,
      roots: [underlying],
      preferredRoot: underlying,
    }
    return NextResponse.json(fallbackResponse, { headers: NO_CACHE_HEADERS })
  }
}
