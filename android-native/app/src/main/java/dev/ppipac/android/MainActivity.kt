//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ppipac.android.ui.AppViewModel
import dev.ppipac.android.ui.PpipacRoot
import dev.ppipac.android.ui.theme.PpipacTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )

        val container = (application as PpipacApplication).container
        setContent {
            PpipacTheme {
                val appViewModel: AppViewModel = viewModel(
                    factory = AppViewModel.Factory(container),
                )
                PpipacRoot(appViewModel)
            }
        }
    }
}
