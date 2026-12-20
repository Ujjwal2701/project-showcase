package com.ucagent.fe.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ucagent.fe.data.AgentMode
import com.ucagent.fe.data.ApprovalDto
import com.ucagent.fe.data.ApprovalStatus
import com.ucagent.fe.data.ExecutionTarget
import com.ucagent.fe.data.ProjectDto
import com.ucagent.fe.data.TaskStatus

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UniversalCodingAgentScreen(viewModel: MainViewModel) {
    val state by viewModel.uiState.collectAsState()
    var selectedTab by remember { mutableStateOf(0) } // 0=Agent, 1=Code, 2=Preview, 3=Run
    var showSettings by remember { mutableStateOf(false) }
    var showRegisterDialog by remember { mutableStateOf(false) }
    var projectMenuExpanded by remember { mutableStateOf(false) }

    val selectedProjectName = state.projects
        .firstOrNull { it.id == state.selectedProjectId }
        ?.name ?: "Select Project"

    Scaffold(
        containerColor = BgDark,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = SurfaceDark,
                    titleContentColor = TextPrimary,
                    actionIconContentColor = TextPrimary
                ),
                title = {
                    if (showSettings) {
                        Text("Settings", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    } else {
                        Column {
                            Text(
                                "Universal Coding Agent",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = TextPrimary
                            )
                            Text(
                                text = state.activeTaskStatus ?: state.healthStatus,
                                fontSize = 11.sp,
                                color = if (state.backendAuthVerified) StatusGreen else TextSecondary
                            )
                        }
                    }
                },
                navigationIcon = {
                    if (showSettings) {
                        IconButton(onClick = { showSettings = false }) {
                            Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = TextPrimary)
                        }
                    }
                },
                actions = {
                    if (!showSettings) {
                        Box {
                            OutlinedButton(
                                onClick = { projectMenuExpanded = true },
                                border = BorderStroke(1.dp, BorderDark),
                                modifier = Modifier.height(40.dp)
                            ) {
                                Text(selectedProjectName, fontSize = 11.sp, color = TextPrimary, maxLines = 1)
                            }
                            DropdownMenu(
                                expanded = projectMenuExpanded,
                                onDismissRequest = { projectMenuExpanded = false }
                            ) {
                                state.projects.forEach { project ->
                                    DropdownMenuItem(
                                        text = { Text(project.name) },
                                        onClick = {
                                            viewModel.selectProject(project.id)
                                            projectMenuExpanded = false
                                        }
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text("+ Register Project") },
                                    onClick = {
                                        projectMenuExpanded = false
                                        showRegisterDialog = true
                                    }
                                )
                            }
                        }
                        IconButton(onClick = { showSettings = true }) {
                            Icon(Icons.Default.Settings, contentDescription = "Settings", tint = TextPrimary)
                        }
                    }
                }
            )
        },
        bottomBar = {
            if (!showSettings) {
                NavigationBar(
                    containerColor = SurfaceDark,
                    contentColor = TextPrimary
                ) {
                    val items = listOf(
                        Triple(0, "Agent", Icons.Default.Chat),
                        Triple(1, "Code", Icons.Default.Code),
                        Triple(2, "Preview", Icons.Default.OpenInBrowser),
                        Triple(3, "Run", Icons.Default.PlayArrow)
                    )
                    items.forEach { (idx, label, icon) ->
                        NavigationBarItem(
                            selected = selectedTab == idx,
                            onClick = {
                                selectedTab = idx
                                if (idx == 1 && state.selectedProjectId != null) viewModel.loadIdeDirectory(state.ideCurrentPath)
                                if (idx == 3 && state.selectedProjectId != null) {
                                    viewModel.loadProjectCommands()
                                    viewModel.refreshApprovals()
                                }
                            },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label, fontSize = 11.sp) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = AccentCyan,
                                selectedTextColor = AccentCyan,
                                unselectedIconColor = TextSecondary,
                                unselectedTextColor = TextSecondary,
                                indicatorColor = SurfaceElevated
                            )
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(BgDark)
        ) {
            if (state.isLoading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = AccentCyan)
            state.errorMessage?.let { msg ->
                Surface(
                    color = StatusRed.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, StatusRed.copy(alpha = 0.45f)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = msg,
                        color = StatusRed,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(12.dp).clickable { viewModel.clearError() }
                    )
                }
            }
            state.infoMessage?.let { msg ->
                Surface(
                    color = StatusGreen.copy(alpha = 0.12f),
                    border = BorderStroke(1.dp, StatusGreen.copy(alpha = 0.4f)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = msg,
                        color = StatusGreen,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(12.dp).clickable { viewModel.clearInfo() }
                    )
                }
            }

            if (showSettings) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = SurfaceDark),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, BorderDark),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                "Execution Target",
                                color = TextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(
                                    selected = state.executionTarget == ExecutionTarget.REMOTE_LINUX,
                                    onClick = { viewModel.selectExecutionTarget(ExecutionTarget.REMOTE_LINUX) },
                                    label = { Text("Remote HTTPS", fontSize = 11.sp) }
                                )
                                FilterChip(
                                    selected = state.executionTarget == ExecutionTarget.LOCAL_TERMUX,
                                    onClick = { viewModel.selectExecutionTarget(ExecutionTarget.LOCAL_TERMUX) },
                                    label = { Text("Termux (8765)", fontSize = 11.sp) }
                                )
                            }
                            Text(
                                text = if (state.executionTarget == ExecutionTarget.LOCAL_TERMUX) {
                                    "Local Termux mode uses loopback UCA coding runner at http://127.0.0.1:8765."
                                } else {
                                    "Remote mode connects to an HTTPS UCA coding runner."
                                },
                                color = TextSecondary,
                                fontSize = 11.sp
                            )
                        }
                    }

                    SettingsPanel(
                        baseUrl = state.baseUrl,
                        backendAccessToken = state.backendAccessToken,
                        providerBaseUrl = state.providerBaseUrl,
                        providerModelId = state.providerModelId,
                        providerApiKeyInput = state.providerApiKeyInput,
                        providerConfigured = state.providerConfigured,
                        providerTestStatus = state.providerTestStatus,
                        backendAuthVerified = state.backendAuthVerified,
                        onBaseUrlChange = viewModel::updateBaseUrl,
                        onTokenChange = viewModel::updateBackendAccessToken,
                        onProviderBaseUrlChange = viewModel::updateProviderBaseUrl,
                        onProviderModelIdChange = viewModel::updateProviderModelId,
                        onProviderApiKeyChange = viewModel::updateProviderApiKeyInput,
                        onSaveConnection = viewModel::saveConnectionSettings,
                        onCheckHealth = viewModel::verifyBackendHealthAndAuth,
                        onFetchProvider = viewModel::fetchProviderMetadata,
                        onUpdateProvider = viewModel::submitProviderConfig,
                        onTestProvider = viewModel::testProviderConnection,
                        onTestProviderDirect = viewModel::testProviderDirectConnection
                    )

                    Card(
                        colors = CardDefaults.cardColors(containerColor = SurfaceDark),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, BorderDark),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                "Projects",
                                color = TextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { viewModel.loadProjects() }) {
                                    Text("Refresh Projects")
                                }
                                Button(onClick = { showRegisterDialog = true }) {
                                    Text("Register Project")
                                }
                            }
                        }
                    }
                }
            } else {
                when (selectedTab) {
                    0 -> {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
if (state.chatEntries.isEmpty()) {
                            Text(
                                text = "No messages yet. Configure backend, select/register a project, and send a prompt.",
                                color = TextSecondary,
                                fontSize = 12.sp,
                                modifier = Modifier.align(Alignment.Center)
                            )
                        } else {
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(state.chatEntries, key = { it.id }) { entry ->
                                    val bg = when (entry.role) {
                                        "user" -> AccentCyan.copy(alpha = 0.14f)
                                        "error" -> StatusRed.copy(alpha = 0.16f)
                                        "approval" -> StatusAmber.copy(alpha = 0.16f)
                                        else -> SurfaceElevated
                                    }
                                    Surface(
                                        color = bg,
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Column(modifier = Modifier.padding(10.dp)) {
                                            Text(
                                                text = entry.role.uppercase(),
                                                fontSize = 10.sp,
                                                color = TextSecondary,
                                                fontWeight = FontWeight.Bold
                                            )
                                            Spacer(modifier = Modifier.height(2.dp))
                                            Text(
                                                text = entry.text,
                                                fontSize = 13.sp,
                                                color = TextPrimary
                                            )
                                        }
                                    }
                                }
                            }
                        }
}
                            Surface(
                                color = SurfaceDark,
                                shape = RoundedCornerShape(16.dp),
                                border = BorderStroke(1.dp, BorderDark),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        FilterChip(
                                            selected = state.agentMode == AgentMode.PLAN,
                                            onClick = { viewModel.selectAgentMode(AgentMode.PLAN) },
                                            label = { Text("Plan", fontSize = 11.sp) }
                                        )
                                        FilterChip(
                                            selected = state.agentMode == AgentMode.AGENT,
                                            onClick = { viewModel.selectAgentMode(AgentMode.AGENT) },
                                            label = { Text("Agent", fontSize = 11.sp) }
                                        )
                                    }
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        OutlinedTextField(
                                            value = state.promptInput,
                                            onValueChange = viewModel::updatePromptInput,
                                            placeholder = { Text("Enter coding prompt...", fontSize = 12.sp) },
                                            modifier = Modifier.weight(1f),
                                            maxLines = 4
                                        )
                                        Button(
                                            onClick = { if (TaskStatus.isActive(state.activeTaskStatus)) viewModel.stopActiveTask() else viewModel.sendPrompt() },
                                            enabled = !state.isLoading || TaskStatus.isActive(state.activeTaskStatus),
                                            modifier = Modifier.height(48.dp)
                                        ) {
                                            Text(if (TaskStatus.isActive(state.activeTaskStatus)) "Stop" else "Send")
                                        }
                                    }
                                }
                            }
                        }
                    }

                    1 -> IdeWorkspaceTab(
                        state = state,
                        viewModel = viewModel,
                        initialSubTab = 0
                    )

                    2 -> IdeWorkspaceTab(
                        state = state,
                        viewModel = viewModel,
                        initialSubTab = 3
                    )

                    3 -> Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        Box(modifier = Modifier.fillMaxWidth().height(340.dp)) {
                            IdeWorkspaceTab(
                                state = state,
                                viewModel = viewModel,
                                initialSubTab = 2
                            )
                        }
                        if (state.approvals.isNotEmpty()) {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = SurfaceDark),
                                shape = RoundedCornerShape(16.dp),
                                border = BorderStroke(1.dp, BorderDark),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Text(
                                        "Approvals (${state.approvals.size})",
                                        color = TextPrimary,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    state.approvals.forEach { approval ->
                                        ApprovalCard(approval, !state.isLoading,
                                            { viewModel.submitApprovalDecision(approval.id, true) },
                                            { viewModel.submitApprovalDecision(approval.id, false) })
                                    }
                                }
                            }
                        }
                        Card(
                            colors = CardDefaults.cardColors(containerColor = SurfaceDark),
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, BorderDark),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text(
                                    "Logs (${state.taskLogs.size})",
                                    color = TextPrimary,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                state.taskLogs.forEach { ev ->
                                    Text("#${ev.seq} [${ev.type}] ${ev.message}", color = TextSecondary, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showRegisterDialog) {
        AlertDialog(
            onDismissRequest = { showRegisterDialog = false },
            containerColor = SurfaceElevated,
            title = { Text("Register Project", color = TextPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = state.newProjectName,
                        onValueChange = viewModel::updateNewProjectName,
                        label = { Text("Project Name") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = state.newProjectRoot,
                        onValueChange = viewModel::updateNewProjectRoot,
                        label = { Text("Project Root Path") },
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                Button(onClick = {
                    viewModel.registerProject()
                    showRegisterDialog = false
                }) { Text("Register") }
            },
            dismissButton = {
                TextButton(onClick = { showRegisterDialog = false }) { Text("Cancel") }
            }
        )
    }
}


@Composable
private fun ApprovalCard(
    approval: ApprovalDto,
    enabled: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit
) {
    val isPending = approval.status == ApprovalStatus.PENDING
    Card(
        colors = CardDefaults.cardColors(containerColor = SurfaceElevated),
        border = BorderStroke(
            1.dp,
            when (approval.status) {
                ApprovalStatus.APPROVED -> StatusGreen
                ApprovalStatus.REJECTED -> StatusRed
                else -> StatusAmber
            }
        ),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Kind: ${approval.kind}",
                    color = TextSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = approval.status.uppercase(),
                    color = when (approval.status) {
                        ApprovalStatus.APPROVED -> StatusGreen
                        ApprovalStatus.REJECTED -> StatusRed
                        else -> StatusAmber
                    },
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            Text(
                text = approval.summary,
                color = TextPrimary,
                fontSize = 13.sp,
                fontFamily = FontFamily.Monospace
            )
            if (isPending) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onApprove,
                        enabled = enabled,
                        colors = ButtonDefaults.buttonColors(containerColor = StatusGreen)
                    ) {
                        Text("Approve", fontSize = 12.sp)
                    }
                    Button(
                        onClick = onReject,
                        enabled = enabled,
                        colors = ButtonDefaults.buttonColors(containerColor = StatusRed)
                    ) {
                        Text("Reject", fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun RegisterProjectPanel(
    name: String,
    root: String,
    onNameChange: (String) -> Unit,
    onRootChange: (String) -> Unit,
    onRegister: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = SurfaceElevated),
        border = BorderStroke(1.dp, BorderDark),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Register Project (POST /v1/projects)", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = TextPrimary)
            OutlinedTextField(
                value = name,
                onValueChange = onNameChange,
                label = { Text("Project Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = root,
                onValueChange = onRootChange,
                label = { Text("Server Root Path (e.g. /srv/repos/app)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Button(onClick = onRegister) {
                Text("Register")
            }
        }
    }
}

@Composable
private fun SettingsPanel(
    baseUrl: String,
    backendToken: String,
    providerBaseUrl: String,
    providerModelId: String,
    providerApiKeyInput: String,
    providerConfigured: Boolean,
    providerTestStatus: String,
    backendAuthVerified: Boolean,
    onBaseUrlChange: (String) -> Unit,
    onTokenChange: (String) -> Unit,
    onProviderBaseUrlChange: (String) -> Unit,
    onProviderModelIdChange: (String) -> Unit,
    onProviderApiKeyChange: (String) -> Unit,
    onSaveConnection: () -> Unit,
    onCheckHealth: () -> Unit,
    onFetchProvider: () -> Unit,
    onUpdateProvider: () -> Unit,
    onTestProvider: () -> Unit,
    onTestProviderDirect: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = SurfaceElevated),
        border = BorderStroke(1.dp, BorderDark),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("UCA Coding Runner", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = TextPrimary)
            OutlinedTextField(
                value = baseUrl,
                onValueChange = onBaseUrlChange,
                label = { Text("Runner URL (Termux: 8765)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = backendToken,
                onValueChange = onTokenChange,
                label = { Text("Backend Access Token (Bearer, Keystore)") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = "Auth Status: ${if (backendAuthVerified) "VERIFIED" else "UNVERIFIED"}",
                color = if (backendAuthVerified) StatusGreen else TextSecondary,
                fontSize = 11.sp
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onSaveConnection) { Text("Save") }
                OutlinedButton(onClick = onCheckHealth) { Text("Health + Auth") }
            }

            HorizontalDivider(color = BorderDark)

            Text(
                text = "Model Provider (Configured: ${if (providerConfigured) "YES" else "NO"})",
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp,
                color = TextPrimary
            )
            Text(
                text = "Provider key remains in memory and is sent only to the selected model API for a direct test, or to your runner when saving provider settings.",
                color = TextSecondary,
                fontSize = 11.sp
            )
            OutlinedTextField(
                value = providerBaseUrl,
                onValueChange = onProviderBaseUrlChange,
                label = { Text("Model API Base URL") },
                placeholder = { Text("http://127.0.0.1:5173/v1") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = providerModelId,
                onValueChange = onProviderModelIdChange,
                label = { Text("Provider Model ID") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = providerApiKeyInput,
                onValueChange = onProviderApiKeyChange,
                label = { Text("Provider API Key (in-memory only)") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = "Model API (Termux): http://127.0.0.1:5173/v1 — separate from UCA coding runner (http://127.0.0.1:8765). Build/run tasks require the runner.",
                color = TextSecondary,
                fontSize = 11.sp
            )
            Text(
                text = "Model Test: $providerTestStatus",
                color = when {
                    providerTestStatus.startsWith("OK") || providerTestStatus.startsWith("Direct OK") -> StatusGreen
                    providerTestStatus.startsWith("FAIL") || providerTestStatus.startsWith("Direct FAIL") || providerTestStatus.contains("Error") -> StatusRed
                    else -> TextSecondary
                },
                fontSize = 11.sp
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onFetchProvider) { Text("Load") }
                Button(onClick = onUpdateProvider) { Text("Save") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onTestProviderDirect) { Text("Test Direct") }
                OutlinedButton(onClick = onTestProvider) { Text("Test via Runner") }
            }
        }
    }
}

@Composable
private fun ProjectDropdown(
    projects: List<ProjectDto>,
    selectedId: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    var expanded by remember { mutableStateOf(false) }
    val selected = projects.firstOrNull { it.id == selectedId }
    val label = if (selected != null) {
        if (!selected.root.isNullOrBlank()) "${selected.name} (${selected.root})" else selected.name
    } else {
        "No project selected"
    }

    Box(modifier = modifier) {
        OutlinedButton(
            onClick = { expanded = true },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = label,
                maxLines = 1,
                fontSize = 12.sp
            )
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false }
        ) {
            if (projects.isEmpty()) {
                DropdownMenuItem(
                    text = { Text("No projects loaded (tap refresh or +)") },
                    onClick = { expanded = false }
                )
            } else {
                projects.forEach { project ->
                    val itemText = if (!project.root.isNullOrBlank()) {
                        "${project.name} — ${project.root}"
                    } else {
                        project.name
                    }
                    DropdownMenuItem(
                        text = { Text(itemText) },
                        onClick = {
                            onSelect(project.id)
                            expanded = false
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun StatusBadge(status: String?) {
    val label = status ?: "idle"
    val color = when (status) {
        TaskStatus.SUCCEEDED -> StatusGreen
        TaskStatus.FAILED, TaskStatus.CANCELLED -> StatusRed
        TaskStatus.AWAITING_APPROVAL -> StatusAmber
        TaskStatus.QUEUED, TaskStatus.RUNNING -> AccentCyan
        else -> TextSecondary
    }
    Surface(
        color = color.copy(alpha = 0.16f),
        border = BorderStroke(1.dp, color),
        shape = RoundedCornerShape(6.dp)
    ) {
        Text(
            text = label.uppercase(),
            color = color,
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
        )
    }
}
