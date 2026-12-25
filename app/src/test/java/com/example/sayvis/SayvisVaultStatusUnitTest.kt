package com.example.sayvis

import com.example.sayvis.i18n.SayvisStrings
import org.junit.Assert.assertTrue
import org.junit.Test

/** The vault status must not claim unverified hardware protection. */
class SayvisVaultStatusUnitTest {
    @Test
    fun vaultLabelsDiscloseUnverifiedHardwareAndPossibleFallback() {
        val english = SayvisStrings.English
        assertTrue(english.vaultHardware.contains("not been independently verified"))
        assertTrue(english.vaultSoftware.contains("obfuscation"))
        assertTrue(english.vaultSoftware.contains("instead of encryption"))

        val persian = SayvisStrings.Persian
        assertTrue(persian.vaultHardware.contains("تأیید نشده"))
        assertTrue(persian.vaultSoftware.contains("مبهم‌سازی"))
        assertTrue(persian.vaultSoftware.contains("به‌جای رمزگذاری"))
    }
}
