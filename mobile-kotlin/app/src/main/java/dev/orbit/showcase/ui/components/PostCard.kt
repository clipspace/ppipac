@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

@Composable
fun PostCard(
    post: Post,
    author: OrbitUser?,
    liked: Boolean,
    likeCount: Int,
    saved: Boolean,
    commentCount: Int,
    onToggleLike: () -> Unit,
    onToggleSave: () -> Unit,
    onOpenComments: () -> Unit,
    onOpenLightbox: (List<String>, Int) -> Unit,
    onOpenChat: (String) -> Unit,
    onMore: () -> Unit,
    modifier: Modifier = Modifier,
    expandedMedia: Boolean = false,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion || Orbit.dataSaver
    var showBurst by remember(post.id) { mutableIntStateOf(0) }
    var captionExpanded by remember(post.id) { mutableStateOf(false) }
    val pagerState = rememberPagerState(pageCount = { post.photos.size.coerceAtLeast(1) })

    Column(modifier.fillMaxWidth()) {
        // Header
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitAvatar(
                initials = author?.initials ?: "?",
                colorKey = author?.colorKey ?: 1,
                size = 40.dp,
                photo = author?.photo,
            )
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                OrbitText(author?.name ?: "Orbit", style = Orbit.type.bodySm.copy(fontWeight = FontWeight.SemiBold), color = c.text, maxLines = 1)
                OrbitText("${author?.handle.orEmpty()}  ${post.createdAt}", style = Orbit.type.tabular(Orbit.type.caption), color = c.text3, maxLines = 1)
            }
            OrbitIconButton(Glyph.More, "Post options", onMore)
        }

        // Frameless 4:5 media with carousel
        Box(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = if (expandedMedia) 0.dp else 12.dp)
                .aspectRatio(4f / 5f)
                .clip(OrbitShapes.bubble),
        ) {
            HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
                Box(
                    Modifier
                        .fillMaxSize()
                        .pointerInput(post.id, page, reduced) {
                            detectTapGestures(
                                onDoubleTap = {
                                    if (!liked) onToggleLike()
                                    showBurst += 1
                                },
                                onTap = { onOpenLightbox(post.photos, page) },
                            )
                        },
                ) {
                    OrbitImage(
                        photo = post.photos.getOrElse(page) { post.photos.firstOrNull() ?: "fjord" },
                        contentDescription = "Photo ${page + 1} of ${post.photos.size} by ${author?.name ?: "Orbit"}",
                        modifier = Modifier.fillMaxSize(),
                        shape = OrbitShapes.bubble,
                    )
                }
            }
            HeartBurst(
                trigger = showBurst,
                reducedMotion = reduced,
                tint = Color.White,
                size = 104,
                modifier = Modifier.align(Alignment.Center),
            )
            if (post.photos.size > 1) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(10.dp)
                        .clip(OrbitShapes.pill)
                        .background(Color(0x990A0B0D))
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                ) {
                    OrbitText(
                        "${pagerState.currentPage + 1}/${post.photos.size}",
                        style = Orbit.type.tabular(Orbit.type.caption),
                        color = Color.White,
                    )
                }
                Row(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 10.dp)
                        .clip(OrbitShapes.pill)
                        .background(Color(0x660A0B0D))
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    repeat(post.photos.size) { index ->
                        Box(
                            Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(if (index == pagerState.currentPage) Color.White else Color.White.copy(alpha = 0.45f)),
                        )
                    }
                }
            }
        }

        // Action row: 48dp targets
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val heartScale by animateFloatAsState(if (liked) 1f else 0.9f, label = "heartScale")
            Row(
                Modifier
                    .height(48.dp)
                    .clip(OrbitShapes.pill)
                    .clickable(role = Role.Button, onClickLabel = if (liked) "Unlike" else "Like", onClick = onToggleLike)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(
                    Glyph.Heart,
                    contentDescription = if (liked) "Unlike" else "Like",
                    size = 22.dp,
                    tint = if (liked) c.danger else c.text,
                    filled = liked,
                    modifier = Modifier.graphicsLayer { scaleX = heartScale; scaleY = heartScale },
                )
                Spacer(Modifier.width(6.dp))
                OrbitText("$likeCount", style = Orbit.type.tabular(Orbit.type.caption), color = c.text, maxLines = 1)
            }
            Row(
                Modifier
                    .height(48.dp)
                    .clip(OrbitShapes.pill)
                    .clickable(role = Role.Button, onClickLabel = "Comments", onClick = onOpenComments)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Comment, "Comments", size = 22.dp, tint = c.text)
                Spacer(Modifier.width(6.dp))
                OrbitText("$commentCount", style = Orbit.type.tabular(Orbit.type.caption), color = c.text, maxLines = 1)
            }
            OrbitIconButton(Glyph.Share, "Share post", onClick = onOpenComments)
            Spacer(Modifier.weight(1f))
            OrbitIconButton(
                Glyph.Bookmark,
                if (saved) "Remove from saved" else "Save post",
                onClick = onToggleSave,
                tint = if (saved) c.cobaltText else c.text,
                filled = saved,
            )
        }

        // Caption
        Column(Modifier.padding(horizontal = 16.dp)) {
            val caption = buildString { append(author?.name ?: "Orbit"); append("  "); append(post.caption) }
            OrbitText(
                caption,
                style = Orbit.type.bodySm,
                color = c.text,
                maxLines = if (captionExpanded) Int.MAX_VALUE else 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable(role = Role.Button) { captionExpanded = !captionExpanded },
            )
            if (!captionExpanded && post.caption.length > 70) {
                Box(
                    Modifier
                        .height(48.dp)
                        .clickable(role = Role.Button) { captionExpanded = true }
                        .padding(end = 8.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    OrbitText("more", style = Orbit.type.bodySm, color = c.text3)
                }
            }
            if (post.chatId != null) {
                Row(
                    Modifier
                        .height(48.dp)
                        .clip(OrbitShapes.pill)
                        .clickable(role = Role.Button, onClickLabel = "Open chat", onClick = { onOpenChat(post.chatId) })
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitText("Open chat", style = Orbit.type.button, color = c.cobaltText)
                    Spacer(Modifier.width(4.dp))
                    OrbitIcon(Glyph.ChevronRight, null, size = 16.dp, tint = c.cobaltText)
                }
            }
            Spacer(Modifier.height(10.dp))
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.hairline))
            Spacer(Modifier.height(10.dp))
        }
    }
}
