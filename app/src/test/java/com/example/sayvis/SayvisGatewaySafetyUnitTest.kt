package com.example.sayvis

import com.example.sayvis.settings.MtBridgeKind
import com.example.sayvis.settings.MtGatewayProfile
import com.example.sayvis.settings.TradingExecutionMode
import com.example.sayvis.trading.MetaTraderGateway
import com.example.sayvis.trading.MtConnectionPhase
import com.example.sayvis.trading.MtGatewayState
import com.example.sayvis.trading.MtOrderRequest
import com.example.sayvis.trading.MtOrderResult
import com.example.sayvis.trading.MtOrderSide
import com.example.sayvis.trading.MtPosition
import com.example.sayvis.trading.OrderGateReason
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Offline-only regressions; these tests never submit an order to a broker. */
class SayvisGatewaySafetyUnitTest {
    private val position = MtPosition(
        ticket = "test-ticket", symbol = "EURUSD", side = MtOrderSide.BUY,
        volume = 0.1, openPrice = 1.0, currentPrice = 1.1, profit = 0.0
    )

    private fun simulatedState() = MtGatewayState(
        phase = MtConnectionPhase.SIMULATED,
        profile = MtGatewayProfile(
            bridgeKind = MtBridgeKind.OFFLINE_SIM,
            executionMode = TradingExecutionMode.PAPER_SIMULATION,
            maxLotSize = 0.01,
            autoCloseOnDrawdown = true,
            maxDailyLossUsd = 1.0
        ),
        positions = listOf(position),
        dailyPnl = -10.0
    )

    @Test
    fun `emergency lock also stops the opposite-order position path`() = runBlocking {
        val result = MetaTraderGateway().closePosition(
            "test-ticket", simulatedState(), emergencyLockActive = true, isStrategyTrade = true
        )
        assertFalse(result.accepted)
        assertEquals(OrderGateReason.EMERGENCY_LOCK, result.blockedBy)
        assertEquals("BLOCKED", result.auditOutcome)
    }

    @Test
    fun `strategy path preserves owner bypass and simulation remains labelled`() = runBlocking {
        val result = MetaTraderGateway().placeOrder(
            MtOrderRequest("EURUSD", MtOrderSide.BUY, volume = 0.1),
            simulatedState(), emergencyLockActive = false, liveConfirmed = false, isStrategyTrade = true
        )
        assertTrue(result.accepted)
        assertTrue(result.simulated)
        assertEquals("SIMULATED", result.auditOutcome)
    }

    @Test
    fun `opposite order is not described as a verified close`() = runBlocking {
        val result = MetaTraderGateway().closePosition(
            "test-ticket", simulatedState(), emergencyLockActive = false, isStrategyTrade = true
        )
        assertTrue(result.simulated)
        assertTrue(result.detailEn.contains("not a verified close"))
    }

    @Test
    fun `invalid real bridge does not silently turn into simulator`() = runBlocking {
        val profile = MtGatewayProfile(
            bridgeKind = MtBridgeKind.SELF_HOSTED, bridgeUrl = "not-a-valid-url", login = "test"
        )
        val state = MetaTraderGateway().connect(profile)
        assertEquals(MtConnectionPhase.ERROR, state.phase)
        assertFalse(state.isSimulated)
        assertFalse(state.isConnected)
    }

    @Test
    fun `submission outcome does not claim a fill or rejection`() {
        assertEquals("SUBMITTED_UNVERIFIED", MtOrderResult(accepted = true).auditOutcome)
        assertEquals("SIMULATED", MtOrderResult(accepted = true, simulated = true).auditOutcome)
        assertEquals("OUTCOME_UNKNOWN", MtOrderResult(accepted = false, blockedBy = OrderGateReason.OUTCOME_UNKNOWN).auditOutcome)
        assertEquals("BLOCKED", MtOrderResult(accepted = false, blockedBy = OrderGateReason.EMERGENCY_LOCK).auditOutcome)
    }
}
