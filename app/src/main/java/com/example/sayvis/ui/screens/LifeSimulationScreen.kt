package com.example.sayvis.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoGraph
import androidx.compose.material.icons.filled.TrendingUp
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.sayvis.model.LifeScenario
import com.example.sayvis.ui.components.SayvisText
import com.example.sayvis.ui.theme.SayvisAmberWarning
import com.example.sayvis.ui.theme.SayvisBorder
import com.example.sayvis.ui.theme.SayvisCyan
import com.example.sayvis.ui.theme.SayvisGold
import com.example.sayvis.ui.theme.SayvisGreenSuccess
import com.example.sayvis.ui.theme.SayvisSilverMuted
import com.example.sayvis.ui.theme.SayvisSurfaceVariant

/** Illustrative life scenarios; no market data or order execution. */
@Composable
fun LifeSimulationScreen(
    lifeScenarios: List<LifeScenario>,
    isPersian: Boolean,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier.fillMaxSize().padding(horizontal = 16.dp).testTag("simulation_screen")
    ) {
        Spacer(modifier = Modifier.height(8.dp))
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.AutoGraph, contentDescription = null, tint = SayvisGold, modifier = Modifier.size(28.dp))
            Spacer(modifier = Modifier.width(10.dp))
            Column {
                Text(
                    text = if (isPersian) "شبیه‌سازی تصمیم‌های زندگی" else "Life Decision Scenarios",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = Color.White
                )
                Text(
                    text = if (isPersian) "نمونه‌هایی برای بررسی پیامد انتخاب‌ها" else "Examples for considering possible outcomes",
                    fontSize = 11.sp,
                    color = SayvisSilverMuted
                )
            }
        }
        Spacer(modifier = Modifier.height(14.dp))
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = SayvisCyan.copy(alpha = 0.1f)),
                    border = BorderStroke(1.dp, SayvisCyan.copy(alpha = 0.3f))
                ) {
                    Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.TrendingUp, contentDescription = null, tint = SayvisCyan, modifier = Modifier.size(20.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = if (isPersian) "این سناریوها نمونه‌های فرضی‌اند، نه پیش‌بینی شخصی یا نتیجهٔ تحلیل واقعی داده‌های شما."
                            else "These are illustrative examples, not personal forecasts or analyses of your data.",
                            fontSize = 11.sp,
                            color = SayvisCyan
                        )
                    }
                }
            }
            items(lifeScenarios, key = { it.id }) { scenario ->
                LifeScenarioCard(scenario = scenario, isPersian = isPersian)
            }
            item { Spacer(modifier = Modifier.height(30.dp)) }
        }
    }
}

@Composable
fun LifeScenarioCard(scenario: LifeScenario, isPersian: Boolean) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = SayvisSurfaceVariant),
        border = BorderStroke(1.dp, SayvisBorder),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (isPersian) scenario.domain.labelFa else scenario.domain.labelEn,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                    color = SayvisGold
                )
                Text(
                    text = "${(scenario.confidenceScore * 100).toInt()}% ${if (isPersian) "امتیاز فرضی" else "Illustrative score"}",
                    fontSize = 11.sp,
                    color = SayvisCyan
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            Row {
                Text(
                    text = if (isPersian) "فرضیه تصمیم: " else "Hypothesis: ",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = Color.White
                )
                SayvisText(
                    source = scenario.decisionHypothesis,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = Color.White,
                    markTranslated = true
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            Row {
                Text(
                    text = if (isPersian) "مسیر پیش‌بینی‌شده: " else "Projected Trajectory: ",
                    fontSize = 12.sp,
                    color = SayvisSilverMuted
                )
                SayvisText(
                    source = scenario.projectedTrajectory,
                    fontSize = 12.sp,
                    color = SayvisSilverMuted,
                    markTranslated = true
                )
            }

            Spacer(modifier = Modifier.height(10.dp))

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(text = if (isPersian) "ریسک‌های شناسایی‌شده:" else "Detected Risks:", fontSize = 10.sp, color = SayvisAmberWarning, fontWeight = FontWeight.Bold)
                    scenario.detectedRisks.forEach { r ->
                        Row {
                            Text(text = "• ", fontSize = 10.sp, color = SayvisSilverMuted)
                            SayvisText(source = r, fontSize = 10.sp, color = SayvisSilverMuted, markTranslated = true)
                        }
                    }
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(text = if (isPersian) "فرصت‌های رشد:" else "Opportunities:", fontSize = 10.sp, color = SayvisGreenSuccess, fontWeight = FontWeight.Bold)
                    scenario.projectedOpportunities.forEach { o ->
                        Row {
                            Text(text = "• ", fontSize = 10.sp, color = SayvisSilverMuted)
                            SayvisText(source = o, fontSize = 10.sp, color = SayvisSilverMuted, markTranslated = true)
                        }
                    }
                }
            }
        }
    }
}

