package com.ucagent.fe.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val BgDark = Color(0xFF0D1117)
val SurfaceDark = Color(0xFF161B22)
val SurfaceElevated = Color(0xFF21262D)
val BorderDark = Color(0xFF30363D)
val TextPrimary = Color(0xFFE6EDF3)
val TextSecondary = Color(0xFF8B949E)
val AccentCyan = Color(0xFF58A6FF)
val StatusGreen = Color(0xFF3FB950)
val StatusAmber = Color(0xFFD29922)
val StatusRed = Color(0xFFF85149)

private val DarkPalette = darkColorScheme(
    primary = AccentCyan,
    onPrimary = Color(0xFF0D1117),
    background = BgDark,
    onBackground = TextPrimary,
    surface = SurfaceDark,
    onSurface = TextPrimary,
    surfaceVariant = SurfaceElevated,
    onSurfaceVariant = TextSecondary,
    outline = BorderDark,
    error = StatusRed,
    onError = Color.White
)

@Composable
fun UniversalCodingAgentTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkPalette,
        content = content
    )
}
