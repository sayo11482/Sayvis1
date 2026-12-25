package com.example.sayvis.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoFixHigh
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Button
import androidx.compose.material3.IconButton
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.sayvis.i18n.LocalStrings
import com.example.sayvis.i18n.PersianFormat
import com.example.sayvis.scripts.AutomationScript
import com.example.sayvis.scripts.ScriptEngine
import com.example.sayvis.scripts.ScriptRunResult
import com.example.sayvis.scripts.ScriptTrigger
import com.example.sayvis.ui.components.ButtonTone
import com.example.sayvis.ui.components.SayvisButton
import com.example.sayvis.ui.components.SayvisCard
import com.example.sayvis.ui.components.SayvisConfirmDialog
import com.example.sayvis.ui.components.SayvisDivider
import com.example.sayvis.ui.components.SayvisField
import com.example.sayvis.ui.components.SayvisOptionRow
import com.example.sayvis.ui.components.SayvisSectionHeader
import com.example.sayvis.ui.components.SayvisStatusPill
import com.example.sayvis.ui.components.SayvisToggleRow
import com.example.sayvis.ui.theme.SayvisAmberWarning
import com.example.sayvis.ui.theme.SayvisBorder
import com.example.sayvis.ui.theme.SayvisCyan
import com.example.sayvis.ui.theme.SayvisGold
import com.example.sayvis.ui.theme.SayvisGreenSuccess
import com.example.sayvis.ui.theme.SayvisRedAlert
import com.example.sayvis.ui.theme.SayvisSilver
import com.example.sayvis.ui.theme.SayvisSilverMuted
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import com.example.sayvis.ui.theme.SayvisSurface

/**
 * Script editor + runner for the SAYVIS automation language.
 *
 * This is the "ability to write code" surface: the owner authors rules, validates them
 * against a real parser, runs them and reads the console. The interpreter never performs
 * I/O itself — it returns effects that the ViewModel handles after a successful run.
 */
@Composable
fun ScriptsScreen(
    scripts: List<AutomationScript>,
    lastRun: ScriptRunResult?,
    automationEnabled: Boolean,
    persianDigits: Boolean,
    isPersian: Boolean,
    onRun: (AutomationScript) -> Unit,
    onSave: (AutomationScript) -> Unit,
    onDelete: (String) -> Unit,
    onToggleEnabled: (String, Boolean) -> Unit,
    onAskAssistant: (String) -> Unit,
    gitHits: List<com.example.sayvis.scripts.GithubIntegrator.RepoHit> = emptyList(),
    gitBusy: Boolean = false,
    gitMessage: String = "",
    integrations: List<com.example.sayvis.scripts.IntegrationStore.Entry> = emptyList(),
    onGitScan: (String) -> Unit = {},
    onIntegrate: (List<com.example.sayvis.scripts.GithubIntegrator.RepoHit>) -> Unit = {},
    onRemoveIntegration: (String) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val s = LocalStrings.current
    val engine = remember { ScriptEngine() }

    var editing by remember { mutableStateOf<AutomationScript?>(null) }
    var showReference by remember { mutableStateOf(false) }
    var pendingDelete by remember { mutableStateOf<AutomationScript?>(null) }

    LazyColumn(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
            .testTag("scripts_screen"),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Spacer(modifier = Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Code, contentDescription = null, tint = SayvisGold, modifier = Modifier.size(26.dp))
                Spacer(modifier = Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(text = s.scriptsTitle, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = SayvisSilver)
                    Text(text = s.scriptsSubtitle, fontSize = 10.5.sp, color = SayvisSilverMuted)
                }
                IconButton(onClick = { editing = newDraftScript() }, modifier = Modifier.testTag("script_new_button")) {
                    Icon(Icons.Default.Add, contentDescription = s.newScript, tint = SayvisCyan)
                }
            }
        }

        // ===== v5.3.0: GITHUB INTEGRATOR — identify, select, merge =====
        item {
            val gitQuery = remember { mutableStateOf("") }
            val selectedHits = remember { mutableStateListOf<com.example.sayvis.scripts.GithubIntegrator.RepoHit>() }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(SayvisSurface)
                    .padding(12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Search, contentDescription = null, tint = SayvisGold, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = if (isPersian) "ادغام‌گر گیت‌هاب — شناسایی، انتخاب، ادغام با سایویس"
                        else "GitHub integrator — identify, select, merge into SAYVIS",
                        fontSize = 12.sp, fontWeight = FontWeight.Bold, color = SayvisSilver
                    )
                }
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedTextField(
                    value = gitQuery.value,
                    onValueChange = { gitQuery.value = it },
                    placeholder = { Text(if (isPersian) "چه چیز خاصی؟ مثلاً: kotlin automation assistant" else "What's special? e.g.: kotlin automation assistant", fontSize = 10.5.sp) },
                    modifier = Modifier.fillMaxWidth().testTag("git_search_input"),
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = 11.5.sp, color = SayvisSilver),
                    singleLine = true
                )
                Spacer(modifier = Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(
                        onClick = { onGitScan(gitQuery.value) },
                        enabled = !gitBusy && gitQuery.value.isNotBlank(),
                        modifier = Modifier.testTag("git_scan_button")
                    ) {
                        Text(if (gitBusy) "…" else if (isPersian) "اسکن گیت‌هاب" else "Scan GitHub", fontSize = 11.sp)
                    }
                    if (selectedHits.isNotEmpty()) {
                        Spacer(modifier = Modifier.width(8.dp))
                        Button(
                            onClick = { onIntegrate(selectedHits.toList()); selectedHits.clear() },
                            modifier = Modifier.testTag("git_integrate_button")
                        ) {
                            Text(
                                if (isPersian) "ادغام ${'$'}{selectedHits.size} مورد با سایویس"
                                else "Merge ${'$'}{selectedHits.size} into SAYVIS",
                                fontSize = 11.sp
                            )
                        }
                    }
                }
                if (gitMessage.isNotBlank()) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(gitMessage, fontSize = 10.5.sp, color = SayvisSilverMuted, modifier = Modifier.testTag("git_message"))
                }
                gitHits.forEach { hit ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = hit in selectedHits,
                            onCheckedChange = { on -> if (on) selectedHits.add(hit) else selectedHits.remove(hit) },
                            modifier = Modifier.testTag("git_hit_chk_" + hit.repo.substringAfter('/'))
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                hit.repo + (if (hit.special) " ⭐" else ""),
                                fontSize = 11.5.sp, fontWeight = FontWeight.Bold,
                                color = if (hit.special) SayvisGold else SayvisSilver
                            )
                            Text(
                                "★" + hit.stars + " · " + hit.language.ifBlank { "?" } + " · " + hit.license.ifBlank { "?" } + " · score " + hit.score,
                                fontSize = 9.5.sp, color = SayvisSilverMuted
                            )
                            if (hit.description.isNotBlank()) {
                                Text(hit.description, fontSize = 9.5.sp, color = SayvisSilverMuted, maxLines = 2)
                            }
                        }
                    }
                }
                if (integrations.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Text(
                        if (isPersian) "صف ادغام سایویس (" + integrations.size + " مورد staged)" else "SAYVIS integration queue (" + integrations.size + " staged)",
                        fontSize = 11.sp, fontWeight = FontWeight.Bold, color = SayvisGold
                    )
                    integrations.take(5).forEach { e ->
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(e.repo, fontSize = 10.5.sp, color = SayvisSilver)
                                if (e.topFiles.isNotEmpty()) {
                                    Text(e.topFiles.take(4).joinToString("، "), fontSize = 9.sp, color = SayvisSilverMuted, maxLines = 1)
                                }
                            }
                            Text(
                                if (isPersian) "حذف" else "Remove",
                                fontSize = 10.sp, color = SayvisRedAlert,
                                modifier = Modifier
                                    .clickable { onRemoveIntegration(e.id) }
                                    .padding(6.dp)
                            )
                        }
                    }
                    if (integrations.size > 5) {
                        Text("+" + (integrations.size - 5) + " …", fontSize = 9.5.sp, color = SayvisSilverMuted)
                    }
                }
            }
        }

        if (!automationEnabled) {
            item {
                SayvisCard(borderColor = SayvisAmberWarning.copy(alpha = 0.5f), containerColor = SayvisAmberWarning.copy(alpha = 0.08f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.ErrorOutline, contentDescription = null, tint = SayvisAmberWarning, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(text = s.scriptsDisabled, fontSize = 11.sp, color = SayvisAmberWarning)
                    }
                }
            }
        }

        // ------------------------------------------------------------ editor
        editing?.let { draft ->
            item {
                ScriptEditor(
                    draft = draft,
                    engine = engine,
                    isPersian = isPersian,
                    onDraftChange = { editing = it },
                    onCancel = { editing = null },
                    onSave = {
                        onSave(it)
                        editing = null
                    },
                    onRunNow = {
                        onSave(it)
                        onRun(it)
                        editing = null
                    },
                    onAskAssistant = { idea ->
                        onAskAssistant(assistantPromptFor(idea, isPersian))
                        editing = null
                    }
                )
            }
        }

        // ------------------------------------------------------------- console
        lastRun?.let { result ->
            item {
                SayvisSectionHeader(title = s.scriptConsole)
                SayvisCard(
                    borderColor = if (result.success) SayvisGreenSuccess.copy(alpha = 0.45f) else SayvisRedAlert.copy(alpha = 0.5f),
                    containerColor = if (result.success) SayvisGreenSuccess.copy(alpha = 0.06f) else SayvisRedAlert.copy(alpha = 0.08f)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = if (result.success) Icons.Default.CheckCircle else Icons.Default.ErrorOutline,
                            contentDescription = null,
                            tint = if (result.success) SayvisGreenSuccess else SayvisRedAlert,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = when {
                                result.success -> s.scriptRanOk
                                isPersian -> "اجرا ناموفق بود"
                                else -> "Run failed"
                            },
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (result.success) SayvisGreenSuccess else SayvisRedAlert
                        )
                        result.errorLine?.let { line ->
                            Spacer(modifier = Modifier.width(8.dp))
                            SayvisStatusPill(
                                text = if (isPersian) "خط ${PersianFormat.digits(line.toString(), persianDigits)}" else "Line $line",
                                color = SayvisRedAlert
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = if (result.success) result.log(isPersian) else result.error(isPersian),
                        fontSize = 11.sp,
                        color = SayvisSilverMuted,
                        lineHeight = 16.sp
                    )
                }
            }
        }

        // -------------------------------------------------------------- list
        item {
            SayvisSectionHeader(
                title = if (isPersian) "اسکریپت‌های شما" else "Your scripts",
                subtitle = PersianFormat.digits(scripts.size.toString(), persianDigits)
            )
            if (scripts.isEmpty()) {
                SayvisCard {
                    Text(text = s.noScripts, fontSize = 11.5.sp, color = SayvisSilverMuted)
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        SayvisButton(
                            label = s.newScript,
                            onClick = { editing = newDraftScript() },
                            modifier = Modifier.weight(1f),
                            tone = ButtonTone.PRIMARY,
                            icon = Icons.Default.Add
                        )
                        SayvisButton(
                            label = s.scriptReference,
                            onClick = { showReference = true },
                            modifier = Modifier.weight(1f),
                            tone = ButtonTone.NEUTRAL
                        )
                    }
                }
            }
        }

        items(scripts, key = { it.id }) { script ->
            ScriptRow(
                script = script,
                persianDigits = persianDigits,
                isPersian = isPersian,
                onRun = { onRun(script) },
                onEdit = { editing = script },
                onDelete = { pendingDelete = script },
                onToggle = { enabled -> onToggleEnabled(script.id, enabled) }
            )
        }

        item {
            SayvisButton(
                label = s.scriptReference,
                onClick = { showReference = true },
                modifier = Modifier.fillMaxWidth(),
                tone = ButtonTone.NEUTRAL
            )
            Spacer(modifier = Modifier.height(28.dp))
        }
    }

    if (showReference) {
        SayvisConfirmDialog(
            title = s.scriptReference,
            body = ScriptEngine.reference(isPersian),
            confirmLabel = s.close,
            dismissLabel = s.cancel,
            onConfirm = { showReference = false },
            onDismiss = { showReference = false }
        )
    }

    pendingDelete?.let { victim ->
        SayvisConfirmDialog(
            title = s.deleteScript,
            body = if (isPersian) "«${victim.name}» برای همیشه حذف می‌شود." else "\"${victim.name}\" will be permanently deleted.",
            confirmLabel = s.delete,
            dismissLabel = s.cancel,
            danger = true,
            onConfirm = {
                onDelete(victim.id)
                pendingDelete = null
            },
            onDismiss = { pendingDelete = null }
        )
    }
}

@Composable
private fun ScriptRow(
    script: AutomationScript,
    persianDigits: Boolean,
    isPersian: Boolean,
    onRun: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onToggle: (Boolean) -> Unit
) {
    val s = LocalStrings.current
    SayvisCard(borderColor = if (script.enabled) SayvisBorder else SayvisBorder.copy(alpha = 0.5f)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(text = script.name, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = SayvisSilver)
                    Spacer(modifier = Modifier.width(6.dp))
                    SayvisStatusPill(text = script.trigger.label(isPersian), color = SayvisCyan)
                }
                if (script.description.isNotBlank()) {
                    Text(text = script.description, fontSize = 10.5.sp, color = SayvisSilverMuted)
                }
                Text(
                    text = "${PersianFormat.digits(script.source.lines().filter { it.isNotBlank() }.size.toString(), persianDigits)} " +
                        (if (isPersian) "خط کد" else "lines"),
                    fontSize = 10.sp,
                    color = SayvisSilverMuted
                )
                script.lastRunAt?.let { ran ->
                    Text(
                        text = "${if (isPersian) "آخرین اجرا: " else "Last run: "}${PersianFormat.relative(ran, persianDigits)}",
                        fontSize = 10.sp,
                        color = if (script.lastSuccess == true) SayvisGreenSuccess else SayvisAmberWarning
                    )
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                Row {
                    IconButton(
                        onClick = onRun,
                        enabled = script.trigger != ScriptTrigger.MARKET,
                        modifier = Modifier.size(32.dp).testTag("script_run_${script.id}")
                    ) {
                        Icon(Icons.Default.PlayArrow, contentDescription = s.runScript, tint = SayvisGreenSuccess, modifier = Modifier.size(18.dp))
                    }
                    IconButton(onClick = onEdit, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Default.Edit, contentDescription = s.edit, tint = SayvisCyan, modifier = Modifier.size(16.dp))
                    }
                    IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Default.Delete, contentDescription = s.delete, tint = SayvisRedAlert, modifier = Modifier.size(16.dp))
                    }
                }
                SayvisToggleRow(
                    label = if (script.trigger == ScriptTrigger.MARKET) {
                        if (isPersian) "رویداد قدیمی غیرفعال است" else "Legacy trigger disabled"
                    } else if (script.enabled) s.enableScript else (if (isPersian) "غیرفعال" else "Disabled"),
                    hint = null,
                    checked = script.enabled && script.trigger != ScriptTrigger.MARKET,
                    onCheckedChange = onToggle,
                    enabled = script.trigger != ScriptTrigger.MARKET
                )
            }
        }
    }
}

@Composable
private fun ScriptEditor(
    draft: AutomationScript,
    engine: ScriptEngine,
    isPersian: Boolean,
    onDraftChange: (AutomationScript) -> Unit,
    onCancel: () -> Unit,
    onSave: (AutomationScript) -> Unit,
    onRunNow: (AutomationScript) -> Unit,
    onAskAssistant: (String) -> Unit
) {
    val s = LocalStrings.current
    val validation = remember(draft.source) { engine.validate(draft.source) }
    var idea by remember { mutableStateOf("") }

    SayvisSectionHeader(title = if (draft.name.isBlank()) s.newScript else s.editScript)

    SayvisCard(borderColor = SayvisCyan.copy(alpha = 0.35f)) {
        SayvisField(
            label = s.scriptName,
            value = draft.name,
            onValueChange = { onDraftChange(draft.copy(name = it)) },
            hint = if (isPersian) "مثلاً نگهبان باتری" else "e.g. Battery guardian"
        )
        SayvisField(
            label = s.scriptDescription,
            value = draft.description,
            onValueChange = { onDraftChange(draft.copy(description = it)) },
            hint = if (isPersian) "یک خط توضیح" else "One line of context"
        )
        SayvisOptionRow(
            label = s.scriptTrigger,
            options = ScriptTrigger.available.map { it.label(isPersian) },
            selectedIndex = ScriptTrigger.available.indexOf(draft.trigger),
            hint = if (draft.trigger == ScriptTrigger.MARKET) {
                if (isPersian) "رویداد قدیمی غیرفعال است؛ متن اسکریپت حفظ شده است."
                else "The legacy trigger is disabled; the script text is preserved."
            } else null,
            onSelect = { onDraftChange(draft.copy(trigger = ScriptTrigger.available[it])) }
        )

        SayvisDivider()

        SayvisField(
            label = s.scriptSource,
            value = draft.source,
            onValueChange = { onDraftChange(draft.copy(source = it)) },
            hint = "WHEN battery < 20 THEN notify \"...\"",
            singleLine = false,
            minLines = 7,
            monospace = true
        )

        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = if (validation.valid) Icons.Default.CheckCircle else Icons.Default.ErrorOutline,
                contentDescription = null,
                tint = if (validation.valid) SayvisGreenSuccess else SayvisRedAlert,
                modifier = Modifier.size(14.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = validation.message(isPersian),
                fontSize = 10.5.sp,
                color = if (validation.valid) SayvisGreenSuccess else SayvisRedAlert
            )
        }

        SayvisDivider()

        // Ask the assistant to write the script — bridges natural language to code.
        Text(
            text = if (isPersian) "می‌خواهید سایو کد را بنویسد؟" else "Want SAYO to write the code?",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = SayvisSilver
        )
        SayvisField(
            label = if (isPersian) "خواستهٔ شما به زبان ساده" else "Describe what you want in plain words",
            value = idea,
            onValueChange = { idea = it },
            hint = if (isPersian) "مثلاً: وقتی شارژ باتری کم شد خبرم کن" else "e.g. notify me when the battery is low",
            singleLine = false,
            minLines = 2
        )
        Spacer(modifier = Modifier.height(6.dp))
        SayvisButton(
            label = s.askAiToWrite,
            onClick = { onAskAssistant(idea) },
            modifier = Modifier.fillMaxWidth(),
            enabled = idea.isNotBlank(),
            tone = ButtonTone.GOLD,
            icon = Icons.Default.AutoFixHigh
        )

        SayvisDivider()

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SayvisButton(
                label = s.cancel,
                onClick = onCancel,
                modifier = Modifier.weight(1f),
                tone = ButtonTone.NEUTRAL
            )
            SayvisButton(
                label = s.saveScript,
                onClick = { onSave(draft) },
                modifier = Modifier.weight(1f),
                enabled = validation.valid && draft.name.isNotBlank(),
                tone = ButtonTone.PRIMARY
            )
            SayvisButton(
                label = s.runScript,
                onClick = { onRunNow(draft) },
                modifier = Modifier.weight(1f),
                enabled = validation.valid && draft.name.isNotBlank() && draft.trigger != ScriptTrigger.MARKET,
                tone = ButtonTone.SUCCESS
            )
        }

        if (draft.name.isBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(text = s.scriptInvalidName, fontSize = 10.sp, color = SayvisAmberWarning)
        }
    }
}

private fun newDraftScript(): AutomationScript = AutomationScript(
    id = "script_new_" + System.currentTimeMillis().toString().takeLast(6),
    name = "",
    description = "",
    trigger = ScriptTrigger.MANUAL,
    source = "# " + "WHEN battery < 20 THEN notify \"...\""
)

private fun assistantPromptFor(idea: String, isPersian: Boolean): String = if (isPersian) {
    "برای این خواسته یک اسکریپت با زبان اسکریپت‌نویسی سایویس بنویس و فقط کد را برگردان: $idea"
} else {
    "Write a SAYVIS scripting-language script for this request and return only the code: $idea"
}
