package com.ucagent.fe

import com.ucagent.fe.data.AgentApiClient
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test

class DirectProviderTest {
    private fun client(code: Int, body: String, verify: (okhttp3.Request) -> Unit = {}): AgentApiClient =
        AgentApiClient(OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            verify(request)
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(code).message("test")
                .body(body.toResponseBody("application/json".toMediaType())).build()
        }.build())

    @Test fun localProviderUsesItsOwnUrlAndKey() = runBlocking {
        val result = client(200, """{"data":[{"id":"auto"}]}""") {
            assertEquals("http://127.0.0.1:5173/v1/models", it.url.toString())
            assertEquals("Bearer model-key", it.header("Authorization"))
        }.testProviderDirect("http://127.0.0.1:5173/v1", "model-key").getOrThrow()
        assertTrue(result.ok)
    }
    @Test fun htmlIsNotAWorkingModelApi() = runBlocking {
        val result = client(200, "<html>Vite</html>").testProviderDirect("http://localhost:5173/v1", "").getOrThrow()
        assertFalse(result.ok)
        assertEquals("INVALID_MODEL_LIST", result.code)
    }
    @Test fun unauthorizedDoesNotEchoSecrets() = runBlocking {
        val result = client(401, "secret-key").testProviderDirect("https://example.com/v1", "secret-key").getOrThrow()
        assertFalse(result.ok)
        assertFalse(result.message.contains("secret-key"))
    }
    @Test fun redirectIsRefused() = runBlocking {
        val result = client(302, "").testProviderDirect("https://example.com/v1", "key").getOrThrow()
        assertFalse(result.ok)
        assertEquals("REDIRECT_302", result.code)
    }
    @Test fun nonLoopbackHttpRejectedBeforeRequest() = runBlocking {
        val result = client(200, "") { fail("Network must not be called") }
            .testProviderDirect("http://192.168.1.2:5173/v1", "key")
        assertTrue(result.isFailure)
    }
}
