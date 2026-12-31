package dev.orbit.showcase.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/** 48dp search pill with 18dp leading glyph and 48dp clear target. */
@Composable
fun OrbitSearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String = "Search",
    modifier: Modifier = Modifier,
    onClear: (() -> Unit)? = null,
    onSearch: (() -> Unit)? = null,
) {
    OrbitTextField(
        value = value,
        onValueChange = onValueChange,
        placeholder = placeholder,
        modifier = modifier,
        leadingGlyph = Glyph.Search,
        shape = OrbitShapes.pill,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { onSearch?.invoke() }),
        trailing = {
            if (value.isNotEmpty()) {
                OrbitIconButton(
                    glyph = Glyph.Close,
                    contentDescription = "Clear search",
                    onClick = { if (onClear != null) onClear() else onValueChange("") },
                    iconSize = 18.dp,
                    tint = Orbit.colors.text2,
                )
            }
        },
    )
}
