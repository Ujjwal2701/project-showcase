package com.ucagent.fe.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.ucagent.fe.data.ProjectCommandDto

@Composable
fun IdeWorkspaceTab(
    state: MainUiState,
    viewModel: MainViewModel
) {
    // 0 = Files, 1 = Editor, 2 = Terminal, 3 = Preview
    var subTab by remember { mutableIntStateOf(0) }
    var showSaveConfirm by remember { mutableStateOf(false) }
    var commandPendingConfirm by remember { mutableStateOf<ProjectCommandDto?>(null) }

    if (showSaveConfirm && state.openFilePath != null) {
        AlertDialog(
            onDismissRequest = { showSaveConfirm = false },
            containerColor = SurfaceElevated,
            title = { Text("Confirm File Save", color = TextPrimary, fontSize = 16.sp) },
            text = {
                Text(
                    text = "Save changes to '${state.openFilePath}'?\nBaseline SHA-256: ${state.openFileSha256?.take(12) ?: "none"}",
                    color = TextSecondary,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                Button(onClick = {
                    showSaveConfirm = false
                    viewModel.saveOpenFile()
                }) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { showSaveConfirm = false }) { Text("Cancel") }
            }
        )
    }

    commandPendingConfirm?.let { cmd ->
        AlertDialog(
            onDismissRequest = { commandPendingConfirm = null },
            containerColor = SurfaceElevated,
            title = { Text("Confirm Command Run", color = TextPrimary, fontSize = 16.sp) },
            text = {
                Text(
                    text = "Run operator-approved command '${cmd.name}'?\n\nExact argv:\n${cmd.argv.joinToString(" ")}",
                    color = TextSecondary,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace
                )
            },
            confirmButton = {
                Button(onClick = {
                    commandPendingConfirm = null
                    viewModel.runProjectCommand(cmd)
                }) { Text("Run Command") }
            },
            dismissButton = {
                TextButton(onClick = { commandPendingConfirm = null }) { Text("Cancel") }
            }
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Sub-navigation chips
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            FilterChip(
                selected = subTab == 0,
                onClick = {
                    subTab = 0
                    if (state.ideEntries.isEmpty() && state.selectedProjectId != null) {
                        viewModel.loadIdeDirectory(state.ideCurrentPath)
                    }
                },
                label = { Text("Files", fontSize = 11.sp) }
            )
            FilterChip(
                selected = subTab == 1,
                onClick = { subTab = 1 },
                label = { Text(if (state.openFileDirty) "Editor *" else "Editor", fontSize = 11.sp) }
            )
            FilterChip(
                selected = subTab == 2,
                onClick = {
                    subTab = 2
                    if (state.projectCommands.isEmpty() && state.selectedProjectId != null) {
                        viewModel.loadProjectCommands()
                    }
                },
                label = { Text("Terminal", fontSize = 11.sp) }
            )
            FilterChip(
                selected = subTab == 3,
                onClick = { subTab = 3 },
                label = { Text("Preview", fontSize = 11.sp) }
            )
        }

        if (state.selectedProjectId == null) {
            Text(
                text = "Select or register a project above to use the IDE workspace.",
                color = StatusAmber,
                fontSize = 12.sp,
                modifier = Modifier.padding(8.dp)
            )
            return
        }

        when (subTab) {
            0 -> FileExplorerPanel(
                currentPath = state.ideCurrentPath,
                entries = state.ideEntries,
                onRefresh = { viewModel.loadIdeDirectory(state.ideCurrentPath) },
                onBack = { viewModel.navigateIdeUp() },
                onOpenDir = { viewModel.loadIdeDirectory(it) },
                onOpenFile = {
                    viewModel.openIdeFile(it)
                    subTab = 1
                }
            )
            1 -> FileEditorPanel(
                path = state.openFilePath,
                sha256 = state.openFileSha256,
                content = state.openFileContent,
                dirty = state.openFileDirty,
                conflictMessage = state.fileConflictMessage,
                isLoading = state.isLoading,
                onContentChange = viewModel::updateOpenFileContent,
                onRequestSave = { showSaveConfirm = true },
                onReload = { state.openFilePath?.let(viewModel::openIdeFile) }
            )
            2 -> TerminalCommandsPanel(
                commands = state.projectCommands,
                selectedCommand = state.selectedCommand,
                onRefresh = viewModel::loadProjectCommands,
                onSelect = viewModel::selectCommand,
                onRequestRun = { commandPendingConfirm = it }
            )
            3 -> PreviewPanel(
                openFilePath = state.openFilePath,
                openFileContent = state.openFileContent,
                previewAppUrl = state.previewAppUrl,
                onPreviewUrlChange = viewModel::updatePreviewAppUrl,
                validateHttpsUrl = viewModel::validatePreviewAppUrlOrError
            )
        }
    }
}

@Composable
private fun FileExplorerPanel(
    currentPath: String,
    entries: List<com.ucagent.fe.data.FileEntryDto>,
    onRefresh: () -> Unit,
    onBack: () -> Unit,
    onOpenDir: (String) -> Unit,
    onOpenFile: (String) -> Unit
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(
                onClick = onBack,
                enabled = currentPath.trim('/').isNotEmpty(),
                modifier = Modifier.size(32.dp)
            ) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Up", tint = TextPrimary)
            }
            Text(
                text = "/${currentPath.trim('/')}",
                color = TextSecondary,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                modifier = Modifier
                    .weight(1f)
                    .padding(horizontal = 4.dp)
            )
            IconButton(onClick = onRefresh, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh files", tint = TextPrimary)
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        if (entries.isEmpty()) {
            Text(
                text = "Directory is empty or not loaded yet. Tap refresh.",
                color = TextSecondary,
                fontSize = 12.sp,
                modifier = Modifier.padding(8.dp)
            )
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(entries, key = { it.path }) { entry ->
                    val isDir = entry.type == "dir"
                    Surface(
                        color = SurfaceElevated,
                        shape = RoundedCornerShape(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                if (isDir) onOpenDir(entry.path) else onOpenFile(entry.path)
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = if (isDir) Icons.Default.Folder else Icons.Default.Description,
                                contentDescription = entry.type,
                                tint = if (isDir) AccentCyan else TextSecondary,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = entry.name,
                                color = TextPrimary,
                                fontSize = 13.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FileEditorPanel(
    path: String?,
    sha256: String?,
    content: String,
    dirty: Boolean,
    conflictMessage: String?,
    isLoading: Boolean,
    onContentChange: (String) -> Unit,
    onRequestSave: () -> Unit,
    onReload: () -> Unit
) {
    if (path == null) {
        Text(
            text = "Open a file from the Files tab to edit.",
            color = TextSecondary,
            fontSize = 12.sp,
            modifier = Modifier.padding(8.dp)
        )
        return
    }
    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Default.Code, contentDescription = null, tint = AccentCyan, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(6.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (dirty) "$path *" else path,
                    color = TextPrimary,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "sha256: ${sha256?.take(12) ?: "—"}",
                    color = TextSecondary,
                    fontSize = 10.sp,
                    fontFamily = FontFamily.Monospace
                )
            }
            IconButton(onClick = onReload, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Refresh, contentDescription = "Reload file", tint = TextPrimary)
            }
            Button(
                onClick = onRequestSave,
                enabled = !isLoading && dirty
            ) {
                Icon(Icons.Default.Save, contentDescription = "Save", modifier = Modifier.size(15.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Save", fontSize = 11.sp)
            }
        }

        conflictMessage?.let { msg ->
            Surface(
                color = StatusAmber.copy(alpha = 0.16f),
                border = BorderStroke(1.dp, StatusAmber),
                shape = RoundedCornerShape(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = msg,
                        color = StatusAmber,
                        fontSize = 11.sp,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(onClick = onReload) {
                        Text("Reload", fontSize = 11.sp)
                    }
                }
            }
        }

        OutlinedTextField(
            value = content,
            onValueChange = onContentChange,
            textStyle = TextStyle(
                color = TextPrimary,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                lineHeight = 16.sp
            ),
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
        )
    }
}

@Composable
private fun TerminalCommandsPanel(
    commands: List<ProjectCommandDto>,
    selectedCommand: ProjectCommandDto?,
    onRefresh: () -> Unit,
    onSelect: (ProjectCommandDto) -> Unit,
    onRequestRun: (ProjectCommandDto) -> Unit
) {
    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Default.Terminal, contentDescription = null, tint = AccentCyan, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "Approved Commands (direct execution)",
                color = TextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f)
            )
            IconButton(onClick = onRefresh, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh commands", tint = TextPrimary)
            }
        }

        Text(
            text = "Runs operator-approved exact argv directly via POST /v1/projects/{id}/commands with explicit confirmation and task polling.",
            color = TextSecondary,
            fontSize = 11.sp
        )

        if (commands.isEmpty()) {
            Text(
                text = "No approved commands loaded. Tap refresh.",
                color = TextSecondary,
                fontSize = 12.sp,
                modifier = Modifier.padding(8.dp)
            )
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(commands, key = { it.name }) { cmd ->
                    val isSelected = selectedCommand?.name == cmd.name
                    Card(
                        colors = CardDefaults.cardColors(containerColor = SurfaceElevated),
                        border = BorderStroke(1.dp, if (isSelected) AccentCyan else BorderDark),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelect(cmd) }
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                text = cmd.name,
                                color = TextPrimary,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = cmd.argv.joinToString(" "),
                                color = TextSecondary,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp
                            )
                            if (isSelected) {
                                Spacer(modifier = Modifier.height(4.dp))
                                Button(
                                    onClick = { onRequestRun(cmd) },
                                    colors = ButtonDefaults.buttonColors(containerColor = AccentCyan)
                                ) {
                                    Text("Run Command", fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun PreviewPanel(
    openFilePath: String?,
    openFileContent: String,
    previewAppUrl: String,
    onPreviewUrlChange: (String) -> Unit,
    validateHttpsUrl: () -> String?
) {
    val context = LocalContext.current
    val isHtml = openFilePath?.lowercase()?.let { it.endsWith(".html") || it.endsWith(".htm") } == true

    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // External HTTPS running-app URL launcher (never sends credentials)
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            OutlinedTextField(
                value = previewAppUrl,
                onValueChange = onPreviewUrlChange,
                label = { Text("Running app URL (https:// only)", fontSize = 11.sp) },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
            Button(
                onClick = {
                    val safeUrl = validateHttpsUrl() ?: return@Button
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl))
                    context.startActivity(intent)
                }
            ) {
                Icon(Icons.Default.OpenInBrowser, contentDescription = "Open external browser", modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Open", fontSize = 11.sp)
            }
        }

        if (!isHtml) {
            Text(
                text = "Open an .html file in the IDE Editor to render a static offline preview here (JS, network, file, and content access disabled).",
                color = TextSecondary,
                fontSize = 12.sp,
                modifier = Modifier.padding(8.dp)
            )
        } else {
            Text(
                text = "Isolated offline preview: $openFilePath (JS/network/file/content disabled)",
                color = StatusGreen,
                fontSize = 11.sp
            )
            Surface(
                border = BorderStroke(1.dp, BorderDark),
                shape = RoundedCornerShape(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
            ) {
                AndroidView(
                    factory = { ctx ->
                        WebView(ctx).apply {
                            settings.javaScriptEnabled = false
                            settings.domStorageEnabled = false
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.blockNetworkLoads = true
                            settings.blockNetworkImage = true
                            settings.cacheMode = WebSettings.LOAD_NO_CACHE
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?
                                ): Boolean {
                                    // Block all navigation inside offline preview
                                    return true
                                }
                            }
                        }
                    },
                    update = { webView ->
                        webView.loadDataWithBaseURL(null, openFileContent, "text/html", "utf-8", null)
                    }
                )
            }
        }
    }
}
