package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit

/**
 * Standard Orbit screen scaffold: 56dp top bar (optional back + actions),
 * edge-to-edge status bar padding, and a floating bottom slot for docks/composers.
 */
@Composable
fun OrbitScaffold(
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    top: (@Composable () -> Unit)? = null,
    floatingBottom: @Composable BoxScope.() -> Unit = {},
    content: @Composable BoxScope.() -> Unit,
) {
    val c = Orbit.colors
    Column(modifier.fillMaxSize().background(c.bg).statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (onBack != null) {
                OrbitIconButton(Glyph.Back, "Back", onClick = onBack)
            } else {
                Spacer(Modifier.width(16.dp))
            }
            OrbitText(
                title,
                style = Orbit.type.title,
                color = c.text,
                maxLines = 1,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            actions()
            Spacer(Modifier.width(4.dp))
        }
        top?.invoke()
        Box(Modifier.weight(1f).fillMaxWidth()) {
            content()
            floatingBottom()
        }
    }
}
