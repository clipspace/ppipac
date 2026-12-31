package dev.halo.newdesign

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import dev.halo.newdesign.ui.HaloApp
import dev.halo.newdesign.ui.theme.HaloTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            HaloTheme {
                HaloApp()
            }
        }
    }
}
