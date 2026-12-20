package com.ucagent.fe.ui

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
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
    var showSettings by remember { mutableStateOf(false) }
    var showRegisterProject by remember { mutableStateOf(false) }
    // 0 = Chat, 1 = Logs, 2 = Approvals, 3 = IDE
    var selectedTab by remember { mutableIntStateOf(0) }

    Scaffold(
        containerColor = BgDark,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = SurfaceDark,
                    titleContentColor = TextPrimary
                ),
                title = {
                    Column {
                        Text(
                            text = "Universal Coding Agent",
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            text = "PHASE 03 · Health: ${state.healthStatus}",
                            fontSize = 11.sp,
                            color = TextSecondary
                        )
                    }
                },
                actions = {
                    IconButton(onClick = { showRegisterProject = !showRegisterProject }) {
                        Icon(Icons.Default.Add, contentDescription = "Register project", tint = TextPrimary)
                    }
                    IconButton(onClick = { viewModel.loadProjects() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh projects", tint = TextPrimary)
                    }
                    IconButton(onClick = { showSettings = !showSettings }) {
                        Icon(Icons.Default.Settings, contentDescription = "Settings", tint = TextPrimary)
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(12.dp)
        ) {
            if (state.isLoading) {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth(),
                    color = AccentCyan
                )
                Spacer(modifier = Modifier.height(8.dp))
            }

            state.errorMessage?.let { err ->
                Surface(
                    color = StatusRed.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, StatusRed),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = err,
                            color = StatusRed,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(
                            onClick = { viewModel.clearError() },
                            modifier = Modifier.size(24.dp)
                        ) {
                            Icon(Icons.Default.Close, contentDescription = "Dismiss", tint = StatusRed)
                        }
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))
            }

            state.infoMessage?.let { info ->
                Surface(
                    color = StatusGreen.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, StatusGreen),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = info,
                            color = StatusGreen,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(
                            onClick = { viewModel.clearInfo() },
                            modifier = Modifier.size(24.dp)
                        ) {
                            Icon(Icons.Default.Close, contentDescription = "Dismiss", tint = StatusGreen)
                        }
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))
            }

            if (showSettings) {
                SettingsPanel(
                    baseUrl = state.baseUrl,
                    backendToken = state.backendAccessToken,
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
                    onTestProvider = viewModel::testProviderConnection
                )
                Spacer(modifier = Modifier.height(10.dp))
            }

            if (showRegisterProject) {
                RegisterProjectPanel(
                    name = state.newProjectName,
                    root = state.newProjectRoot,
                    onNameChange = viewModel::updateNewProjectName,
                    onRootChange = viewModel::updateNewProjectRoot,
                    onRegister = {
                        viewModel.registerProject()
                        showRegisterProject = false
                    }
                )
                Spacer(modifier = Modifier.height(10.dp))
            }

            // Execution target & Mode selector
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FilterChip(
                    selected = state.executionTarget == ExecutionTarget.REMOTE_LINUX,
                    onClick = { viewModel.selectExecutionTarget(ExecutionTarget.REMOTE_LINUX) },
                    label = { Text("Remote", fontSize = 11.sp) }
                )
                FilterChip(
                    selected = state.executionTarget == ExecutionTarget.LOCAL_TERMUX,
                    onClick = { viewModel.selectExecutionTarget(ExecutionTarget.LOCAL_TERMUX) },
                    label = { Text("Termux (Local)", fontSize = 11.sp) }
                )
                Spacer(modifier = Modifier.weight(1f))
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

            if (state.executionTarget == ExecutionTarget.LOCAL_TERMUX) {
                Text(
                    text = "Local Termux mode active (loopback http://127.0.0.1:8765).",
                    color = StatusGreen,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(vertical = 2.dp)
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            // Project selector + Active Task Status badge
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                ProjectDropdown(
                    projects = state.projects,
                    selectedId = state.selectedProjectId,
                    onSelect = viewModel::selectProject,
                    modifier = Modifier.weight(1f)
                )
                StatusBadge(status = state.activeTaskStatus)
            }

            Spacer(modifier = Modifier.height(8.dp))

            TabRow(
                selectedTabIndex = selectedTab,
                containerColor = SurfaceDark,
                contentColor = AccentCyan
            ) {
                Tab(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    text = { Text("Chat", fontSize = 11.sp) }
                )
                Tab(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    text = { Text("Logs (${state.taskLogs.size})", fontSize = 11.sp) }
                )
                Tab(
                    selected = selectedTab == 2,
                    onClick = {
                        selectedTab = 2
                        viewModel.refreshApprovals()
                    },
                    text = {
                        val pending = state.approvals.count { it.status == ApprovalStatus.PENDING }
                        Text("Appr ($pending)", fontSize = 11.sp)
                    }
                )
                Tab(
                    selected = selectedTab == 3,
                    onClick = {
                        selectedTab = 3
                        if (state.ideEntries.isEmpty() && state.selectedProjectId != null) {
                            viewModel.loadIdeDirectory(state.ideCurrentPath)
                        }
                    },
                    text = { Text("IDE", fontSize = 11.sp) }
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .background(SurfaceDark)
                    .padding(8.dp)
            ) {
                when (selectedTab) {
                    0 -> {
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

                    1 -> {
                        if (state.taskLogs.isEmpty()) {
                            Text(
                                text = "No task events yet.",
                                color = TextSecondary,
                                fontSize = 12.sp,
                                modifier = Modifier.align(Alignment.Center)
                            )
                        } else {
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(state.taskLogs, key = { it.seq }) { ev ->
                                    val color = when (ev.type) {
                                        "error" -> StatusRed
                                        "approval" -> StatusAmber
                                        "message" -> AccentCyan
                                        else -> TextSecondary
                                    }
                                    Text(
                                        text = "#${ev.seq} [${ev.type}] ${ev.message}",
                                        color = color,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp
                                    )
                                }
                            }
                        }
                    }

                    2 -> {
                        if (state.approvals.isEmpty()) {
                            Text(
                                text = "No approvals for the active task.",
                                color = TextSecondary,
                                fontSize = 12.sp,
                                modifier = Modifier.align(Alignment.Center)
                            )
                        } else {
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(state.approvals, key = { it.id }) { approval ->
                                    ApprovalCard(
                                        approval = approval,
                                        enabled = !state.isLoading,
                                        onApprove = { viewModel.submitApprovalDecision(approval.id, true) },
                                        onReject = { viewModel.submitApprovalDecision(approval.id, false) }
                                    )
                                }
                            }
                        }
                    }

                    3 -> {
                        IdeWorkspaceTab(state = state, viewModel = viewModel)
                    }
                }
            }

            if (selectedTab != 3) {
                Spacer(modifier = Modifier.height(8.dp))

                // Composer & Stop Button
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = state.promptInput,
                        onValueChange = viewModel::updatePromptInput,
                        placeholder = { Text("Enter coding prompt…", fontSize = 13.sp) },
                        modifier = Modifier.weight(1f),
                        maxLines = 3
                    )
                    if (TaskStatus.isActive(state.activeTaskStatus)) {
                        Button(
                            onClick = { viewModel.stopActiveTask() },
                            colors = ButtonDefaults.buttonColors(containerColor = StatusRed)
                        ) {
                            Icon(Icons.Default.Stop, contentDescription = "Stop", modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Stop", fontSize = 12.sp)
                        }
                    } else {
                        Button(
                            onClick = { viewModel.sendPrompt() },
                            enabled = !state.isLoading
                        ) {
                            if (state.isLoading) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.Default.PlayArrow, contentDescription = "Send", modifier = Modifier.size(18.dp))
                            }
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Run", fontSize = 12.sp)
                        }
                    }
                }
            }
        }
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
    onTestProvider: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = SurfaceElevated),
        border = BorderStroke(1.dp, BorderDark),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Backend Connection", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = TextPrimary)
            OutlinedTextField(
                value = baseUrl,
                onValueChange = onBaseUrlChange,
                label = { Text("API Base URL (HTTPS remote; HTTP loopback only)") },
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
                text = "Provider API key is sent via PUT /v1/provider only; never returned by server or stored on device.",
                color = TextSecondary,
                fontSize = 11.sp
            )
            OutlinedTextField(
                value = providerBaseUrl,
                onValueChange = onProviderBaseUrlChange,
                label = { Text("Provider Base URL") },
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
                text = "Model Test: $providerTestStatus",
                color = when {
                    providerTestStatus.startsWith("OK") -> StatusGreen
                    providerTestStatus.startsWith("FAIL") || providerTestStatus.startsWith("Error") -> StatusRed
                    else -> TextSecondary
                },
                fontSize = 11.sp
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onFetchProvider) { Text("Load") }
                Button(onClick = onUpdateProvider) { Text("Save Provider") }
                OutlinedButton(onClick = onTestProvider) { Text("Test Model") }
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
