@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitApi
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitChip
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitTextField
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch

private data class OnboardSlide(
    val title: String,
    val body: String,
    val photos: List<String>,
    val layout: Int,
)

private val slides = listOf(
    OnboardSlide(
        "Every chat in one place",
        "Messages, photos and voice notes, sorted without the noise.",
        listOf("cafe", "latte"), 0,
    ),
    OnboardSlide(
        "Your feed and reels too",
        "Follow the people you like and watch the moments you missed.",
        listOf("valley", "reel_golden"), 1,
    ),
    OnboardSlide(
        "Yours, self-hosted",
        "Bring your own server or use the demo. Your data stays with you.",
        listOf("fjord", "lake"), 2,
    ),
)

@Composable
fun OnboardingScreen(store: OrbitStore) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val pager = rememberPagerState(pageCount = { slides.size })
    val scope = rememberCoroutineScope()

    Column(
        Modifier
            .fillMaxSize()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().height(56.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitText("orbit", style = Orbit.type.wordmark, color = c.text, modifier = Modifier.weight(1f))
            OrbitButton("Skip", onClick = { store.resetTo(Route.SignIn) }, kind = ButtonKind.TEXT, fillWidth = false)
        }
        HorizontalPager(
            state = pager,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            pageSpacing = 16.dp,
        ) { page ->
            val slide = slides[page]
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
                // Local-photo collage, 4:5 rounded 20
                Box(
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(4f / 5f)
                        .clip(OrbitShapes.bubble)
                        .background(c.surface2),
                ) {
                    when (slide.layout) {
                        0 -> {
                            OrbitImage(slide.photos[0], "A cafe window in morning light", Modifier.fillMaxSize(), shape = RoundedCornerShape(0.dp))
                            OrbitImage(
                                slide.photos[1], "A latte on a wooden table",
                                Modifier.align(Alignment.BottomStart).padding(16.dp).size(132.dp),
                                shape = OrbitShapes.bubble,
                            )
                        }
                        1 -> {
                            OrbitImage(slide.photos[0], "A green valley under soft clouds", Modifier.fillMaxSize(), shape = RoundedCornerShape(0.dp))
                            OrbitImage(
                                slide.photos[1], "A golden hour landscape",
                                Modifier.align(Alignment.BottomEnd).padding(16.dp).width(120.dp).aspectRatio(9f / 16f),
                                shape = OrbitShapes.media,
                            )
                        }
                        else -> {
                            OrbitImage(slide.photos[0], "A still fjord at first light", Modifier.fillMaxSize(), shape = RoundedCornerShape(0.dp))
                            OrbitImage(
                                slide.photos[1], "A calm lake with mountains behind",
                                Modifier.align(Alignment.TopEnd).padding(16.dp).size(128.dp),
                                shape = OrbitShapes.bubble,
                            )
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
                OrbitText(
                    slide.title,
                    style = Orbit.type.display,
                    color = c.text,
                    textAlign = TextAlign.Start,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                OrbitText(slide.body, style = Orbit.type.body, color = c.text2)
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(vertical = 16.dp),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            slides.indices.forEach { index ->
                val active = pager.currentPage == index
                Box(
                    Modifier
                        .padding(horizontal = 3.dp)
                        .height(6.dp)
                        .width(if (active) 20.dp else 6.dp)
                        .clip(OrbitShapes.pill)
                        .background(if (active) c.cobalt else c.text3.copy(alpha = 0.5f)),
                )
            }
        }
        OrbitButton(
            text = "Get started",
            onClick = {
                haptics.confirm()
                store.resetTo(Route.SignIn)
            },
            modifier = Modifier.padding(bottom = 16.dp),
        )
    }
}

@Composable
fun AuthScreen(store: OrbitStore, signUp: Boolean) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    var name by remember(signUp) { mutableStateOf("") }
    var handle by remember(signUp) { mutableStateOf("") }
    var email by remember(signUp) { mutableStateOf(if (signUp) "" else "adam@orbit.app") }
    var password by remember(signUp) { mutableStateOf(if (signUp) "" else "orbit123") }
    var showPassword by remember { mutableStateOf(false) }
    var serverUrl by remember { mutableStateOf(OrbitApi.BASE_URL) }
    var showServer by remember { mutableStateOf(false) }
    var acceptedTerms by remember { mutableStateOf(false) }
    var nameError by remember { mutableStateOf<String?>(null) }
    var emailError by remember { mutableStateOf<String?>(null) }
    var passwordError by remember { mutableStateOf<String?>(null) }
    var termsError by remember { mutableStateOf<String?>(null) }
    val shake = remember { Animatable(0f) }
    var shakeTick by remember { mutableIntStateOf(0) }

    LaunchedEffect(shakeTick) {
        if (shakeTick > 0 && !reduced) {
            shake.snapTo(0f)
            for (target in listOf(-8f, 8f, -5f, 5f, 0f)) {
                shake.animateTo(target, tween(48))
            }
        } else {
            shake.snapTo(0f)
        }
    }

    val strength = OrbitLogic.passwordStrength(password)

    fun submit() {
        nameError = if (signUp && name.isBlank()) "Enter your name." else null
        emailError = if (email.isBlank()) "Enter your email or username." else null
        passwordError = if (password.length < 6) "Password must be at least 6 characters." else null
        termsError = if (signUp && !acceptedTerms) "Accept the terms to continue." else null
        if (nameError != null || emailError != null || passwordError != null || termsError != null) {
            shakeTick += 1
            haptics.medium()
            return
        }
        haptics.confirm()
        if (signUp) store.signUp(name, handle, email, password) else store.signIn(email, password, serverUrl)
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier
                .widthIn(max = 420.dp)
                .fillMaxWidth()
                .padding(horizontal = 20.dp),
        ) {
            Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
                OrbitIconButton(Glyph.Back, "Back", onClick = { store.resetTo(Route.Onboarding) })
                Spacer(Modifier.weight(1f))
                OrbitText("orbit", style = Orbit.type.wordmark, color = c.text)
                Spacer(Modifier.weight(1f))
                Spacer(Modifier.size(48.dp))
            }
            if (store.dataState == DataState.OFFLINE) {
                OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Signing in needs a connection.")
            }
            Spacer(Modifier.height(24.dp))
            OrbitText(
                if (signUp) "Create your account." else "Welcome back.",
                style = Orbit.type.display,
                color = c.text,
            )
            Spacer(Modifier.height(8.dp))
            OrbitText(
                if (signUp) "One account for chats, stories and reels on your own server." else "Sign in to pick up where you left off.",
                style = Orbit.type.body,
                color = c.text2,
            )
            Spacer(Modifier.height(24.dp))
            Column(
                Modifier
                    .fillMaxWidth()
                    .graphicsLayer { translationX = shake.value },
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (signUp) {
                    OrbitTextField(
                        value = name, onValueChange = { name = it; nameError = null },
                        placeholder = "Your name", label = "Name", error = nameError,
                        minHeight = 52.dp, shape = OrbitShapes.control,
                    )
                    OrbitTextField(
                        value = handle, onValueChange = { handle = it },
                        placeholder = "yourhandle", label = "Handle", leadingGlyph = Glyph.You,
                        minHeight = 52.dp,
                    )
                }
                OrbitTextField(
                    value = email,
                    onValueChange = { email = it; emailError = null; store.authError = null },
                    placeholder = "Email or username", label = if (signUp) "Email" else "Email or username",
                    error = emailError, leadingGlyph = Glyph.Globe, minHeight = 52.dp,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                )
                OrbitTextField(
                    value = password,
                    onValueChange = { password = it; passwordError = null; store.authError = null },
                    placeholder = "Password", label = "Password", error = passwordError,
                    minHeight = 52.dp,
                    visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    trailing = {
                        OrbitIconButton(
                            glyph = if (showPassword) Glyph.EyeOff else Glyph.Eye,
                            contentDescription = if (showPassword) "Hide password" else "Show password",
                            onClick = { showPassword = !showPassword },
                            iconSize = 20.dp,
                            tint = c.text2,
                        )
                    },
                )
                if (signUp && password.isNotEmpty()) {
                    Column {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            repeat(3) { index ->
                                Box(
                                    Modifier
                                        .weight(1f)
                                        .height(4.dp)
                                        .clip(OrbitShapes.pill)
                                        .background(if (index < strength) c.cobalt else c.surface3),
                                )
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                        OrbitText(
                            when (strength) { 1 -> "Weak. Add a few more characters."; 2 -> "Good. A number makes it stronger."; else -> "Strong password." },
                            style = Orbit.type.caption,
                            color = c.text2,
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            // Self-hosted server disclosure
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clickable(role = Role.Button, onClickLabel = "Self-hosted server") {
                        showServer = !showServer
                    },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Globe, null, size = 18.dp, tint = c.text2)
                Spacer(Modifier.width(8.dp))
                OrbitText("Self-hosted server", style = Orbit.type.bodySm, color = c.text2, modifier = Modifier.weight(1f))
                OrbitIcon(
                    if (showServer) Glyph.ChevronDown else Glyph.ChevronRight,
                    null, size = 18.dp, tint = c.text3,
                )
            }
            if (showServer) {
                OrbitTextField(
                    value = serverUrl,
                    onValueChange = { serverUrl = it },
                    placeholder = "https://orbit.example.com",
                    label = "Server URL",
                    leadingGlyph = Glyph.Lock,
                    modifier = Modifier.padding(bottom = 4.dp),
                )
            }
            if (signUp) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .clickable(role = Role.Checkbox) { acceptedTerms = !acceptedTerms; termsError = null }
                        .semantics { contentDescription = "Accept the terms of service" },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier
                            .size(22.dp)
                            .clip(OrbitShapes.xs())
                            .background(if (acceptedTerms) c.cobalt else Color.Transparent)
                            .border(1.5.dp, if (acceptedTerms) c.cobalt else c.outline, OrbitShapes.xs()),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (acceptedTerms) OrbitIcon(Glyph.Check, null, size = 14.dp, tint = c.onCobalt)
                    }
                    Spacer(Modifier.width(10.dp))
                    OrbitText("I agree to the terms and privacy policy.", style = Orbit.type.bodySm, color = c.text)
                }
                if (termsError != null) {
                    OrbitText(termsError ?: "", style = Orbit.type.caption, color = c.danger, modifier = Modifier.padding(start = 2.dp, bottom = 4.dp))
                }
            }
            val error = store.authError
            if (error != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp)
                        .clip(OrbitShapes.poll)
                        .background(c.surface2)
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIcon(Glyph.Warn, null, size = 16.dp, tint = c.danger)
                    Spacer(Modifier.width(8.dp))
                    OrbitText(error, style = Orbit.type.bodySm, color = c.danger, modifier = Modifier.weight(1f))
                }
            }
            Spacer(Modifier.height(16.dp))
            OrbitButton(
                text = if (signUp) "Create account" else "Sign in",
                onClick = { submit() },
                loading = store.authLoading,
            )
            Spacer(Modifier.height(8.dp))
            OrbitButton(
                text = if (signUp) "Already have an account? Sign in" else "Create account",
                onClick = { store.authError = null; store.resetTo(if (signUp) Route.SignIn else Route.SignUp) },
                kind = ButtonKind.TEXT,
            )
            Spacer(Modifier.height(12.dp))
            OrbitText(
                "Demo mode uses a local mock server. Any email and a password of six or more characters will sign in.",
                style = Orbit.type.caption,
                color = c.text3,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
            )
            Spacer(Modifier.height(24.dp))
        }
    }
}

private val interestTags = listOf(
    "Photography", "Travel", "Coffee", "Books", "Running", "Music", "Design", "Film", "Cooking", "Hiking",
)

@Composable
fun InterestsScreen(store: OrbitStore) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    Column(
        Modifier
            .fillMaxSize()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp),
    ) {
        Spacer(Modifier.height(24.dp))
        OrbitText("orbit", style = Orbit.type.wordmark, color = c.text)
        Spacer(Modifier.height(24.dp))
        OrbitText("Pick a few interests.", style = Orbit.type.display, color = c.text)
        Spacer(Modifier.height(8.dp))
        OrbitText("We use these to shape your first feed. You can change them anytime.", style = Orbit.type.body, color = c.text2)
        Spacer(Modifier.height(20.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(0.dp),
        ) {
            interestTags.forEach { tag ->
                val selected = tag in store.interests
                OrbitChip(
                    text = tag,
                    selected = selected,
                    glyph = if (selected) Glyph.Check else null,
                    onClick = { store.toggleInterest(tag) },
                )
            }
        }
        Spacer(Modifier.weight(1f))
        OrbitButton(
            text = "Continue",
            onClick = {
                haptics.confirm()
                store.finishOnboardingFlow()
            },
            modifier = Modifier.padding(bottom = 16.dp),
        )
    }
}

private fun OrbitShapes.xs() = RoundedCornerShape(8.dp)
