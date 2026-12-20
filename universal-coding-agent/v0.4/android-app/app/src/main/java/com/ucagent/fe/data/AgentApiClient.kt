package com.ucagent.fe.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ApiException(message: String, val code: Int? = null, cause: Throwable? = null) : Exception(message, cause)

class AgentApiClient(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build(),
    private val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }
) {
    private val providerTestClient: OkHttpClient by lazy {
        httpClient.newBuilder()
            .readTimeout(40, TimeUnit.SECONDS)
            .writeTimeout(40, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    /**
     * Validates API base URL:
     * - Must be non-empty and use http or https.
     * - Cleartext http:// is allowed ONLY for local loopback dev hosts (127.0.0.1, localhost, 10.0.2.2).
     * - All remote hosts MUST use https://.
     */
    fun validateAndNormalizeBaseUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim().trimEnd('/')
        if (trimmed.isEmpty()) {
            throw ApiException("API Base URL is not configured.")
        }
        val uri = try {
            URI(trimmed)
        } catch (e: Exception) {
            throw ApiException("Invalid API Base URL format.", cause = e)
        }
        if (!uri.userInfo.isNullOrEmpty()) {
            throw ApiException("API Base URL must not contain userinfo/credentials.")
        }
        if (!uri.rawQuery.isNullOrEmpty() || !uri.rawFragment.isNullOrEmpty()) {
            throw ApiException("API Base URL must not contain query or fragment.")
        }
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase()
        if (scheme == null || host == null) {
            throw ApiException("API Base URL must include scheme and host (e.g. https://host or http://127.0.0.1:8765).")
        }
        when (scheme) {
            "https" -> return trimmed
            "http" -> {
                if (host in LOOPBACK_HOSTS) {
                    return trimmed
                }
                throw ApiException("Cleartext HTTP is restricted to local loopback (127.0.0.1, localhost, 10.0.2.2). Use HTTPS for remote hosts.")
            }
            else -> throw ApiException("Unsupported URL scheme '$scheme'. Use HTTPS (or HTTP on local loopback).")
        }
    }

    /** Exact URI host check for local Termux backend (http://127.0.0.1:8765). */
    fun isExactLocalTermuxUrl(rawUrl: String): Boolean {
        val normalized = runCatching { validateAndNormalizeBaseUrl(rawUrl) }.getOrNull() ?: return false
        val uri = runCatching { URI(normalized) }.getOrNull() ?: return false
        return uri.scheme?.lowercase() == "http" && uri.host?.lowercase() == "127.0.0.1"
    }

    /** Validates live preview URL: strictly HTTPS or exact http://127.0.0.1:8766 (no userinfo). */
    fun validateLivePreviewUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) {
            throw ApiException("Enter a preview URL (http://127.0.0.1:8766 or https://...).")
        }
        val uri = try {
            URI(trimmed)
        } catch (e: Exception) {
            throw ApiException("Invalid preview URL format.", cause = e)
        }
        if (!uri.userInfo.isNullOrEmpty()) {
            throw ApiException("Preview URL must not contain credentials/userinfo.")
        }
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase()
        if (scheme == "https" && !host.isNullOrBlank()) return trimmed
        if (scheme == "http" && host == "127.0.0.1" && uri.port == 8766) return trimmed
        throw ApiException("Live preview allows only https:// or http://127.0.0.1:8766.")
    }

    /** Validates user-entered running-app preview URL strictly as HTTPS (never sends credentials). */
    fun validateHttpsPreviewUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) {
            throw ApiException("Enter an HTTPS URL to open in external browser.")
        }
        val uri = try {
            URI(trimmed)
        } catch (e: Exception) {
            throw ApiException("Invalid preview URL format.", cause = e)
        }
        if (!uri.userInfo.isNullOrEmpty()) {
            throw ApiException("External preview URL must not contain credentials/userinfo.")
        }
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase()
        if (scheme != "https" || host.isNullOrBlank()) {
            throw ApiException("External preview URL must use https:// with a valid host.")
        }
        return trimmed
    }

    private fun requireBearerToken(token: String): String {
        val trimmed = token.trim()
        if (trimmed.isEmpty()) {
            throw ApiException("Backend Access Token (Bearer) is required for this route.")
        }
        return trimmed
    }

    private fun encodeQuery(value: String): String = URLEncoder.encode(value, "UTF-8")

    /** GET /v1/health (no Bearer token required) */
    suspend fun getHealth(baseUrl: String): Result<HealthResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/health"
            val request = Request.Builder().url(url).get().build()
            executeAndParse<HealthResponse>(request)
        }
    }

    /** GET /v1/projects (Bearer token required) */
    suspend fun getProjects(baseUrl: String, backendToken: String): Result<ProjectsResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects"
                val token = requireBearerToken(backendToken)
                val request = Request.Builder()
                    .url(url)
                    .header("Authorization", "Bearer $token")
                    .get()
                    .build()
                executeAndParse<ProjectsResponse>(request)
            }
        }

    /** POST /v1/projects {name, root} -> {id, name, root} */
    suspend fun createProject(
        baseUrl: String,
        backendToken: String,
        payload: CreateProjectRequest
    ): Result<ProjectDto> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(payload)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<ProjectDto>(request)
        }
    }

    /** GET /v1/provider -> {base_url, model_id, configured} */
    suspend fun getProvider(
        baseUrl: String,
        backendToken: String
    ): Result<ProviderMetadataResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/provider"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<ProviderMetadataResponse>(request)
        }
    }

    /** PUT /v1/provider {base_url, model_id, api_key?} -> {base_url, model_id, configured} */
    suspend fun updateProvider(
        baseUrl: String,
        backendToken: String,
        payload: UpdateProviderRequest
    ): Result<ProviderMetadataResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/provider"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(payload)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .put(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<ProviderMetadataResponse>(request)
        }
    }

    /** POST /v1/provider/test {} -> {ok, code, message, latency_ms} (40s timeout > 30s backend) */
    suspend fun testProvider(
        baseUrl: String,
        backendToken: String
    ): Result<ProviderTestResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/provider/test"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            executeAndParseWithClient<ProviderTestResponse>(providerTestClient, request)
        }
    }

    /** Direct Model API check (no UCA runner required): GET {providerBaseUrl}/models.
     *  Uses providerTestClient (followRedirects=false), validates HTTPS or loopback HTTP,
     *  and only attaches the provider API key (never the UCA backend token). */
    suspend fun testProviderDirect(
        providerBaseUrl: String,
        providerApiKey: String
    ): Result<ProviderTestResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val base = validateAndNormalizeBaseUrl(providerBaseUrl)
            val url = "$base/models"
            val builder = Request.Builder().url(url).get()
            val key = providerApiKey.trim()
            if (key.isNotEmpty()) {
                builder.header("Authorization", "Bearer $key")
            }
            val startMs = System.currentTimeMillis()
            try {
                providerTestClient.newCall(builder.build()).execute().use { response ->
                    val latency = (System.currentTimeMillis() - startMs).toInt()
                    if (response.code in 300..399) {
                        return@runCatching ProviderTestResponse(
                            ok = false,
                            code = "REDIRECT_${response.code}",
                            message = "Refused redirect to protect API key.",
                            latencyMs = latency
                        )
                    }
                    if (!response.isSuccessful) {
                        return@runCatching ProviderTestResponse(
                            ok = false,
                            code = "HTTP_${response.code}",
                            message = "Model API returned HTTP ${response.code}. Check URL, key, and provider route.",
                            latencyMs = latency
                        )
                    }
                    val body = response.peekBody(262144).string()
                    val modelList = runCatching { json.parseToJsonElement(body) as? kotlinx.serialization.json.JsonObject }.getOrNull()?.get("data")
                    if (modelList !is kotlinx.serialization.json.JsonArray) {
                        return@runCatching ProviderTestResponse(false, "INVALID_MODEL_LIST", "Expected an OpenAI-compatible /models JSON response. Check the API base path (often /v1).", latency)
                    }
                    ProviderTestResponse(
                        ok = true,
                        code = "HTTP_${response.code}",
                        message = "Model list endpoint reachable; test generation via runner separately.",
                        latencyMs = latency
                    )
                }
            } catch (e: IOException) {
                val latency = (System.currentTimeMillis() - startMs).toInt()
                ProviderTestResponse(
                    ok = false,
                    code = "NETWORK_ERROR",
                    message = e.message ?: "Unable to reach Model API",
                    latencyMs = latency
                )
            }
        }
    }

    /** POST /v1/tasks */
    suspend fun createTask(
        baseUrl: String,
        backendToken: String,
        payload: CreateTaskRequest
    ): Result<CreateTaskResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/tasks"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(payload)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<CreateTaskResponse>(request)
        }
    }

    /** GET /v1/tasks/{id} */
    suspend fun getTask(
        baseUrl: String,
        backendToken: String,
        taskId: String
    ): Result<TaskStatusResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/tasks/$taskId"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<TaskStatusResponse>(request)
        }
    }

    /** POST /v1/tasks/{id}/cancel -> returns server status */
    suspend fun cancelTask(
        baseUrl: String,
        backendToken: String,
        taskId: String
    ): Result<CancelTaskResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/tasks/$taskId/cancel"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            executeAndParse<CancelTaskResponse>(request)
        }
    }

    /** GET /v1/tasks/{id}/approvals */
    suspend fun getApprovals(
        baseUrl: String,
        backendToken: String,
        taskId: String
    ): Result<ApprovalsResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/tasks/$taskId/approvals"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<ApprovalsResponse>(request)
        }
    }

    /** POST /v1/tasks/{id}/approvals/{approval_id} */
    suspend fun decideApproval(
        baseUrl: String,
        backendToken: String,
        taskId: String,
        approvalId: String,
        approved: Boolean
    ): Result<ApprovalDecisionResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/tasks/$taskId/approvals/$approvalId"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(ApprovalDecisionRequest(approved = approved))
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<ApprovalDecisionResponse>(request)
        }
    }

    // --- Phase 03 IDE Workspace Endpoints ---

    /** GET /v1/projects/{project_id}/files?path= */
    suspend fun listProjectFiles(
        baseUrl: String,
        backendToken: String,
        projectId: String,
        path: String
    ): Result<FileListResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val encodedPath = encodeQuery(path)
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects/$projectId/files?path=$encodedPath"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<FileListResponse>(request)
        }
    }

    /** GET /v1/projects/{project_id}/file?path= */
    suspend fun readProjectFile(
        baseUrl: String,
        backendToken: String,
        projectId: String,
        path: String
    ): Result<FileContentResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val encodedPath = encodeQuery(path)
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects/$projectId/file?path=$encodedPath"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<FileContentResponse>(request)
        }
    }

    /** PUT /v1/projects/{project_id}/file {path, content, expected_sha256} -> {path, sha256} (409 on conflict) */
    suspend fun saveProjectFile(
        baseUrl: String,
        backendToken: String,
        projectId: String,
        payload: SaveFileRequest
    ): Result<SaveFileResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects/$projectId/file"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(payload)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .put(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<SaveFileResponse>(request)
        }
    }

    /** GET /v1/projects/{project_id}/commands -> {commands:[{name,argv}]} */
    suspend fun getProjectCommands(
        baseUrl: String,
        backendToken: String,
        projectId: String
    ): Result<ProjectCommandsResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects/$projectId/commands"
            val token = requireBearerToken(backendToken)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndParse<ProjectCommandsResponse>(request)
        }
    }

    /** POST /v1/projects/{project_id}/commands {name, cwd:""} -> {task_id, status} */
    suspend fun runProjectCommand(
        baseUrl: String,
        backendToken: String,
        projectId: String,
        payload: RunCommandRequest
    ): Result<RunCommandResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${validateAndNormalizeBaseUrl(baseUrl)}/v1/projects/$projectId/commands"
            val token = requireBearerToken(backendToken)
            val bodyString = json.encodeToString(payload)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .post(bodyString.toRequestBody(jsonMediaType))
                .build()
            executeAndParse<RunCommandResponse>(request)
        }
    }

    private inline fun <reified T> executeAndParse(request: Request): T =
        executeAndParseWithClient(httpClient, request)

    private inline fun <reified T> executeAndParseWithClient(client: OkHttpClient, request: Request): T {
        try {
            client.newCall(request).execute().use { response ->
                if (response.code in 300..399) {
                    throw ApiException("Refusing HTTP ${response.code} redirect to protect credentials.", response.code)
                }
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val detail = body.take(240).ifBlank { response.message }
                    throw ApiException("HTTP ${response.code}: $detail", response.code)
                }
                return json.decodeFromString<T>(body)
            }
        } catch (e: ApiException) {
            throw e
        } catch (e: IOException) {
            throw ApiException("Network error: ${e.message ?: "unable to reach server"}", cause = e)
        } catch (e: Exception) {
            throw ApiException("Parse error: ${e.message ?: "invalid JSON response"}", cause = e)
        }
    }

    companion object {
        val LOOPBACK_HOSTS = setOf("127.0.0.1", "localhost", "10.0.2.2")
    }
}
