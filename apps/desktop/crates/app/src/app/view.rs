//! Native iced views for every ppipac desktop screen.

use chrono::{Local, Utc};
use iced::widget::{
    button, canvas, column, container, image, progress_bar, row, rule, scrollable, space, svg,
    text, text_editor, text_input, toggler,
};
use iced::{Alignment, Color, ContentFit, Element, Font, Length, Padding};

use ppipac_desktop_core::backup;
use ppipac_desktop_core::directory::{
    directory_contact_key, directory_contact_subtitle, group_directory_contacts,
    local_username_for_query, normalize_new_chat_query, query_sms_e164, resolve_contact_action,
};
use ppipac_desktop_core::models::{
    can_create_poll_in_chat, can_pair_media_caption, can_vote_native_poll, fields_for_mode,
    find_media_for_caption, preference_is_pending, shows_mode_selector, source_label, source_short,
    supports_qr_login, whatsapp_is_linked, whatsapp_status_label, whatsapp_ui_state, Capabilities,
    Capability, DirectoryContact, LoginPhase, LoginQrPhase, MediaRef, Message as WireMessage,
    NotificationLevel, Poll, SourceInfo, StorageMode, WhatsAppUiState,
    PIN_DEFAULT_DURATION_SECONDS, PIN_DURATIONS, SIGN_IN_MODES,
};
use ppipac_desktop_core::outbox;
use ppipac_desktop_core::polls::{
    poll_can_close, poll_choice_shape, poll_composer_presentation, poll_count_label,
    poll_expiry_choice_for_hours, poll_expiry_text, poll_hint, poll_known_voter_count,
    poll_option_rows, poll_prompt, poll_tally, poll_vote_affordance, poll_voter_label,
    poll_votes_label, poll_votes_link_label, same_ballot, voters_for_option, PollChoiceShape,
    PollVoteAffordance, POLL_EXPIRY_CHOICES,
};
use ppipac_desktop_core::sender::{
    has_sender_identity, message_sender_label, sender_initials, sender_key, sender_label,
    valid_display_name, SenderContext, UNKNOWN_MEMBER,
};
use ppipac_desktop_core::share;
use ppipac_desktop_core::sync;
use ppipac_desktop_core::system_activity::{self, SystemActivity, SystemActivityOutcome};
use ppipac_desktop_core::typing::typing_label;
use ppipac_desktop_core::update;
use ppipac_desktop_core::vault;

use super::reply_quote;
use super::{
    day_key, format_day, format_size, format_time, initials, storage_label, AccountAction,
    AccountLoginState, App, ChatMetaAction, Confirm, Filter, MediaState, Message, Screen,
    SyncState, TestState, ToastTone, UpdateUi, WorkspaceView,
};
use crate::qr::{QrCanvas, TypingDots, Waveform};
use crate::theme;
use crate::voice::{self, VoicePlayback};

/* ------------------------------------------------------------------------- */
/* Type helpers                                                              */
/* ------------------------------------------------------------------------- */

fn ui_font() -> Font {
    Font {
        family: iced::font::Family::Name(theme::FONT_UI),
        weight: iced::font::Weight::Normal,
        ..Font::DEFAULT
    }
}

fn ui_medium() -> Font {
    Font {
        weight: iced::font::Weight::Medium,
        ..ui_font()
    }
}

fn ui_semibold() -> Font {
    Font {
        weight: iced::font::Weight::Semibold,
        ..ui_font()
    }
}

fn reading_font() -> Font {
    Font {
        family: iced::font::Family::Name(theme::FONT_READING),
        ..Font::DEFAULT
    }
}

fn label(value: impl Into<String>, size: u32, color: Color) -> iced::widget::text::Text<'static> {
    text(value.into()).size(size).font(ui_font()).color(color)
}

fn medium(value: impl Into<String>, size: u32, color: Color) -> iced::widget::text::Text<'static> {
    text(value.into()).size(size).font(ui_medium()).color(color)
}

fn reading(value: impl Into<String>, size: u32, color: Color) -> iced::widget::text::Text<'static> {
    text(value.into())
        .size(size)
        .font(reading_font())
        .color(color)
}

fn gap(width: u32) -> Element<'static, Message> {
    space().width(Length::Fixed(width as f32)).into()
}

fn hr() -> Element<'static, Message> {
    rule::horizontal(1).style(theme::rule_line).into()
}

fn vr() -> Element<'static, Message> {
    rule::vertical(1).style(theme::rule_line).into()
}

fn chip(value: impl Into<String>, color: Color, background: Color) -> Element<'static, Message> {
    container(label(value, 10, color))
        .padding(Padding::from([1, 5]))
        .style(move |_theme| iced::widget::container::Style {
            background: Some(background.into()),
            border: iced::Border::default().rounded(2),
            ..iced::widget::container::Style::default()
        })
        .into()
}

/// "Experimental" tag for networks that are not stable yet, empty otherwise.
fn experimental_chip(source: &str) -> Element<'static, Message> {
    if ppipac_desktop_core::sources::is_experimental_source(source) {
        chip("Experimental", theme::moss(), theme::wash())
    } else {
        gap(0).into()
    }
}

const SNAPCHAT_YELLOW: Color = Color::from_rgb8(0xFF, 0xFC, 0x00);
const SNAPCHAT_INK: Color = Color::from_rgb8(0x13, 0x1F, 0x1A);

/// Source monogram chip: Snapchat uses its yellow brand plate with dark ink;
/// every other source keeps the caller's palette.
fn source_chip(source: &str, color: Color, background: Color) -> Element<'static, Message> {
    if source == "snapchat" {
        chip(source_short(source), SNAPCHAT_INK, SNAPCHAT_YELLOW)
    } else {
        chip(source_short(source), color, background)
    }
}

fn bubble_ghost(outgoing: bool) -> impl Fn(&iced::Theme, button::Status) -> button::Style {
    move |t, status| {
        if outgoing {
            theme::ghost_on_bubble(t, status)
        } else {
            theme::ghost(t, status)
        }
    }
}

fn quiet_action(
    value: &'static str,
    color: Color,
    outgoing: bool,
    message: Message,
) -> Element<'static, Message> {
    button(label(value, 11, color))
        .padding(Padding::from([2, 4]))
        .style(bubble_ghost(outgoing))
        .on_press(message)
        .into()
}

/// Share action inside a message bubble/action row: distinct from Copy, with a
/// 40px hit target and an explanatory tooltip.
fn share_quiet_action(
    value: &'static str,
    color: Color,
    outgoing: bool,
    message: Message,
    tip: &'static str,
) -> Element<'static, Message> {
    voice_hint(
        button(label(value, 11, color))
            .height(Length::Fixed(40.0))
            .padding(Padding::from([0, 8]))
            .style(bubble_ghost(outgoing))
            .on_press(message)
            .into(),
        tip,
    )
}

fn private_quote_icon(
    view_once: bool,
    kind: Option<&str>,
    color: Color,
) -> Element<'static, Message> {
    let symbol = if view_once {
        "◉"
    } else {
        match kind.unwrap_or("") {
            "image" => "▣",
            "video" => "▶",
            "audio" | "voice" => "♪",
            "document" => "▤",
            "sticker" => "☺",
            "poll" => "▥",
            _ => "↪︎",
        }
    };
    glyph(symbol, color)
}

/// Share action on cards/drawers outside a bubble: 40px hit target and tooltip.
fn share_ghost_button(
    value: &'static str,
    color: Color,
    message: Message,
    tip: &'static str,
) -> Element<'static, Message> {
    voice_hint(
        button(label(value, 11, color))
            .height(Length::Fixed(40.0))
            .padding(Padding::from([0, 10]))
            .style(theme::ghost)
            .on_press(message)
            .into(),
        tip,
    )
}

fn with_share_row(
    card: Element<'static, Message>,
    share: Option<Element<'static, Message>>,
) -> Element<'static, Message> {
    match share {
        Some(share) => column![card, share].spacing(3).into(),
        None => card,
    }
}

fn glyph(symbol: &'static str, color: Color) -> Element<'static, Message> {
    text(symbol).size(11.0).font(ui_font()).color(color).into()
}

const AVATAR_INK: Color = Color::from_rgb8(0x16, 0x23, 0x1D);

/// Coloured initials avatar mirroring mobile's `InitialsAvatar`: one stable
/// pastel per identity key, dark initials, circle clip. Photos are not fetched
/// yet, so the initials fallback is always painted rather than a grey hole.
fn initials_avatar(title: &str, color_key: &str, size: f32) -> Element<'static, Message> {
    let (r, g, b) = ppipac_desktop_core::sender::avatar_rgb(color_key);
    let background = Color::from_rgb8(r, g, b);
    let radius = (size / 2.0).round().max(1.0) as u32;
    let font_size = (size * 0.36).round().clamp(8.0, 18.0) as u32;
    container(label(sender_initials(title), font_size, AVATAR_INK))
        .width(Length::Fixed(size))
        .height(Length::Fixed(size))
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .clip(true)
        .style(move |_theme| iced::widget::container::Style {
            background: Some(background.into()),
            border: iced::Border::default().rounded(radius),
            ..iced::widget::container::Style::default()
        })
        .into()
}

/// Square checkbox for multi-choice and round radio for single-choice, with
/// the accent fill ticking the selected options.
fn poll_choice_marker(
    shape: PollChoiceShape,
    checked: bool,
    active: bool,
) -> Element<'static, Message> {
    let border_color = if active {
        theme::signal()
    } else {
        theme::rule_strong()
    };
    let background = if checked {
        Some(theme::signal().into())
    } else {
        None
    };
    let radius = match shape {
        PollChoiceShape::Square => 4,
        PollChoiceShape::Circle => 10,
    };
    let inner: Element<'static, Message> = if checked {
        label("✓", 10, theme::signal_ink()).into()
    } else {
        space().into()
    };
    container(inner)
        .width(Length::Fixed(18.0))
        .height(Length::Fixed(18.0))
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .style(move |_theme| iced::widget::container::Style {
            background,
            border: iced::Border::default()
                .color(border_color)
                .width(1.5)
                .rounded(radius),
            ..iced::widget::container::Style::default()
        })
        .into()
}

/// The muted mark. The UI font has no bell, so this is the one inline vector
/// glyph in the app: a hairline bell with a slash, tinted like the typographic
/// marks it sits next to. Kept inline so it needs no asset bundle.
fn bell_off(color: Color) -> Element<'static, Message> {
    const ICON: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.1c-1.9 0-3.4 1.5-3.4 3.4v3.1L3.2 11h9.6l-1.4-2.4V5.5c0-1.9-1.5-3.4-3.4-3.4Z"/><path d="M6.5 13.1a1.6 1.6 0 0 0 3 0"/><path d="M2.4 2.4l11.2 11.2"/></svg>"##;
    svg::Svg::new(svg::Handle::from_memory(ICON))
        .width(Length::Fixed(12.0))
        .height(Length::Fixed(12.0))
        .style(move |_theme, _status| svg::Style { color: Some(color) })
        .into()
}

fn pinned_banner_parts(
    pin: &ppipac_desktop_core::models::PinnedMessageSummary,
    chat_kind: &str,
    chat_title: &str,
    current_user_id: Option<&str>,
) -> (String, String) {
    let sender = if pin
        .sender_id
        .as_deref()
        .is_some_and(|id| Some(id) == current_user_id)
    {
        "You".to_owned()
    } else {
        pin.sender_name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| {
                if chat_kind == "group" || chat_kind == "channel" {
                    "Someone".to_owned()
                } else {
                    chat_title.to_owned()
                }
            })
    };
    let snippet = pin
        .snippet
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| {
            if pin.kind.trim().is_empty() {
                "Pinned message".to_owned()
            } else {
                pin.kind.clone()
            }
        });
    (sender, snippet)
}

fn pin_icon(color: Color) -> Element<'static, Message> {
    const ICON: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5h4l-.7 4 2.4 2.4H4.3l2.4-2.4z"/><path d="M8 8.9v4.6"/></svg>"##;
    svg::Svg::new(svg::Handle::from_memory(ICON))
        .width(Length::Fixed(12.0))
        .height(Length::Fixed(12.0))
        .style(move |_theme, _status| svg::Style { color: Some(color) })
        .into()
}

/* ------------------------------------------------------------------------- */
/* View                                                                      */
/* ------------------------------------------------------------------------- */

impl App {
    pub fn view(&self) -> Element<'_, Message> {
        let screen: Element<'_, Message> = match self.screen {
            Screen::Loading => self.loading_view(),
            Screen::Setup => self.setup_view(),
            Screen::Login | Screen::Register => self.auth_view(),
            Screen::Unlock => self.unlock_view(),
            Screen::Workspace => self.workspace_view(),
        };

        let root = container(screen)
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::paper)
            .into();

        let content: Element<'_, Message> = if backup::server_backup_gate_open(
            self.screen == Screen::Workspace,
            self.server_backup.as_ref(),
        ) {
            stack_root(root, self.server_backup_gate_view())
        } else {
            root
        };

        if self.toast.is_some() && self.confirm.is_none() {
            stack_root(content, self.toast_view())
        } else if self.confirm.is_some() {
            stack_root(content, self.confirm_view())
        } else {
            content
        }
    }

    /* --------------------------------------------------------------------- */
    /* Loading / setup                                                       */
    /* --------------------------------------------------------------------- */

    fn loading_view(&self) -> Element<'_, Message> {
        container(
            column![
                label("ppipac", 30, theme::ink()),
                space().height(Length::Fixed(10.0)),
                reading(
                    "Connecting to your server. The vault stays locked until you enter your PIN.",
                    17,
                    theme::moss(),
                )
                .width(Length::Fill),
                space().height(Length::Fixed(14.0)),
                label(&self.config.server_url, 12, theme::moss()),
            ]
            .spacing(0)
            .max_width(460.0),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .padding(48.0)
        .style(theme::paper)
        .into()
    }

    fn setup_view(&self) -> Element<'_, Message> {
        let form = column![
            label("Server", 22, theme::ink()),
            space().height(Length::Fixed(6.0)),
            reading(
                "ppipac runs on a machine you control. Enter the origin of your server.",
                16,
                theme::moss(),
            )
            .width(Length::Fill),
            space().height(6),
            label(
                "Use https:// for any server that is not on this machine.",
                11,
                theme::moss(),
            ),
            space().height(Length::Fixed(22.0)),
            label("Server URL", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            text_input("https://ppipac.solta.tech", &self.server_input)
                .on_input(Message::ServerUrlChanged)
                .on_submit(Message::TestConnection)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            row![
                button(label("Test connection", 13, theme::ink()))
                    .padding(Padding::from([8, 12]))
                    .style(theme::secondary)
                    .on_press(Message::TestConnection),
                gap(8),
                button(label("Save and continue", 13, theme::signal_ink()))
                    .padding(Padding::from([8, 12]))
                    .style(theme::primary)
                    .on_press(Message::SaveServer),
            ],
            space().height(Length::Fixed(12.0)),
            match &self.test_state {
                TestState::Idle => label("The server URL is kept locally.", 11, theme::moss()),
                TestState::Testing => label("Testing…", 11, theme::moss()),
                TestState::Ok(version) =>
                    medium(format!("Connected · {version}"), 11, theme::moss()),
                TestState::Failed(error) => label(error, 11, theme::danger_color()),
            },
        ]
        .spacing(0);

        self.letterhead_layout(
            "A control room for conversations that live on your machine.",
            form,
            Some(column![
                label("No cloud account.", 12, theme::moss()),
                label("No telemetry.", 12, theme::moss()),
                label("Your server.", 12, theme::moss()),
            ]),
        )
    }

    /* --------------------------------------------------------------------- */
    /* Auth                                                                  */
    /* --------------------------------------------------------------------- */

    fn auth_view(&self) -> Element<'_, Message> {
        if self.screen == Screen::Register {
            self.register_view()
        } else {
            self.login_view()
        }
    }

    fn letterhead_layout(
        &self,
        statement: &str,
        form: impl Into<Element<'static, Message>>,
        footer: Option<impl Into<Element<'static, Message>>>,
    ) -> Element<'static, Message> {
        let mut left = column![
            label("ppipac", 46, theme::ink()),
            space().height(Length::Fixed(22.0)),
            reading(statement, 27, theme::ink())
                .width(Length::Fill)
                .line_height(1.35),
            space().height(Length::Fixed(28.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
        ]
        .spacing(0)
        .max_width(480.0);
        if let Some(footer) = footer {
            left = left.push(footer.into());
        }

        let left_pane = container(left)
            .width(Length::Fill)
            .height(Length::Fill)
            .padding(Padding::from([64, 56]))
            .align_y(Alignment::Center)
            .style(theme::paper);

        let form = container(form.into())
            .max_width(430.0)
            .width(Length::Fill)
            .padding(Padding::from([40, 44]));

        let right_pane = container(form)
            .width(Length::Fill)
            .height(Length::Fill)
            .center_y(Length::Fill)
            .style(theme::paper_raised);

        container(row![left_pane, vr(), right_pane])
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::paper)
            .into()
    }

    fn login_view(&self) -> Element<'_, Message> {
        let form =
            column![
            label("Sign in", 22, theme::ink()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Your messages are on your server. Sign in to this session, then unlock the vault.",
                16,
                theme::moss(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(22.0)),
            label("Username", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            text_input("alice", &self.login_username)
                .on_input(Message::LoginUsername)
                .on_submit(Message::SubmitLogin)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(14.0)),
            label("Password", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            text_input("", &self.login_password)
                .secure(true)
                .on_input(Message::LoginPassword)
                .on_submit(Message::SubmitLogin)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(18.0)),
            primary_action(
                if self.auth_busy { "Signing in…" } else { "Sign in" },
                Message::SubmitLogin,
                !self.auth_busy,
            ),
            space().height(Length::Fixed(12.0)),
            row![
                label("New here?", 12, theme::moss()),
                gap(6),
                button(label("Create an account", 12, theme::signal_text()))
                    .padding(Padding::from([2, 2]))
                    .style(theme::ghost)
                    .on_press(Message::ShowRegister),
            ],
            error_line(self.auth_error.as_deref()),
        ]
            .spacing(0);

        self.letterhead_layout(
            "A control room for conversations that live on your machine.",
            form,
            Some(
                column![
                    label(
                        "No cloud account. No telemetry. Your server.",
                        12,
                        theme::moss()
                    ),
                    space().height(Length::Fixed(10.0)),
                    button(label("Use a different server", 11, theme::moss()))
                        .padding(Padding::from([2, 2]))
                        .style(theme::ghost)
                        .on_press(Message::ShowSetup),
                ]
                .spacing(0),
            ),
        )
    }

    fn register_view(&self) -> Element<'_, Message> {
        let encrypted = self.register_mode == StorageMode::Encrypted;
        let form = column![
            label("Create an account", 22, theme::ink()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Choose how this server stores your messages. The choice is visible from now on.",
                16,
                theme::moss(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(20.0)),
            label("Username", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            text_input("alice", &self.register_username)
                .on_input(Message::RegisterUsername)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(12.0)),
            label("Password", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            text_input("", &self.register_password)
                .secure(true)
                .on_input(Message::RegisterPassword)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(20.0)),
            label("Storage", 12, theme::moss()),
            space().height(Length::Fixed(8.0)),
            storage_choice(
                true,
                "Encrypted at rest",
                "The server stores ciphertext. Your PIN derives the key on this device; the server can read messages only while the vault is unlocked. There is no PIN recovery.",
                Message::RegisterMode(StorageMode::Encrypted),
                encrypted,
            ),
            space().height(Length::Fixed(8.0)),
            storage_choice(
                false,
                "Plain",
                "Messages are stored without encryption. Anyone who can read the server files can read them. No PIN is needed and there is no vault to lock.",
                Message::RegisterMode(StorageMode::Plain),
                !encrypted,
            ),
            if encrypted {
                Element::from(
                    column![
                        space().height(Length::Fixed(18.0)),
                        label("Vault PIN", 12, theme::moss()),
                        space().height(Length::Fixed(6.0)),
                        text_input("At least six characters", &self.register_pin)
                            .secure(true)
                            .on_input(Message::RegisterPin)
                            .padding(10.0)
                            .size(14.0)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                        space().height(Length::Fixed(10.0)),
                        label("Confirm vault PIN", 12, theme::moss()),
                        space().height(Length::Fixed(6.0)),
                        text_input("", &self.register_pin_confirm)
                            .secure(true)
                            .on_input(Message::RegisterPinConfirm)
                            .on_submit(Message::SubmitRegister)
                            .padding(10.0)
                            .size(14.0)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                        space().height(Length::Fixed(8.0)),
                        label(
                            "The PIN never leaves this device. There is no recovery if you forget it.",
                            11,
                            theme::moss(),
                        ),
                    ]
                    .spacing(0),
                )
            } else {
                Element::from(
                    column![
                        space().height(Length::Fixed(16.0)),
                        label("Plain mode is a deliberate choice, not a failure.", 11, theme::moss()),
                    ]
                    .spacing(0),
                )
            },
            space().height(Length::Fixed(18.0)),
            primary_action(
                if self.auth_busy {
                    "Creating account…"
                } else {
                    "Create account"
                },
                Message::SubmitRegister,
                !self.auth_busy,
            ),
            space().height(Length::Fixed(12.0)),
            row![
                label("Already have an account?", 12, theme::moss()),
                gap(6),
                button(label("Sign in", 12, theme::signal_text()))
                    .padding(Padding::from([2, 2]))
                    .style(theme::ghost)
                    .on_press(Message::ShowLogin),
            ],
            error_line(self.auth_error.as_deref()),
        ]
        .spacing(0);

        let body = scrollable(form).height(Length::Fill);

        self.letterhead_layout(
            "One operator, many lines. Start with the name on your server.",
            body,
            None::<Element<'static, Message>>,
        )
    }

    fn unlock_view(&self) -> Element<'_, Message> {
        let fade = if self.reduce_motion {
            1.0
        } else {
            self.screen_fade.interpolate_with(|value| value, self.now)
        };
        let title_color = theme::blend(theme::paper_color(), theme::ink(), fade);
        let body_color = theme::blend(theme::paper_color(), theme::moss(), fade);
        let username = self
            .user
            .as_ref()
            .map(|user| user.username.clone())
            .or_else(|| self.config.username.clone())
            .unwrap_or_else(|| "this account".to_owned());

        let uses_password = self.vault.as_ref().is_some_and(vault::vault_uses_password);
        let secret_label = if uses_password {
            "Account password"
        } else {
            "Vault PIN"
        };
        let secret_placeholder = if uses_password {
            "Your account password"
        } else {
            "Your PIN"
        };
        let secret_note = if uses_password {
            "Your password never leaves this device. It derives the key that protects your messages."
        } else {
            "Your PIN never leaves this device. It derives the key that protects your messages."
        };

        let mut body = column![
            container(label("Vault", 11, theme::spine_ink()))
                .padding(Padding::from([2, 7]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::spine_bg().into()),
                    ..iced::widget::container::Style::default()
                }),
            space().height(Length::Fixed(20.0)),
            label("Locked", 34, title_color),
            space().height(Length::Fixed(8.0)),
            reading(
                format!("{username}'s vault is locked. Unlock to read and send messages."),
                17,
                body_color,
            )
            .width(Length::Fill),
        ]
        .spacing(0)
        .max_width(430.0);
        if let Some(notice) = &self.unlock_notice {
            body = body.push(space().height(Length::Fixed(14.0)));
            body = body.push(
                container(label(notice.clone(), 12, theme::signal_text()))
                    .width(Length::Fill)
                    .padding(Padding::from([8, 10]))
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(theme::with_alpha(theme::signal(), 0.12).into()),
                        border: iced::Border::default()
                            .color(theme::rule())
                            .width(1)
                            .rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
            );
        }
        body = body.push(space().height(Length::Fixed(24.0)));
        body = body.push(label(secret_label, 12, theme::moss()));
        body = body.push(space().height(Length::Fixed(6.0)));
        body = body.push(
            text_input(secret_placeholder, &self.pin_input)
                .secure(true)
                .on_input(Message::PinInput)
                .on_submit(Message::SubmitUnlock)
                .padding(11.0)
                .size(15.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
        );
        body = body.push(space().height(Length::Fixed(14.0)));
        body = body.push(primary_action(
            if self.auth_busy {
                "Unlocking…"
            } else {
                "Unlock"
            },
            Message::SubmitUnlock,
            !self.auth_busy,
        ));
        body = body.push(space().height(Length::Fixed(12.0)));
        body = body.push(reading(secret_note, 12, body_color).width(Length::Fill));
        body = body.push(error_line(self.auth_error.as_deref()));
        body = body.push(space().height(Length::Fixed(24.0)));
        body = body.push(
            button(label("Sign out", 12, theme::moss()))
                .padding(Padding::from([4, 6]))
                .style(theme::ghost)
                .on_press(Message::Logout),
        );

        container(
            container(body)
                .width(Length::Fill)
                .max_width(430.0)
                .padding(Padding::from([36, 38]))
                .style(move |_theme| iced::widget::container::Style {
                    background: Some(
                        theme::blend(theme::paper_color(), theme::raised_color(), fade).into(),
                    ),
                    ..iced::widget::container::Style::default()
                }),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Workspace shell                                                       */
    /* --------------------------------------------------------------------- */

    fn workspace_view(&self) -> Element<'_, Message> {
        let spine = self.spine_view();
        let source_rail = self.source_rail_view();
        let chat_list = self.chat_list_view();
        let main = match self.workspace_view {
            WorkspaceView::Conversation => self.conversation_view(),
            WorkspaceView::NewChat => self.new_chat_view(),
            WorkspaceView::Saved => self.saved_view(),
            WorkspaceView::WhatsApp => self.whatsapp_view(),
            WorkspaceView::Accounts => self.accounts_view(),
            WorkspaceView::Settings => self.settings_view(),
        };

        let base = row![spine, source_rail, chat_list, vr(), main]
            .height(Length::Fill)
            .width(Length::Fill);

        let drawer_value = self.drawer.value();
        let wide = self.window_size.width >= 1200.0;

        let with_drawer: Element<'_, Message> = if wide && drawer_value > 0.001 {
            let drawer = self.details_view(drawer_value);
            row![base, drawer].height(Length::Fill).into()
        } else if !wide && drawer_value > 0.001 {
            stack_root(
                base.into(),
                container(self.details_view(drawer_value))
                    .width(Length::Fill)
                    .height(Length::Fill)
                    .align_x(Alignment::End)
                    .into(),
            )
        } else {
            base.into()
        };

        with_drawer
    }

    fn spine_view(&self) -> Element<'_, Message> {
        let t = self.rail.value();
        let expanded = t > 0.5;
        let width = 72.0 + 148.0 * t;

        let wordmark = if expanded {
            medium("ppipac", 20, theme::spine_ink())
        } else {
            medium("pp", 18, theme::spine_ink())
        };
        let wordmark = button(wordmark)
            .width(Length::Fill)
            .padding(Padding::from([4, 6]))
            .style(theme::ghost_on_spine)
            .on_press(Message::ToggleRail);

        let pulse = 0.45
            + 0.55
                * (0.5
                    + 0.5
                        * ((self.now.duration_since(self.anim_origin).as_secs_f32() * 2.6).sin()));
        let pulse_signal = Color {
            a: pulse,
            ..theme::spine_signal()
        };
        let vault_state = if self
            .user
            .as_ref()
            .is_some_and(|user| user.storage_mode == StorageMode::Plain)
        {
            "Plain"
        } else if self.dek.is_some() {
            "Unlocked"
        } else {
            "Locked"
        };
        let vault_glyph = if self.dek.is_some()
            || self
                .user
                .as_ref()
                .is_some_and(|user| user.storage_mode == StorageMode::Plain)
        {
            glyph("■", theme::spine_ink())
        } else {
            glyph("□", theme::spine_soft())
        };
        let vault_action = if self.dek.is_some() {
            Message::RequestConfirm(Confirm::Lock)
        } else {
            Message::OpenSettings
        };

        let (wa_state, wa_glyph) = match whatsapp_ui_state(&self.whatsapp.state) {
            WhatsAppUiState::Connected => ("Connected", glyph("■", theme::spine_ink())),
            WhatsAppUiState::Reconnecting => ("Reconnecting", glyph("◧", theme::spine_soft())),
            WhatsAppUiState::Pairing => ("Pairing", glyph("◧", pulse_signal)),
            WhatsAppUiState::Error => ("Error", glyph("✕", pulse_signal)),
            WhatsAppUiState::Disconnected => ("Off", glyph("□", theme::spine_soft())),
        };
        let sources_state = if self.accounts.is_empty() {
            "None"
        } else if self.accounts.iter().any(|account| account.is_linked()) {
            "Connected"
        } else {
            "Idle"
        };
        let sources_glyph = if self.accounts.iter().any(|account| account.is_linked()) {
            glyph("■", theme::spine_ink())
        } else {
            glyph("□", theme::spine_soft())
        };

        let (sync_state, sync_glyph, sync_color) = match self.sync_state {
            SyncState::Live => ("Live", glyph("■", theme::spine_ink()), theme::spine_ink()),
            SyncState::Syncing => (
                "Syncing",
                glyph("◧", theme::spine_signal()),
                theme::spine_signal(),
            ),
            SyncState::Reconnecting => (
                "Retrying",
                glyph("◧", theme::spine_signal()),
                theme::spine_signal(),
            ),
            SyncState::Offline => (
                "Offline",
                glyph("✕", theme::spine_signal()),
                theme::spine_signal(),
            ),
            SyncState::Idle => ("Idle", glyph("□", theme::spine_soft()), theme::spine_soft()),
        };
        let _ = sync_color;

        let mut circuits = column![
            wordmark,
            space().height(Length::Fixed(28.0)),
            circuit(expanded, "Vault", vault_state, vault_glyph, vault_action),
            space().height(Length::Fixed(4.0)),
            circuit(
                expanded,
                "WhatsApp",
                wa_state,
                wa_glyph,
                Message::OpenWhatsApp
            ),
            space().height(Length::Fixed(4.0)),
            circuit(
                expanded,
                "Sources",
                sources_state,
                sources_glyph,
                Message::OpenAccounts
            ),
            space().height(Length::Fixed(4.0)),
            circuit(expanded, "Sync", sync_state, sync_glyph, Message::ForceSync),
        ]
        .spacing(0)
        .width(Length::Fill);

        circuits = circuits.push(space().height(Length::Fill));

        let account_name = self
            .user
            .as_ref()
            .map(|user| user.username.clone())
            .unwrap_or_else(|| "Account".to_owned());
        let account = button(
            column![
                container(label(initials(&account_name), 11, theme::spine_ink()))
                    .width(Length::Fixed(28.0))
                    .height(Length::Fixed(28.0))
                    .center_x(Length::Fill)
                    .center_y(Length::Fill)
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(theme::with_alpha(theme::spine_ink(), 0.10).into()),
                        border: iced::Border::default().rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
                if expanded {
                    Element::from(
                        column![
                            space().height(Length::Fixed(6.0)),
                            label(&account_name, 11, theme::spine_ink()),
                            label("Settings", 10, theme::spine_soft()),
                        ]
                        .spacing(1),
                    )
                } else {
                    Element::from(space().height(Length::Fixed(2.0)))
                },
            ]
            .spacing(0)
            .align_x(Alignment::Center),
        )
        .width(Length::Fill)
        .padding(Padding::from([6, 4]))
        .style(theme::ghost_on_spine)
        .on_press(Message::OpenSettings);

        circuits = circuits.push(account);

        container(circuits)
            .width(Length::Fixed(width))
            .height(Length::Fill)
            .padding(Padding::from([18, 9]))
            .style(theme::spine)
            .into()
    }

    fn source_rail_view(&self) -> Element<'_, Message> {
        let mut sources: Vec<String> = self
            .sources
            .iter()
            .map(|source| source.id.clone())
            .collect();
        for entry in &self.chats {
            if !sources.contains(&entry.chat.source) {
                sources.push(entry.chat.source.clone());
            }
        }
        for account in &self.accounts {
            if !sources.contains(&account.source) {
                sources.push(account.source.clone());
            }
        }

        let mut rail = column![
            label("Lines", 9, theme::moss()),
            space().height(Length::Fixed(6.0)),
            source_rail_button(
                "All",
                "ALL",
                self.source_filter.is_none(),
                self.chats
                    .iter()
                    .filter(|entry| {
                        !self
                            .chat_meta
                            .get(&entry.chat.id)
                            .is_some_and(|meta| meta.archived)
                    })
                    .filter(|entry| entry.chat.unread_count > 0)
                    .count() as u32,
                false,
                Message::SetSourceFilter(None),
            ),
            space().height(Length::Fixed(4.0)),
        ]
        .spacing(0)
        .width(Length::Fill);

        for source in sources {
            let active = self.source_filter.as_deref() == Some(source.as_str());
            let unread: u32 = self
                .chats
                .iter()
                .filter(|entry| entry.chat.source == source)
                .filter(|entry| {
                    !self
                        .chat_meta
                        .get(&entry.chat.id)
                        .is_some_and(|meta| meta.archived)
                })
                .filter(|entry| entry.chat.unread_count > 0)
                .count() as u32;
            let connected = self
                .accounts
                .iter()
                .filter(|account| account.source == source)
                .any(|account| account.is_linked());
            rail = rail.push(source_rail_button(
                source_label(&source),
                source_short(&source),
                active,
                unread,
                connected,
                Message::SetSourceFilter(Some(source.clone())),
            ));
            rail = rail.push(space().height(Length::Fixed(4.0)));
            let _ = connected;
        }

        container(rail.padding(Padding::from([14, 7])))
            .width(Length::Fixed(74.0))
            .height(Length::Fill)
            .style(theme::sunk)
            .into()
    }

    fn chat_list_view(&self) -> Element<'_, Message> {
        let chats = self.filtered_chats();
        let filtered_empty = chats.is_empty();
        let mut rows = column![].spacing(0).width(Length::Fill);
        for entry in chats {
            let selected = self.selected_chat.as_deref() == Some(entry.chat.id.as_str());
            rows = rows.push(self.chat_row(entry, selected));
        }

        let unread_total: u32 = self
            .chats
            .iter()
            .filter(|entry| {
                entry.chat.unread_count > 0
                    && entry.chat.effective_level() != NotificationLevel::None
            })
            .count() as u32;

        let header = column![
            row![
                label("Conversations", 21, theme::ink()),
                space().width(Length::Fill),
                if unread_total > 0 {
                    Element::from(chip(
                        format!("{unread_total}"),
                        theme::signal_ink(),
                        theme::signal(),
                    ))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                }
            ],
            space().height(Length::Fixed(12.0)),
            self.update_affordance(),
            space().height(Length::Fixed(12.0)),
            text_input("Search conversations", &self.search)
                .id(iced::widget::Id::new("search"))
                .on_input(Message::SearchChanged)
                .padding(8.0)
                .size(13.0)
                .font(ui_font())
                .style(theme::search)
                .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            row![
                button(label("New chat", 12, theme::signal_ink()))
                    .padding(Padding::from([7, 12]))
                    .style(theme::primary)
                    .on_press(Message::OpenNewChat),
                space().width(Length::Fill),
                label("Ctrl+N", 9, theme::moss()),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(10.0)),
            row![
                filter_button("All", Filter::All, self.filter),
                gap(4),
                filter_button("Unread", Filter::Unread, self.filter),
                gap(4),
                filter_button("Archived", Filter::Archived, self.filter),
                gap(4),
                filter_button("Starred", Filter::Starred, self.filter),
                space().width(Length::Fill),
                label(
                    match self.sync_state {
                        SyncState::Live => "Live",
                        SyncState::Syncing => "Syncing",
                        SyncState::Reconnecting => "Retrying",
                        SyncState::Offline => "Offline",
                        SyncState::Idle => "Idle",
                    },
                    10,
                    theme::moss(),
                ),
            ],
            row![
                button(label(
                    format!("Saved messages · {}", self.starred.len()),
                    10,
                    theme::signal_text()
                ))
                .padding(Padding::from([3, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenSaved),
                space().width(Length::Fill),
                label("Ctrl+Shift+S", 9, theme::moss()),
            ]
            .align_y(Alignment::Center)
            .padding(Padding::from([2, 0])),
            space().height(Length::Fixed(4.0)),
            if let Some(source) = &self.source_filter {
                Element::from(
                    row![
                        chip(source_label(source), theme::ink(), theme::wash()),
                        gap(4),
                        button(label("Clear line", 9, theme::moss()))
                            .padding(Padding::from([2, 4]))
                            .style(theme::ghost)
                            .on_press(Message::SetSourceFilter(None)),
                        gap(8),
                        button(label("Sources & accounts", 9, theme::signal_text()))
                            .padding(Padding::from([2, 4]))
                            .style(theme::ghost)
                            .on_press(Message::OpenAccounts),
                    ]
                    .align_y(Alignment::Center)
                    .padding(Padding::from([6, 0])),
                )
            } else {
                Element::from(
                    row![
                        label("All lines", 9, theme::moss()),
                        space().width(Length::Fill),
                        button(label("Sources & accounts", 9, theme::signal_text()))
                            .padding(Padding::from([2, 4]))
                            .style(theme::ghost)
                            .on_press(Message::OpenAccounts),
                    ]
                    .align_y(Alignment::Center)
                    .padding(Padding::from([6, 0])),
                )
            },
            if let Some(source) = &self.source_filter {
                let accounts: Vec<&ppipac_desktop_core::models::BridgeAccount> = self
                    .accounts
                    .iter()
                    .filter(|account| &account.source == source)
                    .collect();
                if accounts.is_empty() {
                    Element::from(space().height(Length::Fixed(0.0)))
                } else {
                    let mut row = row![].spacing(4);
                    for account in accounts {
                        let active = self.account_filter.as_deref() == Some(account.id.as_str());
                        row = row.push(
                            button(label(
                                if active {
                                    format!("● {}", account.display_name)
                                } else {
                                    account.display_name.clone()
                                },
                                9,
                                if active {
                                    theme::signal_text()
                                } else {
                                    theme::moss()
                                },
                            ))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::SetAccountFilter(if active {
                                None
                            } else {
                                Some(account.id.clone())
                            })),
                        );
                    }
                    Element::from(row.padding(Padding::from([4, 0])))
                }
            } else {
                Element::from(space().height(Length::Fixed(0.0)))
            },
            space().height(Length::Fixed(10.0)),
            hr(),
        ]
        .spacing(0)
        .padding(Padding::from([18, 16]));

        let mut results = column![].spacing(0).width(Length::Fill);
        if !self.search_results.is_empty() {
            results = results.push(
                container(column![
                    label(
                        format!("{} message matches", self.search_results.len()),
                        9,
                        theme::moss()
                    ),
                    space().height(Length::Fixed(4.0)),
                ])
                .padding(Padding::from([8, 16])),
            );
            for message in self.search_results.iter().take(6) {
                let chat_title = self
                    .chats
                    .iter()
                    .find(|entry| entry.chat.id == message.chat_id)
                    .map(|entry| entry.chat.title.clone())
                    .unwrap_or_else(|| "Conversation".to_owned());
                results = results.push(
                    button(
                        column![
                            row![
                                medium(truncate(&chat_title, 22), 11, theme::ink()),
                                space().width(Length::Fill),
                                label(format_time(&message.timestamp), 9, theme::moss()),
                            ],
                            label(
                                truncate(message.text.as_deref().unwrap_or("Attachment"), 46),
                                10,
                                theme::moss(),
                            ),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                    )
                    .width(Length::Fill)
                    .padding(Padding::from([6, 16]))
                    .style(theme::chat_row(false))
                    .on_press(Message::SelectChat(message.chat_id.clone())),
                );
            }
            results = results.push(hr());
        }

        let body: Element<'_, Message> = if self.chats.is_empty() {
            container(
                column![
                    reading("No conversations yet.", 18, theme::ink()),
                    space().height(Length::Fixed(6.0)),
                    label(
                        if self.accounts.is_empty() {
                            "Connect a source to bring your chats here."
                        } else {
                            "Accounts are connected. Chats will arrive as the bridges sync."
                        },
                        12,
                        theme::moss()
                    ),
                    space().height(Length::Fixed(14.0)),
                    row![
                        button(label("Sources & accounts", 12, theme::signal_ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::primary)
                            .on_press(Message::OpenAccounts),
                        gap(6),
                        button(label("WhatsApp pairing", 12, theme::ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::secondary)
                            .on_press(Message::OpenWhatsApp),
                    ],
                ]
                .spacing(0),
            )
            .padding(24.0)
            .into()
        } else if filtered_empty {
            container(column![
                label("No chats match this view.", 12, theme::moss()),
                space().height(Length::Fixed(6.0)),
                button(label("Show all chats", 11, theme::signal_text()))
                    .padding(Padding::from([3, 4]))
                    .style(theme::ghost)
                    .on_press(Message::SetFilter(Filter::All)),
            ])
            .padding(24.0)
            .into()
        } else {
            scrollable(rows)
                .id(iced::widget::Id::new("chats"))
                .height(Length::Fill)
                .style(theme::scrollable_style)
                .into()
        };

        container(column![header, results, body].height(Length::Fill))
            .width(Length::Fixed(320.0))
            .height(Length::Fill)
            .style(theme::sunk)
            .into()
    }

    fn chat_row(
        &self,
        entry: &ppipac_desktop_core::models::ChatWithLastMessage,
        selected: bool,
    ) -> Element<'_, Message> {
        let preview = sync::chat_summary(&entry.chat, entry.last_message.as_ref());
        let preview = truncate(&preview, 58);
        let time = entry
            .last_message
            .as_ref()
            .map(|message| message.timestamp.as_str())
            .or(entry.chat.last_message_at.as_deref())
            .map(format_list_time)
            .unwrap_or_default();
        let level = entry.chat.effective_level();
        let muted = level == NotificationLevel::None;
        // A muted chat reveals nothing missed: no unread styling, badge or
        // preview text (a local draft stays visible, like mobile).
        let unread = if muted { 0 } else { entry.chat.unread_count };
        let meta = self.chat_meta_for(&entry.chat.id);
        let account = self.account_for(entry.chat.account_id.as_deref());
        let starred = self.starred_chats.contains(&entry.chat.id);
        let draft = self.cache.draft(&entry.chat.id).ok().flatten();

        let mut title_bits = row![
            if meta.pinned {
                Element::from(glyph("◆", theme::signal()))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
            text(entry.chat.title.clone())
                .size(14.0)
                .font(if unread > 0 {
                    ui_semibold()
                } else {
                    ui_medium()
                })
                .color(theme::ink())
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
        ]
        .align_y(Alignment::Center)
        .spacing(5);
        if level == NotificationLevel::None {
            title_bits = title_bits.push(bell_off(theme::moss()));
        } else if level == NotificationLevel::Mentions {
            title_bits = title_bits.push(chip("Mentions", theme::moss(), theme::paper_color()));
        }
        title_bits = title_bits.push(text(time).size(10.0).font(ui_font()).color(theme::moss()));
        if starred {
            title_bits = title_bits.push(glyph("★", theme::signal()));
        }
        if meta.archived || entry.chat.archived {
            title_bits = title_bits.push(glyph("▣", theme::moss()));
        }

        let preview_text = if let Some(draft) = &draft {
            format!("Draft · {}", truncate(draft, 44))
        } else if muted {
            "Muted".to_owned()
        } else {
            let sender_prefix = if entry.chat.kind != "direct" {
                entry
                    .last_message
                    .as_ref()
                    .filter(|message| message.direction == "incoming")
                    .map(|message| {
                        let context = SenderContext {
                            chat_title: &entry.chat.title,
                            direct: false,
                            participants: &[],
                            contacts: &self.contacts,
                        };
                        message_sender_label(message, &context)
                    })
                    .filter(|label| label != UNKNOWN_MEMBER)
                    .map(|label| format!("{label}: "))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            format!("{sender_prefix}{preview}")
        };

        let mut chips = row![].spacing(4).align_y(Alignment::Center);
        chips = chips.push(source_chip(
            &entry.chat.source,
            theme::moss(),
            theme::paper_color(),
        ));
        if let Some(account) = account {
            chips = chips.push(label(truncate(&account.display_name, 14), 9, theme::moss()));
        }
        for label_value in meta.labels.iter().take(2) {
            chips = chips.push(chip(truncate(label_value, 12), theme::ink(), theme::wash()));
        }

        let lower = row![
            text(preview_text)
                .size(12.0)
                .font(ui_font())
                .color(if draft.is_some() {
                    theme::signal_text()
                } else {
                    theme::moss()
                })
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
            chips,
            if unread > 0 {
                Element::from(chip(
                    format!("{unread}"),
                    theme::signal_ink(),
                    theme::signal(),
                ))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
        ]
        .spacing(6)
        .align_y(Alignment::Center);

        let avatar = initials_avatar(&entry.chat.title, &entry.chat.id, 34.0);
        button(
            row![
                avatar,
                gap(10),
                column![title_bits, space().height(Length::Fixed(5.0)), lower]
                    .spacing(0)
                    .width(Length::Fill),
            ]
            .align_y(Alignment::Center)
            .width(Length::Fill),
        )
        .width(Length::Fill)
        .padding(Padding::from([11, 16]))
        .style(theme::chat_row(selected))
        .on_press(Message::SelectChat(entry.chat.id.clone()))
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Conversation                                                          */
    /* --------------------------------------------------------------------- */

    fn conversation_view(&self) -> Element<'_, Message> {
        let Some(chat) = self.selected_chat() else {
            return container(
                column![
                    reading("Choose a conversation.", 22, theme::ink()),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "The list on the left keeps your correspondence in one place.",
                        13,
                        theme::moss()
                    ),
                ]
                .spacing(0),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(theme::paper)
            .into();
        };

        let presence = self.presence.get(&chat.id).copied();
        let caps = self.capabilities_for_chat(chat);
        let account = self.account_for(chat.account_id.as_deref());

        let mut parts: Vec<Element<'_, Message>> =
            vec![label(source_label(&chat.source), 11, theme::moss()).into()];
        if let Some(account) = account {
            parts.push(gap(6));
            parts.push(label(account.display_name.clone(), 11, theme::moss()).into());
        }
        if let Some(seconds) = chat.disappearing_seconds {
            parts.push(gap(6));
            parts.push(label(disappearing_label(seconds), 11, theme::signal_text()).into());
        }
        if let Some(online) = presence {
            parts.push(gap(6));
            parts.push(label(if online { "online" } else { "offline" }, 11, theme::moss()).into());
        }
        if chat.unread_count > 0 {
            parts.push(gap(6));
            parts.push(
                label(
                    format!("{} unread", chat.unread_count),
                    11,
                    theme::signal_text(),
                )
                .into(),
            );
        }
        let subtitle: Element<'_, Message> = row(parts).align_y(Alignment::Center).into();

        let details_label = if self.details_open {
            "Hide details"
        } else {
            "Details"
        };
        let level = chat.effective_level();
        let mute_busy = self.mute_busy.as_deref() == Some(chat.id.as_str());
        let mut level_row = row![label("Notify", 10, theme::moss())]
            .spacing(2)
            .align_y(Alignment::Center);
        for option in [
            NotificationLevel::All,
            NotificationLevel::Mentions,
            NotificationLevel::None,
        ] {
            let active = level == option;
            level_row = level_row.push(
                button(label(
                    option.short_label(),
                    10,
                    if active {
                        theme::signal_text()
                    } else {
                        theme::moss()
                    },
                ))
                .padding(Padding::from([4, 7]))
                .style(theme::choice(active))
                .on_press_maybe(
                    (!mute_busy && !active).then(|| Message::SetNotificationLevel {
                        chat_id: chat.id.clone(),
                        level: option,
                    }),
                ),
            );
        }
        let mute_control: Element<'_, Message> = level_row.into();
        let thread_badge = if let Some(root) = &self.thread_root {
            let replies = self
                .messages
                .iter()
                .filter(|message| message.thread_id.as_deref() == Some(root.as_str()))
                .count();
            Element::from(
                row![
                    chip("Thread", theme::signal_ink(), theme::signal()),
                    gap(5),
                    label(format!("{replies} replies"), 10, theme::moss()),
                    gap(6),
                    button(label("Back to channel", 10, theme::moss()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::CloseThread),
                ]
                .align_y(Alignment::Center),
            )
        } else {
            Element::from(space().height(Length::Fixed(0.0)))
        };
        let _ = caps;

        let mut header_column = column![row![
            initials_avatar(&chat.title, &chat.id, 38.0),
            gap(10),
            column![
                text(chat.title.clone())
                    .size(18.0)
                    .font(ui_semibold())
                    .color(theme::ink()),
                space().height(Length::Fixed(3.0)),
                subtitle,
            ]
            .spacing(0)
            .width(Length::Fill),
            thread_badge,
            mute_control,
            button(label(details_label, 11, theme::moss()))
                .padding(Padding::from([5, 7]))
                .style(theme::ghost)
                .on_press(Message::ToggleDetails),
        ]
        .align_y(Alignment::Center)
        .spacing(8)]
        .spacing(0)
        .width(Length::Fill);
        if let Some(notice) = &self.mute_notice {
            header_column = header_column
                .push(space().height(Length::Fixed(4.0)))
                .push(label(notice.clone(), 10, theme::moss()));
        }
        if let Some(error) = &self.mute_error {
            header_column = header_column
                .push(space().height(Length::Fixed(4.0)))
                .push(label(error.clone(), 10, theme::danger_color()));
        }
        if let Some(error) = &self.pin_error {
            header_column = header_column
                .push(space().height(Length::Fixed(4.0)))
                .push(label(error.clone(), 10, theme::danger_color()));
        }
        let outbox_online = self.outbox_can_auto_send();
        let show_queued_outbox = self.outbox_stalled_count > 0 || !outbox_online;
        if (show_queued_outbox && self.outbox_queued_count > 0)
            || self.outbox_paused_count > 0
            || (show_queued_outbox && self.outbox_retrying)
        {
            let outbox_text = if !show_queued_outbox {
                String::new()
            } else if self.outbox_retrying {
                if self.outbox_queued_count > 0 {
                    format!(
                        "Sending queued messages… ({} left)",
                        self.outbox_queued_count
                    )
                } else {
                    "Sending queued message…".to_owned()
                }
            } else if self.outbox_queued_count > 0 {
                format!(
                    "{} queued {}. Sends automatically when connected.",
                    self.outbox_queued_count,
                    if self.outbox_queued_count == 1 {
                        "message"
                    } else {
                        "messages"
                    }
                )
            } else {
                String::new()
            };
            if !outbox_text.is_empty() {
                header_column = header_column
                    .push(space().height(Length::Fixed(4.0)))
                    .push(label(outbox_text, 10, theme::moss()));
            }
            if self.outbox_paused_count > 0 {
                header_column = header_column
                    .push(space().height(Length::Fixed(4.0)))
                    .push(label(
                        format!(
                            "{} paused {}. Unlock or sign in to send.",
                            self.outbox_paused_count,
                            if self.outbox_paused_count == 1 {
                                "message"
                            } else {
                                "messages"
                            }
                        ),
                        10,
                        theme::moss(),
                    ));
            }
        }

        let header = container(header_column)
            .width(Length::Fill)
            .padding(Padding::from([10, 22]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::paper_color().into()),
                border: iced::Border::default().color(theme::rule()).width(0.0),
                ..iced::widget::container::Style::default()
            });

        let pins = chat.active_pinned_messages(Utc::now());
        let pinned_banner: Option<Element<'_, Message>> = if pins.is_empty() {
            None
        } else {
            let index = self.pinned_index.min(pins.len() - 1);
            let pin = pins[index];
            let current_user_id = self.user.as_ref().map(|user| user.id.as_str());
            let (sender, snippet) =
                pinned_banner_parts(pin, &chat.kind, &chat.title, current_user_id);
            let pinned_label = truncate(&format!("{sender}: {snippet}"), 90);
            let mut bar = row![pin_icon(theme::signal_text()), gap(6)]
                .align_y(Alignment::Center)
                .spacing(2);
            if pins.len() > 1 {
                bar = bar
                    .push(
                        button(label("‹", 13, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CyclePinned(-1)),
                    )
                    .push(label(
                        format!("{}/{}", index + 1, pins.len()),
                        10,
                        theme::moss(),
                    ))
                    .push(
                        button(label("›", 13, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CyclePinned(1)),
                    );
            }
            bar = bar
                .push(
                    button(label(pinned_label, 11, theme::ink()))
                        .width(Length::Fill)
                        .padding(Padding::from([4, 6]))
                        .style(theme::ghost)
                        .on_press(Message::JumpToPinned(pin.id.clone())),
                )
                .push(
                    button(label("Unpin", 10, theme::moss()))
                        .padding(Padding::from([4, 6]))
                        .style(theme::ghost)
                        .on_press(Message::UnpinMessage(pin.id.clone())),
                );
            Some(
                container(bar)
                    .width(Length::Fill)
                    .padding(Padding::from([6, 22]))
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(theme::sunk_color().into()),
                        border: iced::Border::default().color(theme::rule()).width(1.0),
                        ..iced::widget::container::Style::default()
                    })
                    .into(),
            )
        };

        let body = self.message_list();
        let composer = self.composer_view();

        let mut screen = column![header];
        if let Some(banner) = pinned_banner {
            screen = screen.push(banner);
        }
        screen = screen.push(hr()).push(body).push(composer);

        container(screen.height(Length::Fill))
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::paper)
            .into()
    }

    fn message_list(&self) -> Element<'static, Message> {
        let typing_bubble = self.typing_bubble();
        let only_hidden_system_rows = !self.messages.is_empty()
            && !self.loading_messages
            && !self.has_more
            && self
                .messages
                .iter()
                .all(|message| matches!(message_row_kind(message), MessageRowKind::Hidden));
        if self.messages.is_empty() || only_hidden_system_rows {
            let placeholder = container(
                column![
                    if self.loading_messages {
                        Element::from(label("Loading messages…", 12, theme::moss()))
                    } else {
                        Element::from(reading(
                            "No messages in this conversation yet.",
                            18,
                            theme::ink(),
                        ))
                    },
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Enter sends; Shift+Enter starts a new line.",
                        11,
                        theme::moss()
                    ),
                ]
                .spacing(0),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .padding(24.0);
            return if let Some(typing) = typing_bubble {
                let bottom = container(
                    container(typing)
                        .width(Length::Fill)
                        .max_width(820.0)
                        .padding(Padding {
                            top: 0.0,
                            right: 24.0,
                            bottom: 14.0,
                            left: 24.0,
                        }),
                )
                .width(Length::Fill)
                .center_x(Length::Fill);
                column![placeholder, bottom]
                    .width(Length::Fill)
                    .height(Length::Fill)
                    .into()
            } else {
                placeholder.into()
            };
        }

        let mut content = column![].spacing(0).width(Length::Fill);

        if self.has_more {
            content = content.push(
                container(
                    button(label("Load older messages", 11, theme::moss()))
                        .padding(Padding::from([4, 8]))
                        .style(theme::ghost)
                        .on_press(Message::LoadOlder),
                )
                .width(Length::Fill)
                .center_x(Length::Fill)
                .padding(Padding::from([8, 0])),
            );
        }

        let mut previous_day = String::new();
        let mut previous: Option<&WireMessage> = None;
        let mut previous_sender_key: Option<String> = None;
        let thread_root = self.thread_root.as_deref();
        let selected_chat = self.selected_chat();
        let direct_chat = selected_chat.is_some_and(|chat| chat.kind == "direct");
        let chat_title = selected_chat.map(|chat| chat.title.as_str()).unwrap_or("");

        // Pair split Instagram media+caption rows into one visual bubble while
        // keeping each row's own status/retry state.
        let mut caption_for_media: std::collections::HashMap<String, &WireMessage> =
            std::collections::HashMap::new();
        let mut paired_captions: std::collections::HashSet<String> =
            std::collections::HashSet::new();
        for message in &self.messages {
            if !message.is_linked_caption() {
                continue;
            }
            if let Some(media) = find_media_for_caption(message, &self.messages) {
                if can_pair_media_caption(media, message) {
                    caption_for_media.insert(media.id.clone(), message);
                    paired_captions.insert(message.id.clone());
                }
            }
        }

        for message in &self.messages {
            match thread_root {
                Some(root) => {
                    let in_thread =
                        message.id == root || message.thread_id.as_deref() == Some(root);
                    if !in_thread {
                        continue;
                    }
                }
                None => {
                    if message.thread_id.is_some() {
                        continue;
                    }
                }
            }
            if paired_captions.contains(&message.id) {
                continue;
            }
            let system_row = match message_row_kind(message) {
                MessageRowKind::Hidden => continue,
                MessageRowKind::Bubble => None,
                MessageRowKind::System(activity) => Some(activity),
            };
            let day = day_key(&message.timestamp);
            if day != previous_day {
                previous_day.clone_from(&day);
                content = content.push(day_separator(&message.timestamp));
                previous = None;
                previous_sender_key = None;
            }
            if let Some(activity) = system_row {
                content = content.push(system_activity_divider(&activity, &message.timestamp));
                // A system notice breaks a sender group, matching the other
                // clients' design language and keeping the next bubble labelled.
                previous = None;
                previous_sender_key = None;
                continue;
            }

            let sender_context = SenderContext {
                chat_title,
                direct: direct_chat,
                participants: &self.participants,
                contacts: &self.contacts,
            };
            let sender_key = if message.is_outgoing() {
                message.sender_id.clone()
            } else {
                sender_key(&message.sender_id, message.sender_name(), &sender_context)
            };
            let show_meta = previous.is_none_or(|previous| {
                previous_sender_key.as_deref() != Some(sender_key.as_str())
                    || previous.direction != message.direction
                    || timestamp_gap(&previous.timestamp, &message.timestamp) > 5
            });
            let caption = caption_for_media.get(&message.id).copied();

            content = content.push(self.message_view(message, show_meta, caption));
            previous = Some(message);
            previous_sender_key = Some(sender_key);
        }

        if let Some(typing) = typing_bubble {
            content = content.push(container(typing).width(Length::Fill).padding(Padding {
                top: 6.0,
                right: 0.0,
                bottom: 0.0,
                left: 0.0,
            }));
        }

        let inner = container(content)
            .width(Length::Fill)
            .max_width(820.0)
            .padding(Padding::from([14, 24]));

        scrollable(container(inner).width(Length::Fill).center_x(Length::Fill))
            .id(iced::widget::Id::new("messages"))
            .height(Length::Fill)
            .style(theme::scrollable_style)
            .into()
    }

    /// WhatsApp-style incoming typing bubble shown at the bottom of the message
    /// list, just above the composer. Direct chats show just animated dots;
    /// groups add the sender initials and a name/count label.
    fn typing_bubble(&self) -> Option<Element<'static, Message>> {
        let chat = self.selected_chat()?;
        let user_ids = self.typing_users(&chat.id);
        if user_ids.is_empty() {
            return None;
        }
        let direct = chat.kind == "direct";
        let phase = if self.reduce_motion {
            0.0
        } else {
            current_typing_phase(self.now, self.anim_origin)
        };
        let dots: Element<'static, Message> = canvas(TypingDots {
            phase,
            color: theme::moss(),
        })
        .width(Length::Fixed(42.0))
        .height(Length::Fixed(16.0))
        .into();
        let bubble_style = |_theme: &iced::Theme| iced::widget::container::Style {
            background: Some(theme::bubble_in().into()),
            text_color: Some(theme::ink()),
            border: iced::Border::default().rounded(14),
            ..iced::widget::container::Style::default()
        };

        if direct {
            let bubble = container(dots)
                .padding(Padding::from([8, 13]))
                .style(bubble_style);
            return Some(row![bubble].width(Length::Fill).into());
        }

        let participants = if self.participants_chat.as_deref() == Some(chat.id.as_str()) {
            self.participants.as_slice()
        } else {
            &[]
        };
        let context = SenderContext {
            chat_title: &chat.title,
            direct,
            participants,
            contacts: &self.contacts,
        };
        let mut typers: Vec<(String, String)> = Vec::with_capacity(user_ids.len());
        for user_id in &user_ids {
            let stored_name = self
                .messages
                .iter()
                .rev()
                .filter(|message| message.sender_id == *user_id && !message.is_outgoing())
                .find_map(|message| message.sender_name());
            let name = sender_label(user_id, stored_name, &context);
            typers.push((user_id.clone(), name));
        }
        typers.sort_by(|left, right| {
            left.1
                .to_lowercase()
                .cmp(&right.1.to_lowercase())
                .then_with(|| left.0.cmp(&right.0))
        });
        let names: Vec<String> = typers.iter().map(|(_, name)| name.clone()).collect();
        let label_text = truncate(&typing_label(&names, false), 48);
        let (first_id, first_name) = &typers[0];
        let bubble = container(
            column![
                label(label_text, 11, theme::moss()),
                space().height(Length::Fixed(2.0)),
                dots,
            ]
            .spacing(0),
        )
        .padding(Padding::from([7, 12]))
        .style(bubble_style);
        Some(
            row![initials_avatar(first_name, first_id, 28.0), gap(8), bubble]
                .align_y(Alignment::End)
                .width(Length::Fill)
                .into(),
        )
    }

    fn message_view(
        &self,
        message: &WireMessage,
        show_meta: bool,
        caption: Option<&WireMessage>,
    ) -> Element<'static, Message> {
        let outgoing = message.is_outgoing();
        let system_row = message.kind == "system";
        let outbox_online = self.outbox_can_auto_send();
        let outbox_now = Utc::now();
        let queued_like = outbox::is_queued(message) || outbox::is_uncertain_pending(message);
        let queued_detail =
            queued_like && outbox::outbox_wait_detail_visible(message, outbox_online, outbox_now);
        let selected_chat = self.selected_chat();
        let chat_title = selected_chat.map(|chat| chat.title.as_str()).unwrap_or("");
        let direct_chat = selected_chat.is_some_and(|chat| chat.kind == "direct");
        let chat_source = selected_chat
            .map(|chat| chat.source.as_str())
            .unwrap_or(message.source.as_str());
        let me = self
            .user
            .as_ref()
            .map(|user| user.id.as_str())
            .unwrap_or("you");
        let sender_context = SenderContext {
            chat_title,
            direct: direct_chat,
            participants: &self.participants,
            contacts: &self.contacts,
        };
        let sender_name = if outgoing {
            "You".to_owned()
        } else if direct_chat {
            if chat_title.is_empty() {
                "Them".to_owned()
            } else {
                chat_title.to_owned()
            }
        } else {
            message_sender_label(message, &sender_context)
        };
        let show_sender_avatar = show_meta
            && !outgoing
            && !direct_chat
            && has_sender_identity(message, Some(chat_source));
        // Legacy modes keep using the shared ink/moss/link colours inside both
        // bubbles; YORD's outgoing accent fill gets its own readable ink
        // (mobile's bubbleOutText/metaOut/linkOut).
        let bubble_ink = if outgoing {
            theme::bubble_out_ink()
        } else {
            theme::ink()
        };
        let bubble_muted = if outgoing {
            theme::bubble_out_muted()
        } else {
            theme::moss()
        };
        let bubble_link = if outgoing {
            theme::bubble_out_link()
        } else {
            theme::signal_text()
        };
        let revealed = self.revealed.contains(&message.id);
        let opened = self.view_once_open.contains(&message.id)
            || self.view_once_opened.contains(&message.id);
        let starred = self.is_starred(message);
        let caps = self.capabilities_for_message(message);
        let arrival = self
            .arrivals
            .get(&message.id)
            .map(|animation| animation.interpolate_with(|value| value, self.now))
            .unwrap_or(1.0);

        let mut body = column![].spacing(5).width(Length::Fill);

        if message.reply_to.is_some() || message.reply.is_some() {
            let reply_id = message.reply_to.as_deref();
            let loaded = reply_id.and_then(|reply_id| {
                self.messages
                    .iter()
                    .find(|candidate| candidate.id == reply_id)
            });
            let cached = if loaded.is_none() && message.reply.is_none() {
                reply_id.and_then(|reply_id| self.cache.get_message(reply_id).ok().flatten())
            } else {
                None
            };
            let fetched = if loaded.is_none() && cached.is_none() && message.reply.is_none() {
                reply_id.and_then(|reply_id| self.reply_targets.get(reply_id))
            } else {
                None
            };
            let quote = reply_quote::resolve_reply_quote(message, loaded, cached.as_ref(), fetched);
            if quote.private_reply {
                let mut author = quote.author.clone();
                if let Some(timestamp) = quote.timestamp.as_deref() {
                    let time = format_time(timestamp);
                    if !time.is_empty() {
                        author = format!("{author} · {time}");
                    }
                }
                let card = column![
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(6),
                        private_quote_icon(
                            quote.view_once,
                            quote.media_kind.as_deref().or(quote.source_kind.as_deref()),
                            bubble_muted,
                        ),
                        label(author, 10, bubble_muted),
                    ]
                    .align_y(Alignment::Center),
                    label(quote.snippet.clone(), 11, bubble_ink),
                ]
                .spacing(2)
                .width(Length::Fill);
                let target_message = quote
                    .source_message_id
                    .clone()
                    .or_else(|| quote.target_id.clone());
                if let (Some(chat_id), Some(message_id)) =
                    (quote.source_chat_id.clone(), target_message)
                {
                    let card_button = button(card)
                        .padding(Padding::from([5, 6]))
                        .width(Length::Fill)
                        .style(bubble_ghost(outgoing))
                        .on_press(Message::JumpToPrivateReplySource {
                            chat_id,
                            message_id,
                        });
                    body = body.push(voice_hint(
                        card_button.into(),
                        "Open the quoted message in the group",
                    ));
                } else {
                    body = body.push(
                        container(card)
                            .padding(Padding::from([2, 4]))
                            .width(Length::Fill),
                    );
                }
            } else {
                let mut reply = quote.display_text();
                if let Some(timestamp) = quote.timestamp.as_deref() {
                    let time = format_time(timestamp);
                    if !time.is_empty() {
                        reply = format!("{reply} · {time}");
                    }
                }
                body = body.push(
                    container(
                        row![
                            rule::vertical(2.0).style(theme::rule_line),
                            gap(6),
                            label(reply, 11, bubble_muted),
                        ]
                        .align_y(Alignment::Center),
                    )
                    .padding(Padding::from([2, 0])),
                );
            }
        }

        if !system_row {
            if let Some(thread_id) = &message.thread_id {
                body = body.push(
                    row![
                        chip("Thread reply", theme::moss(), theme::paper_color()),
                        gap(5),
                        button(label("Open thread", 10, bubble_muted))
                            .padding(Padding::from([2, 5]))
                            .style(bubble_ghost(outgoing))
                            .on_press(Message::OpenThread(thread_id.clone())),
                    ]
                    .align_y(Alignment::Center),
                );
            } else if caps.threads {
                let replies = self
                    .messages
                    .iter()
                    .filter(|candidate| candidate.thread_id.as_deref() == Some(message.id.as_str()))
                    .count();
                if replies > 0 {
                    body = body.push(
                        button(label(
                            format!("Thread · {replies} replies"),
                            10,
                            bubble_link,
                        ))
                        .padding(Padding::from([2, 5]))
                        .style(bubble_ghost(outgoing))
                        .on_press(Message::OpenThread(message.id.clone())),
                    );
                }
            }
        }

        if show_meta {
            let status = if outgoing {
                let failed_caption = caption.is_some_and(|caption| caption.is_failed());
                if failed_caption && !message.is_failed() {
                    " · caption failed".to_owned()
                } else if outbox::is_paused(message) {
                    " · Paused".to_owned()
                } else if queued_detail {
                    " · Queued".to_owned()
                } else {
                    format!(" · {}", status_label(&message.status))
                }
            } else {
                String::new()
            };
            let edited = if message.edited_at.is_some() {
                " · edited"
            } else {
                ""
            };
            let starred = if starred { " · starred" } else { "" };
            body = body.push(
                row![
                    medium(sender_name.clone(), 12, bubble_ink),
                    label(
                        format!("  {}", format_time(&message.timestamp)),
                        11,
                        bubble_muted
                    ),
                    label(format!("{status}{edited}{starred}"), 11, bubble_muted),
                ]
                .align_y(Alignment::Center),
            );
        }
        if let Some(expires_at) = &message.expires_at {
            if !message.deleted {
                body = body.push(label(
                    format!("Disappears · {}", expiry_label(expires_at)),
                    10,
                    bubble_link,
                ));
            }
        }

        let incoming_view_once = message.view_once && !message.is_outgoing();
        if message.deleted && !revealed {
            body = body.push(deleted_placeholder(&message.id));
        } else if incoming_view_once && !opened && !revealed && message.viewed_at.is_none() {
            body = body.push(view_once_placeholder(&message.id, message.media.as_ref()));
        } else if incoming_view_once && !opened && !revealed {
            body = body.push(opened_placeholder(&message.id));
        } else {
            if let Some(media) = &message.media {
                if media.kind == "audio" {
                    body = body.push(self.voice_view(message, media));
                } else {
                    body = body.push(self.media_view(message, media, revealed, caption));
                }
                if message.view_once && self.view_once_open.contains(&message.id) {
                    body = body.push(
                        row![
                            button(label("Close once", 10, bubble_muted))
                                .padding(Padding::from([2, 5]))
                                .style(bubble_ghost(outgoing))
                                .on_press(Message::CloseOnce(message.id.clone())),
                            gap(6),
                            label("Closing hides the one-time render.", 10, bubble_muted),
                        ]
                        .align_y(Alignment::Center),
                    );
                }
            }
            if let Some(poll) = &message.poll {
                body = body.push(self.poll_view(message, poll, &caps));
            }
            let display_text = caption
                .map(|caption| caption.text.clone())
                .unwrap_or_else(|| message.text.clone());
            if let Some(value) = display_text {
                let split = reply_quote::split_legacy_quote(&value);
                if let Some(quoted) = split.quote {
                    body = body.push(
                        container(
                            row![
                                rule::vertical(2.0).style(theme::rule_line),
                                gap(6),
                                label(truncate(&quoted.replace('\n', " "), 160), 11, bubble_muted),
                            ]
                            .align_y(Alignment::Center),
                        )
                        .padding(Padding::from([2, 0])),
                    );
                    if !split.body.trim().is_empty() {
                        body = body.push(
                            text(split.body)
                                .size(17.0)
                                .font(reading_font())
                                .color(bubble_ink)
                                .line_height(1.55)
                                .width(Length::Fill)
                                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                        );
                    }
                } else {
                    body = body.push(
                        text(value)
                            .size(17.0)
                            .font(reading_font())
                            .color(bubble_ink)
                            .line_height(1.55)
                            .width(Length::Fill)
                            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                    );
                }
            }
            if message.deleted && revealed {
                body = body.push(label("Revealed from the archived copy.", 10, bubble_muted));
            }
        }

        let mut failed_rows: Vec<(&WireMessage, Option<String>)> = Vec::new();
        if message.is_failed() {
            failed_rows.push((message, message.safe_send_error_detail()));
        }
        if outbox::is_paused(message) {
            body = body.push(label(
                "Paused · unlock or sign in to send",
                11,
                bubble_muted,
            ));
            body = body.push(
                row![quiet_action(
                    "Delete",
                    bubble_muted,
                    outgoing,
                    Message::DeleteFailed(message.id.clone()),
                )]
                .spacing(2)
                .align_y(Alignment::Center),
            );
        } else if queued_like && queued_detail {
            body = body.push(label(
                outbox::waiting_outbox_copy(message),
                11,
                bubble_muted,
            ));
            body = body.push(
                row![
                    quiet_action(
                        "Send now",
                        bubble_muted,
                        outgoing,
                        Message::RetrySend(message.id.clone()),
                    ),
                    quiet_action(
                        "Delete",
                        bubble_muted,
                        outgoing,
                        Message::DeleteFailed(message.id.clone()),
                    ),
                ]
                .spacing(2)
                .align_y(Alignment::Center),
            );
        }
        if let Some(caption) = caption {
            if caption.is_failed() {
                failed_rows.push((caption, caption.safe_send_error_detail()));
            }
        }
        for (failed, detail) in failed_rows {
            if let Some(detail) = detail {
                body = body.push(label(detail, 11, bubble_muted));
            }
            if let Some(retry_error) = self.failed_retry_errors.get(&failed.id) {
                body = body.push(label(retry_error.clone(), 11, theme::danger_color()));
            }
            body = body.push(
                row![
                    quiet_action(
                        "Retry",
                        bubble_muted,
                        outgoing,
                        Message::RetrySend(failed.id.clone()),
                    ),
                    quiet_action(
                        "Delete",
                        bubble_muted,
                        outgoing,
                        Message::DeleteFailed(failed.id.clone()),
                    ),
                ]
                .spacing(2)
                .align_y(Alignment::Center),
            );
        }

        let mut all_reactions = message.reactions.clone();
        if let Some(caption) = caption {
            all_reactions.extend(caption.reactions.clone());
        }
        if !all_reactions.is_empty() {
            let mut counts: Vec<(String, usize)> = Vec::new();
            for reaction in &all_reactions {
                if let Some(entry) = counts
                    .iter_mut()
                    .find(|(emoji, _)| emoji == &reaction.emoji)
                {
                    entry.1 += 1;
                } else {
                    counts.push((reaction.emoji.clone(), 1));
                }
            }
            let mut reaction_row = row![].spacing(6);
            for (emoji, count) in counts {
                reaction_row = reaction_row.push(chip(
                    if count > 1 {
                        format!("{emoji} {count}")
                    } else {
                        emoji
                    },
                    theme::ink(),
                    theme::paper_color(),
                ));
            }
            body = body.push(reaction_row);
        }

        let mut actions = row![].spacing(2).align_y(Alignment::Center);
        if caps.replies && !system_row {
            actions = actions.push(quiet_action(
                "Reply",
                bubble_muted,
                outgoing,
                Message::Reply(message.id.clone()),
            ));
        }
        if self.can_reply_privately_for(message, &caps) && !outgoing && !system_row {
            actions = actions.push(voice_hint(
                button(label("Reply privately", 11, bubble_muted))
                    .padding(Padding::from([4, 6]))
                    .style(bubble_ghost(outgoing))
                    .on_press(Message::ReplyPrivately(message.id.clone()))
                    .into(),
                "Reply to this group message in a private chat",
            ));
        }
        if caps.threads && message.thread_id.is_none() && !system_row {
            actions = actions.push(quiet_action(
                "Reply in thread",
                bubble_muted,
                outgoing,
                Message::OpenThread(message.id.clone()),
            ));
        }
        if outgoing
            && !system_row
            && !message.deleted
            && message.text.is_some()
            && caps.edits
            && !message.is_failed()
            && !outbox::is_queued(message)
            && !outbox::is_paused(message)
        {
            actions = actions.push(quiet_action(
                "Edit",
                bubble_muted,
                outgoing,
                Message::Edit(message.id.clone()),
            ));
        }
        if outgoing
            && !system_row
            && !message.deleted
            && caps.deletes
            && !message.is_failed()
            && !outbox::is_queued(message)
            && !outbox::is_paused(message)
        {
            actions = actions.push(quiet_action(
                "Delete",
                bubble_muted,
                outgoing,
                Message::RequestConfirm(Confirm::DeleteMessage {
                    message_id: message.id.clone(),
                    view_once: message.view_once,
                }),
            ));
        }
        if message.text.is_some() && !message.deleted && !system_row {
            actions = actions.push(quiet_action(
                "Copy",
                bubble_muted,
                outgoing,
                Message::CopyText(message.text.clone().unwrap_or_default()),
            ));
        }
        let share_text_source = caption
            .and_then(|caption| caption.text.as_deref())
            .or(message.text.as_deref());
        if let Some(payload) = if system_row {
            None
        } else {
            self.share_payload_for_message(message, caption)
        } {
            actions = actions.push(share_quiet_action(
                "Share",
                bubble_muted,
                outgoing,
                Message::Share(payload),
                "Copy this item with chat context and link to share",
            ));
        }
        if let Some(url) = share_text_source.and_then(share::first_link) {
            if let Some(payload) = if system_row {
                None
            } else {
                self.share_payload_for_link(message, &url)
            } {
                actions = actions.push(share_quiet_action(
                    "Share link",
                    bubble_muted,
                    outgoing,
                    Message::Share(payload),
                    "Copy this link to share",
                ));
            }
        }
        if !message.deleted && !system_row {
            actions = actions.push(quiet_action(
                if starred { "Unstar" } else { "Star" },
                bubble_muted,
                outgoing,
                Message::ToggleStar(message.id.clone()),
            ));
        }
        let pinned = message.is_pinned_at(Utc::now());
        if caps.pin && message.can_pin() && !sync::is_optimistic(message) {
            if pinned {
                actions = actions.push(quiet_action(
                    "Unpin",
                    bubble_muted,
                    outgoing,
                    Message::UnpinMessage(message.id.clone()),
                ));
            } else {
                actions = actions.push(quiet_action(
                    "Pin to chat",
                    bubble_muted,
                    outgoing,
                    Message::TogglePinPicker(message.id.clone()),
                ));
            }
        }
        if caps.reactions && !message.deleted && !system_row {
            actions = actions.push(quiet_action(
                "React",
                bubble_muted,
                outgoing,
                Message::ToggleReactionPicker(message.id.clone()),
            ));
        }
        if let Some(poll) = &message.poll {
            let is_mine = outgoing || message.sender_id == me;
            let poll_source = self
                .chats
                .iter()
                .find(|entry| entry.chat.id == message.chat_id)
                .map(|entry| entry.chat.source.as_str())
                .unwrap_or(message.source.as_str());
            if poll_can_close(poll, &caps, is_mine, poll_source, Utc::now()) {
                actions = actions.push(quiet_action(
                    "Close poll",
                    bubble_muted,
                    outgoing,
                    Message::ClosePoll(message.id.clone()),
                ));
            }
        }
        if !system_row {
            body = body.push(actions);
        }

        if !system_row && self.reaction_picker.as_deref() == Some(message.id.as_str()) {
            let mut picker = row![].spacing(3).align_y(Alignment::Center);
            for emoji in self.custom_quick_emojis() {
                picker = picker.push(
                    button(label(emoji.clone(), 13, bubble_ink))
                        .padding(Padding::from([2, 5]))
                        .style(bubble_ghost(outgoing))
                        .on_press(Message::React {
                            message_id: message.id.clone(),
                            emoji,
                        }),
                );
            }
            body = body.push(picker);
        }
        if !system_row
            && !pinned
            && caps.pin
            && message.can_pin()
            && !sync::is_optimistic(message)
            && self.pin_picker.as_deref() == Some(message.id.as_str())
        {
            let mut picker = row![label("Pin for", 10, bubble_muted)]
                .spacing(3)
                .align_y(Alignment::Center);
            for (seconds, name) in PIN_DURATIONS {
                let label_text = if seconds == PIN_DEFAULT_DURATION_SECONDS {
                    format!("{name} (default)")
                } else {
                    name.to_owned()
                };
                picker = picker.push(
                    button(label(label_text, 10, bubble_ink))
                        .padding(Padding::from([2, 5]))
                        .style(bubble_ghost(outgoing))
                        .on_press(Message::PinMessage {
                            message_id: message.id.clone(),
                            duration_seconds: seconds,
                        }),
                );
            }
            body = body.push(picker);
        }

        let background = if outgoing {
            Some(theme::bubble_out())
        } else {
            Some(theme::bubble_in())
        };
        let text_color = bubble_ink;
        let mentions_me = !outgoing && self.message_mentions_me(message);
        let highlighted = self.highlight_message_id.as_deref() == Some(message.id.as_str());
        let bubble_border = if highlighted {
            iced::Border::default()
                .color(theme::signal())
                .width(2)
                .rounded(4)
        } else if mentions_me {
            iced::Border::default()
                .color(theme::signal())
                .width(1)
                .rounded(2)
        } else {
            iced::Border::default().rounded(2)
        };

        let bubble = container(body)
            .width(Length::Fill)
            .padding(Padding {
                top: 7.0 + (1.0 - arrival) * 5.0,
                right: 12.0,
                bottom: 7.0,
                left: 12.0,
            })
            .style(move |_theme| iced::widget::container::Style {
                background: background.map(|color| {
                    Color {
                        a: color.a * (0.35 + 0.65 * arrival),
                        ..color
                    }
                    .into()
                }),
                text_color: Some(Color {
                    a: text_color.a * arrival,
                    ..text_color
                }),
                border: bubble_border,
                ..iced::widget::container::Style::default()
            });
        if show_sender_avatar {
            row![
                initials_avatar(&sender_name, &message.sender_id, 28.0),
                gap(8),
                bubble,
            ]
            .align_y(Alignment::Start)
            .width(Length::Fill)
            .into()
        } else {
            bubble.into()
        }
    }

    fn media_share_control(
        &self,
        message: &WireMessage,
        media: &MediaRef,
        caption: Option<&WireMessage>,
    ) -> Option<Element<'static, Message>> {
        let caption_text = caption
            .and_then(|caption| caption.text.as_deref())
            .or(message.text.as_deref());
        let payload = self.share_payload_for_media(message, media, caption_text)?;
        let outgoing = message.is_outgoing();
        let color = if outgoing {
            theme::bubble_out_muted()
        } else {
            theme::moss()
        };
        Some(
            row![
                space().width(Length::Fill),
                share_quiet_action(
                    "Share",
                    color,
                    outgoing,
                    Message::Share(payload),
                    "Copy attachment details, chat context and link to share",
                ),
            ]
            .align_y(Alignment::Center)
            .into(),
        )
    }

    fn media_view(
        &self,
        message: &WireMessage,
        media: &MediaRef,
        revealed: bool,
        caption: Option<&WireMessage>,
    ) -> Element<'static, Message> {
        if !matches!(media.kind.as_str(), "image" | "sticker")
            || !media.mime_type.starts_with("image/")
        {
            let share = self.media_share_control(message, media, caption);
            return with_share_row(media_placeholder(media), share);
        }

        let is_view_once = message.view_once;
        let opened = self.view_once_open.contains(&message.id) || revealed;
        if is_view_once && !opened && !message.is_outgoing() {
            let share = self.media_share_control(message, media, caption);
            return with_share_row(view_once_placeholder(&message.id, Some(media)), share);
        }

        let opacity = self
            .view_once_reveal
            .get(&message.id)
            .map(|animation| animation.interpolate_with(|value| value, self.now))
            .unwrap_or(1.0);

        let (width, height) = image_size(media);
        let loading_height = height.clamp(96.0, 220.0);
        let card: Element<'static, Message> = match self.media.get(&media.id) {
            Some(MediaState::Ready(handle)) | Some(MediaState::Thumb(handle)) => {
                image(handle.clone())
                    .width(Length::Fixed(width))
                    .height(Length::Fixed(height))
                    .content_fit(ContentFit::Cover)
                    .opacity(opacity)
                    .into()
            }
            Some(MediaState::Loading) | None => container(
                column![label(
                    if media.thumbnail_available {
                        "Loading image…"
                    } else {
                        "Receiving image…"
                    },
                    11,
                    theme::moss()
                )
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),]
                .spacing(0),
            )
            .width(Length::Fill)
            .max_width(width)
            .height(Length::Fixed(loading_height))
            .padding(8.0)
            .clip(true)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::rule().into()),
                border: iced::Border::default().rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into(),
            Some(MediaState::Gone(text)) => media_unavailable_card(media, true, text),
            Some(MediaState::Failed(text)) => media_unavailable_card(media, false, text),
        };
        let share = self.media_share_control(message, media, caption);
        with_share_row(card, share)
    }

    fn poll_view(
        &self,
        message: &WireMessage,
        poll: &Poll,
        caps: &Capabilities,
    ) -> Element<'static, Message> {
        let now = Utc::now();
        let me = self
            .user
            .as_ref()
            .map(|user| user.id.as_str())
            .unwrap_or("you");
        let my_votes = poll.voted_option_ids(me);
        // Native polls ride the ordinary vote endpoint now, but only a bridge
        // that is the account owner's own client can cast a real ballot. Local
        // polls are a plain message and depend on the local-poll capability.
        let chat = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id)
            .map(|entry| &entry.chat);
        let chat_source = chat
            .map(|chat| chat.source.as_str())
            .unwrap_or(message.source.as_str());
        // Mirror the server gate: WhatsApp (paired account or legacy bridge
        // session) can vote; an account-backed Instagram user session needs
        // native_polls; other sources stay read-only. Account inference adopts
        // the one connected account of the source for legacy chats.
        let account_backed = chat
            .map(|chat| self.account_for_chat(chat).is_some())
            .unwrap_or_else(|| message.account_id.is_some());
        let remote_ids_ok = chat
            .and_then(|chat| chat.remote_id.as_deref())
            .is_none_or(|remote| !remote.trim().is_empty());
        let voting_enabled = if poll.native {
            remote_ids_ok && can_vote_native_poll(caps, chat_source, account_backed)
        } else {
            caps.local_polls
        };
        let affordance = poll_vote_affordance(poll, me, voting_enabled, chat_source, now);
        let accepting_votes = affordance != PollVoteAffordance::ReadOnly;
        let is_mine = message.is_outgoing() || message.sender_id == me;
        let can_close = poll_can_close(poll, caps, is_mine, chat_source, now);
        let tally = poll_tally(poll);
        let shape = poll_choice_shape(poll);
        let unknown_voter = "Unknown voter";
        let lookup = |id: &str| -> Option<String> {
            self.contacts
                .iter()
                .find(|contact| contact.id == id)
                .and_then(|contact| valid_display_name(contact.name.as_deref()))
                .or_else(|| {
                    self.participants
                        .iter()
                        .find(|participant| participant.id == id)
                        .and_then(|participant| valid_display_name(participant.name.as_deref()))
                })
        };
        let lookup_ref: Option<&dyn Fn(&str) -> Option<String>> = Some(&lookup);
        let selected: Vec<String> = self
            .poll_selections
            .get(&message.id)
            .map(|set| set.iter().cloned().collect())
            .unwrap_or_else(|| my_votes.clone());
        let rows = poll_option_rows(poll, &tally, &selected, unknown_voter, 3, lookup_ref);
        let submitting = self.poll_busy;
        // A native single-choice poll is one tap, like the network's app; the
        // others keep an explicit submit so a multi-select can be finished.
        let instant = accepting_votes && poll.native && !poll.multiple;
        let changed = !same_ballot(&selected, &my_votes);
        let removing = !my_votes.is_empty() && selected.is_empty();

        let mut card = column![row![
            text(poll.question.clone())
                .size(16.0)
                .font(ui_semibold())
                .color(theme::ink())
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
            chip(
                poll.state_label_for(chat_source, now),
                theme::moss(),
                theme::wash(),
            ),
        ]
        .align_y(Alignment::Start)
        .spacing(6),]
        .spacing(6)
        .width(Length::Fill);
        if accepting_votes {
            card = card.push(label(poll_prompt(poll), 10, theme::moss()));
        }

        for row in &rows {
            let checked = row.checked;
            let marker = poll_choice_marker(shape, checked, accepting_votes);
            let mut content_row = row![
                marker,
                gap(8),
                text(row.text.clone())
                    .size(14.0)
                    .font(if checked { ui_semibold() } else { ui_font() })
                    .color(theme::ink())
                    .width(Length::Fill)
                    .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                gap(6),
            ]
            .align_y(Alignment::Center);
            if !row.avatars.is_empty() {
                let mut stack = row![].spacing(2).align_y(Alignment::Center);
                for avatar in &row.avatars {
                    stack = stack.push(initials_avatar(&avatar.label, &avatar.id, 20.0));
                }
                content_row = content_row.push(stack);
                content_row = content_row.push(gap(4));
            }
            content_row = content_row.push(label(
                row.count_label.clone(),
                12,
                if row.count > 0 && tally.known {
                    theme::ink()
                } else {
                    theme::moss()
                },
            ));
            let row_content = content_row
                .width(Length::Fill)
                .padding(Padding::from([8, 8]));
            if accepting_votes {
                card = card.push(
                    button(row_content)
                        .width(Length::Fill)
                        .padding(Padding::from([0, 0]))
                        .style(theme::poll_option(checked))
                        .on_press_maybe((!submitting).then(|| Message::PollSelect {
                            message_id: message.id.clone(),
                            option_id: row.id.clone(),
                        })),
                );
            } else {
                // Results only: a plain row, deliberately not a button, so it
                // cannot read as tappable.
                card = card.push(container(row_content).width(Length::Fill));
            }
        }

        let can_view_votes = poll_known_voter_count(poll) > 0;
        let expiry = poll_expiry_text(poll, chat_source, now);
        let hint = poll_hint(poll, affordance, chat_source, now);
        let mut footer = row![].align_y(Alignment::Center).spacing(8);
        if can_view_votes {
            footer = footer.push(
                button(label(
                    poll_votes_link_label(&tally),
                    11,
                    theme::signal_text(),
                ))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::TogglePollVotes(message.id.clone())),
            );
        } else {
            footer = footer.push(label(poll_votes_label(&tally), 11, theme::moss()));
        }
        footer = footer.push(space().width(Length::Fill));
        if !expiry.is_empty() {
            footer = footer.push(label(expiry, 10, theme::moss()));
        }
        if submitting {
            footer = footer.push(label("Saving…", 10, theme::moss()));
        } else if let Some(hint) = hint {
            footer = footer.push(label(hint, 10, theme::moss()));
        }
        card = card.push(footer);

        if accepting_votes && !instant && changed {
            let action_label = if submitting {
                "Saving…"
            } else if removing {
                "Remove vote"
            } else {
                "Vote"
            };
            card = card.push(
                button(label(action_label, 11, theme::signal_ink()))
                    .padding(Padding::from([5, 10]))
                    .style(theme::primary)
                    .on_press_maybe((!submitting).then(|| Message::SubmitVote(message.id.clone()))),
            );
        }
        if can_close {
            card = card.push(
                button(label(
                    if self.poll_busy {
                        "Closing…"
                    } else {
                        "Close poll"
                    },
                    11,
                    theme::moss(),
                ))
                .padding(Padding::from([4, 7]))
                .style(theme::ghost)
                .on_press_maybe((!self.poll_busy).then(|| Message::ClosePoll(message.id.clone()))),
            );
        }
        if let Some(payload) = self.share_payload_for_poll(message, poll) {
            card = card.push(share_ghost_button(
                "Share poll",
                theme::moss(),
                Message::Share(payload),
                "Copy the poll question and options to share",
            ));
        }

        if self.poll_votes_open.as_deref() == Some(message.id.as_str()) && can_view_votes {
            let mut panel = column![
                row![
                    medium("Votes", 13, theme::ink()),
                    space().width(Length::Fill),
                    button(label("Close", 10, theme::moss()))
                        .padding(Padding::from([2, 4]))
                        .style(theme::ghost)
                        .on_press(Message::TogglePollVotes(message.id.clone())),
                ]
                .align_y(Alignment::Center),
                label(truncate(&poll.question, 120), 10, theme::moss()),
            ]
            .spacing(6)
            .width(Length::Fill);
            for option in &poll.options {
                let voters = voters_for_option(poll, &option.id);
                if voters.is_empty() {
                    continue;
                }
                let count = tally
                    .counts
                    .iter()
                    .find(|(id, _)| id == &option.id)
                    .map(|(_, count)| *count)
                    .unwrap_or(0);
                panel = panel.push(
                    row![
                        text(option.text.clone())
                            .size(12.0)
                            .font(ui_medium())
                            .color(theme::ink())
                            .width(Length::Fill)
                            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                        label(poll_count_label(count, &tally), 10, theme::moss()),
                    ]
                    .align_y(Alignment::Center)
                    .spacing(6),
                );
                for voter in &voters {
                    let voter_label = poll_voter_label(voter, unknown_voter);
                    panel = panel.push(
                        row![
                            initials_avatar(&voter_label, &voter.id, 26.0),
                            gap(8),
                            label(voter_label, 11, theme::ink()),
                        ]
                        .align_y(Alignment::Center),
                    );
                }
            }
            card = card.push(
                container(panel)
                    .width(Length::Fill)
                    .padding(Padding::from([8, 10]))
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(theme::paper_color().into()),
                        border: iced::Border::default()
                            .color(theme::rule())
                            .width(1)
                            .rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
            );
        }

        container(card)
            .width(Length::Fill)
            .padding(Padding::from([10, 12]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::raised_color().into()),
                border: iced::Border::default()
                    .color(theme::rule())
                    .width(1.0)
                    .rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    fn voice_view(&self, message: &WireMessage, media: &MediaRef) -> Element<'static, Message> {
        let state = self.voice_playback.get(&media.id);
        let playing = state.is_some_and(VoicePlayback::is_playing);
        let loading = matches!(state, Some(VoicePlayback::Loading));
        let failed = match state {
            Some(VoicePlayback::Failed(error)) => Some(error.clone()),
            _ => None,
        };
        let clock = match state {
            Some(VoicePlayback::Ready(ready)) => Some(ready.clock),
            _ => None,
        };
        let duration_ms = clock
            .map(|clock| clock.duration_ms)
            .filter(|duration| *duration > 0)
            .or(media.duration_ms)
            .unwrap_or(0);
        let position_ms = clock
            .map(|clock| clock.position_ms)
            .unwrap_or(0)
            .min(duration_ms);
        let progress = state.map(VoicePlayback::progress).unwrap_or(0.0);
        let duration = if duration_ms > 0 {
            duration_label(duration_ms)
        } else {
            "Voice note".to_owned()
        };
        let time_label = if duration_ms > 0 {
            format!(
                "{} / {}",
                voice::format_clock(position_ms),
                voice::format_clock(duration_ms)
            )
        } else {
            "Voice note".to_owned()
        };
        let peaks = waveform_peaks(message, media);
        let open = self.transcripts.contains(&message.id);
        let downloaded = self.voice_downloads.get(&media.id).cloned();
        let can_transcribe = voice_can_transcribe(message);
        let transcript_state = if can_transcribe {
            voice_transcript_view_state(
                message,
                media,
                self.voice_transcript_states.get(&message.id),
            )
        } else {
            VoiceTranscriptViewState::Idle
        };

        let play_label = if loading {
            "Loading…"
        } else if playing {
            "Pause"
        } else if failed.is_some() {
            "Retry"
        } else {
            "Play"
        };
        let play_button = button(label(play_label, 10, theme::signal_ink()))
            .padding(Padding::from([5, 10]))
            .style(theme::primary)
            .on_press_maybe((!loading).then(|| Message::VoicePlay(media.id.clone())));

        let waveform = Waveform::<Message> {
            peaks,
            progress,
            color: theme::signal(),
            paused: clock.is_some() && !playing,
            on_seek: clock.map(|_| {
                let media_id = media.id.clone();
                Box::new(move |fraction: f32| Message::VoiceSeek {
                    media_id: media_id.clone(),
                    fraction,
                }) as Box<dyn Fn(f32) -> Message>
            }),
        };

        let helper = if let Some(error) = failed.as_deref() {
            label(error.to_owned(), 9, theme::danger_color())
        } else if loading {
            label("Preparing voice note…", 9, theme::moss())
        } else if playing {
            label("Playing · click the waveform to seek.", 9, theme::moss())
        } else if position_ms > 0 {
            label("Paused · click the waveform to seek.", 9, theme::moss())
        } else if downloaded.is_some() {
            label("Downloaded.", 9, theme::moss())
        } else {
            label("Play inline, or download as a file.", 9, theme::moss())
        };

        let mut card = column![
            row![
                medium("Voice note", 12, theme::ink()),
                space().width(Length::Fill),
                label(duration, 11, theme::moss()),
                if message.view_once {
                    Element::from(chip("View once", theme::signal_text(), theme::wash()))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center)
            .spacing(5),
            space().height(Length::Fixed(5.0)),
            row![
                play_button,
                gap(8),
                Element::from(
                    canvas(waveform)
                        .width(Length::Fill)
                        .height(Length::Fixed(34.0)),
                ),
                gap(8),
                label(time_label, 10, theme::ink()),
            ]
            .align_y(Alignment::Center)
            .spacing(0),
            space().height(Length::Fixed(4.0)),
            row![
                helper,
                space().width(Length::Fill),
                if let Some(path) = downloaded {
                    Element::from(label(truncate(&path, 28), 9, theme::moss()))
                } else {
                    Element::from(
                        button(label("Download", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::DownloadVoice(media.id.clone())),
                    )
                },
                if let Some(payload) = self.share_payload_for_media(message, media, None) {
                    share_ghost_button(
                        "Share",
                        theme::moss(),
                        Message::Share(payload),
                        "Copy voice note details, chat context and link to share",
                    )
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center),
        ]
        .spacing(0)
        .width(Length::Fill);

        match transcript_state {
            VoiceTranscriptViewState::Ready(content) => {
                card = card.push(
                    row![
                        chip("Machine-generated", theme::signal_text(), theme::wash()),
                        space().width(Length::Fill),
                        voice_hint(
                            button(label(
                                if open {
                                    "Hide transcript"
                                } else {
                                    "Show transcript"
                                },
                                10,
                                theme::moss(),
                            ))
                            .height(Length::Fixed(40.0))
                            .padding(Padding::from([0, 10]))
                            .style(theme::ghost)
                            .on_press(Message::ToggleTranscript(message.id.clone()))
                            .into(),
                            if open {
                                "Collapse the transcript"
                            } else {
                                "Show the machine-generated transcript"
                            },
                        ),
                    ]
                    .align_y(Alignment::Center)
                    .spacing(4),
                );
                if open {
                    let transcript_text = content.clone();
                    let share_transcript = self
                        .share_payload_for_transcript(message, &transcript_text)
                        .map(Message::Share)
                        .unwrap_or(Message::ShareUnavailable);
                    card = card.push(
                        container(
                            column![
                                text(transcript_text.clone())
                                    .size(12)
                                    .font(ui_font())
                                    .color(theme::ink())
                                    .width(Length::Fill)
                                    .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                                row![
                                    label(
                                        "Machine-generated · check important details.",
                                        9,
                                        theme::moss(),
                                    ),
                                    space().width(Length::Fill),
                                    voice_hint(
                                        button(label("Copy", 10, theme::moss()))
                                            .height(Length::Fixed(40.0))
                                            .padding(Padding::from([0, 10]))
                                            .style(theme::ghost)
                                            .on_press(Message::CopyText(transcript_text.clone()))
                                            .into(),
                                        "Copy transcript",
                                    ),
                                    gap(4),
                                    voice_hint(
                                        button(label("Share", 10, theme::moss()))
                                            .height(Length::Fixed(40.0))
                                            .padding(Padding::from([0, 10]))
                                            .style(theme::ghost)
                                            .on_press(share_transcript)
                                            .into(),
                                        "Copy transcript with chat context and link to share",
                                    ),
                                ]
                                .align_y(Alignment::Center)
                                .spacing(0),
                            ]
                            .spacing(2)
                            .width(Length::Fill),
                        )
                        .width(Length::Fill)
                        .padding(Padding::from([5, 7]))
                        .style(|_theme| iced::widget::container::Style {
                            background: Some(theme::paper_color().into()),
                            border: iced::Border::default().rounded(2),
                            ..iced::widget::container::Style::default()
                        }),
                    );
                }
            }
            VoiceTranscriptViewState::Idle if can_transcribe => {
                card = card.push(voice_hint(
                    button(label("Transcribe", 10, theme::signal_text()))
                        .height(Length::Fixed(40.0))
                        .padding(Padding::from([0, 12]))
                        .style(theme::secondary)
                        .on_press(Message::TranscribeVoice(message.id.clone()))
                        .into(),
                    "Generate a machine transcript for this voice note",
                ));
            }
            VoiceTranscriptViewState::Idle => {}
            VoiceTranscriptViewState::Pending => {
                let phase = if self.reduce_motion {
                    0.5
                } else {
                    self.now
                        .saturating_duration_since(self.anim_origin)
                        .as_secs_f32()
                        * 3.2
                };
                card = card.push(
                    row![
                        canvas(TypingDots {
                            phase,
                            color: theme::moss(),
                        })
                        .width(Length::Fixed(22.0))
                        .height(Length::Fixed(12.0)),
                        gap(4),
                        label("Transcribing…", 10, theme::moss()),
                        space().width(Length::Fill),
                        label("Machine transcript in progress", 9, theme::moss()),
                    ]
                    .align_y(Alignment::Center),
                );
            }
            VoiceTranscriptViewState::Failed {
                message: error,
                retryable,
            } => {
                let mut failure_row = row![text(error)
                    .size(10)
                    .font(ui_font())
                    .color(theme::danger_color())
                    .width(Length::Fill)
                    .wrapping(iced::widget::text::Wrapping::WordOrGlyph)]
                .align_y(Alignment::Center);
                if retryable {
                    failure_row = failure_row.push(voice_hint(
                        button(label("Retry", 10, theme::moss()))
                            .height(Length::Fixed(40.0))
                            .padding(Padding::from([0, 10]))
                            .style(theme::ghost)
                            .on_press(Message::TranscribeVoice(message.id.clone()))
                            .into(),
                        "Try transcribing this voice note again",
                    ));
                }
                card = card.push(failure_row);
            }
            VoiceTranscriptViewState::Unavailable { message: error } => {
                card = card.push(
                    text(error)
                        .size(10)
                        .font(ui_font())
                        .color(theme::moss())
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                );
            }
        }

        container(card)
            .width(Length::Fixed(360.0))
            .padding(Padding::from([9, 10]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::raised_color().into()),
                border: iced::Border::default()
                    .color(theme::rule())
                    .width(1.0)
                    .rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    fn composer_view(&self) -> Element<'_, Message> {
        let caps = self.selected_capabilities();
        let selected_chat = self.selected_chat().cloned();
        let account_backed = selected_chat
            .as_ref()
            .and_then(|chat| chat.account_id.as_deref())
            .is_some();
        let chat_native_polls = selected_chat.as_ref().and_then(|chat| chat.native_polls);
        let chat_source_owned = selected_chat
            .as_ref()
            .map(|chat| chat.source.clone())
            .unwrap_or_else(|| "local".to_owned());
        let chat_source = chat_source_owned.as_str();
        let can_mention_all = chat_source == "whatsapp"
            && selected_chat
                .as_ref()
                .is_some_and(|chat| chat.kind == "group");
        let can_create_poll =
            can_create_poll_in_chat(&caps, account_backed, chat_native_polls, chat_source);
        let poll_read_only = caps.poll_creation_read_only();
        let mut content = column![].spacing(7).width(Length::Fill);

        if self.poll_form.is_some() {
            content = content.push(self.poll_form_view());
        }

        if let Some(root) = &self.thread_root {
            content = content.push(
                container(
                    row![
                        chip("Thread", theme::signal_ink(), theme::signal()),
                        gap(6),
                        label("Your message will be a thread reply.", 10, theme::moss()),
                        space().width(Length::Fill),
                        button(label("Back to channel", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CloseThread),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([4, 7]))
                .style(theme::paper_raised),
            );
            let _ = root;
        }

        if let Some(draft) = &self.pending_private_reply {
            let icon = private_quote_icon(
                draft.source_view_once,
                draft
                    .source_media_kind
                    .as_deref()
                    .or(Some(draft.source_kind.as_str())),
                theme::moss(),
            );
            content = content.push(
                container(
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(8),
                        icon,
                        column![
                            label(truncate(&draft.author_label(), 80), 11, theme::ink()),
                            label(truncate(&draft.snippet(), 90), 11, theme::moss()),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                        voice_hint(
                            button(label("Cancel", 10, theme::moss()))
                                .padding(Padding::from([2, 5]))
                                .style(theme::ghost)
                                .on_press(Message::CancelPrivateReply)
                                .into(),
                            "Cancel private reply",
                        ),
                    ]
                    .spacing(4)
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::wash().into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        if let Some(reply) = &self.reply_to {
            content = content.push(
                container(
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(8),
                        column![
                            label("Replying to", 10, theme::moss()),
                            label(
                                truncate(reply.text.as_deref().unwrap_or("Attachment"), 90),
                                11,
                                theme::ink()
                            ),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                        button(label("Cancel", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CancelReply),
                    ]
                    .spacing(4)
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::wash().into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        if let Some(editing) = &self.editing {
            content = content.push(
                container(
                    row![
                        label("Editing a message", 11, theme::ink()),
                        space().width(Length::Fill),
                        button(label("Cancel", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CancelEdit),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::wash().into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
            let _ = editing;
        }

        if let Some((file_name, progress)) = &self.uploading {
            content = content.push(
                column![
                    row![
                        label(format!("Uploading {file_name}"), 11, theme::ink()),
                        space().width(Length::Fill),
                        label(
                            format!("{}%", (progress * 100.0).round() as u32),
                            10,
                            theme::moss()
                        ),
                    ],
                    space().height(Length::Fixed(4.0)),
                    progress_bar(0.0..=1.0, *progress)
                        .girth(Length::Fixed(3.0))
                        .style(theme::progress),
                ]
                .spacing(0),
            );
        } else if let Some(media) = &self.pending_attachment {
            content = content.push(
                container(
                    row![
                        label(
                            format!(
                                "Attached · {}",
                                media.file_name.as_deref().unwrap_or("file")
                            ),
                            11,
                            theme::ink()
                        ),
                        space().width(Length::Fill),
                        button(label("Remove", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::ClearAttachment),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::paper_color().into()),
                    border: iced::Border::default()
                        .color(theme::rule())
                        .width(1.0)
                        .rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        let editor = text_editor(&self.composer)
            .id(iced::widget::Id::new("composer"))
            .placeholder("Write a message…")
            .on_action(Message::ComposerAction)
            .padding(10.0)
            .height(Length::Fixed(self.composer_height()))
            .size(16.0)
            .font(reading_font())
            .style(theme::editor);

        content = content.push(editor);

        if self.mention_picker_open {
            let mut picker = row![].spacing(4).align_y(Alignment::Center);
            if self.participants_loading {
                picker = picker.push(label("Loading members…", 10, theme::moss()));
            } else {
                if can_mention_all {
                    picker = picker.push(
                        button(label("@all", 11, theme::signal_text()))
                            .padding(Padding::from([3, 6]))
                            .style(theme::ghost)
                            .on_press(Message::InsertMentionAll),
                    );
                }
                for (participant, name) in self
                    .participants
                    .iter()
                    .filter_map(|participant| {
                        participant.mention_name().map(|name| (participant, name))
                    })
                    .take(12)
                {
                    picker = picker.push(
                        button(label(format!("@{name}"), 11, theme::ink()))
                            .padding(Padding::from([3, 6]))
                            .style(theme::ghost)
                            .on_press(Message::InsertMention {
                                participant: participant.clone(),
                            }),
                    );
                }
                if self.participants.is_empty() && !can_mention_all {
                    picker = picker.push(label("No members found.", 10, theme::moss()));
                }
            }
            picker = picker.push(
                button(label("Close", 10, theme::moss()))
                    .padding(Padding::from([3, 6]))
                    .style(theme::ghost)
                    .on_press(Message::ToggleMentionPicker),
            );
            content = content.push(
                container(picker.wrap())
                    .width(Length::Fill)
                    .padding(Padding::from([5, 8]))
                    .style(theme::paper_raised),
            );
        }

        if self.attach_open {
            content = content.push(
                row![
                    text_input("Path to a file", &self.attach_path)
                        .on_input(Message::AttachmentPathChanged)
                        .on_submit(Message::AddAttachment)
                        .padding(7.0)
                        .size(12.0)
                        .font(ui_font())
                        .style(theme::field)
                        .width(Length::Fill),
                    gap(6),
                    button(label("Attach file", 11, theme::signal_ink()))
                        .padding(Padding::from([6, 9]))
                        .style(theme::primary)
                        .on_press(Message::AddAttachment),
                    gap(4),
                    button(label("Cancel", 11, theme::moss()))
                        .padding(Padding::from([6, 8]))
                        .style(theme::ghost)
                        .on_press(Message::ToggleAttach),
                ]
                .align_y(Alignment::Center),
            );
        }

        let mut footer_bits = row![].spacing(2).align_y(Alignment::Center);
        if caps.can_send_media() {
            footer_bits = footer_bits.push(
                button(label("Attach", 11, theme::moss()))
                    .padding(Padding::from([4, 7]))
                    .style(theme::ghost)
                    .on_press(Message::ToggleAttach),
            );
        }
        if self.pending_mention_all || !self.pending_mentions.is_empty() {
            let mut names: Vec<String> = self
                .pending_mentions
                .iter()
                .map(|participant| format!("@{}", participant.display_name()))
                .collect();
            if self.pending_mention_all {
                names.push("@all".to_owned());
            }
            footer_bits = footer_bits.push(label(
                format!("Mentions: {}", names.join(" ")),
                10,
                theme::moss(),
            ));
        }
        if caps.mentions {
            footer_bits = footer_bits.push(
                button(label(
                    if self.mention_picker_open {
                        "Close mentions"
                    } else {
                        "Mention"
                    },
                    11,
                    if self.mention_picker_open {
                        theme::signal_text()
                    } else {
                        theme::moss()
                    },
                ))
                .padding(Padding::from([4, 7]))
                .style(theme::ghost)
                .on_press(Message::ToggleMentionPicker),
            );
        }
        if caps.voice {
            footer_bits = footer_bits.push(
                button(label("Voice file", 11, theme::moss()))
                    .padding(Padding::from([4, 7]))
                    .style(theme::ghost)
                    .on_press(Message::ToggleAttach),
            );
        }
        if caps.media {
            footer_bits = footer_bits.push(
                button(label(
                    if self.view_once {
                        "View once · on"
                    } else {
                        "View once"
                    },
                    11,
                    if self.view_once {
                        theme::signal_text()
                    } else {
                        theme::moss()
                    },
                ))
                .padding(Padding::from([4, 7]))
                .style(theme::ghost)
                .on_press(Message::ToggleViewOnce),
            );
        }
        if can_create_poll {
            footer_bits = footer_bits.push(
                button(label(
                    if self.poll_form.is_some() {
                        "Close poll form"
                    } else {
                        "Poll"
                    },
                    11,
                    if self.poll_form.is_some() {
                        theme::signal_text()
                    } else {
                        theme::moss()
                    },
                ))
                .padding(Padding::from([4, 7]))
                .style(theme::ghost)
                .on_press(Message::TogglePollForm),
            );
        } else if poll_read_only {
            footer_bits = footer_bits.push(label(
                "Polls are read-only here — you can vote, but this account cannot create one.",
                10,
                theme::moss(),
            ));
        }

        let footer = row![
            footer_bits,
            space().width(Length::Fill),
            label(
                format!(
                    "Enter sends · Shift+Enter newline{}",
                    if self.thread_root.is_some() {
                        " · thread reply"
                    } else {
                        ""
                    }
                ),
                10,
                theme::moss()
            ),
            gap(10),
            button(label(
                if self.editing.is_some() {
                    "Save"
                } else {
                    "Send"
                },
                12,
                theme::signal_ink()
            ))
            .padding(Padding::from([6, 14]))
            .style(theme::primary)
            .on_press(if self.editing.is_some() {
                Message::SubmitEdit
            } else {
                Message::Send
            }),
        ]
        .align_y(Alignment::Center)
        .spacing(0);

        content = content.push(footer);

        container(content)
            .width(Length::Fill)
            .padding(Padding::from([10, 22]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::paper_color().into()),
                border: iced::Border::default().color(theme::rule()).width(1.0),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    fn poll_form_view(&self) -> Element<'_, Message> {
        let Some(form) = &self.poll_form else {
            return space().into();
        };
        let question = form.question.clone();
        let options = form.options.clone();
        let multiple = form.multiple;
        let anonymous = form.anonymous;
        let expires_hours = form.expires_hours.clone();
        let caps = self.selected_capabilities();
        // The server resolves native vs local; fall back to the local check on
        // older servers. Native needs native_poll_create (IG user sessions can
        // only vote, never create).
        let chat = self.selected_chat();
        let account_backed = chat.is_some_and(|chat| self.account_for_chat(chat).is_some());
        let source = chat.map(|chat| chat.source.as_str()).unwrap_or("local");
        let native = chat.and_then(|chat| chat.native_polls).unwrap_or_else(|| {
            caps.can_create_native_poll() && (account_backed || source == "whatsapp")
        });
        let presentation = poll_composer_presentation(native, source);
        let source_name = source_label(source);
        let subtitle = if native {
            format!("Native poll on {source_name}")
        } else {
            format!("Local ppipac poll on {source_name}")
        };
        let note = if native {
            "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf."
        } else {
            "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here."
        };

        let mut fields = column![row![
            column![
                medium("New poll", 14, theme::ink()),
                label(subtitle, 10, theme::moss()),
            ]
            .spacing(1)
            .width(Length::Fill),
            button(label("Cancel", 10, theme::moss()))
                .padding(Padding::from([2, 5]))
                .style(theme::ghost)
                .on_press(Message::TogglePollForm),
        ]
        .align_y(Alignment::Center)
        .spacing(4),]
        .spacing(0)
        .width(Length::Fill);
        if let Some(error) = &self.poll_error {
            fields = fields.push(space().height(Length::Fixed(6.0)));
            fields = fields.push(label(error.clone(), 10, theme::danger_color()));
        }
        fields = fields.push(space().height(Length::Fixed(8.0)));
        fields = fields.push(label("Question", 11, theme::moss()));
        fields = fields.push(space().height(Length::Fixed(3.0)));
        fields = fields.push(
            text_input("What should the group decide?", &question)
                .on_input(Message::PollQuestionChanged)
                .padding(7.0)
                .size(13.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
        );
        fields = fields.push(space().height(Length::Fixed(8.0)));
        fields = fields.push(label("Options · 2 to 10", 11, theme::moss()));
        fields = fields.push(space().height(Length::Fixed(3.0)));

        for (index, option) in options.iter().enumerate() {
            fields = fields.push(
                row![
                    label(format!("{}.", index + 1), 10, theme::moss()),
                    gap(5),
                    text_input(
                        if index == 0 {
                            "First option"
                        } else {
                            "Another option"
                        },
                        option,
                    )
                    .on_input(move |value| Message::PollOptionChanged { index, value })
                    .padding(6.0)
                    .size(12.0)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fill),
                    gap(4),
                    if options.len() > 2 {
                        Element::from(
                            button(label("Remove", 9, theme::moss()))
                                .padding(Padding::from([2, 4]))
                                .style(theme::ghost)
                                .on_press(Message::RemovePollOption(index)),
                        )
                    } else {
                        Element::from(space().width(Length::Fixed(0.0)))
                    },
                ]
                .align_y(Alignment::Center),
            );
            fields = fields.push(space().height(Length::Fixed(4.0)));
        }
        if options.len() < 10 {
            fields = fields.push(
                button(label("Add option", 10, theme::moss()))
                    .padding(Padding::from([2, 5]))
                    .style(theme::ghost)
                    .on_press(Message::AddPollOption),
            );
        }
        fields = fields.push(space().height(Length::Fixed(8.0)));

        let checkbox_box = container(if multiple {
            Element::from(label("✓", 10, theme::signal_ink()))
        } else {
            Element::from(space())
        })
        .width(Length::Fixed(16.0))
        .height(Length::Fixed(16.0))
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .style(move |_theme| iced::widget::container::Style {
            background: multiple.then(|| theme::signal().into()),
            border: iced::Border::default()
                .color(if multiple {
                    theme::signal()
                } else {
                    theme::edge()
                })
                .width(1)
                .rounded(3),
            ..iced::widget::container::Style::default()
        });
        fields = fields.push(
            button(
                row![
                    checkbox_box,
                    gap(8),
                    label("Allow multiple choices", 12, theme::ink()),
                ]
                .align_y(Alignment::Center),
            )
            .padding(Padding::from([4, 2]))
            .style(theme::ghost)
            .on_press(Message::PollMultiple(!multiple)),
        );
        fields = fields.push(space().height(Length::Fixed(6.0)));

        if presentation.show_audience_options {
            fields = fields.push(label("Who can see votes", 11, theme::moss()));
            fields = fields.push(space().height(Length::Fixed(4.0)));
            fields = fields.push(
                row![
                    button(label(
                        "Visible to everyone",
                        10,
                        if !anonymous {
                            theme::signal_text()
                        } else {
                            theme::ink()
                        },
                    ))
                    .padding(Padding::from([4, 8]))
                    .style(theme::choice(!anonymous))
                    .on_press(Message::PollAnonymous(false)),
                    gap(4),
                    button(label(
                        "Anonymous",
                        10,
                        if anonymous {
                            theme::signal_text()
                        } else {
                            theme::ink()
                        },
                    ))
                    .padding(Padding::from([4, 8]))
                    .style(theme::choice(anonymous))
                    .on_press(Message::PollAnonymous(true)),
                ]
                .align_y(Alignment::Center),
            );
            fields = fields.push(space().height(Length::Fixed(3.0)));
            fields = fields.push(label(
                if anonymous {
                    "Votes are hidden from everyone, including you."
                } else {
                    "Everyone can see who voted for what."
                },
                10,
                theme::moss(),
            ));
            fields = fields.push(space().height(Length::Fixed(8.0)));
        }

        if presentation.show_expiry_options {
            fields = fields.push(label("Closes", 11, theme::moss()));
            fields = fields.push(space().height(Length::Fixed(4.0)));
            let active_choice = poll_expiry_choice_for_hours(&expires_hours);
            let mut expiry_row = row![].spacing(4).align_y(Alignment::Center);
            for choice in POLL_EXPIRY_CHOICES {
                let active = active_choice == Some(choice);
                expiry_row = expiry_row.push(
                    button(label(
                        choice.label(),
                        10,
                        if active {
                            theme::signal_text()
                        } else {
                            theme::ink()
                        },
                    ))
                    .padding(Padding::from([4, 8]))
                    .style(theme::choice(active))
                    .on_press(Message::PollExpiryChanged(
                        choice
                            .hours()
                            .map(|hours| hours.to_string())
                            .unwrap_or_default(),
                    )),
                );
            }
            fields = fields.push(expiry_row);
            fields = fields.push(space().height(Length::Fixed(4.0)));
            fields = fields.push(
                row![
                    label("Custom hours", 9, theme::moss()),
                    gap(5),
                    text_input("Hours", &expires_hours)
                        .on_input(Message::PollExpiryChanged)
                        .padding(5.0)
                        .size(11.0)
                        .font(ui_font())
                        .style(theme::field)
                        .width(Length::Fixed(110.0)),
                ]
                .align_y(Alignment::Center),
            );
            fields = fields.push(space().height(Length::Fixed(8.0)));
        }

        fields = fields.push(label(note, 10, theme::moss()));
        fields = fields.push(space().height(Length::Fixed(6.0)));
        fields = fields.push(
            row![
                space().width(Length::Fill),
                button(label(
                    if self.poll_busy {
                        "Creating…"
                    } else {
                        "Create poll"
                    },
                    11,
                    theme::signal_ink()
                ))
                .padding(Padding::from([5, 10]))
                .style(theme::primary)
                .on_press_maybe((!self.poll_busy).then(|| Message::SubmitPoll)),
            ]
            .align_y(Alignment::Center),
        );

        container(fields)
            .width(Length::Fill)
            .padding(Padding::from([10, 12]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::wash().into()),
                border: iced::Border::default()
                    .color(theme::rule())
                    .width(1.0)
                    .rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    /* --------------------------------------------------------------------- */
    /* Unified New chat                                                      */
    /* --------------------------------------------------------------------- */

    fn new_chat_view(&self) -> Element<'_, Message> {
        let query = normalize_new_chat_query(&self.new_chat_query);
        let active_query = !query.is_empty();
        let sms_e164 = query_sms_e164(&self.new_chat_query);
        let local_username = local_username_for_query(&self.new_chat_query);
        let busy_key = self.new_chat_busy_key.clone();
        let row_error = self.new_chat_row_error.clone();

        let header = row![
            button(label("Back", 11, theme::moss()))
                .padding(Padding::from([5, 8]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            gap(8),
            reading("New chat", 22, theme::ink()),
            space().width(Length::Fill),
            if self.new_chat_loading {
                Element::from(label("Searching…", 11, theme::moss()))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
        ]
        .align_y(Alignment::Center);

        let search = text_input("Search people or type a number", &self.new_chat_query)
            .on_input(Message::NewChatQueryChanged)
            .padding(10.0)
            .size(14.0)
            .font(ui_font())
            .style(theme::search)
            .width(Length::Fill);

        let mut content = column![].spacing(10).width(Length::Fill);

        if let Some(error) = &self.new_chat_error {
            content = content.push(
                row![
                    label(error.clone(), 12, theme::danger_color()),
                    gap(8),
                    button(label("Try again", 11, theme::signal_text()))
                        .padding(Padding::from([3, 6]))
                        .style(theme::ghost)
                        .on_press(Message::NewChatRetry),
                ]
                .align_y(Alignment::Center),
            );
        }
        if self
            .new_chat_response
            .as_ref()
            .is_some_and(|response| response.partial)
        {
            content = content.push(label(
                "Some accounts couldn't be searched. Results may be incomplete.",
                11,
                theme::signal_text(),
            ));
        }

        if self.new_chat_loading && self.new_chat_response.is_none() {
            content = content.push(label("Searching…", 12, theme::moss()));
        }

        if active_query {
            if self.new_chat_response.is_some() {
                content = content.push(label(format!("Results for “{query}”"), 11, theme::moss()));
            }
            let mut has_content = false;

            if let Some(e164) = sms_e164.clone() {
                has_content = true;
                let key = format!("sms:{e164}");
                let contact = DirectoryContact {
                    source: "sms".to_owned(),
                    account_id: None,
                    remote_id: Some(e164.clone()),
                    user_id: None,
                    thread_id: None,
                    title: e164.clone(),
                    username: None,
                    phone: Some(e164.clone()),
                    avatar_url: None,
                    existing_chat: false,
                    action: "create".to_owned(),
                    chat_id: None,
                };
                let busy = busy_key.as_deref() == Some(key.as_str());
                let error = row_error
                    .as_ref()
                    .filter(|(row_key, _)| row_key == &key)
                    .map(|(_, message)| message.clone());
                content = content.push(new_chat_row(
                    format!("New SMS to {e164}"),
                    "Text this number".to_owned(),
                    if busy {
                        "Working…".to_owned()
                    } else {
                        "New chat".to_owned()
                    },
                    busy,
                    false,
                    None,
                    error,
                    Some(Message::NewChatActivate { key, contact }),
                ));
            }

            if let Some(response) = &self.new_chat_response {
                let sections = group_directory_contacts(&response.contacts);
                for (source, contacts) in sections {
                    has_content = true;
                    content = content.push(
                        row![
                            source_chip(&source, theme::moss(), theme::paper_color()),
                            gap(6),
                            label(source_label(&source), 11, theme::moss()),
                        ]
                        .align_y(Alignment::Center),
                    );
                    for (index, contact) in contacts.iter().enumerate() {
                        let key = format!("{}:{index}", directory_contact_key(contact));
                        let action = resolve_contact_action(contact);
                        let action_label = match action {
                            "open" => "Open",
                            "create" => "New chat",
                            _ => "Unavailable",
                        };
                        let subtitle = directory_contact_subtitle(contact)
                            .unwrap_or_else(|| source_label(&contact.source).to_owned());
                        let explanation = (action == "existing_only").then(|| {
                            format!(
                                "Can only open existing chats on {}.",
                                source_label(&contact.source)
                            )
                        });
                        let busy = busy_key.as_deref() == Some(key.as_str());
                        let error = row_error
                            .as_ref()
                            .filter(|(row_key, _)| row_key == &key)
                            .map(|(_, message)| message.clone());
                        let message =
                            (action != "existing_only").then(|| Message::NewChatActivate {
                                key: key.clone(),
                                contact: contact.clone(),
                            });
                        content = content.push(new_chat_row(
                            contact.title.clone(),
                            subtitle,
                            if busy {
                                "Working…".to_owned()
                            } else {
                                action_label.to_owned()
                            },
                            busy,
                            action == "existing_only",
                            explanation,
                            error,
                            message,
                        ));
                    }
                }
            }

            if let Some(username) = local_username.clone() {
                has_content = true;
                let key = format!("ppipac:{username}");
                let busy = busy_key.as_deref() == Some(key.as_str());
                let error = row_error
                    .as_ref()
                    .filter(|(row_key, _)| row_key == &key)
                    .map(|(_, message)| message.clone());
                content = content.push(new_chat_row(
                    format!("New ppipac chat with @{username}"),
                    "Local room on this server".to_owned(),
                    if busy {
                        "Working…".to_owned()
                    } else {
                        "New chat".to_owned()
                    },
                    busy,
                    false,
                    None,
                    error,
                    Some(Message::NewChatStartLocal { key, username }),
                ));
            }

            if !has_content && self.new_chat_response.is_some() && !self.new_chat_loading {
                content = content.push(label("No one found", 15, theme::ink()));
                content = content.push(label(
                    format!("Nothing matches “{query}” in your connected accounts."),
                    12,
                    theme::moss(),
                ));
            }
        } else if let Some(response) = &self.new_chat_response {
            if response.contacts.is_empty() {
                if !self.new_chat_loading {
                    content = content.push(label("No recent chats yet", 15, theme::ink()));
                    content = content.push(label(
                        "Search for a name, @username or phone number to start a chat.",
                        12,
                        theme::moss(),
                    ));
                }
            } else {
                content = content.push(label("Recent chats", 11, theme::moss()));
                for (index, contact) in response.contacts.iter().enumerate() {
                    let key = format!("{}:{index}", directory_contact_key(contact));
                    let action = resolve_contact_action(contact);
                    let action_label = match action {
                        "open" => "Open",
                        "create" => "New chat",
                        _ => "Unavailable",
                    };
                    let subtitle = match directory_contact_subtitle(contact) {
                        Some(subtitle) => format!("{} · {subtitle}", source_label(&contact.source)),
                        None => source_label(&contact.source).to_owned(),
                    };
                    let explanation = (action == "existing_only").then(|| {
                        format!(
                            "Can only open existing chats on {}.",
                            source_label(&contact.source)
                        )
                    });
                    let busy = busy_key.as_deref() == Some(key.as_str());
                    let error = row_error
                        .as_ref()
                        .filter(|(row_key, _)| row_key == &key)
                        .map(|(_, message)| message.clone());
                    let message = (action != "existing_only").then(|| Message::NewChatActivate {
                        key: key.clone(),
                        contact: contact.clone(),
                    });
                    content = content.push(new_chat_row(
                        contact.title.clone(),
                        subtitle,
                        if busy {
                            "Working…".to_owned()
                        } else {
                            action_label.to_owned()
                        },
                        busy,
                        action == "existing_only",
                        explanation,
                        error,
                        message,
                    ));
                }
            }
            content = content.push(label("Start another way", 11, theme::moss()));
            content = content.push(label(
                "Type a phone number above for SMS, or a username for a ppipac room.",
                12,
                theme::moss(),
            ));
        }

        let body = scrollable(
            container(content)
                .width(Length::Fill)
                .max_width(720.0)
                .padding(Padding::from([14, 24])),
        )
        .height(Length::Fill)
        .style(theme::scrollable_style);

        container(column![
            container(
                column![header, space().height(Length::Fixed(12.0)), search].width(Length::Fill)
            )
            .padding(Padding::from([16, 22])),
            hr(),
            container(body).width(Length::Fill).center_x(Length::Fill),
        ])
        .width(Length::Fill)
        .height(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* WhatsApp                                                              */
    /* --------------------------------------------------------------------- */

    fn whatsapp_view(&self) -> Element<'_, Message> {
        let connected = self.whatsapp.connected;
        let reconnecting = whatsapp_ui_state(&self.whatsapp.state) == WhatsAppUiState::Reconnecting;
        let linked = whatsapp_is_linked(&self.whatsapp.state);
        let state_word = whatsapp_status_label(&self.whatsapp.state);

        let mut body = column![
            button(label("← Conversation", 10, theme::moss()))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("WhatsApp", 24, theme::ink()),
            space().height(Length::Fixed(5.0)),
            label(
                "The bridge is the only line in phase 1. Chats arrive here.",
                13,
                theme::moss()
            ),
            space().height(Length::Fixed(18.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            row![
                column![
                    label("Connection", 11, theme::moss()),
                    space().height(Length::Fixed(3.0)),
                    medium(state_word, 18, theme::ink()),
                    space().height(Length::Fixed(5.0)),
                    if let Some(phone) = &self.whatsapp.phone_number {
                        Element::from(label(phone, 12, theme::moss()))
                    } else {
                        Element::from(label("No phone paired.", 12, theme::moss()))
                    },
                ]
                .spacing(0)
                .width(Length::Fill),
                if linked {
                    button(label("Disconnect", 11, theme::danger_color()))
                        .padding(Padding::from([6, 9]))
                        .style(theme::danger_outline)
                        .on_press(Message::RequestConfirm(Confirm::WhatsAppLogout))
                } else {
                    button(label(
                        if self.whatsapp_busy {
                            "Starting…"
                        } else {
                            "Connect WhatsApp"
                        },
                        12,
                        theme::paper_color(),
                    ))
                    .padding(Padding::from([7, 11]))
                    .style(theme::primary)
                    .on_press(Message::WhatsAppConnect)
                },
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(18.0)),
        ]
        .spacing(0);

        if connected {
            body = body.push(
                container(
                    reading(
                        "Messages will sync while the bridge is connected. Disconnecting unlinks the phone but keeps conversations on this server.",
                        14,
                        theme::moss()
                    )
                    .width(Length::Fill),
                )
                .padding(14.0)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::wash().into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        } else if reconnecting {
            body = body.push(
                container(
                    reading(
                        "WhatsApp is reconnecting. Messages will sync again when the link is back.",
                        14,
                        theme::moss(),
                    )
                    .width(Length::Fill),
                )
                .padding(14.0)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::wash().into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        } else if let Some(qr) = &self.qr {
            let reveal = self.qr_anim.interpolate_with(|value| value, self.now);
            let countdown = qr
                .expires_at
                .map(|expires| {
                    let seconds = (expires - Utc::now()).num_seconds().max(0);
                    if seconds > 0 {
                        format!("The code expires in {seconds}s. Scan it with WhatsApp → Linked devices.")
                    } else {
                        "The code has expired. Connect again for a new one.".to_owned()
                    }
                })
                .unwrap_or_else(|| "Scan this with WhatsApp → Linked devices.".to_owned());

            body = body.push(
                column![
                    container(
                        canvas(QrCanvas {
                            modules: qr.modules.clone(),
                            side: qr.side,
                            reveal,
                        })
                        .width(Length::Fixed(268.0))
                        .height(Length::Fixed(268.0))
                    )
                    .padding(14.0)
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(theme::raised_color().into()),
                        border: iced::Border::default()
                            .color(theme::rule())
                            .width(1.0)
                            .rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
                    space().height(Length::Fixed(12.0)),
                    label(countdown, 12, theme::moss()),
                    space().height(Length::Fixed(10.0)),
                    button(label("New code", 11, theme::moss()))
                        .padding(Padding::from([5, 8]))
                        .style(theme::ghost)
                        .on_press(Message::WhatsAppConnect),
                ]
                .spacing(0),
            );
        } else {
            body = body.push(
                column![
                    reading(
                        "WhatsApp is disconnected. Messages will sync when it reconnects.",
                        16,
                        theme::moss()
                    )
                    .width(Length::Fill),
                    space().height(Length::Fixed(10.0)),
                    label(
                        "Click Connect to ask the bridge for a pairing code. The QR arrives over the live connection.",
                        12,
                        theme::moss()
                    ),
                ]
                .spacing(0),
            );
        }

        if let Some(seconds) = self.whatsapp.disappearing_seconds {
            body = body.push(space().height(Length::Fixed(12.0)));
            body = body.push(label(
                format!(
                    "{} · new chats inherit disappearing messages.",
                    disappearing_label(seconds)
                ),
                11,
                theme::signal_text(),
            ));
        }

        body = body.push(space().height(Length::Fixed(18.0)));
        body = body.push(hr());
        body = body.push(space().height(Length::Fixed(14.0)));
        body = body.push(label("Status updates", 11, theme::moss()));
        body = body.push(space().height(Length::Fixed(6.0)));
        if self.whatsapp.statuses.is_empty() {
            body = body.push(label(
                "No status updates reported. Viewing and publishing are read-only in beta.",
                11,
                theme::moss(),
            ));
        } else {
            for status in &self.whatsapp.statuses {
                body = body.push(
                    row![
                        chip(
                            if status.seen { "Seen" } else { "New" },
                            if status.seen {
                                theme::moss()
                            } else {
                                theme::signal_text()
                            },
                            theme::paper_color()
                        ),
                        gap(6),
                        label(
                            status
                                .contact
                                .clone()
                                .unwrap_or_else(|| "Contact".to_owned()),
                            11,
                            theme::ink()
                        ),
                        gap(6),
                        label(
                            truncate(status.text.as_deref().unwrap_or("Media status"), 54),
                            11,
                            theme::moss()
                        ),
                        space().width(Length::Fill),
                        label(format_time(&status.timestamp), 9, theme::moss()),
                    ]
                    .align_y(Alignment::Center),
                );
                body = body.push(space().height(Length::Fixed(4.0)));
            }
        }

        body = body.push(space().height(Length::Fixed(12.0)));
        body = body.push(label("Channels", 11, theme::moss()));
        body = body.push(space().height(Length::Fixed(6.0)));
        if self.whatsapp.channels.is_empty() {
            body = body.push(label(
                "No followed channels reported. Channel reading is read-only in beta.",
                11,
                theme::moss(),
            ));
        } else {
            for channel in &self.whatsapp.channels {
                body = body.push(
                    row![
                        medium(channel.name.clone(), 12, theme::ink()),
                        gap(6),
                        label(
                            channel.description.clone().unwrap_or_default(),
                            10,
                            theme::moss()
                        ),
                        space().width(Length::Fill),
                        if channel.unread_count > 0 {
                            Element::from(chip(
                                format!("{}", channel.unread_count),
                                theme::paper_color(),
                                theme::signal_text(),
                            ))
                        } else {
                            Element::from(space().width(Length::Fixed(0.0)))
                        },
                    ]
                    .align_y(Alignment::Center),
                );
                body = body.push(space().height(Length::Fixed(4.0)));
            }
        }

        body = body.push(space().height(Length::Fixed(12.0)));
        body = body.push(label("Call log", 11, theme::moss()));
        body = body.push(space().height(Length::Fixed(6.0)));
        body = body.push(label(
            "Log only. The desktop client does not place, answer, or record calls.",
            10,
            theme::moss(),
        ));
        body = body.push(space().height(Length::Fixed(4.0)));
        if self.whatsapp.calls.is_empty() {
            body = body.push(label("No calls reported.", 11, theme::moss()));
        } else {
            for call in &self.whatsapp.calls {
                body = body.push(
                    row![
                        glyph(if call.missed { "✕" } else { "↗" }, theme::moss()),
                        gap(6),
                        label(
                            call.contact.clone().unwrap_or_else(|| "Unknown".to_owned()),
                            11,
                            theme::ink()
                        ),
                        gap(6),
                        label(
                            format!(
                                "{} · {}s",
                                if call.direction.is_empty() {
                                    "call"
                                } else {
                                    call.direction.as_str()
                                },
                                call.duration_seconds
                            ),
                            10,
                            theme::moss()
                        ),
                        space().width(Length::Fill),
                        label(format_time(&call.timestamp), 9, theme::moss()),
                    ]
                    .align_y(Alignment::Center),
                );
                body = body.push(space().height(Length::Fixed(4.0)));
            }
        }

        if let Some(error) = &self.qr_error {
            body = body.push(
                column![
                    space().height(Length::Fixed(14.0)),
                    label(error, 11, theme::danger_color()),
                ]
                .spacing(0),
            );
        }

        container(
            scrollable(
                container(body)
                    .max_width(760.0)
                    .padding(Padding::from([30, 36])),
            )
            .height(Length::Fill)
            .style(theme::scrollable_style),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Sources and accounts                                                  */
    /* --------------------------------------------------------------------- */

    fn accounts_view(&self) -> Element<'_, Message> {
        let mut body = column![
            button(label("← Conversation", 10, theme::moss()))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Sources & accounts", 24, theme::ink()),
            space().height(Length::Fixed(5.0)),
            reading(
                "Connect bridge accounts here. Each source advertises what it can do; the workspace only offers those actions.",
                14,
                theme::moss(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
        ]
        .spacing(0);

        if let Some(note) = &self.sources_error {
            body = body.push(
                container(label(note.clone(), 11, theme::signal_text()))
                    .padding(10.0)
                    .style(theme::paper_raised),
            );
            body = body.push(space().height(Length::Fixed(10.0)));
        }

        if let Some(form) = &self.account_form {
            let source = self.sources.iter().find(|source| source.id == form.source);
            let label_text = source
                .map(SourceInfo::display_label)
                .unwrap_or_else(|| source_label(&form.source).to_owned());
            let caps = source
                .map(|source| source.effective_capabilities())
                .unwrap_or_else(|| Capabilities::for_source(&form.source));
            let fields = self.credential_fields(&form.source);
            let can_qr = supports_qr_login(&form.source);
            let mut form_column = column![
                row![
                    chip("Connect", theme::signal_ink(), theme::signal()),
                    gap(6),
                    medium(label_text.clone(), 16, theme::ink()),
                    gap(6),
                    experimental_chip(&form.source),
                    space().width(Length::Fill),
                    button(label("Cancel", 10, theme::moss()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::CancelConnect),
                ]
                .align_y(Alignment::Center),
                space().height(Length::Fixed(5.0)),
                label(capability_summary(&caps), 10, theme::moss()),
                space().height(Length::Fixed(12.0)),
            ]
            .spacing(0)
            .width(Length::Fill);

            if shows_mode_selector(&fields) {
                let mut modes = row![].spacing(6);
                for mode in SIGN_IN_MODES {
                    let active = form.mode == mode;
                    let mode_label = if mode == "bot" {
                        "Bot / integration"
                    } else {
                        "Your own account"
                    };
                    modes = modes.push(
                        button(label(mode_label, 11, theme::ink()))
                            .padding(Padding::from([5, 9]))
                            .style(theme::choice(active))
                            .on_press(Message::AccountModeChanged(mode.to_owned())),
                    );
                }
                form_column = form_column.push(label("Sign-in mode", 11, theme::moss()));
                form_column = form_column.push(space().height(Length::Fixed(4.0)));
                form_column = form_column.push(modes);
                form_column = form_column.push(space().height(Length::Fixed(4.0)));
                form_column = form_column.push(label(
                    if form.mode == "user" {
                        "Acts as you and sees what your account sees, like Beeper."
                    } else {
                        "Acts as a bot. Only chats it is added to are visible."
                    },
                    10,
                    theme::moss(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(10.0)));
            }

            form_column = form_column.push(label("Account name", 11, theme::moss()));
            form_column = form_column.push(space().height(Length::Fixed(4.0)));
            form_column = form_column.push(
                text_input("Studio", &form.display_name)
                    .on_input(Message::AccountNameChanged)
                    .padding(8.0)
                    .size(13.0)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fill),
            );
            form_column = form_column.push(space().height(Length::Fixed(12.0)));

            // The QR path needs no typed credentials at all, so it sits above
            // the fields and creates the account in user mode.
            if can_qr && form.mode == "user" {
                form_column = form_column.push(
                    container(
                        column![
                            button(label("Connect with a QR code", 12, theme::ink()))
                                .padding(Padding::from([6, 10]))
                                .style(theme::secondary)
                                .on_press(Message::StartQrLogin),
                            space().height(Length::Fixed(5.0)),
                            label(
                                "Scan it with the Discord app on your phone. Nothing is typed here; the fields below are the alternative.",
                                10,
                                theme::moss()
                            ),
                        ]
                        .spacing(0),
                    )
                    .padding(10.0)
                    .width(Length::Fill)
                    .style(theme::paper_raised),
                );
                form_column = form_column.push(space().height(Length::Fixed(12.0)));
            }

            if fields.is_empty() && source.is_some() {
                form_column = form_column.push(label(
                    "This server did not describe the fields for this source. Refresh sources before connecting.",
                    11,
                    theme::signal_text(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(8.0)));
            }
            if form.source == "snapchat" {
                form_column = form_column.push(label(
                    "Create the account to open Snapchat's browser sign-in, then sign in on Snapchat's website and paste the cookies from that session. Text, media and replies are supported.",
                    10,
                    theme::moss(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(8.0)));
            } else {
                for field in fields_for_mode(&fields, &form.mode) {
                    let value = form.values.get(&field.name).map_or("", String::as_str);
                    form_column = form_column.push(label(
                        format!(
                            "{}{}",
                            field.display_label(),
                            if field.required { " · required" } else { "" }
                        ),
                        11,
                        theme::moss(),
                    ));
                    form_column = form_column.push(space().height(Length::Fixed(4.0)));
                    let input = text_input(field.placeholder.as_deref().unwrap_or(""), value)
                        .on_input({
                            let name = field.name.clone();
                            move |value| Message::AccountFieldChanged {
                                name: name.clone(),
                                value,
                            }
                        })
                        .padding(8.0)
                        .size(13.0)
                        .font(ui_font())
                        .style(theme::field)
                        .width(Length::Fill);
                    form_column = form_column.push(if field.is_secret() {
                        Element::from(input.secure(true))
                    } else {
                        Element::from(input)
                    });
                    if let Some(help) = &field.help {
                        form_column = form_column.push(space().height(Length::Fixed(3.0)));
                        form_column = form_column.push(label(help.clone(), 10, theme::moss()));
                    }
                    form_column = form_column.push(space().height(Length::Fixed(8.0)));
                }
            }

            if let Some(error) = &self.account_error {
                form_column = form_column.push(label(error.clone(), 11, theme::danger_color()));
                form_column = form_column.push(space().height(Length::Fixed(6.0)));
            }
            form_column = form_column.push(
                button(label("Create account", 12, theme::signal_ink()))
                    .padding(Padding::from([7, 11]))
                    .style(theme::primary)
                    .on_press(Message::SubmitAccount),
            );

            body = body.push(
                container(form_column)
                    .width(Length::Fill)
                    .padding(14.0)
                    .style(theme::paper_raised),
            );
            body = body.push(space().height(Length::Fixed(18.0)));
        }

        body = body.push(label("Bridge accounts", 11, theme::moss()));
        body = body.push(space().height(Length::Fixed(8.0)));

        if self.accounts.is_empty() {
            body = body.push(
                container(
                    column![
                        reading("No bridge accounts connected.", 16, theme::ink()),
                        space().height(Length::Fixed(4.0)),
                        label(
                            "Connect a source below. WhatsApp can also be paired from its own screen.",
                            11,
                            theme::moss()
                        ),
                    ]
                    .spacing(0),
                )
                .padding(12.0)
                .width(Length::Fill)
                .style(theme::paper_raised),
            );
        } else {
            for account in &self.accounts {
                let busy = self.accounts_busy.contains(&account.id);
                let mut row_content = column![
                    row![
                        source_chip(&account.source, theme::signal_ink(), theme::signal()),
                        gap(6),
                        medium(account.display_name.clone(), 14, theme::ink()),
                        gap(6),
                        label(
                            account.status_label(),
                            11,
                            if account.status == "error" {
                                theme::danger_color()
                            } else if account.is_linked() {
                                theme::moss()
                            } else {
                                theme::signal_text()
                            }
                        ),
                        space().width(Length::Fill),
                        label(
                            account
                                .remote_account_id
                                .as_deref()
                                .map(|remote| truncate(remote, 18))
                                .unwrap_or_default(),
                            9,
                            theme::moss()
                        ),
                    ]
                    .align_y(Alignment::Center),
                    space().height(Length::Fixed(3.0)),
                    label(
                        capability_summary(&account.effective_capabilities()),
                        9,
                        theme::moss()
                    ),
                ]
                .spacing(0)
                .width(Length::Fill);

                if let Some(error) = &account.last_error {
                    row_content = row_content.push(space().height(Length::Fixed(4.0)));
                    row_content = row_content.push(label(error.clone(), 10, theme::danger_color()));
                }

                let mut actions = row![].spacing(4).align_y(Alignment::Center);
                if account.is_linked() {
                    actions = actions.push(
                        button(label("Stop", 10, theme::moss()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::AccountAction {
                                account_id: account.id.clone(),
                                action: AccountAction::Stop,
                            }),
                    );
                    actions = actions.push(
                        button(label("Log out", 10, theme::danger_color()))
                            .padding(Padding::from([2, 5]))
                            .style(theme::danger_outline)
                            .on_press(Message::RequestAccountLogout(account.id.clone())),
                    );
                } else {
                    actions = actions.push(
                        button(label(
                            if busy { "Starting…" } else { "Start" },
                            10,
                            theme::moss(),
                        ))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::AccountAction {
                            account_id: account.id.clone(),
                            action: AccountAction::Start,
                        }),
                    );
                }
                actions = actions.push(
                    button(label("Rename", 10, theme::moss()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::BeginRenameAccount(account.id.clone())),
                );
                actions = actions.push(
                    button(label("View chats", 10, theme::moss()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::ViewAccountChats(account.id.clone())),
                );
                actions = actions.push(
                    button(label("Delete", 10, theme::danger_color()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::danger_outline)
                        .on_press(Message::RequestAccountDelete(account.id.clone())),
                );
                row_content = row_content.push(space().height(Length::Fixed(6.0)));
                row_content = row_content.push(actions);

                if self
                    .rename_account
                    .as_ref()
                    .is_some_and(|(id, _)| id == &account.id)
                {
                    let value = self
                        .rename_account
                        .as_ref()
                        .map(|(_, value)| value.clone())
                        .unwrap_or_default();
                    row_content = row_content.push(space().height(Length::Fixed(5.0)));
                    row_content = row_content.push(
                        row![
                            text_input("Account name", &value)
                                .on_input(Message::AccountRenameChanged)
                                .padding(6.0)
                                .size(12.0)
                                .font(ui_font())
                                .style(theme::field)
                                .width(Length::Fill),
                            gap(5),
                            button(label("Save", 10, theme::signal_ink()))
                                .padding(Padding::from([4, 7]))
                                .style(theme::primary)
                                .on_press(Message::SubmitAccountRename),
                        ]
                        .align_y(Alignment::Center),
                    );
                }

                body = body.push(
                    container(row_content)
                        .width(Length::Fill)
                        .padding(Padding::from([9, 10]))
                        .style(theme::paper_raised),
                );
                body = body.push(space().height(Length::Fixed(8.0)));
            }
        }

        body = body.push(space().height(Length::Fixed(10.0)));
        body = body.push(hr());
        body = body.push(space().height(Length::Fixed(16.0)));
        body = body.push(label("Available sources", 11, theme::moss()));
        body = body.push(space().height(Length::Fixed(8.0)));

        for source in &self.sources {
            let caps = source.effective_capabilities();
            let account_count = self
                .accounts
                .iter()
                .filter(|account| account.source == source.id)
                .count();
            let mut row = row![
                source_chip(&source.id, theme::moss(), theme::paper_color()),
                gap(8),
                column![
                    row![
                        medium(source.display_label(), 14, theme::ink()),
                        gap(6),
                        experimental_chip(&source.id),
                    ]
                    .align_y(Alignment::Center),
                    label(capability_summary(&caps), 9, theme::moss()),
                ]
                .spacing(1)
                .width(Length::Fill),
                label(
                    if source.id == "sms" {
                        "Server-owned".to_owned()
                    } else if account_count == 0 {
                        "Not connected".to_owned()
                    } else {
                        format!("{account_count} account(s)")
                    },
                    9,
                    theme::moss()
                ),
                gap(6),
            ]
            .align_y(Alignment::Center);
            if source.id == "whatsapp" {
                row = row.push(
                    button(label("Pair WhatsApp", 10, theme::moss()))
                        .padding(Padding::from([3, 6]))
                        .style(theme::ghost)
                        .on_press(Message::OpenWhatsApp),
                );
            } else if source.id == "sms" {
                row = row.push(label("Managed on your phone", 9, theme::moss()));
            } else if source.credential_fields.is_empty() {
                row = row.push(label("No fields published", 9, theme::moss()));
            } else {
                row = row.push(
                    button(label("Connect", 10, theme::signal_ink()))
                        .padding(Padding::from([3, 7]))
                        .style(theme::primary)
                        .on_press(Message::BeginConnect(source.id.clone())),
                );
            }
            body = body.push(
                container(row)
                    .width(Length::Fill)
                    .padding(Padding::from([7, 8]))
                    .style(theme::paper_raised),
            );
            body = body.push(space().height(Length::Fixed(6.0)));
        }

        if let Some(login) = &self.account_login {
            body = body.push(space().height(Length::Fixed(12.0)));
            body = body.push(self.account_login_panel(login));
        }

        container(
            scrollable(
                container(body)
                    .max_width(820.0)
                    .padding(Padding::from([30, 36])),
            )
            .height(Length::Fill)
            .style(theme::scrollable_style),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Interactive sign-in                                                   */
    /* --------------------------------------------------------------------- */

    fn account_login_panel(&self, login: &AccountLoginState) -> Element<'static, Message> {
        let mut panel = column![
            row![
                chip("Sign in", theme::signal_ink(), theme::signal()),
                gap(6),
                medium(login.display_name.clone(), 16, theme::ink()),
                gap(6),
                label(source_label(&login.source), 11, theme::moss()),
                space().width(Length::Fill),
                button(label("Cancel", 10, theme::moss()))
                    .padding(Padding::from([2, 5]))
                    .style(theme::ghost)
                    .on_press(Message::CancelLogin),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(5.0)),
            label(
                "The account is saved. Finish sign-in now, or cancel and reconnect later.",
                10,
                theme::moss()
            ),
            space().height(Length::Fixed(12.0)),
        ]
        .spacing(0)
        .width(Length::Fill);

        if let Some(qr) = &login.qr {
            let expired = qr.phase == LoginQrPhase::Expired
                || (qr.phase == LoginQrPhase::Pending && qr.seconds_left() == 0);
            if qr.phase == LoginQrPhase::Pending && !expired {
                panel = panel.push(label(
                    "Scan this with Discord → you → Scan QR code.",
                    12,
                    theme::ink(),
                ));
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(
                    container(
                        canvas(QrCanvas {
                            modules: qr.modules.clone(),
                            side: qr.side,
                            reveal: 1.0,
                        })
                        .width(Length::Fixed(236.0))
                        .height(Length::Fixed(236.0)),
                    )
                    .padding(12.0)
                    .style(theme::paper_raised),
                );
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(label(
                    format!(
                        "The code expires in {}s. It is a credential: do not screenshot it.",
                        qr.seconds_left()
                    ),
                    11,
                    theme::moss(),
                ));
                panel = panel.push(space().height(Length::Fixed(4.0)));
                panel = panel.push(label(format!("Ticket: {}", qr.payload), 9, theme::moss()));
            }
            if expired {
                panel = panel.push(label(
                    "The code expired before it was scanned.",
                    12,
                    theme::ink(),
                ));
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(
                    button(label("Get a new code", 12, theme::signal_ink()))
                        .padding(Padding::from([6, 10]))
                        .style(theme::primary)
                        .on_press(Message::QrRefresh),
                );
            }
            if qr.phase == LoginQrPhase::Error {
                panel = panel.push(label(
                    qr.detail
                        .clone()
                        .unwrap_or_else(|| "The QR sign-in failed.".to_owned()),
                    11,
                    theme::danger_color(),
                ));
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(
                    button(label("Try again", 12, theme::ink()))
                        .padding(Padding::from([6, 10]))
                        .style(theme::secondary)
                        .on_press(Message::QrRefresh),
                );
            }
        } else {
            if let Some(detail) = &login.detail {
                panel = panel.push(label(detail.clone(), 11, theme::ink()));
                panel = panel.push(space().height(Length::Fixed(6.0)));
            }
            if let Some(error) = &login.error {
                panel = panel.push(label(error.clone(), 11, theme::danger_color()));
                panel = panel.push(space().height(Length::Fixed(8.0)));
            }

            match login.phase {
                LoginPhase::Start | LoginPhase::Error => {
                    let verb = if login.phase == LoginPhase::Error {
                        "Try again"
                    } else {
                        "Sign in"
                    };
                    panel = panel.push(
                        button(label(verb, 12, theme::signal_ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::primary)
                            .on_press(Message::StartLogin),
                    );
                }
                LoginPhase::Code => {
                    panel = panel.push(label("6-digit login code", 11, theme::moss()));
                    panel = panel.push(space().height(Length::Fixed(4.0)));
                    panel = panel.push(
                        text_input("123456", &login.code)
                            .on_input(Message::LoginCodeChanged)
                            .padding(8.0)
                            .size(13.0)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                    );
                    panel = panel.push(space().height(Length::Fixed(8.0)));
                    panel = panel.push(
                        button(label("Verify code", 12, theme::signal_ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::primary)
                            .on_press(Message::SubmitLoginVerify),
                    );
                }
                LoginPhase::Password => {
                    panel = panel.push(label("Account password", 11, theme::moss()));
                    panel = panel.push(space().height(Length::Fixed(4.0)));
                    panel = panel.push(
                        text_input("", &login.password)
                            .on_input(Message::LoginPasswordChanged)
                            .secure(true)
                            .padding(8.0)
                            .size(13.0)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                    );
                    panel = panel.push(space().height(Length::Fixed(8.0)));
                    panel = panel.push(
                        button(label("Verify password", 12, theme::signal_ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::primary)
                            .on_press(Message::SubmitLoginVerify),
                    );
                }
                LoginPhase::Browser => {
                    panel = panel.push(label(
                        "Sign in to Snapchat in your browser, then paste the cookies from that signed-in session.",
                        12,
                        theme::ink(),
                    ));
                    panel = panel.push(space().height(Length::Fixed(6.0)));
                    if let Some(url) = &login.login_url {
                        panel = panel.push(
                            container(label(url.clone(), 11, theme::signal_text()))
                                .padding(Padding::from([6, 9]))
                                .width(Length::Fill)
                                .style(theme::paper),
                        );
                        panel = panel.push(space().height(Length::Fixed(6.0)));
                        panel = panel.push(
                            row![
                                button(label("Open browser", 11, theme::signal_ink()))
                                    .padding(Padding::from([6, 10]))
                                    .style(theme::primary)
                                    .on_press(Message::OpenLoginUrl(url.clone())),
                                button(label("Copy link", 11, theme::ink()))
                                    .padding(Padding::from([6, 10]))
                                    .style(theme::secondary)
                                    .on_press(Message::CopyText(url.clone())),
                            ]
                            .spacing(6)
                            .align_y(Alignment::Center),
                        );
                        panel = panel.push(space().height(Length::Fixed(6.0)));
                    }
                    if !login.cookie_domains.is_empty() {
                        panel = panel.push(label(
                            format!("Cookie domains: {}", login.cookie_domains.join(", ")),
                            10,
                            theme::moss(),
                        ));
                        panel = panel.push(space().height(Length::Fixed(4.0)));
                    }
                    panel = panel.push(label(
                        "Snapchat cookies (Cookie header or JSON export)",
                        11,
                        theme::moss(),
                    ));
                    panel = panel.push(space().height(Length::Fixed(4.0)));
                    panel = panel.push(
                        text_input("name=value; ... or JSON", &login.cookies)
                            .on_input(Message::LoginCookiesChanged)
                            .secure(true)
                            .padding(8.0)
                            .size(13.0)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                    );
                    panel = panel.push(space().height(Length::Fixed(8.0)));
                    panel = panel.push(
                        button(label("Verify cookies", 12, theme::signal_ink()))
                            .padding(Padding::from([7, 11]))
                            .style(theme::primary)
                            .on_press(Message::SubmitLoginVerify),
                    );
                }
                LoginPhase::Connected => {
                    panel = panel.push(label("Sign-in accepted.", 12, theme::ink()));
                }
            }
        }

        if login.busy {
            panel = panel.push(space().height(Length::Fixed(6.0)));
            panel = panel.push(label("Working…", 10, theme::moss()));
        }

        container(panel)
            .width(Length::Fill)
            .padding(14.0)
            .style(theme::paper_raised)
            .into()
    }

    /* --------------------------------------------------------------------- */
    /* Settings                                                              */
    /* --------------------------------------------------------------------- */

    fn settings_view(&self) -> Element<'_, Message> {
        let user = self
            .user
            .clone()
            .unwrap_or_else(|| ppipac_desktop_core::models::User {
                id: String::new(),
                username: self.config.username.clone().unwrap_or_default(),
                storage_mode: StorageMode::Encrypted,
                created_at: String::new(),
            });
        let encrypted = user.storage_mode == StorageMode::Encrypted;

        let section = |title: &'static str,
                       content: Element<'static, Message>|
         -> Element<'static, Message> {
            column![
                label(title, 11, theme::moss()),
                space().height(Length::Fixed(8.0)),
                content,
                space().height(Length::Fixed(18.0)),
                hr(),
                space().height(Length::Fixed(18.0)),
            ]
            .spacing(0)
            .into()
        };

        let account = column![
            medium(user.username.clone(), 18, theme::ink()),
            space().height(Length::Fixed(4.0)),
            label(format!("User id · {}", user.id), 10, theme::moss()),
            space().height(Length::Fixed(4.0)),
            label(
                storage_label(user.storage_mode),
                12,
                if encrypted {
                    theme::ink()
                } else {
                    theme::signal_text()
                }
            ),
        ]
        .spacing(0);

        let storage = column![
            label(
                if encrypted {
                    "Messages and media are encrypted at rest with your vault key."
                } else {
                    "This account stores messages without encryption. Anyone with access to the server files can read them."
                },
                13,
                theme::ink()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(8.0)),
            reading(
                "This is encryption at rest, not end-to-end encryption. The server holds the key in memory while the vault is unlocked so it can sync with WhatsApp. Locking drops that key.",
                12,
                theme::moss()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    column![
                        row![
                            button(label("Lock now", 11, theme::ink()))
                                .padding(Padding::from([5, 8]))
                                .style(theme::secondary)
                                .on_press(Message::RequestConfirm(Confirm::Lock)),
                            gap(8),
                            label("The server zeroizes the key immediately.", 11, theme::moss()),
                        ]
                        .align_y(Alignment::Center),
                        if self.config.server_check_pending {
                            Element::from(
                                column![
                                    space().height(Length::Fixed(8.0)),
                                    label(
                                        "Unlocked on this device. The server will confirm the key once you're back online.",
                                        11,
                                        theme::signal_text(),
                                    ),
                                ]
                                .spacing(0),
                            )
                        } else {
                            Element::from(space().height(Length::Fixed(0.0)))
                        },
                    ]
                    .spacing(0),
                )
            } else {
                Element::from(label(
                    "Plain mode has no vault key to lock.",
                    11,
                    theme::moss()
                ))
            },
        ]
        .spacing(0);

        let motion = row![
            column![
                medium("Reduce motion", 14, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Arrival fades, drawer slides, and the rail expansion are skipped.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            toggler(self.reduce_motion)
                .on_toggle(Message::SetReduceMotion)
                .style(theme::toggler_style),
        ]
        .align_y(Alignment::Center);

        let server = column![
            label("Server URL", 12, theme::moss()),
            space().height(Length::Fixed(6.0)),
            row![
                text_input("https://ppipac.solta.tech", &self.server_input)
                    .on_input(Message::SettingsServerUrl)
                    .padding(9.0)
                    .size(13.0)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fill),
                gap(8),
                button(label("Use this server", 11, theme::ink()))
                    .padding(Padding::from([7, 10]))
                    .style(theme::secondary)
                    .on_press(Message::SaveSettingsServer),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(8.0)),
            label(
                "Changing servers signs you out locally. The cache for this account is kept until you log out.",
                11,
                theme::moss()
            ),
        ]
        .spacing(0);

        let danger = column![
            label(
                "Logging out clears the local cache and the saved session token. The server keeps your messages according to its own retention rules.",
                12,
                theme::moss()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            button(label("Log out", 11, theme::paper_color()))
                .padding(Padding::from([7, 11]))
                .style(theme::danger)
                .on_press(Message::RequestConfirm(Confirm::Logout)),
        ]
        .spacing(0);

        let body = column![
            button(label("← Conversation", 10, theme::moss()))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Settings", 24, theme::ink()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Account, storage, appearance, preferences, motion, and the machine this client talks to.",
                15,
                theme::moss()
            ),
            space().height(Length::Fixed(22.0)),
            section("Account", account.into()),
            section("Storage mode", storage.into()),
            section("Backup", self.backup_section()),
            section("Appearance", self.appearance_section()),
            section("Preferences", self.preferences_section()),
            section("Motion", motion.into()),
            section("Updates", self.updates_section()),
            section("Server", server.into()),
            section("Danger zone", danger.into()),
            label(
                "Account deletion is not part of phase 1 and is not offered here.",
                11,
                theme::moss()
            ),
        ]
        .spacing(0)
        .max_width(760.0);

        container(
            scrollable(container(body).padding(Padding::from([30, 36])))
                .height(Length::Fill)
                .style(theme::scrollable_style),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Backup policy / Google Drive                                         */
    /* --------------------------------------------------------------------- */

    /// Drive-only backup card: backups live only in the user's Google Drive;
    /// the server keeps none. Legacy server snapshots are resolved through the
    /// forced gate or the inline actions here.
    fn backup_section(&self) -> Element<'static, Message> {
        let plain = self
            .user
            .as_ref()
            .is_some_and(|user| user.storage_mode == StorageMode::Plain);
        let mut col = column![
            reading(backup::DRIVE_POLICY_LEDE, 13, theme::ink()).width(Length::Fill),
            space().height(Length::Fixed(8.0)),
            reading(backup::DRIVE_PRIVACY, 11, theme::moss()).width(Length::Fill),
        ]
        .spacing(0);
        if plain {
            col = col.push(space().height(Length::Fixed(12.0)));
            col = col.push(medium(backup::DRIVE_PLAIN_TITLE, 14, theme::ink()));
            col = col.push(space().height(Length::Fixed(4.0)));
            col =
                col.push(reading(backup::DRIVE_PLAIN_BODY, 12, theme::moss()).width(Length::Fill));
            return col.into();
        }

        col = col.push(space().height(Length::Fixed(14.0)));
        let status = self.drive_status.clone();
        let drive_busy = self.drive_busy;
        let auth_url = self.drive_auth_url.clone();
        let drive_error = self.drive_error.clone();
        let load_error = self.server_backup_load_error.clone();
        let backup_error = self.server_backup_error.clone();
        let server_status = self.server_backup.clone();

        if let Some(status) = status {
            if !status.configured {
                col = col.push(medium(backup::DRIVE_NOT_CONFIGURED_TITLE, 14, theme::ink()));
                col = col.push(space().height(Length::Fixed(4.0)));
                col = col.push(
                    reading(backup::DRIVE_NOT_CONFIGURED_BODY, 11, theme::moss())
                        .width(Length::Fill),
                );
            } else {
                let state_color = if status.connected {
                    theme::signal_text()
                } else {
                    theme::moss()
                };
                let mut header = row![chip(
                    if status.connected {
                        "Google Drive connected"
                    } else {
                        "Google Drive not connected"
                    },
                    state_color,
                    if status.connected {
                        theme::signal()
                    } else {
                        theme::sunk_color()
                    },
                ),]
                .align_y(Alignment::Center)
                .spacing(6);
                if let Some(email) = &status.google_email {
                    header = header.push(label(email.clone(), 11, theme::moss()));
                }
                col = col.push(header);
                if status.connected {
                    col = col.push(space().height(Length::Fixed(8.0)));
                    let last = status
                        .last_backup_at
                        .clone()
                        .unwrap_or_else(|| "Never".to_owned());
                    col = col.push(label(format!("Last backup · {last}"), 12, theme::ink()));
                    col = col.push(space().height(Length::Fixed(3.0)));
                    col = col.push(label(
                        format!(
                            "Backups on Drive · {} · {}",
                            status.backup_count,
                            if status.dirty {
                                "Waiting for backup"
                            } else {
                                "Up to date"
                            }
                        ),
                        11,
                        theme::moss(),
                    ));
                    if let Some(size) = status.last_backup_size {
                        col = col.push(space().height(Length::Fixed(3.0)));
                        col = col.push(label(
                            format!(
                                "Last backup size · {}",
                                backup::format_bytes(size.max(0) as u64)
                            ),
                            11,
                            theme::moss(),
                        ));
                    }
                    if let Some(code) = &status.last_error_code {
                        col = col.push(space().height(Length::Fixed(3.0)));
                        col = col.push(label(
                            format!("Last error · {code}"),
                            11,
                            theme::danger_color(),
                        ));
                    }
                    if status.restoring {
                        col = col.push(space().height(Length::Fixed(4.0)));
                        col = col.push(label(
                            "A restore from Drive is running; backups rest meanwhile.",
                            11,
                            theme::moss(),
                        ));
                    }
                    if status.disconnecting {
                        col = col.push(space().height(Length::Fixed(4.0)));
                        col = col.push(label(
                            "Deleting copies from your Google Drive…",
                            11,
                            theme::moss(),
                        ));
                    }
                }
                col = col.push(space().height(Length::Fixed(10.0)));
                let connect_label = if status.connected {
                    "Reconnect Google Drive"
                } else {
                    "Connect Google Drive"
                };
                let mut actions = row![button(label(
                    if drive_busy && !status.connected {
                        "Opening Google…"
                    } else {
                        connect_label
                    },
                    12,
                    theme::signal_ink(),
                ))
                .padding(Padding::from([7, 11]))
                .style(theme::primary)
                .on_press_maybe((!drive_busy).then_some(Message::DriveConnect)),]
                .align_y(Alignment::Center)
                .spacing(8);
                if status.connected {
                    actions = actions.push(
                        button(label(
                            if drive_busy {
                                "Backing up…"
                            } else {
                                "Back up now"
                            },
                            12,
                            theme::ink(),
                        ))
                        .padding(Padding::from([7, 10]))
                        .style(theme::secondary)
                        .on_press_maybe((!drive_busy).then_some(Message::DriveRunBackup)),
                    );
                }
                actions = actions.push(
                    button(label("Refresh", 11, theme::moss()))
                        .padding(Padding::from([5, 8]))
                        .style(theme::ghost)
                        .on_press(Message::DriveStatusRefresh),
                );
                col = col.push(actions);
                col = col.push(space().height(Length::Fixed(6.0)));
                col = col.push(label(
                    "Retention and file backup settings are managed on mobile/web; this desktop card shows status, connects Drive and runs a backup.",
                    10,
                    theme::moss(),
                ));
            }
        } else if drive_error.is_none() {
            col = col.push(label("Checking Google Drive backup…", 12, theme::moss()));
            col = col.push(space().height(Length::Fixed(8.0)));
            col = col.push(
                button(label("Refresh", 11, theme::moss()))
                    .padding(Padding::from([5, 8]))
                    .style(theme::secondary)
                    .on_press(Message::DriveStatusRefresh),
            );
        }

        if let Some(url) = auth_url {
            col = col.push(space().height(Length::Fixed(10.0)));
            col = col.push(label(
                "Finish Google Drive sign-in in your browser. The app polls status automatically.",
                11,
                theme::moss(),
            ));
            col = col.push(space().height(Length::Fixed(4.0)));
            col = col.push(
                container(
                    label(url.clone(), 10, theme::ink())
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                )
                .width(Length::Fill)
                .padding(Padding::from([7, 8]))
                .style(theme::paper_raised),
            );
            col = col.push(space().height(Length::Fixed(6.0)));
            col = col.push(
                button(label("Copy sign-in URL", 11, theme::moss()))
                    .padding(Padding::from([4, 7]))
                    .style(theme::secondary)
                    .on_press(Message::CopyText(url)),
            );
        }

        if let Some(error) = drive_error {
            col = col.push(space().height(Length::Fixed(8.0)));
            col = col.push(label(error, 11, theme::danger_color()));
        }
        if let Some(error) = load_error {
            col = col.push(space().height(Length::Fixed(8.0)));
            col = col.push(
                row![
                    label(error, 11, theme::danger_color()),
                    gap(8),
                    button(label("Retry", 11, theme::moss()))
                        .padding(Padding::from([4, 7]))
                        .style(theme::secondary)
                        .on_press(Message::ServerBackupRefresh),
                ]
                .align_y(Alignment::Center),
            );
        }
        if let Some(error) = backup_error {
            col = col.push(space().height(Length::Fixed(8.0)));
            col = col.push(label(error, 11, theme::danger_color()));
        }
        if let Some(status) = server_status {
            if status.pending {
                let summary = backup::server_backup_summary(&status);
                col = col.push(space().height(Length::Fixed(12.0)));
                col = col.push(medium(
                    format!("Legacy server backup pending · {summary}"),
                    13,
                    theme::signal_text(),
                ));
                col = col.push(space().height(Length::Fixed(4.0)));
                col = col.push(label(
                    "Move it to Google Drive (verified upload before delete) or delete it permanently.",
                    11,
                    theme::moss(),
                ));
            }
        }
        col.into()
    }

    /* --------------------------------------------------------------------- */
    /* Updates                                                               */
    /* --------------------------------------------------------------------- */

    /// The settings row for the updater: one switch, the current state, and the
    /// exact action that applies to it. Deliberately quiet — a failed check is
    /// only described here, never as a toast or a modal.
    fn updates_section(&self) -> Element<'static, Message> {
        let automatic = row![
            column![
                medium("Update automatically", 14, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Checks on launch, on focus (at most every 5 min) and hourly, then downloads and verifies the release in the background. Only github.com is contacted.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            toggler(self.config.check_updates)
                .on_toggle(Message::SetCheckUpdates)
                .style(theme::toggler_style),
        ]
        .align_y(Alignment::Center);

        let last = update::last_checked_label(
            self.config.update_prefs.last_checked_at,
            Utc::now().timestamp(),
        );
        let status: Element<'static, Message> = match &self.update {
            UpdateUi::Idle => {
                let mut line = if self.config.update_prefs.last_checked_at.is_some() {
                    format!(
                        "v{} · up to date · {}",
                        update::CURRENT_VERSION,
                        last
                    )
                } else {
                    format!("v{} · {}", update::CURRENT_VERSION, last)
                };
                if !self.config.check_updates {
                    line.push_str(" · automatic updates are off");
                }
                label(line, 11, theme::moss()).into()
            }
            UpdateUi::Checking => {
                label(format!("Checking for updates… · {}", last), 11, theme::moss()).into()
            }
            UpdateUi::Available(release) => column![
                label(
                    format!("v{} is available ({})", release.version, release.tag),
                    12,
                    theme::ink()
                ),
                space().height(Length::Fixed(6.0)),
                row![
                    button(label("Download and install", 11, theme::ink()))
                        .padding(Padding::from([6, 9]))
                        .style(theme::secondary)
                        .on_press(Message::InstallUpdate),
                    gap(8),
                    button(label("Later", 11, theme::moss()))
                        .padding(Padding::from([4, 6]))
                        .style(theme::ghost)
                        .on_press(Message::UpdateLater),
                    gap(4),
                    button(label("Skip this version", 10, theme::moss()))
                        .padding(Padding::from([4, 6]))
                        .style(theme::ghost)
                        .on_press(Message::UpdateSkip),
                ]
                .align_y(Alignment::Center),
                space().height(Length::Fixed(4.0)),
                label("Checked against its published sha256.", 10, theme::moss()),
            ]
            .spacing(0)
            .into(),
            UpdateUi::Installing => label(
                "Downloading, verifying the sha256, and installing the update in the background…",
                11,
                theme::moss(),
            )
            .into(),
            UpdateUi::Ready { version, .. } => column![
                label(
                    format!(
                        "v{version} is installed. Restart now, or it starts automatically the next time you open ppipac."
                    ),
                    12,
                    theme::ink()
                ),
                space().height(Length::Fixed(6.0)),
                row![
                    button(label("Restart now", 11, theme::paper_color()))
                        .padding(Padding::from([6, 9]))
                        .style(theme::primary)
                        .on_press(Message::RestartForUpdate),
                    gap(8),
                    if update::should_prompt_restart(version, &self.config.update_prefs) {
                        Element::from(
                            button(label("Later", 11, theme::moss()))
                                .padding(Padding::from([4, 6]))
                                .style(theme::ghost)
                                .on_press(Message::UpdateLater),
                        )
                    } else {
                        Element::from(label(
                            "Restart prompt hidden until next launch.",
                            10,
                            theme::moss(),
                        ))
                    },
                ]
                .align_y(Alignment::Center),
            ]
            .spacing(0)
            .into(),
            UpdateUi::Failed(error) => column![
                label(error.clone(), 11, theme::danger_color()),
                space().height(Length::Fixed(6.0)),
                button(label("Check again", 11, theme::moss()))
                    .padding(Padding::from([4, 6]))
                    .style(theme::ghost)
                    .on_press(Message::CheckUpdatesNow),
            ]
            .spacing(0)
            .into(),
        };

        column![
            automatic,
            space().height(Length::Fixed(12.0)),
            status,
            space().height(Length::Fixed(10.0)),
            row![
                button(label("Check now", 11, theme::signal_text()))
                    .padding(Padding::from([4, 6]))
                    .style(theme::ghost)
                    .on_press(Message::CheckUpdatesNow),
                gap(8),
                label(
                    format!(
                        "v{} · {} · {}",
                        update::CURRENT_VERSION,
                        update::host_target(),
                        update::TAG_PREFIX
                    ),
                    10,
                    theme::moss()
                ),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(6.0)),
            label(
                "Install to a directory you own (~/.local/bin). In a root-owned location the update refuses and says so.",
                11,
                theme::moss()
            ),
        ]
        .spacing(0)
        .into()
    }

    /// The non-blocking update banner in the conversation list header. It
    /// carries Download/Later/Skip or Restart/Later and disappears when there
    /// is nothing to do; Settings always keeps the full status and retry.
    fn update_affordance(&self) -> Element<'static, Message> {
        let content: Element<'static, Message> = match &self.update {
            UpdateUi::Available(release) => row![
                label(
                    format!("Update available — v{}", release.version),
                    11,
                    theme::signal_text()
                ),
                space().width(Length::Fill),
                button(label("Later", 11, theme::signal_text()))
                    .padding(Padding::from([2, 5]))
                    .style(theme::ghost)
                    .on_press(Message::UpdateLater),
                gap(4),
                button(label("Skip", 10, theme::signal_text()))
                    .padding(Padding::from([2, 5]))
                    .style(theme::ghost)
                    .on_press(Message::UpdateSkip),
                gap(4),
                button(label("Download", 11, theme::signal_text()))
                    .padding(Padding::from([2, 5]))
                    .style(theme::ghost)
                    .on_press(Message::InstallUpdate),
            ]
            .align_y(Alignment::Center)
            .into(),
            UpdateUi::Installing => row![
                label("Downloading update…", 11, theme::signal_text()),
                space().width(Length::Fill),
            ]
            .align_y(Alignment::Center)
            .into(),
            UpdateUi::Ready { version, .. }
                if update::should_prompt_restart(version, &self.config.update_prefs) =>
            {
                row![
                    label(
                        format!("v{version} installed — restart"),
                        11,
                        theme::signal_text()
                    ),
                    space().width(Length::Fill),
                    button(label("Later", 11, theme::signal_text()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::UpdateLater),
                    gap(4),
                    button(label("Restart", 11, theme::signal_text()))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost)
                        .on_press(Message::RestartForUpdate),
                ]
                .align_y(Alignment::Center)
                .into()
            }
            _ => {
                return space().height(Length::Fixed(0.0)).into();
            }
        };

        container(content)
            .width(Length::Fill)
            .padding(Padding::from([4, 7]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::with_alpha(theme::signal(), 0.12).into()),
                border: iced::Border::default()
                    .color(theme::rule())
                    .width(1)
                    .rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    /* --------------------------------------------------------------------- */
    /* Appearance                                                            */
    /* --------------------------------------------------------------------- */

    fn appearance_section(&self) -> Element<'static, Message> {
        let dark = self.config.appearance_dark;

        let swatch = |color: Color| -> Element<'static, Message> {
            container(space())
                .width(Length::Fixed(14.0))
                .height(Length::Fixed(14.0))
                .style(move |_theme| iced::widget::container::Style {
                    background: Some(color.into()),
                    border: iced::Border::default()
                        .color(theme::rule_strong())
                        .width(1)
                        .rounded(3),
                    ..iced::widget::container::Style::default()
                })
                .into()
        };

        let mut modes = column![].spacing(8);
        for mode in theme::AppearanceMode::ALL {
            let selected = self.config.appearance == mode;
            let palette = theme::palette_for(mode, dark);
            let preview = row![
                swatch(palette.paper),
                swatch(palette.signal),
                swatch(palette.bubble_in),
                swatch(palette.bubble_out),
            ]
            .spacing(4)
            .align_y(Alignment::Center);

            modes = modes.push(
                button(
                    row![
                        column![
                            medium(theme::mode_label(mode), 14, theme::ink()),
                            space().height(Length::Fixed(3.0)),
                            label(theme::mode_note(mode), 10, theme::moss())
                                .width(Length::Fill)
                                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                        ]
                        .spacing(0)
                        .width(Length::Fill),
                        preview,
                        gap(8),
                        if selected {
                            Element::from(label("Selected", 10, theme::signal_text()))
                        } else {
                            Element::from(label("Choose", 10, theme::moss()))
                        },
                    ]
                    .align_y(Alignment::Center)
                    .spacing(8),
                )
                .width(Length::Fill)
                .padding(Padding::from([8, 10]))
                .style(theme::choice(selected))
                .on_press(Message::SetAppearance(mode)),
            );
        }

        let variant = row![
            column![
                medium("Dark palette", 14, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Off uses the light desktop theme of the same app.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            toggler(dark)
                .on_toggle(Message::SetAppearanceDark)
                .style(theme::toggler_style),
        ]
        .align_y(Alignment::Center);

        column![
            reading(
                "The shell borrows the palette of the desktop client you already use. Only colours and contrast are mirrored — no logos, wordmarks or artwork.",
                12,
                theme::moss()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            modes,
            space().height(Length::Fixed(10.0)),
            variant,
        ]
        .spacing(0)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Preferences                                                           */
    /* --------------------------------------------------------------------- */

    fn custom_emoji_editor(&self) -> Element<'static, Message> {
        const CHOICES: &[&str] = &[
            "👍", "❤️", "😂", "🎉", "👀", "🙏", "🔥", "😮", "😢", "💯", "✅", "❌", "😍", "🤔",
            "😅", "🥳", "👏", "💪", "👌", "🤝", "🚀", "☕", "🍕", "🌙", "✨", "😎", "🤯", "🫡",
            "💀", "🫠", "🫶", "🙈", "🫣", "🤌", "🧠", "💡", "📌", "⚠️", "🔔", "💬",
        ];
        let selected: Vec<&str> = self.custom_palette_input.split_whitespace().collect();
        let mut grid = column![].spacing(4);
        for chunk in CHOICES.chunks(10) {
            let mut line = row![].spacing(3).align_y(Alignment::Center);
            for emoji in chunk {
                let active = selected.contains(emoji);
                line = line.push(
                    button(label(
                        *emoji,
                        16,
                        if active {
                            theme::signal_text()
                        } else {
                            theme::ink()
                        },
                    ))
                    .padding(Padding::from([2, 4]))
                    .style(theme::choice(active))
                    .on_press(Message::TogglePaletteEmoji((*emoji).to_owned())),
                );
            }
            grid = grid.push(line);
        }
        column![
            medium("Custom emoji palette", 14, theme::ink()),
            space().height(Length::Fixed(3.0)),
            label(
                "Pick up to six quick reactions for the message reaction row. Save to apply them to your account; Clear returns to the default six.",
                11,
                theme::moss(),
            ),
            space().height(Length::Fixed(8.0)),
            grid,
            space().height(Length::Fixed(8.0)),
            row![
                toggler(self.custom_palette_enabled)
                    .label("Enabled")
                    .on_toggle(Message::ToggleCustomPaletteEnabled)
                    .style(theme::toggler_style),
                gap(8),
                button(label("Save palette", 11, theme::signal_ink()))
                    .padding(Padding::from([5, 9]))
                    .style(theme::primary)
                    .on_press(Message::SaveCustomPalette),
                gap(6),
                button(label("Clear", 11, theme::moss()))
                    .padding(Padding::from([5, 9]))
                    .style(theme::ghost)
                    .on_press(Message::ClearCustomPalette),
                gap(8),
                label(
                    if selected.is_empty() {
                        "Using the default six reactions.".to_owned()
                    } else {
                        format!("Quick reactions: {}", selected.join(" "))
                    },
                    10,
                    theme::moss(),
                ),
            ]
            .align_y(Alignment::Center),
        ]
        .spacing(0)
        .into()
    }

    fn preferences_section(&self) -> Element<'static, Message> {
        let boolean = |key: &str| {
            self.preferences
                .get(key)
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false)
        };
        let choice = |key: &str, fallback: &str| {
            self.preferences
                .get(key)
                .and_then(serde_json::Value::as_str)
                .unwrap_or(fallback)
                .to_owned()
        };
        let incognito = boolean("privacy.incognito");
        let auto_lock = self
            .preferences
            .get("system.auto_lock_minutes")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(15);

        let group = |title: &'static str,
                     rows: Vec<Element<'static, Message>>|
         -> Element<'static, Message> {
            column![
                label(title, 10, theme::moss()),
                space().height(Length::Fixed(7.0)),
                column(rows).spacing(12),
                space().height(Length::Fixed(16.0)),
            ]
            .spacing(0)
            .into()
        };

        let privacy = group(
            "Privacy",
            vec![
                pref_toggle(
                    "Read receipts",
                    if incognito {
                        "Paused while incognito is on."
                    } else {
                        "Tell the other side when you open a conversation."
                    }
                    .to_owned(),
                    "privacy.read_receipts",
                    boolean("privacy.read_receipts"),
                    !incognito,
                ),
                pref_toggle(
                    "Typing indicators",
                    if incognito {
                        "Paused while incognito is on."
                    } else {
                        "Show a typing hint while you write."
                    }
                    .to_owned(),
                    "privacy.typing_indicators",
                    boolean("privacy.typing_indicators"),
                    !incognito,
                ),
                pref_toggle(
                    "Incognito",
                    "Hide your presence and pause read receipts and typing until you turn this off."
                        .to_owned(),
                    "privacy.incognito",
                    incognito,
                    true,
                ),
            ],
        );

        let archive = group(
            "Archive",
            vec![
                pref_toggle(
                    "Keep deleted messages",
                    "Leave deleted messages in the archive instead of removing them.".to_owned(),
                    "archive.keep_deleted",
                    boolean("archive.keep_deleted"),
                    true,
                ),
                pref_toggle(
                    "Keep view-once media",
                    "Keep opened view-once media in the archive rather than dropping it."
                        .to_owned(),
                    "archive.keep_view_once",
                    boolean("archive.keep_view_once"),
                    true,
                ),
                pref_toggle(
                    "Confirm reveals",
                    "Ask before a view-once message is opened.".to_owned(),
                    "archive.confirm_reveal",
                    boolean("archive.confirm_reveal"),
                    true,
                ),
            ],
        );

        let media = group(
            "Media",
            vec![
                pref_choices(
                    "Auto-download",
                    "Full media is fetched only when the connection matches this choice."
                        .to_owned(),
                    "media.auto_download",
                    &choice("media.auto_download", "wifi"),
                    &[
                        ("never", "Never"),
                        ("wifi", "Wi-Fi only"),
                        ("always", "Always"),
                    ],
                ),
                pref_toggle(
                    "Save to device",
                    "Also write downloaded media to this machine.".to_owned(),
                    "media.save_to_device",
                    boolean("media.save_to_device"),
                    true,
                ),
            ],
        );

        let messaging = group(
            "Messaging",
            vec![
                pref_toggle(
                    "Voice notes",
                    "Allow sending voice notes from the composer.".to_owned(),
                    "messaging.send_voice_notes",
                    boolean("messaging.send_voice_notes"),
                    true,
                ),
                pref_toggle(
                    "Local polls",
                    "Create polls that live on your ppipac server.".to_owned(),
                    "messaging.local_polls",
                    boolean("messaging.local_polls"),
                    true,
                ),
                pref_toggle(
                    "Scheduler",
                    "Schedule messages to send later.".to_owned(),
                    "messaging.scheduler",
                    boolean("messaging.scheduler"),
                    true,
                ),
                pref_toggle(
                    "Rules",
                    "Run message rules and automatic replies.".to_owned(),
                    "messaging.rules",
                    boolean("messaging.rules"),
                    true,
                ),
                self.custom_emoji_editor(),
            ],
        );

        let notifications = group(
            "Notifications",
            vec![
                pref_choices(
                    "Notify me",
                    "How much activity is worth an interruption.".to_owned(),
                    "notifications.mode",
                    &choice("notifications.mode", "all"),
                    &[
                        ("all", "Everything"),
                        ("mentions", "Mentions"),
                        ("none", "Nothing"),
                    ],
                ),
                pref_toggle(
                    "Sound",
                    if crate::sound::AVAILABLE {
                        "Play a short chime when a message arrives in another conversation."
                    } else {
                        "This build has no audio backend, so nothing will play. Rebuild with --features sound to enable the chime."
                    }
                    .to_owned(),
                    "notifications.sound",
                    boolean("notifications.sound"),
                    true,
                ),
                pref_toggle(
                    "Vibration",
                    "Use the device vibrator where the platform supports it.".to_owned(),
                    "notifications.vibration",
                    boolean("notifications.vibration"),
                    true,
                ),
            ],
        );

        let system = group(
            "System",
            vec![
                pref_minutes(
                    "Auto-lock",
                    format!(
                        "Lock the vault after {auto_lock} minutes of inactivity; 0 keeps it unlocked."
                    ),
                    "system.auto_lock_minutes",
                    auto_lock,
                ),
                pref_toggle(
                    "Automatic updates",
                    "Install desktop updates without asking.".to_owned(),
                    "system.auto_update",
                    boolean("system.auto_update"),
                    true,
                ),
                pref_choices(
                    "Update channel",
                    "Beta builds land earlier and break more often.".to_owned(),
                    "system.update_channel",
                    &choice("system.update_channel", "beta"),
                    &[("stable", "Stable"), ("beta", "Beta")],
                ),
            ],
        );

        let mut body = column![
            reading(
                "Preferences are stored on your account, so they follow you to another machine.",
                13,
                theme::moss()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(6.0)),
            label(
                "Rows marked 0.5.0 are saved now; this build does not apply them yet.",
                11,
                theme::moss()
            ),
            space().height(Length::Fixed(12.0)),
        ]
        .spacing(0);

        if self.preferences_loading {
            body = body.push(label("Reading preferences…", 11, theme::moss()));
            body = body.push(space().height(Length::Fixed(8.0)));
        }
        if let Some(error) = &self.preferences_error {
            body = body.push(label(error.clone(), 11, theme::danger_color()));
            body = body.push(space().height(Length::Fixed(8.0)));
        }

        body.push(privacy)
            .push(archive)
            .push(media)
            .push(messaging)
            .push(notifications)
            .push(system)
            .into()
    }

    /* --------------------------------------------------------------------- */
    /* Saved messages                                                        */
    /* --------------------------------------------------------------------- */

    fn saved_view(&self) -> Element<'_, Message> {
        let mut body = column![
            button(label("← Conversation", 10, theme::moss()))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Saved", 24, theme::ink()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Messages you keep for later, across every source. Saving is local to your ppipac server and never tells the other network.",
                15,
                theme::moss()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            label(
                if self.saved_loading {
                    "Reading saved messages…".to_owned()
                } else {
                    format!(
                        "{} saved {}",
                        self.saved_messages.len(),
                        if self.saved_messages.len() == 1 {
                            "message"
                        } else {
                            "messages"
                        }
                    )
                },
                11,
                theme::moss()
            ),
            space().height(Length::Fixed(16.0)),
            hr(),
            space().height(Length::Fixed(12.0)),
        ]
        .spacing(0)
        .max_width(820.0);

        if let Some(error) = &self.saved_error {
            body = body.push(
                column![
                    medium("Saved messages could not load.", 16, theme::ink()),
                    space().height(Length::Fixed(4.0)),
                    label(error.clone(), 11, theme::moss()),
                    space().height(Length::Fixed(10.0)),
                    button(label("Try again", 11, theme::ink()))
                        .padding(Padding::from([5, 9]))
                        .style(theme::secondary)
                        .on_press(Message::OpenSaved),
                ]
                .spacing(0),
            );
        } else if self.saved_loading && self.saved_messages.is_empty() {
            body = body.push(label("Reading saved messages…", 12, theme::moss()));
        } else if self.saved_messages.is_empty() {
            body = body.push(
                column![
                    reading("Nothing saved yet.", 18, theme::ink()),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Open a conversation, use the message menu, and choose Star. Saved items then appear here with a jump back to their conversation.",
                        12,
                        theme::moss()
                    )
                    .width(Length::Fill),
                    space().height(Length::Fixed(12.0)),
                    button(label("Refresh", 11, theme::ink()))
                        .padding(Padding::from([5, 9]))
                        .style(theme::secondary)
                        .on_press(Message::OpenSaved),
                ]
                .spacing(0),
            );
        } else {
            for message in &self.saved_messages {
                let chat = self
                    .chats
                    .iter()
                    .find(|entry| entry.chat.id == message.chat_id)
                    .map(|entry| &entry.chat);
                let title = chat
                    .map(|chat| chat.title.clone())
                    .unwrap_or_else(|| "Unknown conversation".to_owned());
                let source = chat
                    .map(|chat| chat.source.clone())
                    .unwrap_or_else(|| message.source.clone());
                let sender = if message.is_outgoing() {
                    "You".to_owned()
                } else {
                    chat.map(|chat| chat.title.clone())
                        .unwrap_or_else(|| message.sender_id.clone())
                };
                let time = format_time(&message.timestamp);
                let snippet = if message.deleted {
                    "Deleted message — content is retained privately on your server.".to_owned()
                } else {
                    message
                        .text
                        .clone()
                        .filter(|text| !text.trim().is_empty())
                        .map(|text| truncate(&text, 180))
                        .unwrap_or_else(|| "Attachment".to_owned())
                };
                let removing = self.saved_removing.as_deref() == Some(message.id.as_str());

                let mut header = row![
                    source_chip(&source, theme::moss(), theme::paper_color()),
                    button(label(truncate(&title, 48), 13, theme::ink()))
                        .padding(Padding::from([2, 3]))
                        .style(theme::ghost)
                        .on_press(Message::SelectChat(message.chat_id.clone())),
                    label(format!("· {sender}"), 10, theme::moss()),
                    space().width(Length::Fill),
                    label(time, 10, theme::moss()),
                ]
                .align_y(Alignment::Center)
                .spacing(6);

                header = if removing {
                    header.push(label("Removing…", 10, theme::moss()))
                } else {
                    header.push(
                        button(label("★ Saved", 10, theme::signal_text()))
                            .padding(Padding::from([2, 4]))
                            .style(theme::ghost)
                            .on_press(Message::RemoveSaved(message.id.clone())),
                    )
                };

                let mut entry = column![
                    header,
                    space().height(Length::Fixed(4.0)),
                    text(snippet)
                        .size(13.0)
                        .font(ui_font())
                        .color(theme::ink())
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                ]
                .spacing(0)
                .width(Length::Fill);

                if let Some(poll) = &message.poll {
                    entry = entry.push(label(
                        format!("Poll · {}", poll.question),
                        10,
                        theme::moss(),
                    ));
                }
                if let Some(media) = &message.media {
                    if !message.deleted {
                        entry = entry.push(label(
                            format!("{} attachment", media.kind),
                            10,
                            theme::moss(),
                        ));
                    }
                }

                body = body.push(
                    column![
                        entry,
                        space().height(Length::Fixed(10.0)),
                        hr(),
                        space().height(Length::Fixed(10.0)),
                    ]
                    .spacing(0),
                );
            }

            if self.saved_next.is_some() {
                body = body.push(
                    row![
                        space().width(Length::Fill),
                        button(label(
                            if self.saved_loading_more {
                                "Loading…"
                            } else {
                                "Load older saved messages"
                            },
                            11,
                            theme::ink()
                        ))
                        .padding(Padding::from([5, 9]))
                        .style(theme::secondary)
                        .on_press(Message::LoadOlderSaved),
                        space().width(Length::Fill),
                    ]
                    .align_y(Alignment::Center),
                );
            }
        }

        container(
            scrollable(container(body).padding(Padding::from([30, 36])))
                .height(Length::Fill)
                .style(theme::scrollable_style),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .style(theme::paper)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Details drawer                                                        */
    /* --------------------------------------------------------------------- */

    fn details_view(&self, value: f32) -> Element<'_, Message> {
        let width = 300.0 * value.clamp(0.0, 1.0);
        let Some(chat) = self.selected_chat() else {
            return container(space())
                .width(Length::Fixed(width))
                .height(Length::Fill)
                .style(theme::paper_raised)
                .into();
        };

        let contact = self.selected_contact();
        let contact_share = self
            .share_payload_for_contact(chat, contact)
            .map(Message::Share)
            .unwrap_or(Message::ShareUnavailable);
        let name = contact
            .and_then(|contact| contact.name.clone())
            .unwrap_or_else(|| chat.title.clone());
        let phone = contact
            .and_then(|contact| contact.phone_number.clone())
            .unwrap_or_default();
        let encrypted = self
            .user
            .as_ref()
            .is_none_or(|user| user.storage_mode == StorageMode::Encrypted);

        let identity = column![
            initials_avatar(&name, &chat.id, 44.0),
            space().height(Length::Fixed(10.0)),
            medium(name.clone(), 17, theme::ink()),
            if phone.is_empty() {
                Element::from(space().height(Length::Fixed(0.0)))
            } else {
                Element::from(label(phone, 11, theme::moss()))
            },
            space().height(Length::Fixed(5.0)),
            label(source_label(&chat.source), 11, theme::moss()),
            if let Some(account) = self.account_for(chat.account_id.as_deref()) {
                Element::from(label(account.display_name.clone(), 11, theme::moss()))
            } else {
                Element::from(space().height(Length::Fixed(0.0)))
            },
            if let Some(seconds) = chat.disappearing_seconds {
                Element::from(label(disappearing_label(seconds), 11, theme::signal_text()))
            } else {
                Element::from(space().height(Length::Fixed(0.0)))
            },
            space().height(Length::Fixed(6.0)),
            label(
                capability_summary(&self.capabilities_for_chat(chat)),
                9,
                theme::moss()
            ),
        ]
        .spacing(0);

        let vault = column![
            label("Vault", 11, theme::moss()),
            space().height(Length::Fixed(4.0)),
            medium(
                if !encrypted {
                    "Plain"
                } else if self.dek.is_some() {
                    "Encrypted · unlocked"
                } else {
                    "Encrypted · locked"
                },
                14,
                theme::ink()
            ),
            space().height(Length::Fixed(4.0)),
            label(
                if encrypted {
                    "The key is held in memory while unlocked and dropped on lock."
                } else {
                    "Messages are stored without encryption on this server."
                },
                11,
                theme::moss()
            ),
        ]
        .spacing(0);

        let mut body = column![
            label("Conversation", 11, theme::moss()),
            space().height(Length::Fixed(14.0)),
            identity,
            space().height(Length::Fixed(20.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            vault,
            space().height(Length::Fixed(16.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label(format!("{} unread", chat.unread_count), 11, theme::moss()),
            space().height(Length::Fixed(8.0)),
            row![
                button(label("Copy chat title", 11, theme::moss()))
                    .height(Length::Fixed(40.0))
                    .padding(Padding::from([0, 8]))
                    .style(theme::ghost)
                    .on_press(Message::CopyText(chat.title.clone())),
                gap(6),
                share_ghost_button(
                    "Share contact",
                    theme::moss(),
                    contact_share,
                    "Copy contact details and chat link to share",
                ),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
            label("Notifications", 11, theme::moss()),
            space().height(Length::Fixed(6.0)),
            {
                let level = chat.effective_level();
                let busy = self.mute_busy.as_deref() == Some(chat.id.as_str());
                let mut level_row = row![].spacing(4).align_y(Alignment::Center);
                for option in [
                    NotificationLevel::All,
                    NotificationLevel::Mentions,
                    NotificationLevel::None,
                ] {
                    let active = level == option;
                    level_row = level_row.push(
                        button(label(
                            option.label(),
                            10,
                            if active {
                                theme::signal_text()
                            } else {
                                theme::moss()
                            },
                        ))
                        .padding(Padding::from([4, 7]))
                        .style(theme::choice(active))
                        .on_press_maybe((!busy && !active).then(|| {
                            Message::SetNotificationLevel {
                                chat_id: chat.id.clone(),
                                level: option,
                            }
                        })),
                    );
                }
                let hint = match level {
                    NotificationLevel::All => "Every message notifies you",
                    NotificationLevel::Mentions => "Only mentions, @all and direct messages",
                    NotificationLevel::None => "Silenced — no notifications or sounds",
                };
                let mut block = column![
                    level_row,
                    space().height(Length::Fixed(4.0)),
                    label(hint, 10, theme::moss())
                ];
                if let Some(notice) = &self.mute_notice {
                    block = block.push(label(notice.clone(), 10, theme::moss()));
                }
                if let Some(error) = &self.mute_error {
                    block = block.push(label(error.clone(), 10, theme::danger_color()));
                }
                Element::from(block)
            },
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
            label("Local organisation", 11, theme::moss()),
            space().height(Length::Fixed(6.0)),
            {
                let meta = self.chat_meta_for(&chat.id);
                Element::from(
                    column![
                        row![
                            toggle_action(
                                if meta.pinned { "Pinned" } else { "Pin" },
                                Message::ToggleChatMeta {
                                    chat_id: chat.id.clone(),
                                    action: ChatMetaAction::Pin,
                                },
                                meta.pinned,
                            ),
                            gap(4),
                            toggle_action(
                                if meta.archived { "Archived" } else { "Archive" },
                                Message::ToggleChatMeta {
                                    chat_id: chat.id.clone(),
                                    action: ChatMetaAction::Archive,
                                },
                                meta.archived,
                            ),
                        ]
                        .align_y(Alignment::Center),
                        space().height(Length::Fixed(6.0)),
                        label("Labels (comma separated, local only)", 10, theme::moss()),
                        space().height(Length::Fixed(4.0)),
                        row![
                            text_input("family, work", &self.labels_input)
                                .on_input(Message::LabelsChanged)
                                .on_submit(Message::SaveLabels)
                                .padding(6.0)
                                .size(11.0)
                                .font(ui_font())
                                .style(theme::field)
                                .width(Length::Fill),
                            gap(4),
                            button(label("Save", 10, theme::signal_ink()))
                                .padding(Padding::from([4, 7]))
                                .style(theme::primary)
                                .on_press(Message::SaveLabels),
                        ]
                        .align_y(Alignment::Center),
                        space().height(Length::Fixed(8.0)),
                        button(label("Export conversation JSON", 10, theme::moss()))
                            .padding(Padding::from([3, 5]))
                            .style(theme::ghost)
                            .on_press(Message::ExportConversation),
                    ]
                    .spacing(0),
                )
            },
            space().height(Length::Fixed(22.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label("Danger zone", 11, theme::danger_color()),
            space().height(Length::Fixed(6.0)),
            label(
                "Logging out clears this device’s cache and session.",
                11,
                theme::moss()
            ),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    row![
                        button(label("Lock now", 11, theme::ink()))
                            .padding(Padding::from([5, 8]))
                            .style(theme::secondary)
                            .on_press(Message::RequestConfirm(Confirm::Lock)),
                        gap(6),
                        button(label("Log out", 11, theme::danger_color()))
                            .padding(Padding::from([5, 8]))
                            .style(theme::danger_outline)
                            .on_press(Message::RequestConfirm(Confirm::Logout)),
                    ]
                    .align_y(Alignment::Center),
                )
            } else {
                Element::from(
                    button(label("Log out", 11, theme::danger_color()))
                        .padding(Padding::from([5, 8]))
                        .style(theme::danger_outline)
                        .on_press(Message::RequestConfirm(Confirm::Logout)),
                )
            },
        ]
        .spacing(0);

        body = body.push(space().height(Length::Fill));
        body = body.push(
            button(label("Close details", 10, theme::moss()))
                .padding(Padding::from([3, 5]))
                .style(theme::ghost)
                .on_press(Message::ToggleDetails),
        );

        container(
            scrollable(container(body).padding(Padding::from([18, 16])))
                .height(Length::Fill)
                .style(theme::scrollable_style),
        )
        .width(Length::Fixed(width))
        .height(Length::Fill)
        .style(|_theme| iced::widget::container::Style {
            background: Some(theme::raised_color().into()),
            border: iced::Border::default().color(theme::rule()).width(1.0),
            ..iced::widget::container::Style::default()
        })
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Overlays                                                              */
    /* --------------------------------------------------------------------- */

    /// Forced, non-dismissible gate shown over the workspace while a legacy
    /// server backup exists. Move uploads a verified fresh Drive archive
    /// before the server deletes anything; delete always confirms first.
    fn server_backup_gate_view(&self) -> Element<'static, Message> {
        let Some(status) = self.server_backup.clone() else {
            return space().into();
        };
        if !status.pending {
            return space().into();
        }
        let plain_mode = self
            .user
            .as_ref()
            .is_some_and(|user| user.storage_mode == StorageMode::Plain);
        let mode = backup::server_backup_action_mode(Some(&status), plain_mode);
        let block_reason = backup::server_backup_block_reason(Some(&status), plain_mode);
        let busy = self.server_backup_busy || self.server_backup_delete_busy;
        let move_busy = self.server_backup_busy;
        let delete_busy = self.server_backup_delete_busy;
        let drive_busy = self.drive_busy;
        let summary = format!(
            "Files on the server: {} ({})",
            status.files.len(),
            backup::format_bytes(status.total_bytes)
        );

        let mut files = column![].spacing(2);
        for file in &status.files {
            files = files.push(
                row![
                    label(file.name.clone(), 11, theme::ink()).width(Length::Fill),
                    label(backup::format_bytes(file.size_bytes), 11, theme::moss()),
                ]
                .align_y(Alignment::Center)
                .spacing(8),
            );
        }

        let mut body = column![
            label(backup::COPY_TITLE, 21, theme::ink()),
            space().height(Length::Fixed(8.0)),
            reading(backup::COPY_BODY, 13, theme::moss())
                .width(Length::Fill)
                .line_height(1.45),
            space().height(Length::Fixed(14.0)),
            container(
                column![
                    medium(summary, 13, theme::ink()),
                    space().height(Length::Fixed(4.0)),
                    files,
                ]
                .spacing(0),
            )
            .width(Length::Fill)
            .padding(Padding::from([9, 10]))
            .style(theme::paper_raised),
        ]
        .spacing(0)
        .max_width(560.0);

        if let Some(reason) = block_reason {
            body = body.push(space().height(Length::Fixed(10.0)));
            body = body.push(label(reason, 11, theme::signal_text()));
        }
        if let Some(error) = &self.server_backup_load_error {
            body = body.push(space().height(Length::Fixed(8.0)));
            body = body.push(label(error.clone(), 11, theme::danger_color()));
        }
        if let Some(error) = &self.server_backup_error {
            body = body.push(space().height(Length::Fixed(8.0)));
            body = body.push(label(error.clone(), 11, theme::danger_color()));
        }
        if let Some(error) = &self.drive_error {
            body = body.push(space().height(Length::Fixed(8.0)));
            body = body.push(label(error.clone(), 11, theme::danger_color()));
        }
        if let Some(url) = &self.drive_auth_url {
            body = body.push(space().height(Length::Fixed(10.0)));
            body = body.push(label(
                "Finish Google Drive sign-in in your browser, then return here.",
                11,
                theme::moss(),
            ));
            body = body.push(space().height(Length::Fixed(4.0)));
            body = body.push(
                container(
                    label(url.clone(), 10, theme::ink())
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                )
                .width(Length::Fill)
                .padding(Padding::from([7, 8]))
                .style(theme::paper_raised),
            );
            body = body.push(space().height(Length::Fixed(6.0)));
            body = body.push(
                button(label("Copy sign-in URL", 11, theme::moss()))
                    .padding(Padding::from([4, 7]))
                    .style(theme::secondary)
                    .on_press(Message::CopyText(url.clone())),
            );
        }

        let primary_label = match mode {
            backup::ServerBackupActionMode::Connect => {
                if drive_busy || move_busy {
                    backup::COPY_MOVING
                } else {
                    backup::COPY_CONNECT_AND_MOVE
                }
            }
            backup::ServerBackupActionMode::Move => {
                if move_busy {
                    backup::COPY_MOVING
                } else {
                    backup::COPY_MOVE_TO_DRIVE
                }
            }
            backup::ServerBackupActionMode::Unlock => "Unlock ppipac",
            backup::ServerBackupActionMode::Blocked => backup::COPY_MOVE_TO_DRIVE,
        };
        let primary_enabled = matches!(
            mode,
            backup::ServerBackupActionMode::Connect | backup::ServerBackupActionMode::Move
        ) && !busy
            && !drive_busy;
        let primary_message = match mode {
            backup::ServerBackupActionMode::Connect => Message::DriveConnect,
            _ => Message::ServerBackupMove,
        };

        body = body.push(space().height(Length::Fixed(16.0)));
        body = body.push(
            row![
                button(label(
                    primary_label,
                    12,
                    if primary_enabled {
                        theme::signal_ink()
                    } else {
                        theme::moss()
                    },
                ))
                .padding(Padding::from([8, 12]))
                .style(if primary_enabled {
                    theme::primary
                } else {
                    theme::secondary
                })
                .on_press_maybe(primary_enabled.then_some(primary_message)),
                gap(8),
                button(label(
                    if delete_busy {
                        backup::COPY_DELETING
                    } else {
                        backup::COPY_DELETE_ACTION
                    },
                    12,
                    theme::danger_color(),
                ))
                .padding(Padding::from([8, 12]))
                .style(theme::danger_outline)
                .on_press_maybe(
                    (!busy).then_some(Message::RequestConfirm(Confirm::ServerBackupDelete)),
                ),
                space().width(Length::Fill),
                button(label("Refresh", 11, theme::moss()))
                    .padding(Padding::from([5, 8]))
                    .style(theme::ghost)
                    .on_press_maybe(
                        (!self.server_backup_in_flight).then_some(Message::ServerBackupRefresh),
                    ),
            ]
            .align_y(Alignment::Center)
            .spacing(8),
        );
        body = body.push(space().height(Length::Fixed(12.0)));
        body = body.push(
            row![
                label(
                    "There is no dismiss button: move the backup to Google Drive or delete it to continue.",
                    10,
                    theme::moss(),
                )
                .width(Length::Fill),
                button(label("Log out", 11, theme::moss()))
                    .padding(Padding::from([5, 8]))
                    .style(theme::ghost)
                    .on_press_maybe(
                        (!busy).then_some(Message::RequestConfirm(Confirm::Logout)),
                    ),
            ]
            .align_y(Alignment::Center)
            .spacing(8),
        );

        let dialog = container(body)
            .width(Length::Fixed(600.0))
            .padding(Padding::from([24, 26]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::raised_color().into()),
                border: iced::Border::default()
                    .color(theme::edge())
                    .width(1.0)
                    .rounded(2),
                shadow: iced::Shadow {
                    color: Color::from_rgba8(0, 0, 0, 0.20),
                    offset: iced::Vector::new(0.0, 8.0),
                    blur_radius: 28.0,
                },
                ..iced::widget::container::Style::default()
            });

        iced::widget::opaque(
            container(dialog)
                .width(Length::Fill)
                .height(Length::Fill)
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(Color::from_rgba8(0, 0, 0, 0.42).into()),
                    ..iced::widget::container::Style::default()
                }),
        )
    }

    fn toast_view(&self) -> Element<'_, Message> {
        let Some(toast) = &self.toast else {
            return space().into();
        };
        let (background, foreground) = match toast.tone {
            ToastTone::Info => (theme::ink(), theme::paper_color()),
            ToastTone::Success => (theme::spine_bg(), theme::spine_ink()),
            ToastTone::Error => (theme::danger_color(), theme::paper_color()),
        };
        container(
            container(
                row![
                    reading(toast.text.clone(), 13, foreground).width(Length::Fill),
                    gap(10),
                    button(label("Dismiss", 10, foreground))
                        .padding(Padding::from([2, 5]))
                        .style(theme::ghost_on_spine)
                        .on_press(Message::DismissToast),
                ]
                .align_y(Alignment::Center),
            )
            .max_width(620.0)
            .padding(Padding::from([9, 12]))
            .style(move |_theme| iced::widget::container::Style {
                background: Some(background.into()),
                border: iced::Border::default().rounded(2),
                ..iced::widget::container::Style::default()
            }),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .align_x(Alignment::Center)
        .align_y(Alignment::End)
        .padding(20.0)
        .into()
    }

    fn confirm_view(&self) -> Element<'_, Message> {
        let Some(confirm) = &self.confirm else {
            return space().into();
        };

        let (title, body): (&str, String) = match confirm {
            Confirm::Lock => (
                "Lock the vault?",
                "The server drops its in-memory key immediately. You will need your PIN to read or send messages again.".to_owned(),
            ),
            Confirm::Logout => (
                "Log out?",
                "This clears the local cache and the saved session token. Messages stay on your server. The vault key is dropped.".to_owned(),
            ),
            Confirm::WhatsAppLogout => (
                "Disconnect WhatsApp?",
                "The bridge unlinks the phone and deletes its credentials. Conversations already on this server stay here.".to_owned(),
            ),
            Confirm::AccountDelete { display_name, .. } => (
                "Delete this account?",
                format!(
                    "Deleting {display_name} stops the bridge and removes its stored credentials. Conversations already on this server stay here."
                ),
            ),
            Confirm::AccountLogout { display_name, .. } => (
                "Log out this account?",
                format!(
                    "Logging out {display_name} revokes its credentials on the bridge. You can add the account again with fresh credentials."
                ),
            ),
            Confirm::Reveal { view_once, .. } => {
                if *view_once {
                    (
                        "Reveal archived media?",
                        "This was meant to be viewed once. Revealing keeps the archived copy in your history.".to_owned(),
                    )
                } else {
                    (
                        "Reveal deleted content?",
                        "The content was deleted but retained encrypted on your server. Revealing keeps it visible in this conversation.".to_owned(),
                    )
                }
            }
            Confirm::DeleteMessage { view_once, .. } => {
                if *view_once {
                    (
                        "Delete this view-once message?",
                        "Delete for me hides it here. Delete for everyone also removes it for other people where the bridge supports it. A copy stays encrypted on your server.".to_owned(),
                    )
                } else {
                    (
                        "Delete this message?",
                        "Delete for me hides it here. Delete for everyone also removes it for other people. A copy stays encrypted on your server; this is not secure erasure.".to_owned(),
                    )
                }
            }
            Confirm::ServerBackupDelete => (
                backup::COPY_DELETE_CONFIRM_TITLE,
                backup::COPY_DELETE_CONFIRM_BODY.to_owned(),
            ),
        };

        let mut actions = row![].spacing(8).align_y(Alignment::Center);

        match confirm {
            Confirm::Reveal { .. } => {
                actions = actions.push(
                    button(label("Reveal", 12, theme::signal_ink()))
                        .padding(Padding::from([7, 11]))
                        .style(theme::primary)
                        .on_press(Message::ConfirmAction),
                );
            }
            Confirm::DeleteMessage { message_id, .. } => {
                actions = actions.push(
                    button(label("Delete for me", 11, theme::ink()))
                        .padding(Padding::from([7, 10]))
                        .style(theme::secondary)
                        .on_press(Message::DeleteMessage {
                            message_id: message_id.clone(),
                            for_everyone: false,
                        }),
                );
                actions = actions.push(
                    button(label("Delete for everyone", 11, theme::paper_color()))
                        .padding(Padding::from([7, 10]))
                        .style(theme::danger)
                        .on_press(Message::DeleteMessage {
                            message_id: message_id.clone(),
                            for_everyone: true,
                        }),
                );
            }
            Confirm::ServerBackupDelete => {
                actions = actions.push(
                    button(label(
                        backup::COPY_DELETE_CONFIRM_ACTION,
                        11,
                        theme::paper_color(),
                    ))
                    .padding(Padding::from([7, 10]))
                    .style(theme::danger)
                    .on_press(Message::ConfirmAction),
                );
            }
            _ => {
                actions = actions.push(
                    button(label("Confirm", 12, theme::signal_ink()))
                        .padding(Padding::from([7, 11]))
                        .style(theme::primary)
                        .on_press(Message::ConfirmAction),
                );
            }
        }

        actions = actions.push(
            button(label("Cancel", 12, theme::moss()))
                .padding(Padding::from([7, 10]))
                .style(theme::ghost)
                .on_press(Message::CancelConfirm),
        );

        let dialog = container(
            column![
                label(title, 19, theme::ink()),
                space().height(Length::Fixed(8.0)),
                reading(body, 13, theme::moss())
                    .width(Length::Fill)
                    .line_height(1.5),
                space().height(Length::Fixed(18.0)),
                actions,
            ]
            .spacing(0),
        )
        .width(Length::Fixed(430.0))
        .padding(Padding::from([22, 24]))
        .style(|_theme| iced::widget::container::Style {
            background: Some(theme::raised_color().into()),
            border: iced::Border::default()
                .color(theme::edge())
                .width(1.0)
                .rounded(2),
            shadow: iced::Shadow {
                color: Color::from_rgba8(0, 0, 0, 0.18),
                offset: iced::Vector::new(0.0, 8.0),
                blur_radius: 24.0,
            },
            ..iced::widget::container::Style::default()
        });

        iced::widget::opaque(
            container(dialog)
                .width(Length::Fill)
                .height(Length::Fill)
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(Color::from_rgba8(0, 0, 0, 0.34).into()),
                    ..iced::widget::container::Style::default()
                }),
        )
    }
}

/* ------------------------------------------------------------------------- */
/* Standalone widgets                                                        */
/* ------------------------------------------------------------------------- */

fn new_chat_row(
    title: String,
    subtitle: String,
    action: String,
    busy: bool,
    disabled: bool,
    explanation: Option<String>,
    error: Option<String>,
    message: Option<Message>,
) -> Element<'static, Message> {
    let mut body = column![
        medium(title, 13, theme::ink()),
        label(subtitle, 11, theme::moss())
    ]
    .spacing(1)
    .width(Length::Fill);
    if let Some(explanation) = explanation {
        body = body.push(label(explanation, 10, theme::moss()));
    }
    if let Some(error) = error {
        body = body.push(label(error, 10, theme::danger_color()));
    }
    let action_text = if busy {
        "Working…".to_owned()
    } else {
        action
    };
    let inner = row![
        body,
        label(
            action_text,
            11,
            if disabled {
                theme::moss()
            } else {
                theme::signal_text()
            },
        ),
    ]
    .align_y(Alignment::Center)
    .spacing(8);
    let press = if disabled || busy { None } else { message };
    button(inner)
        .width(Length::Fill)
        .padding(Padding::from([9, 12]))
        .style(theme::chat_row(false))
        .on_press_maybe(press)
        .into()
}

fn source_rail_button(
    label_text: &'static str,
    short: &'static str,
    active: bool,
    unread: u32,
    connected: bool,
    message: Message,
) -> Element<'static, Message> {
    let color = if active {
        theme::signal_text()
    } else {
        theme::moss()
    };
    let short_badge: Element<'static, Message> = if short == "SC" {
        chip(short, SNAPCHAT_INK, SNAPCHAT_YELLOW)
    } else {
        medium(short, 10, color).into()
    };
    let mut content = column![
        short_badge,
        space().height(Length::Fixed(2.0)),
        label(label_text, 8, color),
        if unread > 0 {
            Element::from(label(format!("{unread}"), 8, theme::signal_text()))
        } else {
            Element::from(space().height(Length::Fixed(0.0)))
        },
    ]
    .spacing(0)
    .width(Length::Fill)
    .align_x(Alignment::Center);
    content = content.push(if connected {
        glyph("●", theme::moss())
    } else {
        glyph("○", theme::spine_soft())
    });
    button(content)
        .width(Length::Fill)
        .padding(Padding::from([5, 2]))
        .style(theme::choice(active))
        .on_press(message)
        .into()
}

fn toggle_action(
    label_text: &'static str,
    message: Message,
    active: bool,
) -> Element<'static, Message> {
    button(label(
        label_text,
        10,
        if active {
            theme::signal_text()
        } else {
            theme::moss()
        },
    ))
    .padding(Padding::from([3, 6]))
    .style(theme::choice(active))
    .on_press(message)
    .into()
}

fn capability_summary(caps: &Capabilities) -> String {
    let mut features = Vec::new();
    for (capability, name) in [
        (Capability::Media, "media"),
        (Capability::Reactions, "reactions"),
        (Capability::Replies, "replies"),
        (Capability::PrivateReply, "private replies"),
        (Capability::Threads, "threads"),
        (Capability::Edits, "edits"),
        (Capability::Deletes, "deletes"),
        (Capability::NativePolls, "native polls"),
        (Capability::LocalPolls, "local polls"),
        (Capability::Voice, "voice"),
        (Capability::Stickers, "stickers"),
        (Capability::Mentions, "mentions"),
        (Capability::Presence, "presence"),
    ] {
        if caps.allows(capability) {
            features.push(name);
        }
    }
    if features.is_empty() {
        "Text only".to_owned()
    } else {
        features.join(" · ")
    }
}

fn disappearing_label(seconds: u64) -> String {
    if seconds >= 86_400 {
        format!("Disappearing · {}d", seconds / 86_400)
    } else if seconds >= 3_600 {
        format!("Disappearing · {}h", seconds / 3_600)
    } else {
        format!("Disappearing · {}m", (seconds / 60).max(1))
    }
}

fn expiry_label(value: &str) -> String {
    let Ok(time) = chrono::DateTime::parse_from_rfc3339(value) else {
        return value.to_owned();
    };
    let local = time.with_timezone(&Local);
    let seconds = (local.with_timezone(&Utc) - Utc::now()).num_seconds();
    if seconds <= 0 {
        "expired".to_owned()
    } else if seconds < 3_600 {
        format!("in {}m", (seconds / 60).max(1))
    } else if seconds < 86_400 {
        format!("in {}h", seconds / 3_600)
    } else {
        format!("in {}d", seconds / 86_400)
    }
}

fn duration_label(duration_ms: u64) -> String {
    voice::format_clock(duration_ms)
}

fn waveform_peaks(message: &WireMessage, media: &MediaRef) -> Vec<f32> {
    let metadata_peaks = message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get("waveform"))
        .and_then(|value| value.as_array())
        .map(|peaks| {
            peaks
                .iter()
                .filter_map(serde_json::Value::as_f64)
                .map(|peak| {
                    let normalized = if peak > 1.0 { peak / 100.0 } else { peak };
                    normalized.clamp(0.08, 1.0) as f32
                })
                .take(96)
                .collect::<Vec<_>>()
        })
        .filter(|peaks| !peaks.is_empty());
    if let Some(peaks) = metadata_peaks {
        return peaks;
    }
    voice::resolve_peaks(media.waveform.as_deref(), &media.id, voice::DEFAULT_BARS)
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum VoiceTranscriptViewState {
    Ready(String),
    Idle,
    Pending,
    Failed { message: String, retryable: bool },
    Unavailable { message: String },
}

fn voice_transcript_view_state(
    message: &WireMessage,
    media: &MediaRef,
    local: Option<&voice::TranscriptUiState>,
) -> VoiceTranscriptViewState {
    if let Some(text) = voice_transcript(message, media) {
        return VoiceTranscriptViewState::Ready(text);
    }
    if let Some(local) = local {
        return match local {
            voice::TranscriptUiState::Pending => VoiceTranscriptViewState::Pending,
            voice::TranscriptUiState::Failed { message, retryable } => {
                VoiceTranscriptViewState::Failed {
                    message: message.clone(),
                    retryable: *retryable,
                }
            }
            voice::TranscriptUiState::Unavailable { message } => {
                VoiceTranscriptViewState::Unavailable {
                    message: message.clone(),
                }
            }
        };
    }
    match voice::normalize_transcript_status(media.transcription_status.as_deref()) {
        "pending" => VoiceTranscriptViewState::Pending,
        "failed" => {
            let failure = voice::transcript_failure_from_server(None);
            VoiceTranscriptViewState::Failed {
                message: failure.message,
                retryable: failure.retryable,
            }
        }
        "unavailable" => VoiceTranscriptViewState::Unavailable {
            message: voice::transcript_unavailable_message().to_owned(),
        },
        _ => VoiceTranscriptViewState::Idle,
    }
}

fn voice_can_transcribe(message: &WireMessage) -> bool {
    !message.id.is_empty()
        && !sync::is_optimistic(message)
        && !message.id.starts_with("local-")
        && !(message.is_outgoing() && message.is_pending() && message.remote_id.is_none())
}

fn voice_hint(content: Element<'static, Message>, tip: &'static str) -> Element<'static, Message> {
    iced::widget::tooltip(
        content,
        container(label(tip, 10, theme::paper_color()))
            .padding(Padding::from([4, 7]))
            .style(theme::tooltip),
        iced::widget::tooltip::Position::Top,
    )
    .into()
}

fn voice_transcript(message: &WireMessage, media: &MediaRef) -> Option<String> {
    let metadata_transcript = message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| {
            metadata
                .get("transcript")
                .or_else(|| metadata.get("caption"))
        })
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    metadata_transcript.or_else(|| {
        media
            .transcription
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    })
}

fn primary_action(
    label_text: &'static str,
    message: Message,
    enabled: bool,
) -> Element<'static, Message> {
    button(label(label_text, 13, theme::signal_ink()))
        .padding(Padding::from([9, 14]))
        .style(theme::primary)
        .on_press_maybe(if enabled { Some(message) } else { None })
        .into()
}

fn error_line(error: Option<&str>) -> Element<'static, Message> {
    if let Some(error) = error {
        column![
            space().height(Length::Fixed(12.0)),
            label(error.to_owned(), 11, theme::danger_color())
        ]
        .into()
    } else {
        space().height(Length::Fixed(0.0)).into()
    }
}

fn segmented_style(active: bool) -> fn(&iced::Theme, button::Status) -> button::Style {
    if active {
        theme::primary
    } else {
        theme::secondary
    }
}

fn pref_toggle(
    title: &'static str,
    note: String,
    key: &'static str,
    value: bool,
    enabled: bool,
) -> Element<'static, Message> {
    let pending = preference_is_pending(key);
    let title = if pending {
        format!("{title} · 0.5.0")
    } else {
        title.to_owned()
    };
    let note = if pending {
        format!("{note} Later release; the value is already stored.")
    } else {
        note
    };
    let mut control = toggler(value).style(theme::toggler_style);
    if enabled && !pending {
        control = control.on_toggle(move |next| Message::SetPreference {
            key: key.to_owned(),
            value: serde_json::Value::Bool(next),
        });
    }
    row![
        column![
            medium(title, 14, theme::ink()),
            space().height(Length::Fixed(3.0)),
            label(note, 11, theme::moss()),
        ]
        .spacing(0)
        .width(Length::Fill),
        control,
    ]
    .align_y(Alignment::Center)
    .into()
}

fn pref_segmented(
    title: &str,
    note: String,
    buttons: Vec<Element<'static, Message>>,
) -> Element<'static, Message> {
    column![
        medium(title, 14, theme::ink()),
        space().height(Length::Fixed(3.0)),
        label(note, 11, theme::moss()),
        space().height(Length::Fixed(8.0)),
        row(buttons).spacing(6),
    ]
    .spacing(0)
    .into()
}

fn pref_choices(
    title: &'static str,
    note: String,
    key: &'static str,
    current: &str,
    choices: &'static [(&'static str, &'static str)],
) -> Element<'static, Message> {
    let pending = preference_is_pending(key);
    let title = if pending {
        format!("{title} · 0.5.0")
    } else {
        title.to_owned()
    };
    let note = if pending {
        format!("{note} Later release; the value is already stored.")
    } else {
        note
    };
    let buttons = choices
        .iter()
        .map(|(value, text)| {
            let active = !pending && current == *value;
            let control = button(label(
                *text,
                11,
                if active {
                    theme::paper_color()
                } else {
                    theme::moss()
                },
            ))
            .padding(Padding::from([4, 9]))
            .style(segmented_style(active));
            if pending {
                control.into()
            } else {
                control
                    .on_press(Message::SetPreference {
                        key: key.to_owned(),
                        value: serde_json::Value::String((*value).to_owned()),
                    })
                    .into()
            }
        })
        .collect();
    pref_segmented(title.as_str(), note, buttons)
}

fn pref_minutes(
    title: &'static str,
    note: String,
    key: &'static str,
    current: i64,
) -> Element<'static, Message> {
    let pending = preference_is_pending(key);
    let title = if pending {
        format!("{title} · 0.5.0")
    } else {
        title.to_owned()
    };
    let note = if pending {
        format!("{note} Later release; the value is already stored.")
    } else {
        note
    };
    let presets: [(i64, &'static str); 5] = [
        (0, "Off (0)"),
        (5, "5 min"),
        (15, "15 min"),
        (60, "60 min"),
        (240, "240 min"),
    ];
    let buttons = presets
        .iter()
        .map(|(value, text)| {
            let active = !pending && current == *value;
            let control = button(label(
                *text,
                11,
                if active {
                    theme::paper_color()
                } else {
                    theme::moss()
                },
            ))
            .padding(Padding::from([4, 9]))
            .style(segmented_style(active));
            if pending {
                control.into()
            } else {
                control
                    .on_press(Message::SetPreference {
                        key: key.to_owned(),
                        value: serde_json::Value::from(*value),
                    })
                    .into()
            }
        })
        .collect();
    pref_segmented(title.as_str(), note, buttons)
}

fn storage_choice(
    encrypted: bool,
    title: &'static str,
    description: &'static str,
    message: Message,
    selected: bool,
) -> Element<'static, Message> {
    let mark = if selected { "■" } else { "□" };
    button(
        row![column![
            row![
                glyph(
                    mark,
                    if selected {
                        theme::signal_text()
                    } else {
                        theme::moss()
                    }
                ),
                gap(7),
                medium(title, 13, theme::ink()),
                if encrypted {
                    Element::from(gap(6))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
                if encrypted {
                    Element::from(label("recommended", 9, theme::moss()))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(5.0)),
            label(description, 11, theme::moss()).width(Length::Fill),
        ]
        .spacing(0)
        .width(Length::Fill),]
        .align_y(Alignment::Start),
    )
    .width(Length::Fill)
    .padding(Padding::from([9, 11]))
    .style(theme::choice(selected))
    .on_press(message)
    .into()
}

fn filter_button(
    value: &'static str,
    filter: Filter,
    current: Filter,
) -> Element<'static, Message> {
    let active = filter == current;
    let color = if active {
        theme::signal_text()
    } else {
        theme::moss()
    };
    button(label(value, 11, color))
        .padding(Padding::from([3, 6]))
        .style(theme::ghost)
        .on_press(Message::SetFilter(filter))
        .into()
}

fn circuit(
    expanded: bool,
    label_text: &'static str,
    state: &'static str,
    glyph_element: Element<'static, Message>,
    message: Message,
) -> Element<'static, Message> {
    let content: Element<'static, Message> = if expanded {
        column![
            row![glyph_element, gap(7), label(state, 11, theme::spine_ink()),]
                .align_y(Alignment::Center),
            space().height(Length::Fixed(2.0)),
            label(label_text, 9, theme::spine_soft()),
        ]
        .spacing(0)
        .into()
    } else {
        column![
            container(glyph_element)
                .width(Length::Fill)
                .center_x(Length::Fill),
            space().height(Length::Fixed(2.0)),
            container(label(state, 8, theme::spine_soft()))
                .width(Length::Fill)
                .center_x(Length::Fill),
        ]
        .spacing(0)
        .into()
    };

    button(content)
        .width(Length::Fill)
        .padding(Padding::from([7, 6]))
        .style(theme::ghost_on_spine)
        .on_press(message)
        .into()
}

fn day_separator(value: &str) -> Element<'static, Message> {
    container(
        row![
            rule::horizontal(1).style(theme::rule_line),
            container(label(format_day(value), 10, theme::moss())).padding(Padding::from([0, 10])),
            rule::horizontal(1).style(theme::rule_line),
        ]
        .align_y(Alignment::Center),
    )
    .padding(Padding::from([14, 0]))
    .width(Length::Fill)
    .into()
}

#[derive(Debug, PartialEq, Eq)]
enum MessageRowKind {
    /// A normal bubble (including unavailable view-once stubs and media rows).
    Bubble,
    /// A meaningful centered system/activity divider.
    System(SystemActivity),
    /// A generic legacy placeholder or reaction-only row: skip without a gap.
    Hidden,
}

fn message_row_kind(message: &WireMessage) -> MessageRowKind {
    if message.kind != "system"
        || message.deleted
        || message.media.is_some()
        || message.view_once
        || system_activity::is_unavailable_view_once_stub(message)
    {
        return MessageRowKind::Bubble;
    }
    match system_activity::resolve_message_system_activity(message) {
        SystemActivityOutcome::Hidden => MessageRowKind::Hidden,
        SystemActivityOutcome::Activity(activity) => MessageRowKind::System(activity),
    }
}

fn system_activity_line(activity: &SystemActivity, timestamp: &str) -> String {
    let time = format_time(timestamp);
    if time.is_empty() {
        activity.label.clone()
    } else {
        format!("{} · {time}", activity.label)
    }
}

/// Centered activity divider: no avatar or bubble, muted small text, a subtle
/// decorative icon and hairline rules matching the day separators. Long text
/// wraps inside a bounded column and is bounded/ellipsized by the core
/// sanitizer; the visible label carries the full semantics (iced has no a11y
/// tree), while the icon glyph is decorative.
fn system_activity_divider(
    activity: &SystemActivity,
    timestamp: &str,
) -> Element<'static, Message> {
    let content = row![
        glyph(activity.icon.glyph(), theme::moss()),
        gap(5),
        text(system_activity_line(activity, timestamp))
            .size(11)
            .font(ui_font())
            .color(theme::moss())
            .align_x(Alignment::Center)
            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
    ]
    .align_y(Alignment::Center);
    container(
        row![
            rule::horizontal(1).style(theme::rule_line),
            container(content)
                .max_width(560.0)
                .padding(Padding::from([0, 12])),
            rule::horizontal(1).style(theme::rule_line),
        ]
        .align_y(Alignment::Center),
    )
    .padding(Padding::from([8, 0]))
    .width(Length::Fill)
    .into()
}

fn deleted_placeholder(message_id: &str) -> Element<'static, Message> {
    container(
        row![
            column![
                medium("Message deleted", 12, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "The content is hidden. The owner can reveal the archived copy.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal", 11, theme::ink()))
                .padding(Padding::from([4, 8]))
                .style(theme::secondary)
                .on_press(Message::RequestConfirm(Confirm::Reveal {
                    message_id: message_id.to_owned(),
                    view_once: false,
                })),
        ]
        .spacing(8)
        .align_y(Alignment::Center),
    )
    .padding(10.0)
    .width(Length::Fill)
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::paper_color().into()),
        border: iced::Border::default()
            .color(theme::rule())
            .width(1.0)
            .rounded(2),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn view_once_placeholder(message_id: &str, media: Option<&MediaRef>) -> Element<'static, Message> {
    let kind = media
        .map(|media| media.kind.clone())
        .unwrap_or_else(|| "media".to_owned());
    let media_id = media.map(|media| media.id.clone()).unwrap_or_default();
    container(
        row![
            column![
                medium(format!("View once · {kind}"), 12, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Opening records the view. The media is then served once; after that it becomes an archived copy you can reveal.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Open once", 11, theme::ink()))
                .padding(Padding::from([5, 9]))
                .style(theme::secondary)
                .on_press(Message::OpenOnce {
                    message_id: message_id.to_owned(),
                    media_id,
                }),
        ]
        .spacing(8)
        .align_y(Alignment::Center),
    )
    .padding(10.0)
    .width(Length::Fill)
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::paper_color().into()),
        border: iced::Border::default().color(theme::rule()).width(1.0).rounded(2),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn opened_placeholder(message_id: &str) -> Element<'static, Message> {
    container(
        row![
            column![
                medium("Opened once", 12, theme::ink()),
                space().height(Length::Fixed(3.0)),
                label(
                    "This view-once media was already opened. Revealing keeps the archived copy in your history.",
                    11,
                    theme::moss()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal archive", 11, theme::ink()))
                .padding(Padding::from([4, 8]))
                .style(theme::secondary)
                .on_press(Message::RequestConfirm(Confirm::Reveal {
                    message_id: message_id.to_owned(),
                    view_once: true,
                })),
        ]
        .spacing(8)
        .align_y(Alignment::Center),
    )
    .padding(10.0)
    .width(Length::Fill)
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::paper_color().into()),
        border: iced::Border::default().color(theme::rule()).width(1.0).rounded(2),
        ..iced::widget::container::Style::default()
    })
    .into()
}

const PLACEHOLDER_CARD_MIN_WIDTH: f32 = 220.0;
const PLACEHOLDER_CARD_MAX_WIDTH: f32 = 380.0;
const PLACEHOLDER_CARD_MIN_HEIGHT: f32 = 120.0;
const PLACEHOLDER_CARD_MAX_HEIGHT: f32 = 260.0;
const PLACEHOLDER_CARD_TARGET_WIDTH: f32 = 360.0;
const PLACEHOLDER_CARD_DEFAULT_ASPECT: f32 = 1.6;
const PLACEHOLDER_CARD_MIN_ASPECT: f32 = 0.9;
const PLACEHOLDER_CARD_MAX_ASPECT: f32 = 1.9;
const PLACEHOLDER_NAME_MAX_CHARS: usize = 64;

fn media_kind_label(kind: &str) -> &'static str {
    match kind {
        "image" => "Photo",
        "video" => "Video",
        "audio" => "Audio",
        "sticker" => "Sticker",
        _ => "Document",
    }
}

fn media_placeholder_copy(kind: &str) -> &'static str {
    match kind {
        "video" => {
            "Saved encrypted on the server. Video preview isn't available in this client yet."
        }
        "audio" => "Saved encrypted on the server. Audio playback isn't bundled in this client.",
        _ => "Saved encrypted on the server. Preview isn't available in this client.",
    }
}

fn media_unavailable_copy(gone: bool) -> &'static str {
    if gone {
        "This media was already opened or removed, so the server no longer serves it."
    } else {
        "Check your connection and try loading the media again."
    }
}

/// Pure placeholder card sizing: bounded width/height and a safe aspect ratio
/// fallback so missing or bogus metadata can never collapse the card to a thin
/// strip or stretch it to an absurd height.
fn placeholder_card_size(media: &MediaRef) -> (f32, f32) {
    let source_width = media
        .width
        .filter(|value| *value > 0)
        .map(|value| value as f32);
    let source_height = media
        .height
        .filter(|value| *value > 0)
        .map(|value| value as f32);
    let aspect = match (source_width, source_height) {
        (Some(width), Some(height)) => {
            let ratio = width / height;
            if ratio.is_finite() && ratio > 0.0 {
                ratio.clamp(PLACEHOLDER_CARD_MIN_ASPECT, PLACEHOLDER_CARD_MAX_ASPECT)
            } else {
                PLACEHOLDER_CARD_DEFAULT_ASPECT
            }
        }
        _ => PLACEHOLDER_CARD_DEFAULT_ASPECT,
    };
    let width =
        PLACEHOLDER_CARD_TARGET_WIDTH.clamp(PLACEHOLDER_CARD_MIN_WIDTH, PLACEHOLDER_CARD_MAX_WIDTH);
    let height = (width / aspect).clamp(PLACEHOLDER_CARD_MIN_HEIGHT, PLACEHOLDER_CARD_MAX_HEIGHT);
    let width = (height * aspect).clamp(PLACEHOLDER_CARD_MIN_WIDTH, PLACEHOLDER_CARD_MAX_WIDTH);
    (width, height)
}

fn placeholder_name(media: &MediaRef, kind: &str) -> String {
    let raw = media.file_name.as_deref().unwrap_or("").trim();
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw).trim();
    let cleaned = base.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        format!("{kind} attachment")
    } else {
        truncate(&cleaned, PLACEHOLDER_NAME_MAX_CHARS)
    }
}

fn media_placeholder_icon(kind: &str, color: Color) -> Element<'static, Message> {
    let bytes: &'static [u8] = match kind {
        "video" => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M6.5 6.2v3.6l3.1-1.8z"/></svg>"##,
        "audio" => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v2M5 5v6M7 3.5v9M9 5.5v5M11 4.5v7M13 7v2"/></svg>"##,
        "sticker" => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M5.8 6.6h.01M10.2 6.6h.01"/><path d="M5.5 9.5c1.5 1.5 3.5 1.5 5 0"/></svg>"##,
        "image" => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.7" cy="6.4" r="1"/><path d="M2.5 11.8 6 8.4l2.4 2 1.9-1.5 3.1 2.7"/></svg>"##,
        "gone" => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M3 3l10 10"/></svg>"##,
        _ => br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3"/><path d="M6 8h4M6 10.5h4"/></svg>"##,
    };
    container(
        svg::Svg::new(svg::Handle::from_memory(bytes))
            .width(Length::Fixed(20.0))
            .height(Length::Fixed(20.0))
            .style(move |_theme, _status| svg::Style { color: Some(color) }),
    )
    .width(Length::Fixed(24.0))
    .height(Length::Fixed(24.0))
    .center_x(Length::Fill)
    .center_y(Length::Fill)
    .into()
}

fn media_unavailable_card(media: &MediaRef, gone: bool, detail: &str) -> Element<'static, Message> {
    let (width, height) = placeholder_card_size(media);
    let detail = detail.trim();
    let mut body = column![
        row![
            media_placeholder_icon(
                if gone { "gone" } else { media.kind.as_str() },
                theme::moss()
            ),
            gap(8),
            medium(
                if gone {
                    "Media unavailable"
                } else {
                    "Couldn't load media"
                },
                12,
                theme::ink()
            ),
        ]
        .align_y(Alignment::Center)
        .width(Length::Fill),
        space().height(Length::Fixed(5.0)),
        label(media_unavailable_copy(gone), 10, theme::moss())
            .width(Length::Fill)
            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
    ]
    .spacing(0)
    .width(Length::Fill);
    if !detail.is_empty() {
        body = body.push(space().height(Length::Fixed(4.0)));
        body = body.push(
            label(truncate(detail, 120), 9, theme::moss())
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
        );
    }
    container(body)
        .padding(12.0)
        .width(Length::Fill)
        .max_width(width)
        .height(Length::Fixed(height))
        .clip(true)
        .style(|_theme| iced::widget::container::Style {
            background: Some(theme::paper_color().into()),
            border: iced::Border::default()
                .color(theme::rule())
                .width(1.0)
                .rounded(2),
            ..iced::widget::container::Style::default()
        })
        .into()
}

fn media_placeholder(media: &MediaRef) -> Element<'static, Message> {
    let kind = media_kind_label(&media.kind);
    let name = placeholder_name(media, kind);
    let (width, height) = placeholder_card_size(media);
    container(
        column![
            row![
                media_placeholder_icon(&media.kind, theme::moss()),
                gap(8),
                column![
                    medium(
                        format!("{kind} · {}", format_size(media.size_bytes)),
                        12,
                        theme::ink()
                    ),
                    space().height(Length::Fixed(3.0)),
                    label(name, 11, theme::moss())
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                ]
                .spacing(0)
                .width(Length::Fill),
            ]
            .align_y(Alignment::Center)
            .width(Length::Fill),
            space().height(Length::Fixed(8.0)),
            label(media_placeholder_copy(&media.kind), 10, theme::moss())
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
        ]
        .spacing(0)
        .width(Length::Fill),
    )
    .padding(12.0)
    .width(Length::Fill)
    .max_width(width)
    .height(Length::Fixed(height))
    .clip(true)
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::paper_color().into()),
        border: iced::Border::default()
            .color(theme::rule())
            .width(1.0)
            .rounded(2),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn stack_root<'a>(
    base: Element<'a, Message>,
    overlay: Element<'a, Message>,
) -> Element<'a, Message> {
    iced::widget::stack![base, overlay].into()
}

fn status_label(status: &str) -> &'static str {
    match status {
        "pending" => "Sending",
        "sent" => "Sent",
        "delivered" => "Delivered",
        "read" => "Read",
        "failed" => "Failed",
        _ => "",
    }
}

const MEDIA_CARD_MIN_WIDTH: f32 = 90.0;
const MEDIA_CARD_MAX_WIDTH: f32 = 360.0;
const MEDIA_CARD_MIN_HEIGHT: f32 = 60.0;
const MEDIA_CARD_MAX_HEIGHT: f32 = 480.0;
const MEDIA_CARD_DEFAULT_HEIGHT_RATIO: f32 = 0.66;

fn image_size(media: &MediaRef) -> (f32, f32) {
    if media.kind == "sticker" {
        return (160.0, 160.0);
    }
    let source_width = media
        .width
        .filter(|value| *value > 0)
        .map(|value| value as f32);
    let source_height = media
        .height
        .filter(|value| *value > 0)
        .map(|value| value as f32);
    let mut width = source_width
        .unwrap_or(MEDIA_CARD_MAX_WIDTH)
        .clamp(120.0, MEDIA_CARD_MAX_WIDTH);
    let mut height = match (source_width, source_height) {
        (Some(source_width), Some(source_height)) => width * source_height / source_width,
        _ => width * MEDIA_CARD_DEFAULT_HEIGHT_RATIO,
    };
    if !height.is_finite() || height <= 0.0 {
        height = width * MEDIA_CARD_DEFAULT_HEIGHT_RATIO;
    }
    if height > MEDIA_CARD_MAX_HEIGHT {
        width *= MEDIA_CARD_MAX_HEIGHT / height;
        height = MEDIA_CARD_MAX_HEIGHT;
    }
    (
        width.max(MEDIA_CARD_MIN_WIDTH),
        height.max(MEDIA_CARD_MIN_HEIGHT),
    )
}

fn format_list_time(value: &str) -> String {
    let Ok(time) = chrono::DateTime::parse_from_rfc3339(value) else {
        return String::new();
    };
    let local = time.with_timezone(&Local);
    let today = Local::now().date_naive();
    let date = local.date_naive();
    if date == today {
        local.format("%H:%M").to_string()
    } else if date == today.pred_opt().unwrap_or(today) {
        "Yesterday".to_owned()
    } else {
        local.format("%-d %b").to_string()
    }
}

fn timestamp_gap(left: &str, right: &str) -> i64 {
    let parse = |value: &str| chrono::DateTime::parse_from_rfc3339(value).ok();
    match (parse(left), parse(right)) {
        (Some(left), Some(right)) => (right - left).num_minutes().abs(),
        _ => 0,
    }
}

fn truncate(value: &str, limit: usize) -> String {
    let mut chars = value.chars();
    let mut out = String::new();
    for _ in 0..limit {
        let Some(character) = chars.next() else {
            return value.to_owned();
        };
        out.push(character);
    }
    if chars.next().is_some() {
        out.push('…');
    }
    out
}

fn current_typing_phase(now: std::time::Instant, origin: std::time::Instant) -> f32 {
    now.duration_since(origin).as_secs_f32() * 3.2
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_media(kind: &str, width: Option<u32>, height: Option<u32>) -> MediaRef {
        MediaRef {
            id: "m".to_owned(),
            kind: kind.to_owned(),
            mime_type: format!("{kind}/test"),
            file_name: None,
            size_bytes: 1,
            width,
            height,
            duration_ms: None,
            thumbnail_available: true,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        }
    }

    #[test]
    fn initials_use_first_two_alphanumerics() {
        assert_eq!(initials("alice"), "AL");
        assert_eq!(initials("a"), "A");
    }

    #[test]
    fn truncate_adds_an_ellipsis_only_when_needed() {
        assert_eq!(truncate("abcdef", 3), "abc…");
        assert_eq!(truncate("abc", 3), "abc");
    }

    #[test]
    fn sizes_are_human_readable() {
        assert_eq!(format_size(512), "512 B");
        assert_eq!(format_size(2048), "2.0 kB");
        assert_eq!(format_size(3 * 1024 * 1024), "3.0 MB");
    }

    #[test]
    fn image_size_preserves_aspect_ratio() {
        let media = test_media("image", Some(800), Some(400));
        let (width, height) = image_size(&media);
        assert!((width / height - 2.0).abs() < 0.1);
        assert_eq!((width, height), (360.0, 180.0));
    }

    #[test]
    fn image_size_falls_back_for_missing_or_invalid_dimensions() {
        for (width, height) in [
            (None, None),
            (None, Some(1280)),
            (Some(0), Some(1280)),
            (Some(800), Some(0)),
            (Some(0), Some(0)),
        ] {
            let media = test_media("image", width, height);
            let (card_width, card_height) = image_size(&media);
            assert!(card_width.is_finite() && card_height.is_finite());
            assert!((MEDIA_CARD_MIN_WIDTH..=MEDIA_CARD_MAX_WIDTH).contains(&card_width));
            assert!((MEDIA_CARD_MIN_HEIGHT..=MEDIA_CARD_MAX_HEIGHT).contains(&card_height));
            let ratio = card_width / card_height;
            assert!(
                (ratio - 1.0 / MEDIA_CARD_DEFAULT_HEIGHT_RATIO).abs() < 0.05,
                "unexpected fallback ratio {ratio} for {width:?}x{height:?}"
            );
        }
    }

    #[test]
    fn image_size_keeps_real_aspect_for_portrait_and_extreme_photos() {
        let portrait = test_media("image", Some(1226), Some(1280));
        let (width, height) = image_size(&portrait);
        assert_eq!(width, 360.0);
        assert!((width / height - 1226.0 / 1280.0).abs() < 0.01);
        assert!((MEDIA_CARD_MIN_HEIGHT..=MEDIA_CARD_MAX_HEIGHT).contains(&height));

        let extreme = test_media("image", Some(1), Some(100_000));
        let (width, height) = image_size(&extreme);
        assert!(width.is_finite() && height.is_finite());
        assert!((MEDIA_CARD_MIN_WIDTH..=MEDIA_CARD_MAX_WIDTH).contains(&width));
        assert!((MEDIA_CARD_MIN_HEIGHT..=MEDIA_CARD_MAX_HEIGHT).contains(&height));
    }

    #[test]
    fn placeholder_card_size_is_bounded_with_aspect_fallback() {
        for (width, height) in [
            (None, None),
            (None, Some(1280)),
            (Some(0), Some(1280)),
            (Some(1226), Some(1280)),
            (Some(1), Some(100_000)),
            (Some(100_000), Some(1)),
            (Some(1920), Some(1080)),
        ] {
            let media = test_media("video", width, height);
            let (card_width, card_height) = placeholder_card_size(&media);
            assert!(card_width.is_finite() && card_height.is_finite());
            assert!(
                (PLACEHOLDER_CARD_MIN_WIDTH..=PLACEHOLDER_CARD_MAX_WIDTH).contains(&card_width),
                "width {card_width} out of bounds for {width:?}x{height:?}"
            );
            assert!(
                (PLACEHOLDER_CARD_MIN_HEIGHT..=PLACEHOLDER_CARD_MAX_HEIGHT).contains(&card_height),
                "height {card_height} out of bounds for {width:?}x{height:?}"
            );
            let ratio = card_width / card_height;
            assert!(
                (PLACEHOLDER_CARD_MIN_ASPECT - 0.01..=PLACEHOLDER_CARD_MAX_ASPECT + 0.01)
                    .contains(&ratio),
                "aspect {ratio} out of bounds for {width:?}x{height:?}"
            );
        }
        let fallback = placeholder_card_size(&test_media("document", None, None));
        let default = placeholder_card_size(&test_media("document", Some(0), Some(0)));
        assert_eq!(fallback, default);
    }

    #[test]
    fn placeholder_name_is_sanitized_and_ellipsized() {
        let mut media = test_media("video", None, None);
        assert_eq!(placeholder_name(&media, "Video"), "Video attachment");
        media.file_name = Some("   ".to_owned());
        assert_eq!(placeholder_name(&media, "Video"), "Video attachment");
        media.file_name = Some("  /tmp/my  holiday\n  clip.mp4  ".to_owned());
        assert_eq!(placeholder_name(&media, "Video"), "my holiday clip.mp4");
        media.file_name = Some("C:\\Users\\me\\clip.mp4".to_owned());
        assert_eq!(placeholder_name(&media, "Video"), "clip.mp4");
        media.file_name = Some("a".repeat(100));
        let label = placeholder_name(&media, "Document");
        assert!(label.ends_with('…'));
        assert_eq!(label.chars().count(), PLACEHOLDER_NAME_MAX_CHARS + 1);
    }

    #[test]
    fn media_placeholder_copy_and_kind_labels_are_friendly() {
        assert_eq!(media_kind_label("image"), "Photo");
        assert_eq!(media_kind_label("video"), "Video");
        assert_eq!(media_kind_label("audio"), "Audio");
        assert_eq!(media_kind_label("sticker"), "Sticker");
        assert_eq!(media_kind_label("application"), "Document");
        assert!(media_placeholder_copy("video").contains("encrypted"));
        assert_ne!(media_unavailable_copy(true), media_unavailable_copy(false));
        assert!(media_unavailable_copy(false).contains("connection"));
    }

    #[test]
    fn day_labels_are_human_readable() {
        let value = "2026-12-02T12:00:00Z";
        assert!(format_day(value).contains("December"));
        assert_eq!(day_key(value).len(), 10);
    }

    #[test]
    fn voice_durations_are_readable() {
        assert_eq!(duration_label(65_000), "1:05");
        assert_eq!(duration_label(3_725_000), "1:02:05");
    }

    fn voice_message(metadata: Option<serde_json::Value>) -> WireMessage {
        let mut message: WireMessage = serde_json::from_value(serde_json::json!({
            "id": "v1",
            "chat_id": "c1",
            "sender_id": "u1",
            "direction": "incoming",
            "kind": "audio",
            "timestamp": "2026-12-31T10:00:00Z"
        }))
        .expect("voice message");
        message.raw_metadata = metadata;
        message
    }

    #[test]
    fn voice_waveform_uses_media_peaks_then_metadata_then_fallback() {
        let mut media = test_media("audio", None, None);
        media.id = "voice-1".to_owned();
        media.waveform = Some(vec![25, 75, 100]);
        let message = voice_message(None);
        assert_eq!(waveform_peaks(&message, &media), vec![0.25, 0.75, 1.0]);
        let metadata = voice_message(Some(serde_json::json!({ "waveform": [50, 100] })));
        assert_eq!(waveform_peaks(&metadata, &media), vec![0.5, 1.0]);
        media.waveform = None;
        assert_eq!(
            waveform_peaks(&message, &media),
            voice::waveform_bars("voice-1", voice::DEFAULT_BARS)
        );
    }

    #[test]
    fn voice_transcript_uses_metadata_then_media_transcription() {
        let mut media = test_media("audio", None, None);
        media.transcription = Some("  from server  ".to_owned());
        let message = voice_message(None);
        assert_eq!(
            voice_transcript(&message, &media).as_deref(),
            Some("from server")
        );
        let metadata = voice_message(Some(serde_json::json!({ "transcript": " from meta " })));
        assert_eq!(
            voice_transcript(&metadata, &media).as_deref(),
            Some("from meta")
        );
        media.transcription = Some("   ".to_owned());
        assert_eq!(voice_transcript(&message, &media), None);
    }

    #[test]
    fn voice_transcript_view_state_covers_every_action_state() {
        let mut media = test_media("audio", None, None);
        let message = voice_message(None);
        assert_eq!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Idle
        );
        assert_eq!(
            voice_transcript_view_state(&message, &media, Some(&voice::TranscriptUiState::Pending)),
            VoiceTranscriptViewState::Pending
        );
        assert_eq!(
            voice_transcript_view_state(
                &message,
                &media,
                Some(&voice::TranscriptUiState::Failed {
                    message: "Offline".to_owned(),
                    retryable: true,
                })
            ),
            VoiceTranscriptViewState::Failed {
                message: "Offline".to_owned(),
                retryable: true,
            }
        );
        media.transcription_status = Some("pending".to_owned());
        assert_eq!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Pending
        );
        media.transcription_status = Some("unavailable".to_owned());
        assert!(matches!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Unavailable { .. }
        ));
        media.transcription_status = Some("none".to_owned());
        assert_eq!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Idle
        );
        media.transcription_status = Some("failed".to_owned());
        assert!(matches!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Failed {
                retryable: true,
                ..
            }
        ));
        media.transcription = Some("  ready text ".to_owned());
        assert_eq!(
            voice_transcript_view_state(&message, &media, None),
            VoiceTranscriptViewState::Ready("ready text".to_owned())
        );
    }

    #[test]
    fn voice_can_transcribe_hides_local_and_unsent_outbound_rows() {
        let normal = voice_message(None);
        assert!(voice_can_transcribe(&normal));

        let mut local = voice_message(None);
        local.id = "local-1".to_owned();
        assert!(!voice_can_transcribe(&local));

        let mut unsent = voice_message(None);
        unsent.direction = "outgoing".to_owned();
        unsent.status = "pending".to_owned();
        unsent.remote_id = None;
        assert!(!voice_can_transcribe(&unsent));

        unsent.remote_id = Some("wa-remote-1".to_owned());
        assert!(voice_can_transcribe(&unsent));
    }

    #[test]
    fn capability_summary_hides_unsupported_features() {
        let caps = Capabilities::for_source("slack");
        let summary = capability_summary(&caps);
        assert!(summary.contains("threads"));
        assert!(summary.contains("local polls"));
        assert!(!summary.contains("native polls"));
    }

    #[test]
    fn disappearing_labels_are_compact() {
        assert_eq!(disappearing_label(7 * 86_400), "Disappearing · 7d");
        assert_eq!(disappearing_label(3_600), "Disappearing · 1h");
        assert_eq!(disappearing_label(90), "Disappearing · 1m");
    }

    #[test]
    fn pinned_banner_parts_pick_sender_and_fallbacks() {
        let pin = ppipac_desktop_core::models::PinnedMessageSummary {
            id: "m1".to_owned(),
            sender_id: Some("u1".to_owned()),
            sender_name: Some("  Alice  ".to_owned()),
            snippet: None,
            kind: "image".to_owned(),
            pinned_at: "2026-12-26T11:00:00Z".to_owned(),
            pinned_until: None,
            pinned_by: None,
        };
        assert_eq!(
            pinned_banner_parts(&pin, "direct", "Alice", Some("me")),
            ("Alice".to_owned(), "image".to_owned())
        );
        assert_eq!(
            pinned_banner_parts(&pin, "direct", "Alice", Some("u1")),
            ("You".to_owned(), "image".to_owned())
        );
        let mut unnamed = pin.clone();
        unnamed.sender_name = None;
        assert_eq!(
            pinned_banner_parts(&unnamed, "group", "Studio", None).0,
            "Someone"
        );
        assert_eq!(
            pinned_banner_parts(&unnamed, "direct", "Alice", None).0,
            "Alice"
        );
        unnamed.kind = "  ".to_owned();
        assert_eq!(
            pinned_banner_parts(&unnamed, "direct", "Alice", None).1,
            "Pinned message"
        );
    }

    fn system_wire(text: Option<&str>, metadata: Option<serde_json::Value>) -> WireMessage {
        let mut message: WireMessage = serde_json::from_value(serde_json::json!({
            "id": "sys-1",
            "chat_id": "c1",
            "sender_id": "u1",
            "sender_name": "Alice",
            "direction": "incoming",
            "kind": "system",
            "text": text,
            "timestamp": "2026-12-31T10:00:00Z",
            "raw_metadata": metadata,
        }))
        .expect("system message");
        if text.is_none() {
            message.text = None;
        }
        message
    }

    #[test]
    fn message_row_kind_hides_generic_system_placeholders() {
        for text in [
            Some("Chat updated."),
            Some("Chat updated"),
            Some("  CHAT UPDATED!!! "),
            Some("❤️"),
            Some("   "),
            None,
        ] {
            assert_eq!(
                message_row_kind(&system_wire(text, None)),
                MessageRowKind::Hidden,
                "{text:?}"
            );
        }
        let mut normal = system_wire(Some("Chat updated."), None);
        normal.kind = "text".to_owned();
        assert_eq!(message_row_kind(&normal), MessageRowKind::Bubble);
    }

    #[test]
    fn message_row_kind_renders_centered_system_activity() {
        let joined = system_wire(
            Some("Alice joined the group"),
            Some(serde_json::json!({ "activity_type": "member_joined" })),
        );
        assert_eq!(
            message_row_kind(&joined),
            MessageRowKind::System(
                SystemActivity::from_kind(system_activity::SystemActivityKind::MemberJoined)
                    .with_label("Alice joined the group")
            )
        );

        let structured = system_wire(None, Some(serde_json::json!({ "activity_type": "pinned" })));
        assert_eq!(
            message_row_kind(&structured),
            MessageRowKind::System(
                SystemActivity::from_kind(system_activity::SystemActivityKind::Pinned)
                    .with_label("Alice pinned a message")
            )
        );

        let unknown = system_wire(Some("  Alice\tupdated the chat theme  "), None);
        match message_row_kind(&unknown) {
            MessageRowKind::System(activity) => {
                assert_eq!(activity.label, "Alice updated the chat theme");
                assert_eq!(activity.icon.key(), "theme");
            }
            other => panic!("expected system activity, got {other:?}"),
        }
    }

    #[test]
    fn message_row_kind_keeps_view_once_stubs_on_the_media_path() {
        let mut stub = system_wire(
            Some("View-once media"),
            Some(serde_json::json!({
                "content_type": "view_once_unavailable",
                "media_unavailable": true
            })),
        );
        stub.view_once = true;
        assert_eq!(message_row_kind(&stub), MessageRowKind::Bubble);

        let mut unmarked_view_once = system_wire(None, None);
        unmarked_view_once.view_once = true;
        assert_eq!(
            message_row_kind(&unmarked_view_once),
            MessageRowKind::Bubble
        );

        let mut media_system = system_wire(Some("Photo attached"), None);
        media_system.media = Some(test_media("image", Some(640), Some(480)));
        assert_eq!(message_row_kind(&media_system), MessageRowKind::Bubble);

        let mut deleted_system = system_wire(Some("Chat updated."), None);
        deleted_system.deleted = true;
        assert_eq!(message_row_kind(&deleted_system), MessageRowKind::Bubble);
    }

    #[test]
    fn system_activity_line_appends_time_only_when_available() {
        let activity = SystemActivity::from_kind(system_activity::SystemActivityKind::Pinned);
        assert_eq!(system_activity_line(&activity, ""), activity.label);
        let with_time = system_activity_line(&activity, "2026-12-31T10:00:00Z");
        assert!(with_time.starts_with(&activity.label));
        assert!(with_time.contains(" · "));
        assert!(with_time.chars().count() > activity.label.chars().count());
    }
}
