package com.ucagent.fe

import com.ucagent.fe.data.AgentApiClient
import com.ucagent.fe.data.ApiException
import com.ucagent.fe.data.ApprovalDecisionRequest
import com.ucagent.fe.data.ApprovalDecisionResponse
import com.ucagent.fe.data.ApprovalsResponse
import com.ucagent.fe.data.CancelTaskResponse
import com.ucagent.fe.data.CreateProjectRequest
import com.ucagent.fe.data.CreateTaskRequest
import com.ucagent.fe.data.CreateTaskResponse
import com.ucagent.fe.data.HealthResponse
import com.ucagent.fe.data.ProjectDto
import com.ucagent.fe.data.ProjectsResponse
import com.ucagent.fe.data.ProviderMetadataResponse
import com.ucagent.fe.data.TaskStatus
import com.ucagent.fe.data.TaskStatusResponse
import com.ucagent.fe.data.UpdateProviderRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiAndStateTest {

    private val json = Json { ignoreUnknownKeys = true }
    private val apiClient = AgentApiClient()

    @Test
    fun parseHealthResponse() {
        val raw = """{"status":"ok","version":"1.0.0"}"""
        val parsed = json.decodeFromString<HealthResponse>(raw)
        assertEquals("ok", parsed.status)
        assertEquals("1.0.0", parsed.version)
    }

    @Test
    fun parseProjectsWithOptionalRootAndSerializeCreateProject() {
        val raw = """{"projects":[{"id":"p1","name":"UniversalAgent","root":"/srv/app"},{"id":"p2","name":"Legacy"}]}"""
        val parsed = json.decodeFromString<ProjectsResponse>(raw)
        assertEquals(2, parsed.projects.size)
        assertEquals("/srv/app", parsed.projects[0].root)
        assertEquals(null, parsed.projects[1].root)

        val req = CreateProjectRequest(name = "NewApp", root = "/srv/new")
        val encoded = json.encodeToString(req)
        assertTrue(encoded.contains("\"name\":\"NewApp\""))
        assertTrue(encoded.contains("\"root\":\"/srv/new\""))

        val created = json.decodeFromString<ProjectDto>("""{"id":"p3","name":"NewApp","root":"/srv/new"}""")
        assertEquals("p3", created.id)
    }

    @Test
    fun providerMetadataAndUpdateSerialization() {
        val metaRaw = """{"base_url":"https://api.example.com/v1","model_id":"gpt-4.1","configured":true}"""
        val meta = json.decodeFromString<ProviderMetadataResponse>(metaRaw)
        assertEquals("https://api.example.com/v1", meta.baseUrl)
        assertEquals("gpt-4.1", meta.modelId)
        assertTrue(meta.configured)

        val req = UpdateProviderRequest(
            baseUrl = "https://api.example.com/v1",
            modelId = "gpt-4.1",
            apiKey = "sk-test-secret"
        )
        val encoded = json.encodeToString(req)
        assertTrue(encoded.contains("\"base_url\""))
        assertTrue(encoded.contains("\"model_id\""))
        assertTrue(encoded.contains("\"api_key\":\"sk-test-secret\""))
    }

    @Test
    fun parseApprovalsAndDecisionSerialization() {
        val raw = """
            {
              "approvals": [
                {"id":"a1","kind":"file_write","summary":"Modify Main.kt (+4/-1)","status":"pending"}
              ]
            }
        """.trimIndent()
        val parsed = json.decodeFromString<ApprovalsResponse>(raw)
        assertEquals(1, parsed.approvals.size)
        assertEquals("a1", parsed.approvals[0].id)
        assertEquals("Modify Main.kt (+4/-1)", parsed.approvals[0].summary)

        val req = ApprovalDecisionRequest(approved = false)
        assertTrue(json.encodeToString(req).contains("\"approved\":false"))

        val res = json.decodeFromString<ApprovalDecisionResponse>("""{"id":"a1","status":"rejected"}""")
        assertEquals("rejected", res.status)
    }

    @Test
    fun parseCreateCancelAndTaskStatus() {
        val req = CreateTaskRequest(projectId = "p1", prompt = "Fix build", mode = "plan")
        val encoded = json.encodeToString(req)
        assertTrue(encoded.contains("\"project_id\":\"p1\""))

        val createRes = json.decodeFromString<CreateTaskResponse>("""{"id":"t1","status":"queued"}""")
        assertEquals("t1", createRes.id)

        val cancelRes = json.decodeFromString<CancelTaskResponse>("""{"id":"t1","status":"running"}""")
        assertEquals("running", cancelRes.status)

        val statusRaw = """{"id":"t1","status":"awaiting_approval","events":[{"seq":1,"type":"approval","message":"Run tests?"}]}"""
        val statusRes = json.decodeFromString<TaskStatusResponse>(statusRaw)
        assertEquals(TaskStatus.AWAITING_APPROVAL, statusRes.status)
        assertEquals(1, statusRes.events.size)
    }

    @Test
    fun urlValidationRestrictsCleartextToLoopback() {
        assertEquals("http://127.0.0.1:8000", apiClient.validateAndNormalizeBaseUrl("http://127.0.0.1:8000/"))
        assertEquals("http://localhost:8000", apiClient.validateAndNormalizeBaseUrl("http://localhost:8000"))
        assertEquals("http://10.0.2.2:8000", apiClient.validateAndNormalizeBaseUrl("http://10.0.2.2:8000"))
        assertEquals("https://agent.example.com", apiClient.validateAndNormalizeBaseUrl("https://agent.example.com/"))

        var threw = false
        try {
            apiClient.validateAndNormalizeBaseUrl("http://192.168.1.50:8000")
        } catch (_: ApiException) {
            threw = true
        }
        assertTrue("Remote HTTP must be rejected", threw)
    }

    @Test
    fun taskStatusLifecycleHelpers() {
        assertTrue(TaskStatus.isActive(TaskStatus.QUEUED))
        assertTrue(TaskStatus.isActive(TaskStatus.RUNNING))
        assertTrue(TaskStatus.isActive(TaskStatus.AWAITING_APPROVAL))
        assertFalse(TaskStatus.isActive(TaskStatus.SUCCEEDED))

        assertTrue(TaskStatus.isTerminal(TaskStatus.SUCCEEDED))
        assertTrue(TaskStatus.isTerminal(TaskStatus.FAILED))
        assertTrue(TaskStatus.isTerminal(TaskStatus.CANCELLED))
        assertFalse(TaskStatus.isTerminal(TaskStatus.RUNNING))
    }
}
