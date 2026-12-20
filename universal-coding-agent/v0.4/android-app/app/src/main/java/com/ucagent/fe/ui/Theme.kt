package com.ucagent.fe.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val BgDark = Color(0xFF111318)
val SurfaceDark = Color(0xFF1E2025)
val SurfaceElevated = Color(0xFF282A2F)
val AccentCyan = Color(0xFFBBC3FF)
val TextPrimary = Color(0xFFE2E2E9)
val TextSecondary = Color(0xFFC5C5D5)
val BorderDark = Color(0xFF454653)
val StatusGreen = Color(0xFF6EE7B7)
val StatusRed = Color(0xFFFFB4AB)
val StatusAmber = Color(0xFFFCD34D)

private val StitchDarkColorScheme = darkColorScheme(
    primary = AccentCyan,
    secondary = AccentStrong,
    background = BgDark,
    surface = SurfaceDark,
    surfaceVariant = SurfaceElevated,
    onPrimary = Color(0xFF111318),
    onBackground = TextPrimary,
    onSurface = TextPrimary,
    onSurfaceVariant = TextSecondary,
    outline = BorderDark,
    error = StatusRed
)

@Composable
fun UniversalCodingAgentTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = StitchDarkColorScheme,
        content = content
    )
}
