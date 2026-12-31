package dev.orbit.showcase.ui.icons

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit

/** Own-drawn glyphs on a 24 grid, 1.75 stroke, round caps and joins. */
enum class Glyph {
    Home, Chats, Plus, Reels, You, Search, Bell, Heart, Comment, Share, Bookmark, More,
    Back, Close, ChevronRight, ChevronDown, Phone, PhoneEnd, Info, Pin, Mute, Archive,
    Trash, Check, CheckDouble, Clock, Warn, Mic, Camera, Send, Play, Pause, Smile,
    Image, Poll, Voice, Doc, Contact, Location, Settings, Eye, EyeOff, Edit, Filter,
    Refresh, Globe, Users, Lock, Logout, Speaker, SpeakerOff, ArrowDown,
    CallIn, CallOut, CallMissed, PlusCircle,
}

private val iconStroke = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round)

@Composable
fun OrbitIcon(
    glyph: Glyph,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    size: Dp = 20.dp,
    tint: Color = Orbit.colors.text,
    filled: Boolean = false,
) {
    val sem = if (contentDescription != null) {
        Modifier.semantics { this.contentDescription = contentDescription }
    } else Modifier
    Canvas(modifier.then(sem).size(size)) {
        val s = this.size.minDimension / 24f
        scale(s, s, pivot = Offset.Zero) {
            drawGlyph(glyph, tint, filled)
        }
    }
}

private fun DrawScope.line(x1: Float, y1: Float, x2: Float, y2: Float, c: Color) =
    drawLine(c, Offset(x1, y1), Offset(x2, y2), strokeWidth = 1.75f, cap = StrokeCap.Round)

private fun DrawScope.circle(cx: Float, cy: Float, r: Float, c: Color, fill: Boolean = false) {
    if (fill) drawCircle(c, r, Offset(cx, cy)) else drawCircle(c, r, Offset(cx, cy), style = iconStroke)
}

private fun DrawScope.roundRect(x: Float, y: Float, w: Float, h: Float, r: Float, c: Color, fill: Boolean = false) =
    drawRoundRect(c, Offset(x, y), Size(w, h), CornerRadius(r, r), style = if (fill) Fill else iconStroke)

private fun DrawScope.path(c: Color, filled: Boolean = false, build: Path.() -> Unit) {
    val p = Path().apply(build)
    if (filled) drawPath(p, c) else drawPath(p, c, style = iconStroke)
}

private fun DrawScope.drawGlyph(g: Glyph, c: Color, filled: Boolean) {
    when (g) {
        Glyph.Home -> if (filled) {
            path(c, filled = true) {
                moveTo(3f, 11f); lineTo(12f, 3.5f); lineTo(21f, 11f); lineTo(21f, 20f)
                lineTo(14f, 20f); lineTo(14f, 14f); lineTo(10f, 14f); lineTo(10f, 20f); lineTo(3f, 20f); close()
            }
        } else {
            path(c) { moveTo(3f, 11f); lineTo(12f, 3.5f); lineTo(21f, 11f) }
            path(c) { moveTo(5.5f, 9.5f); lineTo(5.5f, 20f); lineTo(18.5f, 20f); lineTo(18.5f, 9.5f) }
            path(c) { moveTo(10f, 20f); lineTo(10f, 14f); lineTo(14f, 14f); lineTo(14f, 20f) }
        }
        Glyph.Chats -> if (filled) {
            roundRect(3f, 4f, 18f, 13.5f, 4.5f, c, fill = true)
            path(c, filled = true) { moveTo(7f, 16f); lineTo(5f, 21f); lineTo(12f, 17f); close() }
        } else {
            roundRect(3.5f, 4.5f, 17f, 13f, 4.5f, c)
            path(c) { moveTo(7.5f, 17.5f); lineTo(5.5f, 21f); lineTo(11f, 17.5f) }
        }
        Glyph.Plus -> { line(12f, 5f, 12f, 19f, c); line(5f, 12f, 19f, 12f, c) }
        Glyph.PlusCircle -> { circle(12f, 12f, 8.5f, c); line(12f, 8f, 12f, 16f, c); line(8f, 12f, 16f, 12f, c) }
        Glyph.Reels -> {
            if (filled) roundRect(4.5f, 3.5f, 15f, 17f, 4f, c, fill = true)
            else roundRect(5f, 4f, 14f, 16f, 4f, c)
            path(c, filled = true) { moveTo(10f, 8.5f); lineTo(15.5f, 12f); lineTo(10f, 15.5f); close() }
        }
        Glyph.You -> if (filled) {
            circle(12f, 8f, 3.6f, c, fill = true)
            path(c, filled = true) {
                moveTo(4.5f, 20.5f); cubicTo(4.5f, 16f, 8f, 14.3f, 12f, 14.3f)
                cubicTo(16f, 14.3f, 19.5f, 16f, 19.5f, 20.5f); close()
            }
        } else {
            circle(12f, 8f, 3.5f, c)
            path(c) {
                moveTo(4.8f, 20f); cubicTo(4.8f, 16.2f, 8f, 14.5f, 12f, 14.5f)
                cubicTo(16f, 14.5f, 19.2f, 16.2f, 19.2f, 20f)
            }
        }
        Glyph.Search -> { circle(10.5f, 10.5f, 6.3f, c); line(15.2f, 15.2f, 20.2f, 20.2f, c) }
        Glyph.Bell -> {
            path(c) {
                moveTo(6f, 16.5f); lineTo(6f, 10.5f); cubicTo(6f, 6.5f, 8.5f, 4.5f, 12f, 4.5f)
                cubicTo(15.5f, 4.5f, 18f, 6.5f, 18f, 10.5f); lineTo(18f, 16.5f); lineTo(20f, 18.5f)
                lineTo(4f, 18.5f); close()
            }
            path(c) { moveTo(10f, 21f); cubicTo(10.5f, 22f, 13.5f, 22f, 14f, 21f) }
        }
        Glyph.Heart -> {
            val p = Path().apply {
                moveTo(12f, 20f); cubicTo(12f, 20f, 4f, 15.2f, 4f, 9.3f)
                cubicTo(4f, 6.4f, 6.2f, 4.5f, 8.6f, 4.5f); cubicTo(10.1f, 4.5f, 11.3f, 5.2f, 12f, 6.4f)
                cubicTo(12.7f, 5.2f, 13.9f, 4.5f, 15.4f, 4.5f); cubicTo(17.8f, 4.5f, 20f, 6.4f, 20f, 9.3f)
                cubicTo(20f, 15.2f, 12f, 20f, 12f, 20f); close()
            }
            if (filled) drawPath(p, c) else drawPath(p, c, style = iconStroke)
        }
        Glyph.Comment -> {
            path(c) {
                moveTo(5f, 4.5f); lineTo(19f, 4.5f); cubicTo(20f, 4.5f, 20.5f, 5f, 20.5f, 6f)
                lineTo(20.5f, 15f); cubicTo(20.5f, 16f, 20f, 16.5f, 19f, 16.5f); lineTo(10f, 16.5f)
                lineTo(6f, 20.5f); lineTo(6f, 16.5f); cubicTo(4.5f, 16.2f, 4f, 15.6f, 4f, 15f)
                lineTo(4f, 6f); cubicTo(4f, 5f, 4.2f, 4.5f, 5f, 4.5f); close()
            }
        }
        Glyph.Share -> {
            path(c) { moveTo(12f, 15f); lineTo(12f, 4f); lineTo(8f, 8f) }
            path(c) { moveTo(12f, 4f); lineTo(16f, 8f) }
            path(c) { moveTo(5f, 12.5f); lineTo(5f, 19.5f); lineTo(19f, 19.5f); lineTo(19f, 12.5f) }
        }
        Glyph.Bookmark -> {
            val p = Path().apply {
                moveTo(6.5f, 4.5f); lineTo(17.5f, 4.5f); lineTo(17.5f, 20f); lineTo(12f, 16.3f); lineTo(6.5f, 20f); close()
            }
            if (filled) drawPath(p, c) else drawPath(p, c, style = iconStroke)
        }
        Glyph.More -> { circle(5.5f, 12f, 1.3f, c, true); circle(12f, 12f, 1.3f, c, true); circle(18.5f, 12f, 1.3f, c, true) }
        Glyph.Back -> path(c) { moveTo(14.5f, 5f); lineTo(7.5f, 12f); lineTo(14.5f, 19f) }
        Glyph.Close -> { line(6f, 6f, 18f, 18f, c); line(18f, 6f, 6f, 18f, c) }
        Glyph.ChevronRight -> path(c) { moveTo(9f, 5.5f); lineTo(15.5f, 12f); lineTo(9f, 18.5f) }
        Glyph.ChevronDown -> path(c) { moveTo(5.5f, 9f); lineTo(12f, 15.5f); lineTo(18.5f, 9f) }
        Glyph.Phone, Glyph.CallIn, Glyph.CallOut -> {
            val phone = Path().apply {
                moveTo(7f, 4f); cubicTo(6f, 4f, 4.5f, 5.5f, 4.5f, 7.5f)
                cubicTo(4.5f, 14f, 10f, 19.5f, 16.5f, 19.5f); cubicTo(18.5f, 19.5f, 20f, 18f, 20f, 17f)
                lineTo(16.5f, 15f); lineTo(14.5f, 16.5f)
                cubicTo(12.5f, 15.5f, 8.5f, 11.5f, 7.5f, 9.5f); lineTo(9f, 7.5f); close()
            }
            drawPath(phone, c, style = iconStroke)
            when (g) {
                Glyph.CallOut -> { line(15f, 4.5f, 20f, 4.5f, c); line(20f, 4.5f, 20f, 9.5f, c); line(20f, 4.5f, 15.5f, 9f, c) }
                Glyph.CallIn -> { line(15f, 9f, 20f, 4f, c); line(15f, 4f, 20f, 4f, c); line(20f, 4f, 20f, 9f, c) }
                else -> {}
            }
        }
        Glyph.PhoneEnd -> rotate(135f, pivot = Offset(12f, 12f)) {
            path(c) {
                moveTo(7f, 4f); cubicTo(6f, 4f, 4.5f, 5.5f, 4.5f, 7.5f)
                cubicTo(4.5f, 14f, 10f, 19.5f, 16.5f, 19.5f); cubicTo(18.5f, 19.5f, 20f, 18f, 20f, 17f)
                lineTo(16.5f, 15f); lineTo(14.5f, 16.5f)
                cubicTo(12.5f, 15.5f, 8.5f, 11.5f, 7.5f, 9.5f); lineTo(9f, 7.5f); close()
            }
        }
        Glyph.CallMissed -> {
            path(c) {
                moveTo(7f, 4f); cubicTo(6f, 4f, 4.5f, 5.5f, 4.5f, 7.5f)
                cubicTo(4.5f, 14f, 10f, 19.5f, 16.5f, 19.5f); cubicTo(18.5f, 19.5f, 20f, 18f, 20f, 17f)
                lineTo(16.5f, 15f); lineTo(14.5f, 16.5f)
                cubicTo(12.5f, 15.5f, 8.5f, 11.5f, 7.5f, 9.5f); lineTo(9f, 7.5f); close()
            }
            path(c, filled = true) { moveTo(15f, 4.5f); lineTo(20.5f, 4.5f); lineTo(20.5f, 10f); close() }
        }
        Glyph.Info -> { circle(12f, 12f, 8.5f, c); line(12f, 11f, 12f, 16.5f, c); circle(12f, 7.8f, 1f, c, true) }
        Glyph.Pin -> {
            path(c) { moveTo(8f, 3.5f); lineTo(16f, 3.5f); lineTo(15f, 10f); lineTo(18f, 13f); lineTo(6f, 13f); lineTo(9f, 10f); close() }
            line(12f, 13f, 12f, 20.5f, c)
        }
        Glyph.Mute, Glyph.SpeakerOff, Glyph.Speaker -> {
            path(c, filled = true) { moveTo(4f, 9.5f); lineTo(8f, 9.5f); lineTo(13f, 5.5f); lineTo(13f, 18.5f); lineTo(8f, 14.5f); lineTo(4f, 14.5f); close() }
            when (g) {
                Glyph.Speaker -> {
                    path(c) { moveTo(16f, 9f); cubicTo(17.8f, 10.8f, 17.8f, 13.2f, 16f, 15f) }
                    path(c) { moveTo(18.5f, 6.5f); cubicTo(21.5f, 9.5f, 21.5f, 14.5f, 18.5f, 17.5f) }
                }
                else -> { line(16f, 9.5f, 21f, 14.5f, c); line(21f, 9.5f, 16f, 14.5f, c) }
            }
        }
        Glyph.Archive -> {
            roundRect(3.5f, 4.5f, 17f, 4f, 1.5f, c)
            path(c) { moveTo(5.5f, 8.5f); lineTo(5.5f, 19.5f); lineTo(18.5f, 19.5f); lineTo(18.5f, 8.5f) }
            line(10f, 12.5f, 14f, 12.5f, c)
        }
        Glyph.Trash -> {
            line(4.5f, 6.5f, 19.5f, 6.5f, c); path(c) { moveTo(9f, 6.5f); lineTo(9f, 4f); lineTo(15f, 4f); lineTo(15f, 6.5f) }
            path(c) { moveTo(6.5f, 6.5f); lineTo(7.5f, 20f); lineTo(16.5f, 20f); lineTo(17.5f, 6.5f) }
            line(10f, 10.5f, 10.5f, 16f, c); line(14f, 10.5f, 13.5f, 16f, c)
        }
        Glyph.Check -> path(c) { moveTo(5f, 12.5f); lineTo(10f, 17.5f); lineTo(19f, 7f) }
        Glyph.CheckDouble -> {
            path(c) { moveTo(3f, 12.5f); lineTo(7.5f, 17f); lineTo(15.5f, 8f) }
            path(c) { moveTo(10.5f, 16.5f); lineTo(11.5f, 17.5f); lineTo(20.5f, 7.5f) }
        }
        Glyph.Clock -> { circle(12f, 12f, 8.5f, c); path(c) { moveTo(12f, 7.5f); lineTo(12f, 12f); lineTo(15.5f, 14f) } }
        Glyph.Warn -> {
            path(c) { moveTo(12f, 4f); lineTo(21f, 19.5f); lineTo(3f, 19.5f); close() }
            line(12f, 9.5f, 12f, 14f, c); circle(12f, 16.8f, 0.9f, c, true)
        }
        Glyph.Mic -> {
            roundRect(9f, 3.5f, 6f, 10.5f, 3f, c)
            path(c) { moveTo(6f, 11f); cubicTo(6f, 14.8f, 8.6f, 16.8f, 12f, 16.8f); cubicTo(15.4f, 16.8f, 18f, 14.8f, 18f, 11f) }
            line(12f, 16.8f, 12f, 20.5f, c); line(9f, 20.5f, 15f, 20.5f, c)
        }
        Glyph.Camera -> {
            path(c) { moveTo(4f, 8f); lineTo(8f, 8f); lineTo(9.5f, 5.5f); lineTo(14.5f, 5.5f); lineTo(16f, 8f); lineTo(20f, 8f); lineTo(20f, 19f); lineTo(4f, 19f); close() }
            circle(12f, 13.2f, 3.3f, c)
        }
        Glyph.Send -> { line(12f, 19f, 12f, 5f, c); path(c) { moveTo(6f, 11f); lineTo(12f, 5f); lineTo(18f, 11f) } }
        Glyph.Play -> path(c, filled = true) { moveTo(8f, 5f); lineTo(19f, 12f); lineTo(8f, 19f); close() }
        Glyph.Pause -> { roundRect(7f, 5f, 3.5f, 14f, 1.2f, c, true); roundRect(13.5f, 5f, 3.5f, 14f, 1.2f, c, true) }
        Glyph.Smile -> {
            circle(12f, 12f, 8.5f, c); circle(9f, 10f, 1f, c, true); circle(15f, 10f, 1f, c, true)
            path(c) { moveTo(8.5f, 14.2f); cubicTo(10f, 16.2f, 14f, 16.2f, 15.5f, 14.2f) }
        }
        Glyph.Image -> {
            roundRect(3.5f, 4.5f, 17f, 15f, 3f, c); circle(8.5f, 9.5f, 1.5f, c)
            path(c) { moveTo(4.5f, 17f); lineTo(9.5f, 12f); lineTo(13.5f, 16f); lineTo(16.5f, 13f); lineTo(19.5f, 16f) }
        }
        Glyph.Poll -> {
            roundRect(4.5f, 11f, 3f, 8f, 1.2f, c, true); roundRect(10.5f, 6f, 3f, 13f, 1.2f, c, true)
            roundRect(16.5f, 14f, 3f, 5f, 1.2f, c, true)
        }
        Glyph.Voice -> {
            line(4f, 10f, 4f, 14f, c); line(8f, 7f, 8f, 17f, c); line(12f, 4f, 12f, 20f, c)
            line(16f, 8f, 16f, 16f, c); line(20f, 10.5f, 20f, 13.5f, c)
        }
        Glyph.Doc -> {
            path(c) { moveTo(6f, 3.5f); lineTo(14f, 3.5f); lineTo(18f, 7.5f); lineTo(18f, 20.5f); lineTo(6f, 20.5f); close() }
            path(c) { moveTo(14f, 3.5f); lineTo(14f, 7.5f); lineTo(18f, 7.5f) }
            line(9f, 12.5f, 15f, 12.5f, c); line(9f, 16f, 15f, 16f, c)
        }
        Glyph.Contact -> {
            roundRect(4f, 5f, 16f, 14f, 3f, c); circle(12f, 10.5f, 2.5f, c)
            path(c) { moveTo(7.5f, 16.5f); cubicTo(8.5f, 14f, 10f, 13.8f, 12f, 13.8f); cubicTo(14f, 13.8f, 15.5f, 14f, 16.5f, 16.5f) }
        }
        Glyph.Location -> {
            path(c) { moveTo(12f, 21f); cubicTo(12f, 21f, 5f, 14.5f, 5f, 10f); cubicTo(5f, 6.2f, 8f, 3.5f, 12f, 3.5f); cubicTo(16f, 3.5f, 19f, 6.2f, 19f, 10f); cubicTo(19f, 14.5f, 12f, 21f, 12f, 21f); close() }
            circle(12f, 10f, 2.5f, c)
        }
        Glyph.Settings -> {
            circle(12f, 12f, 3.2f, c)
            for (i in 0 until 8) {
                val a = i * Math.PI.toFloat() / 4f
                line(12f + kotlin.math.cos(a) * 6f, 12f + kotlin.math.sin(a) * 6f, 12f + kotlin.math.cos(a) * 8.6f, 12f + kotlin.math.sin(a) * 8.6f, c)
            }
        }
        Glyph.Eye, Glyph.EyeOff -> {
            path(c) {
                moveTo(2.5f, 12f); cubicTo(5f, 7.2f, 8.5f, 5.5f, 12f, 5.5f)
                cubicTo(15.5f, 5.5f, 19f, 7.2f, 21.5f, 12f)
                cubicTo(19f, 16.8f, 15.5f, 18.5f, 12f, 18.5f)
                cubicTo(8.5f, 18.5f, 5f, 16.8f, 2.5f, 12f); close()
            }
            circle(12f, 12f, 2.8f, c)
            if (g == Glyph.EyeOff) line(4.5f, 19.5f, 19.5f, 4.5f, c)
        }
        Glyph.Edit -> { path(c) { moveTo(4f, 20f); lineTo(4.5f, 16f); lineTo(16.5f, 4f); lineTo(20f, 7.5f); lineTo(8f, 19.5f); close() } }
        Glyph.Filter -> {
            line(4f, 7f, 20f, 7f, c); line(4f, 12f, 20f, 12f, c); line(4f, 17f, 20f, 17f, c)
            circle(9f, 7f, 1.8f, c, true); circle(15f, 12f, 1.8f, c, true); circle(8f, 17f, 1.8f, c, true)
        }
        Glyph.Refresh -> {
            path(c) { moveTo(19.5f, 12f); cubicTo(19.5f, 16.2f, 16.2f, 19.5f, 12f, 19.5f); cubicTo(7.8f, 19.5f, 4.5f, 16.2f, 4.5f, 12f); cubicTo(4.5f, 7.8f, 7.8f, 4.5f, 12f, 4.5f); cubicTo(15f, 4.5f, 17.5f, 6.2f, 19f, 8.5f) }
            path(c) { moveTo(19.5f, 4.5f); lineTo(19.5f, 9f); lineTo(15f, 9f) }
        }
        Glyph.Globe -> {
            circle(12f, 12f, 8.5f, c)
            drawOval(c, Offset(7.5f, 3.5f), Size(9f, 17f), style = iconStroke)
            line(3.5f, 12f, 20.5f, 12f, c)
        }
        Glyph.Users -> {
            circle(9f, 8.5f, 3f, c)
            path(c) { moveTo(3.5f, 19.5f); cubicTo(3.5f, 16f, 6f, 14.5f, 9f, 14.5f); cubicTo(12f, 14.5f, 14.5f, 16f, 14.5f, 19.5f) }
            circle(16.5f, 9.5f, 2.4f, c)
            path(c) { moveTo(16f, 14.8f); cubicTo(18.5f, 14.8f, 20.5f, 16.2f, 20.5f, 19.5f) }
        }
        Glyph.Lock -> {
            roundRect(5f, 10.5f, 14f, 10f, 3f, c)
            path(c) { moveTo(8f, 10.5f); lineTo(8f, 7.5f); cubicTo(8f, 5f, 9.8f, 3.5f, 12f, 3.5f); cubicTo(14.2f, 3.5f, 16f, 5f, 16f, 7.5f); lineTo(16f, 10.5f) }
            circle(12f, 15.5f, 1.2f, c, true)
        }
        Glyph.Logout -> {
            path(c) { moveTo(10f, 4.5f); lineTo(5f, 4.5f); lineTo(5f, 19.5f); lineTo(10f, 19.5f) }
            path(c) { moveTo(9.5f, 12f); lineTo(20f, 12f) }
            path(c) { moveTo(20f, 12f); lineTo(16f, 8f) }
            path(c) { moveTo(20f, 12f); lineTo(16f, 16f) }
        }
        Glyph.ArrowDown -> { line(12f, 5f, 12f, 19f, c); path(c) { moveTo(6f, 13f); lineTo(12f, 19f); lineTo(18f, 13f) } }
    }
}
