package com.ucagent.fe.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class HealthResponse(
    val status: String,
    val version: String
)

@Serializable
data class ProjectDto(
    val id: String,
    val name: String,
    val root: String? = null
)

@Serializable
data class ProjectsResponse(
    val projects: List<ProjectDto>
)

@Serializable
data class CreateProjectRequest(
    val name: String,
    val root: String
)

@Serializable
data class ProviderMetadataResponse(
    @SerialName("base_url") val baseUrl: String = "",
    @SerialName("model_id") val modelId: String = "",
    val configured: Boolean = false
)

@Serializable
data class UpdateProviderRequest(
    @SerialName("base_url") val baseUrl: String,
    @SerialName("model_id") val modelId: String,
    @SerialName("api_key") val apiKey: String? = null
)

@Serializable
data class ProviderTestResponse(
    val ok: Boolean,
    val code: String = "",
    val message: String = "",
    @SerialName("latency_ms") val latencyMs: Int = 0
)

@Serializable
data class CreateTaskRequest(
    @SerialName("project_id") val projectId: String,
    val prompt: String,
    val mode: String // "plan" or "agent"
)

@Serializable
data class CreateTaskResponse(
    val id: String,
    val status: String
)

@Serializable
data class CancelTaskResponse(
    val id: String? = null,
    val status: String
)

@Serializable
data class TaskEventDto(
    val seq: Int,
    val type: String, // "message" | "log" | "error" | "approval"
    val message: String
)

@Serializable
data class TaskStatusResponse(
    val id: String,
    val status: String, // "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled"
    val events: List<TaskEventDto> = emptyList()
)

@Serializable
data class ApprovalDto(
    val id: String,
    val kind: String,
    val summary: String,
    val status: String
)

@Serializable
data class ApprovalsResponse(
    val approvals: List<ApprovalDto> = emptyList()
)

@Serializable
data class ApprovalDecisionRequest(
    val approved: Boolean
)

@Serializable
data class ApprovalDecisionResponse(
    val id: String,
    val status: String
)

// --- Phase 03 IDE Workspace Models ---

@Serializable
data class FileEntryDto(
    val name: String,
    val path: String,
    val type: String // "file" | "dir"
)

@Serializable
data class FileListResponse(
    val path: String = "",
    val entries: List<FileEntryDto> = emptyList()
)

@Serializable
data class FileContentResponse(
    val path: String,
    val content: String,
    val sha256: String
)

@Serializable
data class SaveFileRequest(
    val path: String,
    val content: String,
    @SerialName("expected_sha256") val expectedSha256: String
)

@Serializable
data class SaveFileResponse(
    val path: String,
    val sha256: String
)

@Serializable
data class ProjectCommandDto(
    val name: String,
    val argv: List<String> = emptyList()
)

@Serializable
data class ProjectCommandsResponse(
    val commands: List<ProjectCommandDto> = emptyList()
)

@Serializable
data class RunCommandRequest(
    val name: String,
    val cwd: String = ""
)

@Serializable
data class RunCommandResponse(
    @SerialName("task_id") val taskId: String,
    val status: String
)

enum class ExecutionTarget {
    REMOTE_LINUX,
    LOCAL_TERMUX
}

enum class AgentMode(val apiValue: String, val label: String) {
    PLAN("plan", "Plan"),
    AGENT("agent", "Agent")
}

object TaskStatus {
    const val QUEUED = "queued"
    const val RUNNING = "running"
    const val AWAITING_APPROVAL = "awaiting_approval"
    const val SUCCEEDED = "succeeded"
    const val FAILED = "failed"
    const val CANCELLED = "cancelled"

    fun isTerminal(status: String?): Boolean {
        return status == SUCCEEDED || status == FAILED || status == CANCELLED
    }

    fun isActive(status: String?): Boolean {
        return status == QUEUED || status == RUNNING || status == AWAITING_APPROVAL
    }
}

object ApprovalStatus {
    const val PENDING = "pending"
    const val APPROVED = "approved"
    const val REJECTED = "rejected"
}

object EventType {
    const val MESSAGE = "message"
    const val LOG = "log"
    const val ERROR = "error"
    const val APPROVAL = "approval"
}
