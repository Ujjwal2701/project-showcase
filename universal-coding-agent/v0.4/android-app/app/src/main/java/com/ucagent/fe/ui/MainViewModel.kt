package com.ucagent.fe.ui

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ucagent.fe.data.AgentApiClient
import com.ucagent.fe.data.AgentMode
import com.ucagent.fe.data.ApiException
import com.ucagent.fe.data.ApprovalDto
import com.ucagent.fe.data.CreateProjectRequest
import com.ucagent.fe.data.CreateTaskRequest
import com.ucagent.fe.data.EventType
import com.ucagent.fe.data.ExecutionTarget
import com.ucagent.fe.data.FileEntryDto
import com.ucagent.fe.data.ProjectCommandDto
import com.ucagent.fe.data.ProjectDto
import com.ucagent.fe.data.RunCommandRequest
import com.ucagent.fe.data.SaveFileRequest
import com.ucagent.fe.data.SecretStore
import com.ucagent.fe.data.TaskEventDto
import com.ucagent.fe.data.TaskStatus
import com.ucagent.fe.data.UpdateProviderRequest
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ChatEntry(
    val id: String,
    val role: String, // "user" | "agent" | "system" | "error" | "approval"
    val text: String
)

data class MainUiState(
    val baseUrl: String = "",
    val backendAccessToken: String = "",
    val providerBaseUrl: String = "",
    val providerModelId: String = "",
    val providerApiKeyInput: String = "", // Transient in-memory only; never persisted or returned
    val providerConfigured: Boolean = false,
    val savedProviderBaseUrl: String = "",
    val providerTestStatus: String = "Not tested",
    val backendAuthVerified: Boolean = false,
    val healthStatus: String = "Not checked",
    val projects: List<ProjectDto> = emptyList(),
    val selectedProjectId: String? = null,
    val newProjectName: String = "",
    val newProjectRoot: String = "",
    val executionTarget: ExecutionTarget = ExecutionTarget.REMOTE_LINUX,
    val agentMode: AgentMode = AgentMode.PLAN,
    val promptInput: String = "",
    val chatEntries: List<ChatEntry> = emptyList(),
    val activeTaskId: String? = null,
    val activeTaskStatus: String? = null,
    val taskLogs: List<TaskEventDto> = emptyList(),
    val approvals: List<ApprovalDto> = emptyList(),
    // --- Phase 03 IDE Workspace State ---
    val ideCurrentPath: String = "",
    val ideEntries: List<FileEntryDto> = emptyList(),
    val openFilePath: String? = null,
    val openFileContent: String = "",
    val openFileSha256: String? = null,
    val openFileDirty: Boolean = false,
    val fileConflictMessage: String? = null,
    val projectCommands: List<ProjectCommandDto> = emptyList(),
    val selectedCommand: ProjectCommandDto? = null,
    val previewAppUrl: String = "",
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val infoMessage: String? = null
)

class MainViewModel(
    private val apiClient: AgentApiClient,
    private val secretStore: SecretStore
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        MainUiState(
            baseUrl = secretStore.loadBaseUrl(),
            backendAccessToken = secretStore.loadBackendAccessToken(),
            providerModelId = secretStore.loadModelId()
        )
    )
    val uiState: StateFlow<MainUiState> = _uiState.asStateFlow()

    private var pollingJob: Job? = null
    private var lastSeenSeq: Int = -1

    fun updateBaseUrl(url: String) {
        val current = _uiState.value
        val prevNorm = current.baseUrl.trim().trimEnd('/')
        val nextNorm = url.trim().trimEnd('/')
        if (prevNorm == nextNorm) {
            _uiState.update { it.copy(baseUrl = url, errorMessage = null) }
            return
        }
        val hadPoll = pollingJob?.isActive == true
        pollingJob?.cancel()
        pollingJob = null
        lastSeenSeq = -1
        _uiState.update {
            it.copy(
                baseUrl = url,
                backendAccessToken = "",
                backendAuthVerified = false,
                healthStatus = "Not checked",
                providerBaseUrl = "",
                savedProviderBaseUrl = "",
                providerModelId = "",
                providerApiKeyInput = "",
                providerConfigured = false,
                providerTestStatus = "Not tested",
                activeTaskId = if (hadPoll) null else it.activeTaskId,
                activeTaskStatus = if (hadPoll) "unknown (host changed)" else it.activeTaskStatus,
                errorMessage = null,
                infoMessage = if (hadPoll) {
                    "Backend URL changed: active polling stopped and previous token/provider state cleared."
                } else {
                    "Backend URL changed: previous token and provider state cleared."
                }
            )
        }
    }

    fun updateBackendAccessToken(token: String) {
        _uiState.update { it.copy(backendAccessToken = token, errorMessage = null) }
    }

    fun updateProviderBaseUrl(url: String) {
        _uiState.update { it.copy(providerBaseUrl = url, errorMessage = null) }
    }

    fun updateProviderModelId(modelId: String) {
        _uiState.update { it.copy(providerModelId = modelId, errorMessage = null) }
    }

    fun updateProviderApiKeyInput(apiKey: String) {
        _uiState.update { it.copy(providerApiKeyInput = apiKey, errorMessage = null) }
    }

    fun updateNewProjectName(name: String) {
        _uiState.update { it.copy(newProjectName = name, errorMessage = null) }
    }

    fun updateNewProjectRoot(root: String) {
        _uiState.update { it.copy(newProjectRoot = root, errorMessage = null) }
    }

    fun saveConnectionSettings() {
        val current = _uiState.value
        val prevStoredUrl = secretStore.loadBaseUrl().trim().trimEnd('/')
        val nextUrl = try {
            apiClient.validateAndNormalizeBaseUrl(current.baseUrl)
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.message) }
            return
        }
        if (prevStoredUrl.isNotEmpty() && prevStoredUrl != nextUrl && current.backendAccessToken == secretStore.loadBackendAccessToken()) {
            secretStore.saveBaseUrl(nextUrl)
            secretStore.saveBackendAccessToken("")
            _uiState.update {
                it.copy(
                    baseUrl = nextUrl,
                    backendAccessToken = "",
                    backendAuthVerified = false,
                    errorMessage = "Backend URL changed: old Bearer token cleared. Enter token for the new host."
                )
            }
            return
        }
        secretStore.saveBaseUrl(nextUrl)
        secretStore.saveBackendAccessToken(current.backendAccessToken.trim())
        _uiState.update {
            it.copy(
                baseUrl = nextUrl,
                backendAccessToken = current.backendAccessToken.trim(),
                errorMessage = null,
                infoMessage = "Backend connection saved. Tap 'Health + Auth' to verify."
            )
        }
    }

    fun verifyBackendHealthAndAuth() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, backendAuthVerified = false) }
            val health = apiClient.getHealth(state.baseUrl)
            health.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        healthStatus = "Error",
                        backendAuthVerified = false,
                        errorMessage = "Health failed: ${err.message}"
                    )
                }
                return@launch
            }
            val h = health.getOrThrow()
            _uiState.update { it.copy(healthStatus = "${h.status} (v${h.version})") }

            apiClient.getProvider(state.baseUrl, state.backendAccessToken)
                .onSuccess { meta ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            backendAuthVerified = true,
                            providerBaseUrl = meta.baseUrl,
                            savedProviderBaseUrl = meta.baseUrl,
                            providerModelId = meta.modelId,
                            providerConfigured = meta.configured,
                            providerApiKeyInput = "",
                            infoMessage = "Backend OK (v${h.version}) & Bearer auth verified."
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            backendAuthVerified = false,
                            errorMessage = "Health OK, but auth check failed: ${err.message}"
                        )
                    }
                }
        }
    }

    fun fetchProviderMetadata() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.getProvider(state.baseUrl, state.backendAccessToken)
                .onSuccess { meta ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerBaseUrl = meta.baseUrl,
                            savedProviderBaseUrl = meta.baseUrl,
                            providerModelId = meta.modelId,
                            providerConfigured = meta.configured,
                            providerApiKeyInput = ""
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to load provider metadata"
                        )
                    }
                }
        }
    }

    fun submitProviderConfig() {
        val state = _uiState.value
        val nextBase = state.providerBaseUrl.trim().trimEnd('/')
        val nextModel = state.providerModelId.trim()
        val sameBase = state.savedProviderBaseUrl.isNotEmpty() &&
            state.savedProviderBaseUrl.trim().trimEnd('/') == nextBase &&
            state.providerConfigured
        val keyInput = state.providerApiKeyInput.trim()

        if (nextBase.isEmpty() || nextModel.isEmpty()) {
            _uiState.update { it.copy(errorMessage = "Provider base URL and model ID are required.") }
            return
        }
        if (keyInput.isEmpty() && !sameBase) {
            _uiState.update {
                it.copy(errorMessage = "Provider API key is required when configuring a new provider base URL.")
            }
            return
        }
        val req = UpdateProviderRequest(
            baseUrl = nextBase,
            modelId = nextModel,
            apiKey = keyInput.ifEmpty { null }
        )
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.updateProvider(state.baseUrl, state.backendAccessToken, req)
                .onSuccess { meta ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerBaseUrl = meta.baseUrl,
                            savedProviderBaseUrl = meta.baseUrl,
                            providerModelId = meta.modelId,
                            providerConfigured = meta.configured,
                            providerApiKeyInput = "",
                            providerTestStatus = "Saved (untested)",
                            infoMessage = "Provider saved. Tap 'Test Model' to verify connectivity."
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to update provider config"
                        )
                    }
                }
        }
    }

    fun testProviderConnection() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, providerTestStatus = "Testing via runner...") }
            apiClient.testProvider(state.baseUrl, state.backendAccessToken)
                .onSuccess { res ->
                    val statusText = if (res.ok) {
                        "OK (${res.latencyMs}ms): ${res.message.ifBlank { res.code }}"
                    } else {
                        "FAIL [${res.code}] (${res.latencyMs}ms): ${res.message}"
                    }
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerTestStatus = statusText,
                            infoMessage = if (res.ok) statusText else null,
                            errorMessage = if (!res.ok) statusText else null
                        )
                    }
                }
                .onFailure { err ->
                    val msg = err.message ?: "Provider test request failed"
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerTestStatus = "Error: $msg",
                            errorMessage = msg
                        )
                    }
                }
        }
    }

    fun testProviderDirectConnection() {
        val state = _uiState.value
        val targetUrl = state.providerBaseUrl.trim()
        if (targetUrl.isEmpty()) {
            _uiState.update { it.copy(errorMessage = "Enter Model API Base URL (e.g. http://127.0.0.1:5173/v1).") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, providerTestStatus = "Testing direct...") }
            apiClient.testProviderDirect(targetUrl, state.providerApiKeyInput)
                .onSuccess { res ->
                    val statusText = if (res.ok) {
                        "Direct OK (${res.latencyMs}ms): ${res.message}"
                    } else {
                        "Direct FAIL [${res.code}] (${res.latencyMs}ms): ${res.message}"
                    }
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerTestStatus = statusText,
                            infoMessage = if (res.ok) statusText else null,
                            errorMessage = if (!res.ok) statusText else null
                        )
                    }
                }
                .onFailure { err ->
                    val msg = err.message ?: "Direct Model API test failed"
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            providerTestStatus = "Direct Error: $msg",
                            errorMessage = msg
                        )
                    }
                }
        }
    }

    fun selectExecutionTarget(target: ExecutionTarget) {
        if (target == ExecutionTarget.LOCAL_TERMUX) {
            val current = _uiState.value
            val prevNorm = current.baseUrl.trim().trimEnd('/')
            val nextUrl = "http://127.0.0.1:8765"
            val urlChanged = prevNorm != nextUrl.trim().trimEnd('/')
            if (urlChanged) {
                pollingJob?.cancel()
                pollingJob = null
                lastSeenSeq = -1
            }
            _uiState.update {
                it.copy(
                    executionTarget = target,
                    baseUrl = nextUrl,
                    backendAccessToken = if (urlChanged) "" else it.backendAccessToken,
                    backendAuthVerified = if (urlChanged) false else it.backendAuthVerified,
                    healthStatus = if (urlChanged) "Not checked" else it.healthStatus,
                    providerBaseUrl = if (urlChanged) "http://127.0.0.1:5173/v1" else it.providerBaseUrl,
                    savedProviderBaseUrl = if (urlChanged) "" else it.savedProviderBaseUrl,
                    providerModelId = if (urlChanged) "" else it.providerModelId,
                    providerApiKeyInput = if (urlChanged) "" else it.providerApiKeyInput,
                    providerConfigured = if (urlChanged) false else it.providerConfigured,
                    providerTestStatus = if (urlChanged) "Not tested" else it.providerTestStatus,
                    errorMessage = null,
                    infoMessage = "Local Termux mode uses loopback backend http://127.0.0.1:8765."
                )
            }
        } else {
            _uiState.update { it.copy(executionTarget = target, errorMessage = null) }
        }
    }

    fun selectAgentMode(mode: AgentMode) {
        _uiState.update { it.copy(agentMode = mode) }
    }

    fun selectProject(projectId: String) {
        _uiState.update {
            it.copy(
                selectedProjectId = projectId,
                ideCurrentPath = "",
                ideEntries = emptyList(),
                openFilePath = null,
                openFileContent = "",
                openFileSha256 = null,
                openFileDirty = false,
                fileConflictMessage = null,
                projectCommands = emptyList(),
                selectedCommand = null
            )
        }
    }

    fun updatePromptInput(text: String) {
        _uiState.update { it.copy(promptInput = text) }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }

    fun clearInfo() {
        _uiState.update { it.copy(infoMessage = null) }
    }

    fun checkHealth() {
        val baseUrl = _uiState.value.baseUrl
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.getHealth(baseUrl)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            healthStatus = "${res.status} (v${res.version})"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            healthStatus = "Error",
                            errorMessage = err.message ?: "Health check failed"
                        )
                    }
                }
        }
    }

    fun loadProjects() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.getProjects(state.baseUrl, state.backendAccessToken)
                .onSuccess { res ->
                    val nextSelected = state.selectedProjectId
                        ?.takeIf { id -> res.projects.any { it.id == id } }
                        ?: res.projects.firstOrNull()?.id
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            projects = res.projects,
                            selectedProjectId = nextSelected
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to load projects"
                        )
                    }
                }
        }
    }

    fun registerProject() {
        val state = _uiState.value
        val name = state.newProjectName.trim()
        val root = state.newProjectRoot.trim()
        if (name.isEmpty() || root.isEmpty()) {
            _uiState.update { it.copy(errorMessage = "Project name and root path are required.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.createProject(
                state.baseUrl,
                state.backendAccessToken,
                CreateProjectRequest(name = name, root = root)
            ).onSuccess { created ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        projects = it.projects.filterNot { p -> p.id == created.id } + created,
                        selectedProjectId = created.id,
                        newProjectName = "",
                        newProjectRoot = "",
                        infoMessage = "Registered project ${created.name}."
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = err.message ?: "Failed to register project"
                    )
                }
            }
        }
    }

    // --- Phase 03 IDE Workspace Actions ---

    fun loadIdeDirectory(path: String = _uiState.value.ideCurrentPath) {
        val state = _uiState.value
        val projectId = state.selectedProjectId ?: run {
            _uiState.update { it.copy(errorMessage = "Select a project first to browse files.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.listProjectFiles(state.baseUrl, state.backendAccessToken, projectId, path)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            ideCurrentPath = res.path,
                            ideEntries = res.entries.sortedWith(
                                compareBy<FileEntryDto> { e -> e.type != "dir" }.thenBy { e -> e.name.lowercase() }
                            )
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to list project files"
                        )
                    }
                }
        }
    }

    fun navigateIdeUp() {
        val current = _uiState.value.ideCurrentPath.trim('/')
        if (current.isEmpty()) return
        val parent = current.substringBeforeLast('/', missingDelimiterValue = "")
        loadIdeDirectory(parent)
    }

    fun openIdeFile(path: String) {
        val state = _uiState.value
        val projectId = state.selectedProjectId ?: run {
            _uiState.update { it.copy(errorMessage = "Select a project first.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, fileConflictMessage = null) }
            apiClient.readProjectFile(state.baseUrl, state.backendAccessToken, projectId, path)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            openFilePath = res.path,
                            openFileContent = res.content,
                            openFileSha256 = res.sha256,
                            openFileDirty = false,
                            fileConflictMessage = null
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to open file"
                        )
                    }
                }
        }
    }

    fun updateOpenFileContent(content: String) {
        _uiState.update { it.copy(openFileContent = content, openFileDirty = true) }
    }

    fun saveOpenFile() {
        val state = _uiState.value
        val projectId = state.selectedProjectId ?: return
        val path = state.openFilePath ?: return
        val expectedSha = state.openFileSha256 ?: run {
            _uiState.update { it.copy(errorMessage = "Missing file SHA-256 baseline. Reload the file first.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, fileConflictMessage = null) }
            apiClient.saveProjectFile(
                baseUrl = state.baseUrl,
                backendToken = state.backendAccessToken,
                projectId = projectId,
                payload = SaveFileRequest(
                    path = path,
                    content = state.openFileContent,
                    expectedSha256 = expectedSha
                )
            ).onSuccess { res ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        openFilePath = res.path,
                        openFileSha256 = res.sha256,
                        openFileDirty = false,
                        fileConflictMessage = null,
                        infoMessage = "Saved ${res.path} (${res.sha256.take(8)})"
                    )
                }
            }.onFailure { err ->
                if (err is ApiException && err.code == 409) {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            fileConflictMessage = "Conflict (409): File changed on server since you opened it. Reload to get the latest version before saving."
                        )
                    }
                } else {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to save file"
                        )
                    }
                }
            }
        }
    }

    fun loadProjectCommands() {
        val state = _uiState.value
        val projectId = state.selectedProjectId ?: run {
            _uiState.update { it.copy(errorMessage = "Select a project first to load commands.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.getProjectCommands(state.baseUrl, state.backendAccessToken, projectId)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            projectCommands = res.commands,
                            selectedCommand = res.commands.firstOrNull()
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to load approved commands"
                        )
                    }
                }
        }
    }

    fun selectCommand(cmd: ProjectCommandDto) {
        _uiState.update { it.copy(selectedCommand = cmd) }
    }

    /**
     * Runs an operator-approved exact argv command via the direct backend endpoint
     * POST /v1/projects/{project_id}/commands and polls the returned task_id.
     */
    fun runProjectCommand(cmd: ProjectCommandDto) {
        val state = _uiState.value
        val projectId = state.selectedProjectId ?: run {
            _uiState.update { it.copy(errorMessage = "Select or register a project first.") }
            return
        }
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isLoading = true,
                    errorMessage = null,
                    taskLogs = emptyList(),
                    approvals = emptyList()
                )
            }
            lastSeenSeq = -1
            apiClient.runProjectCommand(
                baseUrl = state.baseUrl,
                backendToken = state.backendAccessToken,
                projectId = projectId,
                payload = RunCommandRequest(name = cmd.name, cwd = "")
            ).onSuccess { res ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        activeTaskId = res.taskId,
                        activeTaskStatus = res.status,
                        infoMessage = "Started command '${cmd.name}' (${res.taskId})."
                    )
                }
                startPolling(res.taskId)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = err.message ?: "Failed to run command '${cmd.name}'"
                    )
                }
            }
        }
    }

    fun updatePreviewAppUrl(url: String) {
        _uiState.update { it.copy(previewAppUrl = url, errorMessage = null) }
    }

    fun validatePreviewAppUrlOrError(): String? {
        return try {
            apiClient.validateHttpsPreviewUrl(_uiState.value.previewAppUrl)
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.message) }
            null
        }
    }

    fun validateLivePreviewUrlOrError(): String? {
        return try {
            apiClient.validateLivePreviewUrl(_uiState.value.previewAppUrl)
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.message) }
            null
        }
    }

    fun sendPrompt() {
        val state = _uiState.value
        val prompt = state.promptInput.trim()
        if (prompt.isEmpty()) {
            _uiState.update { it.copy(errorMessage = "Enter a prompt before sending.") }
            return
        }
        submitTaskPromptInternal(prompt = prompt, modeOverride = null, clearPromptInput = true)
    }

    private fun submitTaskPromptInternal(
        prompt: String,
        modeOverride: AgentMode?,
        clearPromptInput: Boolean = false
    ) {
        val state = _uiState.value
        if (state.executionTarget == ExecutionTarget.LOCAL_TERMUX) {
            if (!apiClient.isExactLocalTermuxUrl(state.baseUrl)) {
                _uiState.update {
                    it.copy(errorMessage = "Local Termux mode requires exact loopback host http://127.0.0.1:8765.")
                }
                return
            }
        }
        val projectId = state.selectedProjectId
        if (projectId == null) {
            _uiState.update { it.copy(errorMessage = "Select or register a project first.") }
            return
        }

        val userMsg = ChatEntry(id = "u-${System.currentTimeMillis()}", role = "user", text = prompt)
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isLoading = true,
                    errorMessage = null,
                    promptInput = if (clearPromptInput) "" else it.promptInput,
                    chatEntries = it.chatEntries + userMsg,
                    taskLogs = emptyList(),
                    approvals = emptyList()
                )
            }
            lastSeenSeq = -1

            val request = CreateTaskRequest(
                projectId = projectId,
                prompt = prompt,
                mode = (modeOverride ?: state.agentMode).apiValue
            )
            apiClient.createTask(state.baseUrl, state.backendAccessToken, request)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            activeTaskId = res.id,
                            activeTaskStatus = res.status,
                            infoMessage = "Task submitted (${res.id})."
                        )
                    }
                    startPolling(res.id)
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to create task"
                        )
                    }
                }
        }
    }

    fun stopActiveTask() {
        val state = _uiState.value
        val taskId = state.activeTaskId ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.cancelTask(state.baseUrl, state.backendAccessToken, taskId)
                .onSuccess { cancelRes ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            activeTaskStatus = cancelRes.status
                        )
                    }
                    if (TaskStatus.isTerminal(cancelRes.status)) {
                        pollingJob?.cancel()
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to cancel task"
                        )
                    }
                }
        }
    }

    fun refreshApprovals() {
        val state = _uiState.value
        val taskId = state.activeTaskId ?: return
        viewModelScope.launch {
            apiClient.getApprovals(state.baseUrl, state.backendAccessToken, taskId)
                .onSuccess { res ->
                    _uiState.update { it.copy(approvals = res.approvals) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(errorMessage = err.message ?: "Failed to fetch approvals")
                    }
                }
        }
    }

    fun submitApprovalDecision(approvalId: String, approved: Boolean) {
        val state = _uiState.value
        val taskId = state.activeTaskId ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            apiClient.decideApproval(state.baseUrl, state.backendAccessToken, taskId, approvalId, approved)
                .onSuccess { decisionRes ->
                    _uiState.update { cur ->
                        cur.copy(
                            isLoading = false,
                            approvals = cur.approvals.map { a ->
                                if (a.id == decisionRes.id) a.copy(status = decisionRes.status) else a
                            }
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to submit approval decision"
                        )
                    }
                }
        }
    }

    private fun startPolling(taskId: String) {
        pollingJob?.cancel()
        pollingJob = viewModelScope.launch {
            while (true) {
                val state = _uiState.value
                val result = apiClient.getTask(state.baseUrl, state.backendAccessToken, taskId)
                result.onSuccess { taskRes ->
                    val newEvents = taskRes.events
                        .filter { it.seq > lastSeenSeq }
                        .sortedBy { it.seq }
                    if (newEvents.isNotEmpty()) {
                        lastSeenSeq = newEvents.last().seq
                    }
                    val newChatEntries = newEvents.mapNotNull { ev ->
                        when (ev.type) {
                            EventType.MESSAGE -> ChatEntry("e-${ev.seq}", "agent", ev.message)
                            EventType.ERROR -> ChatEntry("e-${ev.seq}", "error", ev.message)
                            EventType.APPROVAL -> ChatEntry("e-${ev.seq}", "approval", "Approval required: ${ev.message}")
                            else -> null
                        }
                    }
                    _uiState.update { cur ->
                        cur.copy(
                            activeTaskStatus = taskRes.status,
                            taskLogs = cur.taskLogs + newEvents,
                            chatEntries = cur.chatEntries + newChatEntries
                        )
                    }
                    if (taskRes.status == TaskStatus.AWAITING_APPROVAL) {
                        apiClient.getApprovals(state.baseUrl, state.backendAccessToken, taskId)
                            .onSuccess { apprRes ->
                                _uiState.update { it.copy(approvals = apprRes.approvals) }
                            }
                    }
                    if (TaskStatus.isTerminal(taskRes.status)) {
                        return@launch
                    }
                }.onFailure { err ->
                    _uiState.update {
                        it.copy(errorMessage = "Polling error: ${err.message ?: "unknown"}")
                    }
                    return@launch
                }
                delay(1500)
            }
        }
    }

    override fun onCleared() {
        pollingJob?.cancel()
        super.onCleared()
    }
}

class MainViewModelFactory(private val context: Context) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        return MainViewModel(
            apiClient = AgentApiClient(),
            secretStore = SecretStore(context.applicationContext)
        ) as T
    }
}
