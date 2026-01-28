import type { RunAlert } from "@/lib/indicators"

export interface AlertItem {
  id: string
  type: "opportunity" | "danger" | "caution" | "info" | "BULLISH_REVERSAL" | "BEARISH_REVERSAL"
  severity?: "high" | "medium" | "low"
  title: string
  message?: string
  subtitle?: string
  timestamp: Date
  dismissed?: boolean
  signals?: string[]
  fullAlert?: RunAlert
}
