#!/usr/bin/env python3
"""Independent Python examples plus source checks for Android regressions.

These do not execute the Kotlin application and do not replace JUnit,
Android CI, or broker integration tests.
"""

import json
import math
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
MARKET = ROOT / "app/src/main/java/com/example/sayvis/trading/MarketDataService.kt"
ARENA = ROOT / "app/src/main/java/com/example/sayvis/agent/ArenaAgent.kt"
ARENA_CANVAS = ROOT / "app/src/main/java/com/example/sayvis/ui/components/ArenaCanvas.kt"
GATEWAY = ROOT / "app/src/main/java/com/example/sayvis/trading/MetaTraderGateway.kt"
GATEWAY_MODELS = ROOT / "app/src/main/java/com/example/sayvis/trading/MtGatewayModels.kt"
VIEWMODEL = ROOT / "app/src/main/java/com/example/sayvis/ui/SayvisViewModel.kt"
GATEWAY_SCREEN = ROOT / "app/src/main/java/com/example/sayvis/ui/screens/TradingGatewayScreen.kt"


def close_prices(payload: str) -> list[float]:
    # CoinGecko's documented row shape: [time, open, high, low, close].
    return [row[4] for row in json.loads(payload) if len(row) >= 5]


def estimate_tether_toman(usdt_usd: float, usd_irr: float | None) -> float:
    if usd_irr is None or not math.isfinite(usd_irr) or usd_irr <= 0:
        raise ValueError("IRR is required")
    if not math.isfinite(usdt_usd) or usdt_usd <= 0:
        raise ValueError("USDT/USD must be positive")
    return usdt_usd * usd_irr / 10.0


def audit_outcome(accepted: bool, simulated: bool = False, unknown: bool = False) -> str:
    if unknown:
        return "OUTCOME_UNKNOWN"
    if not accepted:
        return "BLOCKED"
    return "SIMULATED" if simulated else "SUBMITTED_UNVERIFIED"


class MarketDataTwinTest(unittest.TestCase):
    def test_ohlc_uses_close_not_low(self):
        payload = '[[1788000000000,4200.5,4310.2,4190.1,4305.45],[1788086400000,4305.0,4320.0,4250.0,4299.9]]'
        self.assertEqual(close_prices(payload), [4305.45, 4299.9])
        source = MARKET.read_text(encoding="utf-8")
        self.assertRegex(source, r"parseCoinGeckoOhlc\(json\)\.map\s*\{\s*it\[4\]\s*\}")
        self.assertRegex(source, re.compile(r"fun goldSeries\(\).*?parseCoinGeckoCloses\(body\)", re.S))

    def test_tether_estimate_has_toman_units(self):
        self.assertEqual(estimate_tether_toman(1.0, 1_500_000), 150_000)
        self.assertEqual(estimate_tether_toman(1.01, 1_500_000), 151_500)
        source = MARKET.read_text(encoding="utf-8")
        self.assertIn("usdtUsd * irrOfficial / 10.0", source)
        self.assertNotIn("Symbol.USDTIRT, usdtUsd, change", source)

    def test_invalid_or_missing_exchange_rate_is_not_a_toman_quote(self):
        for rate in (None, 0.0, -1.0, float("nan"), float("inf")):
            with self.subTest(rate=rate), self.assertRaises(ValueError):
                estimate_tether_toman(1.0, rate)
        self.assertIn('irrOfficial ?: error("USDT/IRT unavailable', MARKET.read_text(encoding="utf-8"))

    def test_gold_proxy_is_labelled_estimated(self):
        source = MARKET.read_text(encoding="utf-8")
        gold = source.split("suspend fun goldQuote()", 1)[1].split("suspend fun usdtUsd()", 1)[0]
        self.assertIn("PAXG ≈ XAU", gold)
        self.assertIn("estimated = true", gold)

    def test_arena_examples_are_explicitly_simulated(self):
        source = ARENA.read_text(encoding="utf-8")
        self.assertIn("SIMULATION ONLY — no real tool call", source)
        self.assertIn("شبیه‌سازی است", source)
        self.assertIn('title = "SIMULATION — ${it.title}"', source)

    def test_static_arena_preview_has_no_script_or_network_access(self):
        source = ARENA.read_text(encoding="utf-8")
        html = source.split("fun generateHtmlPreview(goal: String): String", 1)[1].split("suspend fun simulateTool", 1)[0]
        self.assertNotIn("<script", html)
        self.assertNotIn("https://", html)
        self.assertNotIn("onclick=", html)
        canvas = ARENA_CANVAS.read_text(encoding="utf-8")
        for setting in ("settings.javaScriptEnabled = false", "settings.domStorageEnabled = false",
                        "settings.blockNetworkLoads = true", "settings.allowFileAccess = false",
                        "settings.allowContentAccess = false"):
            self.assertIn(setting, canvas)

    def test_trade_outcomes_distinguish_simulation_submission_and_uncertainty(self):
        self.assertEqual(audit_outcome(True, simulated=True), "SIMULATED")
        self.assertEqual(audit_outcome(True), "SUBMITTED_UNVERIFIED")
        self.assertEqual(audit_outcome(False, unknown=True), "OUTCOME_UNKNOWN")
        self.assertEqual(audit_outcome(False), "BLOCKED")
        model = GATEWAY_MODELS.read_text(encoding="utf-8")
        for label in ("SIMULATED", "SUBMITTED_UNVERIFIED", "OUTCOME_UNKNOWN", "BLOCKED"):
            self.assertIn(f'"{label}"', model)
        gateway = GATEWAY.read_text(encoding="utf-8")
        self.assertIn('ticket = ticket.takeIf { it.isNotBlank() }', gateway)
        self.assertNotIn('ticket.ifBlank { "ORD-', gateway)
        self.assertIn("OrderGateReason.OUTCOME_UNKNOWN", gateway)
        self.assertIn("result = result.auditOutcome", VIEWMODEL.read_text(encoding="utf-8"))

    def test_emergency_lock_reaches_opposite_order_path(self):
        gateway = GATEWAY.read_text(encoding="utf-8")
        close = gateway.split("suspend fun closePosition(", 1)[1].split("// ----", 1)[0]
        self.assertIn("emergencyLockActive = emergencyLockActive", close)
        self.assertNotIn("emergencyLockActive = false", close)
        self.assertIn("emergencyLockActive = current.emergencyLockActive", VIEWMODEL.read_text(encoding="utf-8"))
        self.assertIn("hedging account may open a new position", close)
        self.assertIn("Opposite order", GATEWAY_SCREEN.read_text(encoding="utf-8"))

    def test_failed_live_bridge_is_not_silently_simulated(self):
        gateway = GATEWAY.read_text(encoding="utf-8")
        connect = gateway.split("suspend fun connect(", 1)[1].split("suspend fun probe(", 1)[0]
        failure = connect.split("onFailure = { error ->", 1)[1]
        self.assertIn("phase = MtConnectionPhase.ERROR", failure)
        self.assertNotIn("simulatedState(", failure)
        self.assertNotIn("quotes.ifEmpty { simulator.seedQuotes", connect)


if __name__ == "__main__":
    unittest.main(verbosity=2)
