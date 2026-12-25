package com.example.sayvis

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.sayvis.scripts.AutomationScript
import com.example.sayvis.scripts.ScriptStore
import com.example.sayvis.scripts.ScriptTrigger
import com.example.sayvis.settings.AppearanceMode
import com.example.sayvis.settings.SecureVault
import com.example.sayvis.settings.SettingsStore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Uses only disposable Robolectric preferences and synthetic credentials. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SayvisSeparatedDataUnitTest {
    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        clearTestPreferences()
    }

    @After
    fun tearDown() = clearTestPreferences()

    private fun clearTestPreferences() {
        for (name in listOf("sayvis_settings", "sayvis_secure_vault", "sayvis_scripts")) {
            context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }

    private fun settingsStore(): SettingsStore = SettingsStore::class.java
        .getDeclaredConstructor(Context::class.java).apply { isAccessible = true }.newInstance(context)

    private fun scriptStore(): ScriptStore = ScriptStore::class.java
        .getDeclaredConstructor(Context::class.java).apply { isAccessible = true }.newInstance(context)

    @Test
    fun `legacy fields and vault slots survive ordinary updates and settings reset`() {
        val settingsPrefs = context.getSharedPreferences("sayvis_settings", Context.MODE_PRIVATE)
        val legacy = JSONObject("""{"mt":{"enabled":true,"execMode":"LIVE_EXECUTION","custom":{"v":9}},"tradeAuto":true,"tradeTuning":"old","tvAutoLogin":true,"futureUnknown":"keep"}""")
        settingsPrefs.edit().putString("settings_json_v3", legacy.toString()).commit()
        val vault = SecureVault(context)
        vault.put("sec_mt_password", "synthetic-password")
        vault.put("sec_mt_token", "synthetic-token")
        val store = settingsStore()

        store.update { it.copy(appearance = AppearanceMode.HIGH_CONTRAST) }
        val afterUpdate = JSONObject(settingsPrefs.getString("settings_json_v3", null)!!)
        for (key in listOf("mt", "tradeAuto", "tradeTuning", "tvAutoLogin", "futureUnknown")) {
            assertEquals(legacy.get(key).toString(), afterUpdate.get(key).toString())
        }
        assertEquals("HIGH_CONTRAST", afterUpdate.getString("appearance"))
        assertEquals("synthetic-password", vault.get("sec_mt_password"))
        assertEquals("synthetic-token", vault.get("sec_mt_token"))

        store.resetToDefaults()
        val afterReset = JSONObject(settingsPrefs.getString("settings_json_v3", null)!!)
        for (key in listOf("mt", "tradeAuto", "tradeTuning", "tvAutoLogin")) {
            assertEquals(legacy.get(key).toString(), afterReset.get(key).toString())
        }
        assertFalse(afterReset.has("appearance"))
        assertEquals("synthetic-password", vault.get("sec_mt_password"))
        assertEquals("synthetic-token", vault.get("sec_mt_token"))
    }

    @Test
    fun `invalid old settings are not overwritten on an update or reset`() {
        val prefs = context.getSharedPreferences("sayvis_settings", Context.MODE_PRIVATE)
        val damaged = "{not-valid-json"
        prefs.edit().putString("settings_json_v3", damaged).commit()
        val store = settingsStore()
        assertTrue(runCatching { store.update { it.copy(appearance = AppearanceMode.HIGH_CONTRAST) } }.isFailure)
        assertTrue(runCatching { store.resetToDefaults() }.isFailure)
        assertEquals(damaged, prefs.getString("settings_json_v3", null))
    }

    @Test
    fun `new installations do not create legacy settings`() {
        val store = settingsStore()
        store.update { it.copy(appearance = AppearanceMode.HIGH_CONTRAST) }
        val prefs = context.getSharedPreferences("sayvis_settings", Context.MODE_PRIVATE)
        val saved = JSONObject(prefs.getString("settings_json_v3", null)!!)
        for (key in listOf("mt", "tradeAuto", "tradeTuning", "tvAutoLogin")) assertFalse(saved.has(key))
    }

    @Test
    fun `old scripts remain intact when a different script is saved`() {
        val prefs = context.getSharedPreferences("sayvis_scripts", Context.MODE_PRIVATE)
        val source = "ON MARKET THEN log \"original source\""
        val old = JSONObject().put("id", "legacy").put("name", "old")
            .put("trigger", "MARKET").put("source", source)
        prefs.edit().putString("scripts_json_v1", JSONArray().put(old).toString()).commit()
        val store = scriptStore()
        assertEquals(ScriptTrigger.MARKET, store.find("legacy")!!.trigger)
        store.upsert(AutomationScript(id = "other", name = "other", source = "ON MANUAL THEN log \"ok\""))
        val stored = JSONArray(prefs.getString("scripts_json_v1", null)!!).getJSONObject(0)
        assertEquals("MARKET", stored.getString("trigger"))
        assertEquals(source, stored.getString("source"))
    }
}
