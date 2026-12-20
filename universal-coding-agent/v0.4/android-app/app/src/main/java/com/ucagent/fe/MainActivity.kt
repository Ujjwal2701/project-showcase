package com.ucagent.fe

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ucagent.fe.ui.MainViewModel
import com.ucagent.fe.ui.MainViewModelFactory
import com.ucagent.fe.ui.UniversalCodingAgentScreen
import com.ucagent.fe.ui.UniversalCodingAgentTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            UniversalCodingAgentTheme {
                val vm: MainViewModel = viewModel(
                    factory = MainViewModelFactory(applicationContext)
                )
                UniversalCodingAgentScreen(viewModel = vm)
            }
        }
    }
}
