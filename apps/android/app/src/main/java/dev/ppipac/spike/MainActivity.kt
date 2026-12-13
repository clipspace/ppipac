//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.core.view.WindowCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ppipac.spike.ui.SpikeApp
import dev.ppipac.spike.ui.SpikeTheme
import dev.ppipac.spike.ui.SpikeViewModel

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // The whole point of the spike: the window never resizes itself for the
        // keyboard or the system bars. Compose owns every inset from here on.
        WindowCompat.setDecorFitsSystemWindows(window, false)

        setContent {
            SpikeTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    val viewModel: SpikeViewModel = viewModel()
                    SpikeApp(viewModel)
                }
            }
        }
    }
}
