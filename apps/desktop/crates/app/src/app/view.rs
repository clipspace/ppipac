//! Native iced views for every ppipac desktop screen.

use chrono::{Local, Utc};
use iced::widget::{
    button, canvas, column, container, image, progress_bar, row, rule, scrollable, space, svg,
    text, text_editor, text_input, toggler,
};
use iced::{Alignment, Color, ContentFit, Element, Font, Length, Padding};

use ppipac_desktop_core::config::ThemeScheme;
use ppipac_desktop_core::directory::{
    directory_contact_key, directory_contact_subtitle, group_directory_contacts,
    local_username_for_query, normalize_new_chat_query, query_sms_e164, resolve_contact_action,
};
use ppipac_desktop_core::models::{
    can_create_poll_in_chat, can_pair_media_caption, can_vote_native_poll, fields_for_mode,
    find_media_for_caption, preference_is_pending, shows_mode_selector, source_label, source_short,
    supports_qr_login, Capabilities, Capability, DirectoryContact, LoginPhase, LoginQrPhase,
    MediaRef, Message as WireMessage, NotificationLevel, Poll, SourceInfo, StorageMode,
    SIGN_IN_MODES,
};
use ppipac_desktop_core::sync;
use ppipac_desktop_core::update;

use super::{
    day_key, format_day, format_size, format_time, initials, storage_label, AccountAction,
    AccountLoginState, App, ChatMetaAction, Confirm, Filter, MediaState, Message, Screen,
    SyncState, TestState, ToastTone, UpdateUi, WorkspaceView,
};
use crate::m3::{self, TypeRole};
use crate::qr::{QrCanvas, TypingDots, Waveform};
use crate::theme;

/* ------------------------------------------------------------------------- */
/* Type helpers                                                              */
/* ------------------------------------------------------------------------- */

fn ui_font() -> Font {
    theme::font(TypeRole::BodyLarge)
}

fn reading_font() -> Font {
    ui_font()
}

fn text_role(
    value: impl Into<String>,
    role: TypeRole,
    color: Color,
    force_medium: bool,
) -> iced::widget::text::Text<'static> {
    let style = role.style();
    let mut font = theme::font(role);
    if force_medium {
        font.weight = iced::font::Weight::Medium;
    }
    text(value.into())
        .size(style.size)
        .line_height(iced::widget::text::LineHeight::Absolute(iced::Pixels(
            style.line_height,
        )))
        .font(font)
        .color(color)
}

fn label(
    value: impl Into<String>,
    role: TypeRole,
    color: Color,
) -> iced::widget::text::Text<'static> {
    text_role(value, role, color, false)
}

fn medium(
    value: impl Into<String>,
    role: TypeRole,
    color: Color,
) -> iced::widget::text::Text<'static> {
    text_role(value, role, color, true)
}

fn reading(
    value: impl Into<String>,
    role: TypeRole,
    color: Color,
) -> iced::widget::text::Text<'static> {
    text_role(value, role, color, false)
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

/// M3 assist/status chip: `small` 8 radius, compact padding, label medium.
fn chip(value: impl Into<String>, color: Color, background: Color) -> Element<'static, Message> {
    container(label(value, TypeRole::LabelMedium, color))
        .padding(Padding::from([4, 9]))
        .style(move |_theme| iced::widget::container::Style {
            background: Some(background.into()),
            border: iced::Border::default().rounded(m3::shape::SMALL),
            ..iced::widget::container::Style::default()
        })
        .into()
}

fn bubble_ghost(outgoing: bool) -> impl Fn(&iced::Theme, button::Status) -> button::Style {
    theme::button_on_bubble(outgoing)
}

fn quiet_action(
    value: &'static str,
    color: Color,
    outgoing: bool,
    message: Message,
) -> Element<'static, Message> {
    button(label(value, TypeRole::LabelLarge, color))
        .padding(Padding::from([4, 8]))
        .style(bubble_ghost(outgoing))
        .on_press(message)
        .into()
}

fn glyph(symbol: &'static str, color: Color) -> Element<'static, Message> {
    text_role(symbol, TypeRole::LabelMedium, color, true).into()
}

/// The muted mark. The UI font has no bell, so this is the one inline vector
/// glyph in the app: a hairline bell with a slash, tinted like the typographic
/// marks it sits next to. Kept inline so it needs no asset bundle.
fn bell_off(color: Color) -> Element<'static, Message> {
    const ICON: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="black" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.1c-1.9 0-3.4 1.5-3.4 3.4v3.1L3.2 11h9.6l-1.4-2.4V5.5c0-1.9-1.5-3.4-3.4-3.4Z"/><path d="M6.5 13.1a1.6 1.6 0 0 0 3 0"/><path d="M2.4 2.4l11.2 11.2"/></svg>"##;
    svg::Svg::new(svg::Handle::from_memory(ICON))
        .width(Length::Fixed(16.0))
        .height(Length::Fixed(16.0))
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
            .style(theme::surface_style)
            .into();

        if self.toast.is_some() && self.confirm.is_none() {
            stack_root(root, self.toast_view())
        } else if self.confirm.is_some() {
            stack_root(root, self.confirm_view())
        } else {
            root
        }
    }

    /* --------------------------------------------------------------------- */
    /* Loading / setup                                                       */
    /* --------------------------------------------------------------------- */

    fn loading_view(&self) -> Element<'_, Message> {
        container(
            column![
                label("ppipac", TypeRole::HeadlineLarge, theme::on_surface()),
                space().height(Length::Fixed(10.0)),
                reading(
                    "Connecting to your server. The vault stays locked until you enter your PIN.",
                    TypeRole::BodyLarge,
                    theme::on_surface_variant(),
                )
                .width(Length::Fill),
                space().height(Length::Fixed(14.0)),
                label(
                    &self.config.server_url,
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
            ]
            .spacing(0)
            .max_width(460.0),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .padding(48.0)
        .style(theme::surface_style)
        .into()
    }

    fn setup_view(&self) -> Element<'_, Message> {
        let form = column![
            label("Server", TypeRole::TitleLarge, theme::on_surface()),
            space().height(Length::Fixed(6.0)),
            reading(
                "ppipac runs on a machine you control. Enter the origin of your server.",
                TypeRole::BodyLarge,
                theme::on_surface_variant(),
            )
            .width(Length::Fill),
            space().height(6),
            label(
                "Use https:// for any server that is not on this machine.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ),
            space().height(Length::Fixed(22.0)),
            label(
                "Server URL",
                TypeRole::BodySmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(6.0)),
            text_input("https://ppipac.solta.tech", &self.server_input)
                .on_input(Message::ServerUrlChanged)
                .on_submit(Message::TestConnection)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            row![
                button(label(
                    "Test connection",
                    TypeRole::LabelLarge,
                    theme::primary()
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::outlined_button)
                .on_press(Message::TestConnection),
                gap(8),
                button(label(
                    "Save and continue",
                    TypeRole::LabelLarge,
                    theme::on_primary()
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::filled_button)
                .on_press(Message::SaveServer),
            ],
            space().height(Length::Fixed(12.0)),
            match &self.test_state {
                TestState::Idle => label(
                    "The server URL is kept locally.",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                TestState::Testing => label(
                    "Testing…",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                TestState::Ok(version) => medium(
                    format!("Connected · {version}"),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                TestState::Failed(error) => label(error, TypeRole::LabelSmall, theme::error()),
            },
        ]
        .spacing(0);

        self.letterhead_layout(
            "A control room for conversations that live on your machine.",
            form,
            Some(column![
                label(
                    "No cloud account.",
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
                label(
                    "No telemetry.",
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
                label(
                    "Your server.",
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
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
            label("ppipac", TypeRole::DisplayMedium, theme::on_surface()),
            space().height(Length::Fixed(22.0)),
            reading(statement, TypeRole::HeadlineMedium, theme::on_surface()).width(Length::Fill),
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
            .style(theme::surface_style);

        let form = container(form.into())
            .max_width(430.0)
            .width(Length::Fill)
            .padding(Padding::from([40, 44]));

        let right_pane = container(form)
            .width(Length::Fill)
            .height(Length::Fill)
            .center_y(Length::Fill)
            .style(theme::surface_container_low_style);

        container(row![left_pane, vr(), right_pane])
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::surface_style)
            .into()
    }

    fn login_view(&self) -> Element<'_, Message> {
        let form = column![
            label("Sign in", TypeRole::TitleLarge, theme::on_surface()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Your messages are on your server. Sign in to this session, then unlock the vault.",
                TypeRole::BodyLarge,
                theme::on_surface_variant(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(22.0)),
            label("Username", TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            text_input("alice", &self.login_username)
                .on_input(Message::LoginUsername)
                .on_submit(Message::SubmitLogin)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(14.0)),
            label("Password", TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            text_input("", &self.login_password)
                .secure(true)
                .on_input(Message::LoginPassword)
                .on_submit(Message::SubmitLogin)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(18.0)),
            primary_action(
                if self.auth_busy {
                    "Signing in…"
                } else {
                    "Sign in"
                },
                Message::SubmitLogin,
                !self.auth_busy,
            ),
            space().height(Length::Fixed(12.0)),
            row![
                label(
                    "New here?",
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
                gap(6),
                button(label(
                    "Create an account",
                    TypeRole::LabelLarge,
                    theme::primary()
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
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
                        TypeRole::BodySmall,
                        theme::on_surface_variant()
                    ),
                    space().height(Length::Fixed(10.0)),
                    button(label(
                        "Use a different server",
                        TypeRole::LabelLarge,
                        theme::primary()
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::ShowSetup),
                ]
                .spacing(0),
            ),
        )
    }

    fn register_view(&self) -> Element<'_, Message> {
        let encrypted = self.register_mode == StorageMode::Encrypted;
        let form = column![
            label("Create an account",TypeRole::TitleLarge, theme::on_surface()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Choose how this server stores your messages. The choice is visible from now on.",TypeRole::BodyLarge,
                theme::on_surface_variant(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(20.0)),
            label("Username",TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            text_input("alice", &self.register_username)
                .on_input(Message::RegisterUsername)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(12.0)),
            label("Password",TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            text_input("", &self.register_password)
                .secure(true)
                .on_input(Message::RegisterPassword)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(20.0)),
            label("Storage",TypeRole::BodySmall, theme::on_surface_variant()),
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
                        label("Vault PIN",TypeRole::BodySmall, theme::on_surface_variant()),
                        space().height(Length::Fixed(6.0)),
                        text_input("At least six characters", &self.register_pin)
                            .secure(true)
                            .on_input(Message::RegisterPin)
                            .padding(Padding::from([15, 16]))
                            .size(TypeRole::BodyLarge.style().size)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                        space().height(Length::Fixed(10.0)),
                        label("Confirm vault PIN",TypeRole::BodySmall, theme::on_surface_variant()),
                        space().height(Length::Fixed(6.0)),
                        text_input("", &self.register_pin_confirm)
                            .secure(true)
                            .on_input(Message::RegisterPinConfirm)
                            .on_submit(Message::SubmitRegister)
                            .padding(Padding::from([15, 16]))
                            .size(TypeRole::BodyLarge.style().size)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                        space().height(Length::Fixed(8.0)),
                        label(
                            "The PIN never leaves this device. There is no recovery if you forget it.",TypeRole::LabelSmall,
                            theme::on_surface_variant(),
                        ),
                    ]
                    .spacing(0),
                )
            } else {
                Element::from(
                    column![
                        space().height(Length::Fixed(16.0)),
                        label("Plain mode is a deliberate choice, not a failure.",TypeRole::LabelSmall, theme::on_surface_variant()),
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
                label("Already have an account?",TypeRole::BodySmall, theme::on_surface_variant()),
                gap(6),
                button(label("Sign in",TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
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
        let title_color = theme::blend(theme::surface(), theme::on_surface(), fade);
        let body_color = theme::blend(theme::surface(), theme::on_surface_variant(), fade);
        let username = self
            .user
            .as_ref()
            .map(|user| user.username.clone())
            .or_else(|| self.config.username.clone())
            .unwrap_or_else(|| "this account".to_owned());

        let body = column![
            container(label("Vault", TypeRole::LabelLarge, theme::on_secondary_container()))
                .padding(Padding::from([6, 12]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::secondary_container().into()),
                    border: iced::Border::default().rounded(m3::shape::SMALL),
                    ..iced::widget::container::Style::default()
                }),
            space().height(Length::Fixed(20.0)),
            label("Locked",TypeRole::HeadlineLarge, title_color),
            space().height(Length::Fixed(8.0)),
            reading(
                format!("{username}'s vault is locked. Unlock to read and send messages."),TypeRole::BodyLarge,
                body_color,
            )
            .width(Length::Fill),
            space().height(Length::Fixed(24.0)),
            label("Vault PIN",TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            text_input("Your PIN", &self.pin_input)
                .secure(true)
                .on_input(Message::PinInput)
                .on_submit(Message::SubmitUnlock)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(14.0)),
            primary_action(
                if self.auth_busy { "Unlocking…" } else { "Unlock" },
                Message::SubmitUnlock,
                !self.auth_busy,
            ),
            space().height(Length::Fixed(12.0)),
            reading(
                "Your PIN never leaves this device. It derives the key that protects your messages.",TypeRole::BodySmall,
                body_color,
            )
            .width(Length::Fill),
            error_line(self.auth_error.as_deref()),
            space().height(Length::Fixed(24.0)),
            button(label("Sign out",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::Logout),
        ]
        .spacing(0)
        .max_width(430.0);

        container(
            container(body)
                .width(Length::Fill)
                .max_width(430.0)
                .padding(Padding::from([36, 38]))
                .style(move |_theme| iced::widget::container::Style {
                    background: Some(
                        theme::blend(theme::surface(), theme::surface_container_low(), fade).into(),
                    ),
                    border: iced::Border::default().rounded(m3::shape::MEDIUM),
                    shadow: m3::shadow(1),
                    ..iced::widget::container::Style::default()
                }),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .style(theme::surface_style)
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

        // M3 shared axis X on top-level view change: new content enters from
        // +30dp; reduced motion removes the offset entirely.
        let transition = if self.reduce_motion || !self.screen_fade.is_animating(self.now) {
            1.0
        } else {
            self.screen_fade.interpolate_with(|value| value, self.now)
        };
        let offset = m3::motion::slide_offset(30.0, transition, self.reduce_motion);
        let main: Element<'_, Message> = container(main)
            .width(Length::Fill)
            .height(Length::Fill)
            .padding(Padding {
                top: 0.0,
                right: 0.0,
                bottom: 0.0,
                left: offset,
            })
            .into();
        let base = row![spine, source_rail, chat_list, vr(), main]
            .height(Length::Fill)
            .width(Length::Fill);

        let drawer_value = self.drawer.value();
        let wide = self.window_size.width >= 1200.0;

        let with_drawer: Element<'_, Message> = if wide && drawer_value > 0.001 {
            let drawer = self.details_view(drawer_value);
            row![base, drawer].height(Length::Fill).into()
        } else if !wide && drawer_value > 0.001 {
            let scrim: Element<'_, Message> = container(space())
                .width(Length::Fill)
                .height(Length::Fill)
                .style(theme::scrim_style(drawer_value))
                .into();
            let layered = stack_root(base.into(), scrim);
            stack_root(
                layered,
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
        // M3 navigation rail: 80 wide collapsed, expands to 240.
        let width = 80.0 + 160.0 * t;

        let wordmark = if expanded {
            medium("ppipac", TypeRole::TitleLarge, theme::on_surface())
        } else {
            medium("pp", TypeRole::TitleLarge, theme::on_surface())
        };
        let wordmark = button(wordmark)
            .width(Length::Fill)
            .padding(Padding::from([4, 6]))
            .style(theme::nav_button)
            .on_press(Message::ToggleRail);

        let pulse = 0.45
            + 0.55
                * (0.5
                    + 0.5
                        * ((self.now.duration_since(self.anim_origin).as_secs_f32() * 2.6).sin()));
        let pulse_signal = Color {
            a: pulse,
            ..theme::primary()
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
            glyph("■", theme::on_surface())
        } else {
            glyph("□", theme::on_surface_variant())
        };
        let vault_action = if self.dek.is_some() {
            Message::RequestConfirm(Confirm::Lock)
        } else {
            Message::OpenSettings
        };

        let (wa_state, wa_glyph) = match self.whatsapp.state.as_str() {
            "connected" => ("Connected", glyph("■", theme::on_surface())),
            "pairing" => ("Pairing", glyph("◧", pulse_signal)),
            "error" => ("Error", glyph("✕", pulse_signal)),
            _ => ("Off", glyph("□", theme::on_surface_variant())),
        };
        let sources_state = if self.accounts.is_empty() {
            "None"
        } else if self.accounts.iter().any(|account| account.is_connected()) {
            "Connected"
        } else {
            "Idle"
        };
        let sources_glyph = if self.accounts.iter().any(|account| account.is_connected()) {
            glyph("■", theme::on_surface())
        } else {
            glyph("□", theme::on_surface_variant())
        };

        let (sync_state, sync_glyph, sync_color) = match self.sync_state {
            SyncState::Live => ("Live", glyph("■", theme::on_surface()), theme::on_surface()),
            SyncState::Syncing => ("Syncing", glyph("◧", theme::primary()), theme::primary()),
            SyncState::Reconnecting => ("Retrying", glyph("◧", theme::primary()), theme::primary()),
            SyncState::Offline => ("Offline", glyph("✕", theme::primary()), theme::primary()),
            SyncState::Idle => (
                "Idle",
                glyph("□", theme::on_surface_variant()),
                theme::on_surface_variant(),
            ),
        };
        let _ = sync_color;

        let mut circuits = column![
            wordmark,
            space().height(Length::Fixed(28.0)),
            circuit(
                expanded,
                "Vault",
                vault_state,
                vault_glyph,
                vault_action,
                self.workspace_view == WorkspaceView::Settings && self.dek.is_none(),
            ),
            space().height(Length::Fixed(4.0)),
            circuit(
                expanded,
                "WhatsApp",
                wa_state,
                wa_glyph,
                Message::OpenWhatsApp,
                self.workspace_view == WorkspaceView::WhatsApp,
            ),
            space().height(Length::Fixed(4.0)),
            circuit(
                expanded,
                "Sources",
                sources_state,
                sources_glyph,
                Message::OpenAccounts,
                self.workspace_view == WorkspaceView::Accounts,
            ),
            space().height(Length::Fixed(4.0)),
            circuit(
                expanded,
                "Sync",
                sync_state,
                sync_glyph,
                Message::ForceSync,
                false,
            ),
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
                container(label(
                    initials(&account_name),
                    TypeRole::LabelMedium,
                    theme::on_primary_container()
                ))
                .width(Length::Fixed(32.0))
                .height(Length::Fixed(32.0))
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::primary_container().into()),
                    border: iced::Border::default().rounded(m3::shape::FULL),
                    ..iced::widget::container::Style::default()
                }),
                if expanded {
                    Element::from(
                        column![
                            space().height(Length::Fixed(6.0)),
                            label(&account_name, TypeRole::LabelSmall, theme::on_surface()),
                            label(
                                "Settings",
                                TypeRole::LabelSmall,
                                theme::on_surface_variant()
                            ),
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
        .style(theme::nav_button)
        .on_press(Message::OpenSettings);

        circuits = circuits.push(account);

        container(circuits)
            .width(Length::Fixed(width))
            .height(Length::Fill)
            .padding(Padding::from([16, 8]))
            .style(theme::nav_rail_style)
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
            label("Lines", TypeRole::LabelSmall, theme::on_surface_variant()),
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
                .any(|account| account.is_connected());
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

        container(rail.padding(Padding::from([14, 8])))
            .width(Length::Fixed(80.0))
            .height(Length::Fill)
            .style(theme::surface_container_low_style)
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
            .filter(|entry| entry.chat.unread_count > 0)
            .count() as u32;

        let header = column![
            row![
                label("Conversations", TypeRole::TitleLarge, theme::on_surface()),
                space().width(Length::Fill),
                if unread_total > 0 {
                    Element::from(chip(
                        format!("{unread_total}"),
                        theme::on_secondary_container(),
                        theme::secondary_container(),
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
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::search)
                .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            row![
                button(label("New chat", TypeRole::LabelLarge, theme::on_primary()))
                    .padding(Padding::from([10, 24]))
                    .style(theme::filled_button)
                    .on_press(Message::OpenNewChat),
                space().width(Length::Fill),
                label("Ctrl+N", TypeRole::LabelSmall, theme::on_surface_variant()),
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
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ),
            ],
            row![
                button(label(
                    format!("Saved messages · {}", self.starred.len()),
                    TypeRole::LabelLarge,
                    theme::primary()
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::OpenSaved),
                space().width(Length::Fill),
                label(
                    "Ctrl+Shift+S",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .align_y(Alignment::Center)
            .padding(Padding::from([2, 0])),
            space().height(Length::Fixed(4.0)),
            if let Some(source) = &self.source_filter {
                Element::from(
                    row![
                        chip(
                            source_label(source),
                            theme::on_surface(),
                            theme::secondary_container()
                        ),
                        gap(4),
                        button(label("Clear line", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::SetSourceFilter(None)),
                        gap(8),
                        button(label(
                            "Sources & accounts",
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::OpenAccounts),
                    ]
                    .align_y(Alignment::Center)
                    .padding(Padding::from([6, 0])),
                )
            } else {
                Element::from(
                    row![
                        label(
                            "All lines",
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().width(Length::Fill),
                        button(label(
                            "Sources & accounts",
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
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
                                TypeRole::LabelLarge,
                                if active {
                                    theme::primary()
                                } else {
                                    theme::on_surface_variant()
                                },
                            ))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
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
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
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
                                medium(
                                    truncate(&chat_title, 22),
                                    TypeRole::LabelSmall,
                                    theme::on_surface()
                                ),
                                space().width(Length::Fill),
                                label(
                                    format_time(&message.timestamp),
                                    TypeRole::LabelSmall,
                                    theme::on_surface_variant()
                                ),
                            ],
                            label(
                                truncate(message.text.as_deref().unwrap_or("Attachment"), 46),
                                TypeRole::LabelSmall,
                                theme::on_surface_variant(),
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
                    reading(
                        "No conversations yet.",
                        TypeRole::TitleLarge,
                        theme::on_surface()
                    ),
                    space().height(Length::Fixed(6.0)),
                    label(
                        if self.accounts.is_empty() {
                            "Connect a source to bring your chats here."
                        } else {
                            "Accounts are connected. Chats will arrive as the bridges sync."
                        },
                        TypeRole::BodySmall,
                        theme::on_surface_variant()
                    ),
                    space().height(Length::Fixed(14.0)),
                    row![
                        button(label(
                            "Sources & accounts",
                            TypeRole::LabelLarge,
                            theme::on_primary()
                        ))
                        .padding(Padding::from([10, 24]))
                        .style(theme::filled_button)
                        .on_press(Message::OpenAccounts),
                        gap(6),
                        button(label(
                            "WhatsApp pairing",
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 24]))
                        .style(theme::outlined_button)
                        .on_press(Message::OpenWhatsApp),
                    ],
                ]
                .spacing(0),
            )
            .padding(24.0)
            .into()
        } else if filtered_empty {
            container(column![
                label(
                    "No chats match this view.",
                    TypeRole::BodySmall,
                    theme::on_surface_variant()
                ),
                space().height(Length::Fixed(6.0)),
                button(label(
                    "Show all chats",
                    TypeRole::LabelLarge,
                    theme::primary()
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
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
            .width(Length::Fixed(340.0))
            .height(Length::Fill)
            .style(theme::surface_style)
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
        let unread = entry.chat.unread_count;
        let meta = self.chat_meta_for(&entry.chat.id);
        let account = self.account_for(entry.chat.account_id.as_deref());
        let starred = self.starred_chats.contains(&entry.chat.id);
        let draft = self.cache.draft(&entry.chat.id).ok().flatten();

        let mut title_bits = row![
            if meta.pinned {
                Element::from(glyph("◆", theme::primary()))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
            text_role(
                entry.chat.title.clone(),
                TypeRole::TitleMedium,
                theme::on_surface(),
                unread > 0,
            )
            .width(Length::Fill)
            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
        ]
        .align_y(Alignment::Center)
        .spacing(5);
        let level = entry.chat.effective_level();
        if level == NotificationLevel::None {
            title_bits = title_bits.push(bell_off(theme::on_surface_variant()));
        } else if level == NotificationLevel::Mentions {
            title_bits = title_bits.push(chip(
                "Mentions",
                theme::on_surface_variant(),
                theme::surface(),
            ));
        }
        title_bits = title_bits.push(text_role(
            time,
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
            false,
        ));
        if starred {
            title_bits = title_bits.push(glyph("★", theme::primary()));
        }
        if meta.archived || entry.chat.archived {
            title_bits = title_bits.push(glyph("▣", theme::on_surface_variant()));
        }

        let preview_text = draft
            .as_ref()
            .map(|draft| format!("Draft · {}", truncate(draft, 44)))
            .unwrap_or_else(|| preview.clone());

        let mut chips = row![].spacing(4).align_y(Alignment::Center);
        chips = chips.push(chip(
            source_short(&entry.chat.source),
            theme::on_surface_variant(),
            theme::surface(),
        ));
        if let Some(account) = account {
            chips = chips.push(label(
                truncate(&account.display_name, 14),
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        }
        for label_value in meta.labels.iter().take(2) {
            chips = chips.push(chip(
                truncate(label_value, 12),
                theme::on_surface(),
                theme::secondary_container(),
            ));
        }

        let lower = row![
            text_role(
                preview_text,
                TypeRole::BodyMedium,
                if draft.is_some() {
                    theme::primary()
                } else {
                    theme::on_surface_variant()
                },
                false,
            )
            .width(Length::Fill)
            .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
            chips,
            if unread > 0 {
                Element::from(chip(
                    format!("{unread}"),
                    theme::on_secondary_container(),
                    theme::secondary_container(),
                ))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
        ]
        .spacing(6)
        .align_y(Alignment::Center);

        button(
            column![title_bits, space().height(Length::Fixed(5.0)), lower]
                .spacing(0)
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
                    reading(
                        "Choose a conversation.",
                        TypeRole::TitleLarge,
                        theme::on_surface()
                    ),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "The list on the left keeps your correspondence in one place.",
                        TypeRole::BodyMedium,
                        theme::on_surface_variant()
                    ),
                ]
                .spacing(0),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(theme::surface_style)
            .into();
        };

        let typing = self.typing_now(&chat.id);
        let presence = self.presence.get(&chat.id).copied();
        let caps = self.capabilities_for_chat(chat);
        let account = self.account_for(chat.account_id.as_deref());

        let subtitle: Element<'_, Message> = if typing {
            row![
                canvas(TypingDots {
                    phase: current_typing_phase(self.now, self.anim_origin),
                    color: theme::on_surface_variant(),
                })
                .width(Length::Fixed(30.0))
                .height(Length::Fixed(14.0)),
                label("typing…", TypeRole::LabelSmall, theme::on_surface_variant()),
            ]
            .spacing(2)
            .align_y(Alignment::Center)
            .into()
        } else {
            let mut parts: Vec<Element<'_, Message>> = vec![label(
                source_label(&chat.source),
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            )
            .into()];
            if let Some(account) = account {
                parts.push(gap(6));
                parts.push(
                    label(
                        account.display_name.clone(),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    )
                    .into(),
                );
            }
            if let Some(seconds) = chat.disappearing_seconds {
                parts.push(gap(6));
                parts.push(
                    label(
                        disappearing_label(seconds),
                        TypeRole::LabelSmall,
                        theme::primary(),
                    )
                    .into(),
                );
            }
            if let Some(online) = presence {
                parts.push(gap(6));
                parts.push(
                    label(
                        if online { "online" } else { "offline" },
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    )
                    .into(),
                );
            }
            if chat.unread_count > 0 {
                parts.push(gap(6));
                parts.push(
                    label(
                        format!("{} unread", chat.unread_count),
                        TypeRole::LabelSmall,
                        theme::primary(),
                    )
                    .into(),
                );
            }
            row(parts).align_y(Alignment::Center).into()
        };

        let details_label = if self.details_open {
            "Hide details"
        } else {
            "Details"
        };
        let level = chat.effective_level();
        let mute_busy = self.mute_busy.as_deref() == Some(chat.id.as_str());
        let mut level_row = row![label(
            "Notify",
            TypeRole::LabelSmall,
            theme::on_surface_variant()
        )]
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
                    TypeRole::LabelLarge,
                    if active {
                        theme::primary()
                    } else {
                        theme::on_surface_variant()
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
                    chip("Thread", theme::on_primary(), theme::primary()),
                    gap(5),
                    label(
                        format!("{replies} replies"),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                    gap(6),
                    button(label(
                        "Back to channel",
                        TypeRole::LabelLarge,
                        theme::primary()
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::CloseThread),
                ]
                .align_y(Alignment::Center),
            )
        } else {
            Element::from(space().height(Length::Fixed(0.0)))
        };
        let _ = caps;

        let mut header_column = column![row![
            column![
                text_role(
                    chat.title.clone(),
                    TypeRole::TitleLarge,
                    theme::on_surface(),
                    false,
                ),
                space().height(Length::Fixed(3.0)),
                subtitle,
            ]
            .spacing(0)
            .width(Length::Fill),
            thread_badge,
            mute_control,
            button(label(details_label, TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::ToggleDetails),
        ]
        .align_y(Alignment::Center)
        .spacing(8)]
        .spacing(0)
        .width(Length::Fill);
        if let Some(notice) = &self.mute_notice {
            header_column = header_column
                .push(space().height(Length::Fixed(4.0)))
                .push(label(
                    notice.clone(),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
        }
        if let Some(error) = &self.mute_error {
            header_column = header_column
                .push(space().height(Length::Fixed(4.0)))
                .push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
        }

        let header = container(header_column)
            .width(Length::Fill)
            .padding(Padding::from([12, 16]))
            .style(theme::surface_style);

        let body = self.message_list();
        let composer = self.composer_view();

        container(column![header, hr(), body, composer].height(Length::Fill))
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::surface_style)
            .into()
    }

    fn message_list(&self) -> Element<'static, Message> {
        if self.messages.is_empty() {
            return container(
                column![
                    if self.loading_messages {
                        Element::from(label(
                            "Loading messages…",
                            TypeRole::BodySmall,
                            theme::on_surface_variant(),
                        ))
                    } else {
                        Element::from(reading(
                            "No messages in this conversation yet.",
                            TypeRole::TitleLarge,
                            theme::on_surface(),
                        ))
                    },
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Enter sends; Shift+Enter starts a new line.",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                ]
                .spacing(0),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .padding(24.0)
            .into();
        }

        let mut content = column![].spacing(0).width(Length::Fill);

        if self.has_more {
            content = content.push(
                container(
                    button(label(
                        "Load older messages",
                        TypeRole::LabelLarge,
                        theme::primary(),
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::LoadOlder),
                )
                .width(Length::Fill)
                .center_x(Length::Fill)
                .padding(Padding::from([8, 0])),
            );
        }

        let mut previous_day = String::new();
        let mut previous: Option<&WireMessage> = None;
        let thread_root = self.thread_root.as_deref();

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
            let day = day_key(&message.timestamp);
            if day != previous_day {
                previous_day.clone_from(&day);
                content = content.push(day_separator(&message.timestamp));
                previous = None;
            }

            let show_meta = previous.is_none_or(|previous| {
                previous.sender_id != message.sender_id
                    || previous.direction != message.direction
                    || timestamp_gap(&previous.timestamp, &message.timestamp) > 5
            });
            let caption = caption_for_media.get(&message.id).copied();

            content = content.push(self.message_view(message, show_meta, caption));
            previous = Some(message);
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

    fn message_view(
        &self,
        message: &WireMessage,
        show_meta: bool,
        caption: Option<&WireMessage>,
    ) -> Element<'static, Message> {
        let outgoing = message.is_outgoing();
        // M3 bubble content: outgoing primaryContainer/onPrimaryContainer;
        // incoming surfaceContainerHigh/onSurface with primary links.
        let bubble_ink = if outgoing {
            theme::on_primary_container()
        } else {
            theme::on_surface()
        };
        let bubble_muted = if outgoing {
            theme::on_primary_container()
        } else {
            theme::on_surface_variant()
        };
        let bubble_link = if outgoing {
            theme::on_primary_container()
        } else {
            theme::primary()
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

        if let Some(reply_id) = &message.reply_to {
            let reply_message = self
                .messages
                .iter()
                .find(|candidate| &candidate.id == reply_id)
                .cloned()
                .or_else(|| self.cache.get_message(reply_id).ok().flatten());
            let reply = reply_message
                .as_ref()
                .map(|reply| {
                    format!(
                        "{} · {}",
                        if reply.is_outgoing() { "You" } else { "Them" },
                        truncate(reply.text.as_deref().unwrap_or("Attachment"), 80)
                    )
                })
                .unwrap_or_else(|| "Earlier message".to_owned());
            body = body.push(
                container(
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(6),
                        label(reply, TypeRole::LabelSmall, bubble_muted),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([2, 0])),
            );
        }

        if let Some(thread_id) = &message.thread_id {
            body = body.push(
                row![
                    chip(
                        "Thread reply",
                        theme::on_surface_variant(),
                        theme::surface()
                    ),
                    gap(5),
                    button(label("Open thread", TypeRole::LabelLarge, bubble_muted))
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
                        TypeRole::LabelLarge,
                        bubble_link,
                    ))
                    .padding(Padding::from([2, 5]))
                    .style(bubble_ghost(outgoing))
                    .on_press(Message::OpenThread(message.id.clone())),
                );
            }
        }

        if show_meta {
            let name = if outgoing {
                "You".to_owned()
            } else {
                self.selected_chat()
                    .map(|chat| chat.title.clone())
                    .unwrap_or_else(|| "Them".to_owned())
            };
            let status = if outgoing {
                let failed_caption = caption.is_some_and(|caption| caption.is_failed());
                if failed_caption && !message.is_failed() {
                    " · caption failed".to_owned()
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
            let name_color = if outgoing {
                theme::on_primary_container()
            } else {
                theme::primary()
            };
            body = body.push(
                row![
                    medium(name, TypeRole::TitleSmall, name_color),
                    label(
                        format!("  {}", format_time(&message.timestamp)),
                        TypeRole::LabelSmall,
                        bubble_muted
                    ),
                    label(
                        format!("{status}{edited}{starred}"),
                        TypeRole::LabelSmall,
                        bubble_muted
                    ),
                ]
                .align_y(Alignment::Center),
            );
        }
        if let Some(expires_at) = &message.expires_at {
            if !message.deleted {
                body = body.push(label(
                    format!("Disappears · {}", expiry_label(expires_at)),
                    TypeRole::LabelSmall,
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
                    body = body.push(self.media_view(message, media, revealed));
                }
                if message.view_once && self.view_once_open.contains(&message.id) {
                    body = body.push(
                        row![
                            button(label("Close once", TypeRole::LabelLarge, bubble_muted))
                                .padding(Padding::from([2, 5]))
                                .style(bubble_ghost(outgoing))
                                .on_press(Message::CloseOnce(message.id.clone())),
                            gap(6),
                            label(
                                "Closing hides the one-time render.",
                                TypeRole::LabelSmall,
                                bubble_muted
                            ),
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
                body = body.push(
                    text_role(value, TypeRole::BodyLarge, bubble_ink, false)
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                );
            }
            if message.deleted && revealed {
                body = body.push(label(
                    "Revealed from the archived copy.",
                    TypeRole::LabelSmall,
                    bubble_muted,
                ));
            }
        }

        let mut failed_rows: Vec<(&WireMessage, Option<String>)> = Vec::new();
        if message.is_failed() {
            failed_rows.push((message, message.safe_send_error_detail()));
        }
        if let Some(caption) = caption {
            if caption.is_failed() {
                failed_rows.push((caption, caption.safe_send_error_detail()));
            }
        }
        for (failed, detail) in failed_rows {
            if let Some(detail) = detail {
                body = body.push(label(detail, TypeRole::LabelSmall, bubble_muted));
            }
            if let Some(retry_error) = self.failed_retry_errors.get(&failed.id) {
                body = body.push(label(
                    retry_error.clone(),
                    TypeRole::LabelSmall,
                    theme::error(),
                ));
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
                    theme::on_surface(),
                    theme::surface(),
                ));
            }
            body = body.push(reaction_row);
        }

        let mut actions = row![].spacing(2).align_y(Alignment::Center);
        if caps.replies {
            actions = actions.push(quiet_action(
                "Reply",
                bubble_muted,
                outgoing,
                Message::Reply(message.id.clone()),
            ));
        }
        if caps.threads && message.thread_id.is_none() {
            actions = actions.push(quiet_action(
                "Reply in thread",
                bubble_muted,
                outgoing,
                Message::OpenThread(message.id.clone()),
            ));
        }
        if outgoing
            && !message.deleted
            && message.text.is_some()
            && caps.edits
            && !message.is_failed()
        {
            actions = actions.push(quiet_action(
                "Edit",
                bubble_muted,
                outgoing,
                Message::Edit(message.id.clone()),
            ));
        }
        if outgoing && !message.deleted && caps.deletes && !message.is_failed() {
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
        if message.text.is_some() && !message.deleted {
            actions = actions.push(quiet_action(
                "Copy",
                bubble_muted,
                outgoing,
                Message::CopyText(message.text.clone().unwrap_or_default()),
            ));
        }
        if !message.deleted {
            actions = actions.push(quiet_action(
                if starred { "Unstar" } else { "Star" },
                bubble_muted,
                outgoing,
                Message::ToggleStar(message.id.clone()),
            ));
        }
        if caps.reactions && !message.deleted {
            actions = actions.push(quiet_action(
                "React",
                bubble_muted,
                outgoing,
                Message::ToggleReactionPicker(message.id.clone()),
            ));
        }
        if let Some(poll) = &message.poll {
            if caps.polls() && !poll.closed && !poll.native {
                actions = actions.push(quiet_action(
                    "Close poll",
                    bubble_muted,
                    outgoing,
                    Message::ClosePoll(message.id.clone()),
                ));
            }
        }
        body = body.push(actions);

        if self.reaction_picker.as_deref() == Some(message.id.as_str()) {
            let mut picker = row![].spacing(3).align_y(Alignment::Center);
            for emoji in self.custom_quick_emojis() {
                picker = picker.push(
                    button(label(emoji.clone(), TypeRole::LabelLarge, bubble_ink))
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

        let background = if outgoing {
            Some(theme::primary_container())
        } else {
            Some(theme::surface_container_high())
        };
        let text_color = bubble_ink;
        let mentions_me = !outgoing && self.message_mentions_me(message);
        let radius = iced::border::Radius {
            top_left: m3::shape::LARGE,
            top_right: m3::shape::LARGE,
            bottom_right: if outgoing {
                m3::shape::BUBBLE_TAIL
            } else {
                m3::shape::LARGE
            },
            bottom_left: if outgoing {
                m3::shape::LARGE
            } else {
                m3::shape::BUBBLE_TAIL
            },
        };
        let bubble_border = iced::Border {
            color: if mentions_me {
                theme::primary()
            } else {
                Color::TRANSPARENT
            },
            width: if mentions_me { 1.0 } else { 0.0 },
            radius,
        };
        let offset = m3::motion::slide_offset(8.0, arrival, self.reduce_motion);
        let fade = if self.reduce_motion { 1.0 } else { arrival };

        let bubble = container(body)
            .width(Length::Fill)
            .padding(Padding::from([8, 12]))
            .style(move |_theme| iced::widget::container::Style {
                background: background.map(|color| {
                    Color {
                        a: color.a * fade,
                        ..color
                    }
                    .into()
                }),
                text_color: Some(Color {
                    a: text_color.a * fade,
                    ..text_color
                }),
                border: bubble_border,
                ..iced::widget::container::Style::default()
            });
        container(bubble)
            .width(Length::Fill)
            .padding(Padding {
                top: offset,
                right: 0.0,
                bottom: 0.0,
                left: 0.0,
            })
            .into()
    }

    fn media_view(
        &self,
        message: &WireMessage,
        media: &MediaRef,
        revealed: bool,
    ) -> Element<'static, Message> {
        if !matches!(media.kind.as_str(), "image" | "sticker")
            || !media.mime_type.starts_with("image/")
        {
            return media_placeholder(media);
        }

        let is_view_once = message.view_once;
        let opened = self.view_once_open.contains(&message.id) || revealed;
        if is_view_once && !opened && !message.is_outgoing() {
            return view_once_placeholder(&message.id, Some(media));
        }

        let opacity = self
            .view_once_reveal
            .get(&message.id)
            .map(|animation| animation.interpolate_with(|value| value, self.now))
            .unwrap_or(1.0);

        let (width, height) = image_size(media);
        match self.media.get(&media.id) {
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
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),]
                .spacing(0),
            )
            .width(Length::Fixed(width))
            .height(Length::Fixed(height.min(220.0)))
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::surface_container_highest().into()),
                border: iced::Border::default().rounded(m3::shape::MEDIUM),
                ..iced::widget::container::Style::default()
            })
            .into(),
            Some(MediaState::Gone(text)) | Some(MediaState::Failed(text)) => container(
                column![
                    label(
                        "Media unavailable",
                        TypeRole::BodySmall,
                        theme::on_surface()
                    ),
                    space().height(Length::Fixed(4.0)),
                    label(
                        truncate(text, 120),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                ]
                .spacing(0),
            )
            .width(Length::Fixed(width))
            .padding(12.0)
            .style(theme::card_outlined)
            .into(),
        }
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
        let selected = self.poll_selections.get(&message.id);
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
        let can_vote = voting_enabled && poll.can_vote_at(now) && !poll.has_voted(me);
        let total = poll.total_votes();
        let tally = if poll.counts_partial {
            if total == 0 {
                "No votes seen on this device".to_owned()
            } else {
                format!(
                    "{total} {} · counts from this device",
                    if total == 1 { "vote" } else { "votes" }
                )
            }
        } else if total == 0 {
            "No votes yet".to_owned()
        } else {
            format!("{total} {}", if total == 1 { "vote" } else { "votes" })
        };

        let has_voter_names = poll
            .options
            .iter()
            .any(|option| !poll.voter_names_for_option(&option.id).is_empty());
        let mut card = column![
            row![
                medium(
                    truncate(&poll.question, 72),
                    TypeRole::TitleMedium,
                    theme::on_surface()
                ),
                space().width(Length::Fill),
                chip(
                    poll.state_label(now),
                    theme::on_secondary_container(),
                    theme::secondary_container()
                ),
            ]
            .align_y(Alignment::Center)
            .spacing(4),
            space().height(Length::Fixed(6.0)),
            label(
                format!(
                    "{tally} · {}{}",
                    if poll.multiple {
                        "choose several"
                    } else {
                        "one choice"
                    },
                    if poll.anonymous && !has_voter_names {
                        " · anonymous"
                    } else {
                        ""
                    }
                ),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0)
        .width(Length::Fill);

        // Three looks, so the card never implies a tap that cannot happen:
        // selectable rows are accented buttons, a cast ballot is a neutral
        // settled mark, and a poll nobody can vote on any more is plain text.
        let voted = poll.has_voted(me);

        for option in &poll.options {
            let count = poll
                .counts()
                .into_iter()
                .find(|(id, _)| id == &option.id)
                .map(|(_, count)| count)
                .unwrap_or(0);
            let mine = my_votes.contains(&option.id)
                || selected.is_some_and(|set| set.contains(&option.id));
            let fraction = poll.fraction_for(&option.id);
            let count_label = if total == 0 {
                format!("{count}")
            } else {
                format!("{count} · {}%", (fraction * 100.0).round())
            };
            let voter_names = poll.voter_names_for_option(&option.id);
            let voters = if voter_names.is_empty() {
                if poll.anonymous && count > 0 {
                    "Anonymous votes".to_owned()
                } else {
                    String::new()
                }
            } else if voter_names.len() > 6 {
                format!(
                    "{} +{} more",
                    voter_names[..6].join(", "),
                    voter_names.len() - 6
                )
            } else {
                voter_names.join(", ")
            };
            // Accent rings while a vote is possible; neutral fills once the
            // ballot is in; hollow neutral marks when only results remain.
            let (marker, marker_color) = if can_vote {
                (if mine { "●" } else { "○" }, theme::primary())
            } else if voted && mine {
                ("●", theme::on_surface_variant())
            } else {
                ("○", theme::on_surface_variant())
            };
            let option_color = if can_vote && mine {
                theme::on_secondary_container()
            } else {
                theme::on_surface()
            };
            let content = column![
                row![
                    glyph(marker, marker_color),
                    gap(6),
                    label(option.text.clone(), TypeRole::BodyMedium, option_color),
                    space().width(Length::Fill),
                    label(
                        count_label,
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                ]
                .align_y(Alignment::Center),
                space().height(Length::Fixed(4.0)),
                progress_bar(0.0..=1.0, fraction)
                    .girth(Length::Fixed(4.0))
                    .style(theme::progress),
                if voters.is_empty() {
                    Element::from(space().height(Length::Fixed(0.0)))
                } else {
                    Element::from(label(
                        voters,
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ))
                },
            ]
            .spacing(0)
            .width(Length::Fill);

            if can_vote {
                card = card.push(
                    button(content)
                        .width(Length::Fill)
                        .padding(Padding::from([7, 8]))
                        .style(theme::choice(mine))
                        .on_press(Message::PollSelect {
                            message_id: message.id.clone(),
                            option_id: option.id.clone(),
                        }),
                );
            } else if voted {
                // The ballot is settled: keep the row visible, drop the input
                // affordances (no hover, no press).
                card = card.push(
                    container(content)
                        .width(Length::Fill)
                        .padding(Padding::from([7, 8]))
                        .style(|_theme| iced::widget::container::Style {
                            background: Some(theme::surface_container_high().into()),
                            border: iced::Border::default().rounded(m3::shape::SMALL),
                            ..iced::widget::container::Style::default()
                        }),
                );
            } else {
                // Results only: a plain row, deliberately not a button, so it
                // cannot read as tappable.
                card = card.push(
                    container(content)
                        .width(Length::Fill)
                        .padding(Padding::from([7, 8])),
                );
            }
            card = card.push(space().height(Length::Fixed(4.0)));
        }

        if voted {
            card = card.push(label(
                "You voted in this poll.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else if !voting_enabled && poll.is_open_at(now) {
            card = card.push(label(
                "Votes from the desktop are not available for this chat.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else if can_vote && poll.multiple {
            card = card.push(label(
                "Select one or more options, then vote.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else if can_vote {
            card = card.push(label(
                "Click an option to vote.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        }
        if poll.multiple && can_vote {
            card = card.push(
                button(label(
                    if self.poll_busy {
                        "Sending vote…"
                    } else {
                        "Vote"
                    },
                    TypeRole::LabelLarge,
                    theme::on_primary(),
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::filled_button)
                .on_press(Message::SubmitVote(message.id.clone())),
            );
        }
        if let Some(expires_at) = &poll.expires_at {
            card = card.push(label(
                format!("Closes {}", expiry_label(expires_at)),
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        }

        container(card)
            .width(Length::Fill)
            .padding(Padding::from([10, 12]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::surface_container_low().into()),
                border: iced::Border::default()
                    .color(theme::outline_variant())
                    .width(1.0)
                    .rounded(m3::shape::MEDIUM),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    fn voice_view(&self, message: &WireMessage, media: &MediaRef) -> Element<'static, Message> {
        let duration = media
            .duration_ms
            .map(duration_label)
            .unwrap_or_else(|| "Voice note".to_owned());
        let peaks = waveform_peaks(message, media);
        let transcript = voice_transcript(message);
        let open = self.transcripts.contains(&message.id);
        let downloaded = self.voice_downloads.get(&media.id).cloned();

        let mut card = column![
            row![
                medium("Voice note", TypeRole::LabelMedium, theme::on_surface()),
                space().width(Length::Fill),
                label(duration, TypeRole::LabelSmall, theme::on_surface_variant()),
                if message.view_once {
                    Element::from(chip(
                        "View once",
                        theme::primary(),
                        theme::secondary_container(),
                    ))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center)
            .spacing(5),
            space().height(Length::Fixed(5.0)),
            if peaks.is_empty() {
                Element::from(label(
                    "Waveform unavailable: this build does not decode audio.",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ))
            } else {
                Element::from(
                    canvas(Waveform {
                        peaks,
                        progress: 0.0,
                        color: theme::primary(),
                    })
                    .width(Length::Fill)
                    .height(Length::Fixed(34.0)),
                )
            },
            space().height(Length::Fixed(4.0)),
            row![
                label(
                    "Audio playback is not bundled; download to play.",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                space().width(Length::Fill),
                if let Some(path) = downloaded {
                    Element::from(label(
                        truncate(&path, 28),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ))
                } else {
                    Element::from(
                        button(label("Download", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::DownloadVoice(media.id.clone())),
                    )
                },
            ]
            .align_y(Alignment::Center),
        ]
        .spacing(0)
        .width(Length::Fill);

        if transcript.is_some() {
            card = card.push(
                button(label(
                    if open {
                        "Hide transcript"
                    } else {
                        "Show transcript"
                    },
                    TypeRole::LabelLarge,
                    theme::primary(),
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::ToggleTranscript(message.id.clone())),
            );
        }
        if open {
            card = card.push(
                container(label(
                    transcript.unwrap_or_else(|| "No transcript was provided.".to_owned()),
                    TypeRole::BodySmall,
                    theme::on_surface(),
                ))
                .padding(Padding::from([5, 7]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::surface().into()),
                    border: iced::Border::default().rounded(m3::shape::MEDIUM),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        container(card)
            .width(Length::Fixed(360.0))
            .padding(Padding::from([9, 10]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::surface_container_low().into()),
                border: iced::Border::default()
                    .color(theme::outline_variant())
                    .width(1.0)
                    .rounded(m3::shape::MEDIUM),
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
                        chip("Thread", theme::on_primary(), theme::primary()),
                        gap(6),
                        label(
                            "Your message will be a thread reply.",
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().width(Length::Fill),
                        button(label(
                            "Back to channel",
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::CloseThread),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([4, 7]))
                .style(theme::surface_container_high_style),
            );
            let _ = root;
        }

        if let Some(reply) = &self.reply_to {
            content = content.push(
                container(
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(8),
                        column![
                            label(
                                "Replying to",
                                TypeRole::LabelSmall,
                                theme::on_surface_variant()
                            ),
                            label(
                                truncate(reply.text.as_deref().unwrap_or("Attachment"), 90),
                                TypeRole::LabelSmall,
                                theme::on_surface()
                            ),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                        button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::CancelReply),
                    ]
                    .spacing(4)
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::surface_container_high().into()),
                    border: iced::Border::default().rounded(m3::shape::SMALL),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        if let Some(editing) = &self.editing {
            content = content.push(
                container(
                    row![
                        label(
                            "Editing a message",
                            TypeRole::LabelSmall,
                            theme::on_surface()
                        ),
                        space().width(Length::Fill),
                        button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::CancelEdit),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::surface_container_high().into()),
                    border: iced::Border::default().rounded(m3::shape::SMALL),
                    ..iced::widget::container::Style::default()
                }),
            );
            let _ = editing;
        }

        if let Some((file_name, progress)) = &self.uploading {
            let shown = if self.reduce_motion {
                *progress
            } else {
                self.upload_anim
                    .interpolate_with(|value| value, self.now)
                    .clamp(0.0, 1.0)
            };
            content = content.push(
                column![
                    row![
                        label(
                            format!("Uploading {file_name}"),
                            TypeRole::LabelSmall,
                            theme::on_surface()
                        ),
                        space().width(Length::Fill),
                        label(
                            format!("{}%", (shown * 100.0).round() as u32),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                    ],
                    space().height(Length::Fixed(4.0)),
                    progress_bar(0.0..=1.0, shown)
                        .girth(Length::Fixed(4.0))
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
                            TypeRole::LabelSmall,
                            theme::on_surface()
                        ),
                        space().width(Length::Fill),
                        button(label("Remove", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::ClearAttachment),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::surface().into()),
                    border: iced::Border::default()
                        .color(theme::outline_variant())
                        .width(1.0)
                        .rounded(m3::shape::MEDIUM),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        let editor = text_editor(&self.composer)
            .id(iced::widget::Id::new("composer"))
            .placeholder("Write a message…")
            .on_action(Message::ComposerAction)
            .padding(Padding::from([12, 16]))
            .height(Length::Fixed(self.composer_height()))
            .size(TypeRole::BodyLarge.style().size)
            .font(reading_font())
            .style(theme::editor);

        content = content.push(editor);

        if self.mention_picker_open {
            let mut picker = row![].spacing(4).align_y(Alignment::Center);
            if self.participants_loading {
                picker = picker.push(label(
                    "Loading members…",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
            } else {
                if can_mention_all {
                    picker = picker.push(
                        button(label("@all", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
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
                        button(label(
                            format!("@{name}"),
                            TypeRole::LabelLarge,
                            theme::primary(),
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::InsertMention {
                            participant: participant.clone(),
                        }),
                    );
                }
                if self.participants.is_empty() && !can_mention_all {
                    picker = picker.push(label(
                        "No members found.",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                }
            }
            picker = picker.push(
                button(label("Close", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::ToggleMentionPicker),
            );
            content = content.push(
                container(picker.wrap())
                    .width(Length::Fill)
                    .padding(Padding::from([5, 8]))
                    .style(theme::surface_container_high_style),
            );
        }

        if self.attach_open {
            content = content.push(
                row![
                    text_input("Path to a file", &self.attach_path)
                        .on_input(Message::AttachmentPathChanged)
                        .on_submit(Message::AddAttachment)
                        .padding(Padding::from([15, 16]))
                        .size(TypeRole::BodyLarge.style().size)
                        .font(ui_font())
                        .style(theme::field)
                        .width(Length::Fill),
                    gap(6),
                    button(label(
                        "Attach file",
                        TypeRole::LabelLarge,
                        theme::on_primary()
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::filled_button)
                    .on_press(Message::AddAttachment),
                    gap(4),
                    button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::ToggleAttach),
                ]
                .align_y(Alignment::Center),
            );
        }

        let mut footer_bits = row![].spacing(2).align_y(Alignment::Center);
        if caps.can_send_media() {
            footer_bits = footer_bits.push(
                button(label("Attach", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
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
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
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
                    TypeRole::LabelLarge,
                    if self.mention_picker_open {
                        theme::primary()
                    } else {
                        theme::on_surface_variant()
                    },
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::ToggleMentionPicker),
            );
        }
        if caps.voice {
            footer_bits = footer_bits.push(
                button(label("Voice file", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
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
                    TypeRole::LabelLarge,
                    if self.view_once {
                        theme::primary()
                    } else {
                        theme::on_surface_variant()
                    },
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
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
                    TypeRole::LabelLarge,
                    if self.poll_form.is_some() {
                        theme::primary()
                    } else {
                        theme::on_surface_variant()
                    },
                ))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::TogglePollForm),
            );
        } else if poll_read_only {
            footer_bits = footer_bits.push(label(
                "Polls are read-only here — you can vote, but this account cannot create one.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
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
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            gap(10),
            button(label(
                if self.editing.is_some() {
                    "Save"
                } else {
                    "Send"
                },
                TypeRole::LabelLarge,
                theme::on_primary()
            ))
            .padding(Padding::from([10, 24]))
            .style(theme::filled_button)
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
            .padding(Padding::from([12, 16]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::surface().into()),
                border: iced::Border::default()
                    .color(theme::outline_variant())
                    .width(1.0),
                ..iced::widget::container::Style::default()
            })
            .into()
    }

    fn poll_form_view(&self) -> Element<'_, Message> {
        let Some(form) = &self.poll_form else {
            return space().into();
        };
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
        let mode = if native {
            "Native poll · votes sync with the chat app"
        } else {
            "Local poll · votes stay in ppipac and the bridge posts a summary"
        };
        let mut fields = column![
            row![
                chip("New poll", theme::on_primary(), theme::primary()),
                gap(6),
                label(mode, TypeRole::LabelSmall, theme::on_surface_variant()),
                space().width(Length::Fill),
                button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::TogglePollForm),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(6.0)),
            text_input("Question", &form.question)
                .on_input(Message::PollQuestionChanged)
                .padding(Padding::from([15, 16]))
                .size(TypeRole::BodyLarge.style().size)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(5.0)),
        ]
        .spacing(0)
        .width(Length::Fill);

        for (index, option) in form.options.iter().enumerate() {
            fields = fields.push(
                row![
                    label(
                        format!("{}", index + 1),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                    gap(5),
                    text_input("Option", option)
                        .on_input(move |value| Message::PollOptionChanged { index, value })
                        .padding(Padding::from([15, 16]))
                        .size(TypeRole::BodyLarge.style().size)
                        .font(ui_font())
                        .style(theme::field)
                        .width(Length::Fill),
                    gap(4),
                    if form.options.len() > 2 {
                        Element::from(
                            button(label("Remove", TypeRole::LabelLarge, theme::primary()))
                                .padding(Padding::from([10, 12]))
                                .style(theme::text_button)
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

        fields = fields.push(
            row![
                button(label("Add option", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::AddPollOption),
                gap(6),
                toggler(form.multiple)
                    .label("Multiple")
                    .on_toggle(Message::PollMultiple)
                    .style(theme::toggler_style),
                gap(6),
                toggler(form.anonymous)
                    .label("Anonymous")
                    .on_toggle(Message::PollAnonymous)
                    .style(theme::toggler_style),
                gap(6),
                text_input("Close in hours", &form.expires_hours)
                    .on_input(Message::PollExpiryChanged)
                    .padding(Padding::from([15, 16]))
                    .size(TypeRole::BodyLarge.style().size)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fixed(110.0)),
                space().width(Length::Fill),
                button(label(
                    if self.poll_busy {
                        "Creating…"
                    } else {
                        "Create poll"
                    },
                    TypeRole::LabelLarge,
                    theme::on_primary()
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::filled_button)
                .on_press(Message::SubmitPoll),
            ]
            .align_y(Alignment::Center)
            .spacing(0),
        );
        if let Some(error) = &self.poll_error {
            fields = fields.push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
        }

        container(fields)
            .width(Length::Fill)
            .padding(Padding::from([8, 10]))
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::surface_container_low().into()),
                border: iced::Border::default()
                    .color(theme::outline_variant())
                    .width(1.0)
                    .rounded(m3::shape::MEDIUM),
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
            button(label("Back", TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::OpenConversation),
            gap(8),
            reading("New chat", TypeRole::TitleLarge, theme::on_surface()),
            space().width(Length::Fill),
            if self.new_chat_loading {
                Element::from(label(
                    "Searching…",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
        ]
        .align_y(Alignment::Center);

        let search = text_input("Search people or type a number", &self.new_chat_query)
            .on_input(Message::NewChatQueryChanged)
            .padding(Padding::from([15, 16]))
            .size(TypeRole::BodyLarge.style().size)
            .font(ui_font())
            .style(theme::search)
            .width(Length::Fill);

        let mut content = column![].spacing(10).width(Length::Fill);

        if let Some(error) = &self.new_chat_error {
            content = content.push(
                row![
                    label(error.clone(), TypeRole::BodySmall, theme::error()),
                    gap(8),
                    button(label("Try again", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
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
                TypeRole::LabelSmall,
                theme::primary(),
            ));
        }

        if self.new_chat_loading && self.new_chat_response.is_none() {
            content = content.push(label(
                "Searching…",
                TypeRole::BodySmall,
                theme::on_surface_variant(),
            ));
        }

        if active_query {
            if self.new_chat_response.is_some() {
                content = content.push(label(
                    format!("Results for “{query}”"),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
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
                            chip(
                                source_short(&source),
                                theme::on_surface_variant(),
                                theme::surface()
                            ),
                            gap(6),
                            label(
                                source_label(&source),
                                TypeRole::LabelSmall,
                                theme::on_surface_variant()
                            ),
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
                content = content.push(label(
                    "No one found",
                    TypeRole::BodyLarge,
                    theme::on_surface(),
                ));
                content = content.push(label(
                    format!("Nothing matches “{query}” in your connected accounts."),
                    TypeRole::BodySmall,
                    theme::on_surface_variant(),
                ));
            }
        } else if let Some(response) = &self.new_chat_response {
            if response.contacts.is_empty() {
                if !self.new_chat_loading {
                    content = content.push(label(
                        "No recent chats yet",
                        TypeRole::BodyLarge,
                        theme::on_surface(),
                    ));
                    content = content.push(label(
                        "Search for a name, @username or phone number to start a chat.",
                        TypeRole::BodySmall,
                        theme::on_surface_variant(),
                    ));
                }
            } else {
                content = content.push(label(
                    "Recent chats",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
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
            content = content.push(label(
                "Start another way",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
            content = content.push(label(
                "Type a phone number above for SMS, or a username for a ppipac room.",
                TypeRole::BodySmall,
                theme::on_surface_variant(),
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
        .style(theme::surface_style)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* WhatsApp                                                              */
    /* --------------------------------------------------------------------- */

    fn whatsapp_view(&self) -> Element<'_, Message> {
        let connected = self.whatsapp.connected;
        let state_word = match self.whatsapp.state.as_str() {
            "connected" => "Connected",
            "pairing" => "Pairing",
            "error" => "Error",
            _ => "Disconnected",
        };

        let mut body = column![
            button(label(
                "← Conversation",
                TypeRole::LabelLarge,
                theme::primary()
            ))
            .padding(Padding::from([10, 12]))
            .style(theme::text_button)
            .on_press(Message::OpenConversation),
            space().height(10),
            label("WhatsApp", TypeRole::HeadlineSmall, theme::on_surface()),
            space().height(Length::Fixed(5.0)),
            label(
                "The bridge is the only line in phase 1. Chats arrive here.",
                TypeRole::BodyMedium,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(18.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            row![
                column![
                    label(
                        "Connection",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                    space().height(Length::Fixed(3.0)),
                    medium(state_word, TypeRole::TitleLarge, theme::on_surface()),
                    space().height(Length::Fixed(5.0)),
                    if let Some(phone) = &self.whatsapp.phone_number {
                        Element::from(label(
                            phone,
                            TypeRole::BodySmall,
                            theme::on_surface_variant(),
                        ))
                    } else {
                        Element::from(label(
                            "No phone paired.",
                            TypeRole::BodySmall,
                            theme::on_surface_variant(),
                        ))
                    },
                ]
                .spacing(0)
                .width(Length::Fill),
                if connected {
                    button(label("Disconnect", TypeRole::LabelLarge, theme::error()))
                        .padding(Padding::from([10, 20]))
                        .style(theme::danger_outlined_button)
                        .on_press(Message::RequestConfirm(Confirm::WhatsAppLogout))
                } else {
                    button(label(
                        if self.whatsapp_busy {
                            "Starting…"
                        } else {
                            "Connect WhatsApp"
                        },
                        TypeRole::LabelLarge,
                        theme::on_primary(),
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::filled_button)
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
                        "Messages will sync while the bridge is connected. Disconnecting unlinks the phone but keeps conversations on this server.",TypeRole::BodyMedium,
                        theme::on_surface_variant()
                    )
                    .width(Length::Fill),
                )
                .padding(14.0)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::surface_container_high().into()),
                    border: iced::Border::default().rounded(m3::shape::SMALL),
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
                        background: Some(theme::surface_container_low().into()),
                        border: iced::Border::default()
                            .color(theme::outline_variant())
                            .width(1.0)
                            .rounded(m3::shape::MEDIUM),
                        ..iced::widget::container::Style::default()
                    }),
                    space().height(Length::Fixed(12.0)),
                    label(countdown, TypeRole::BodySmall, theme::on_surface_variant()),
                    space().height(Length::Fixed(10.0)),
                    button(label("New code", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::WhatsAppConnect),
                ]
                .spacing(0),
            );
        } else {
            body = body.push(
                column![
                    reading(
                        "WhatsApp is disconnected. Messages will sync when it reconnects.",TypeRole::BodyLarge,
                        theme::on_surface_variant()
                    )
                    .width(Length::Fill),
                    space().height(Length::Fixed(10.0)),
                    label(
                        "Click Connect to ask the bridge for a pairing code. The QR arrives over the live connection.",TypeRole::BodySmall,
                        theme::on_surface_variant()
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
                TypeRole::LabelSmall,
                theme::primary(),
            ));
        }

        body = body.push(space().height(Length::Fixed(18.0)));
        body = body.push(hr());
        body = body.push(space().height(Length::Fixed(14.0)));
        body = body.push(label(
            "Status updates",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(6.0)));
        if self.whatsapp.statuses.is_empty() {
            body = body.push(label(
                "No status updates reported. Viewing and publishing are read-only in beta.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else {
            for status in &self.whatsapp.statuses {
                body = body.push(
                    row![
                        chip(
                            if status.seen { "Seen" } else { "New" },
                            if status.seen {
                                theme::on_surface_variant()
                            } else {
                                theme::primary()
                            },
                            theme::surface()
                        ),
                        gap(6),
                        label(
                            status
                                .contact
                                .clone()
                                .unwrap_or_else(|| "Contact".to_owned()),
                            TypeRole::LabelSmall,
                            theme::on_surface()
                        ),
                        gap(6),
                        label(
                            truncate(status.text.as_deref().unwrap_or("Media status"), 54),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().width(Length::Fill),
                        label(
                            format_time(&status.timestamp),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                    ]
                    .align_y(Alignment::Center),
                );
                body = body.push(space().height(Length::Fixed(4.0)));
            }
        }

        body = body.push(space().height(Length::Fixed(12.0)));
        body = body.push(label(
            "Channels",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(6.0)));
        if self.whatsapp.channels.is_empty() {
            body = body.push(label(
                "No followed channels reported. Channel reading is read-only in beta.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else {
            for channel in &self.whatsapp.channels {
                body = body.push(
                    row![
                        medium(
                            channel.name.clone(),
                            TypeRole::LabelMedium,
                            theme::on_surface()
                        ),
                        gap(6),
                        label(
                            channel.description.clone().unwrap_or_default(),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().width(Length::Fill),
                        if channel.unread_count > 0 {
                            Element::from(chip(
                                format!("{}", channel.unread_count),
                                theme::surface(),
                                theme::primary(),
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
        body = body.push(label(
            "Call log",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(6.0)));
        body = body.push(label(
            "Log only. The desktop client does not place, answer, or record calls.",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(4.0)));
        if self.whatsapp.calls.is_empty() {
            body = body.push(label(
                "No calls reported.",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        } else {
            for call in &self.whatsapp.calls {
                body = body.push(
                    row![
                        glyph(
                            if call.missed { "✕" } else { "↗" },
                            theme::on_surface_variant()
                        ),
                        gap(6),
                        label(
                            call.contact.clone().unwrap_or_else(|| "Unknown".to_owned()),
                            TypeRole::LabelSmall,
                            theme::on_surface()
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
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().width(Length::Fill),
                        label(
                            format_time(&call.timestamp),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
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
                    label(error, TypeRole::LabelSmall, theme::error()),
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
        .style(theme::surface_style)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Sources and accounts                                                  */
    /* --------------------------------------------------------------------- */

    fn accounts_view(&self) -> Element<'_, Message> {
        let mut body = column![
            button(label("← Conversation",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Sources & accounts",TypeRole::HeadlineSmall, theme::on_surface()),
            space().height(Length::Fixed(5.0)),
            reading(
                "Connect bridge accounts here. Each source advertises what it can do; the workspace only offers those actions.",TypeRole::BodyMedium,
                theme::on_surface_variant(),
            )
            .width(Length::Fill),
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
        ]
        .spacing(0);

        if let Some(note) = &self.sources_error {
            body = body.push(
                container(label(note.clone(), TypeRole::LabelSmall, theme::primary()))
                    .padding(10.0)
                    .style(theme::card_elevated),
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
                    chip("Connect", theme::on_primary(), theme::primary()),
                    gap(6),
                    medium(
                        label_text.clone(),
                        TypeRole::TitleMedium,
                        theme::on_surface()
                    ),
                    space().width(Length::Fill),
                    button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::CancelConnect),
                ]
                .align_y(Alignment::Center),
                space().height(Length::Fixed(5.0)),
                label(
                    capability_summary(&caps),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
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
                        button(label(
                            mode_label,
                            TypeRole::LabelLarge,
                            if active {
                                theme::on_secondary_container()
                            } else {
                                theme::on_surface_variant()
                            },
                        ))
                        .padding(Padding::from([8, 14]))
                        .style(theme::choice(active))
                        .on_press(Message::AccountModeChanged(mode.to_owned())),
                    );
                }
                form_column = form_column.push(label(
                    "Sign-in mode",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(4.0)));
                form_column = form_column.push(modes);
                form_column = form_column.push(space().height(Length::Fixed(4.0)));
                form_column = form_column.push(label(
                    if form.mode == "user" {
                        "Acts as you and sees what your account sees, like the official client."
                    } else {
                        "Acts as a bot. Only chats it is added to are visible."
                    },
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(10.0)));
            }

            form_column = form_column.push(label(
                "Account name",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
            form_column = form_column.push(space().height(Length::Fixed(4.0)));
            form_column = form_column.push(
                text_input("Studio", &form.display_name)
                    .on_input(Message::AccountNameChanged)
                    .padding(Padding::from([15, 16]))
                    .size(TypeRole::BodyLarge.style().size)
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
                            button(label("Connect with a QR code",TypeRole::LabelLarge, theme::primary()))
                                .padding(Padding::from([10, 24]))
                                .style(theme::outlined_button)
                                .on_press(Message::StartQrLogin),
                            space().height(Length::Fixed(5.0)),
                            label(
                                "Scan it with the Discord app on your phone. Nothing is typed here; the fields below are the alternative.",TypeRole::LabelSmall,
                                theme::on_surface_variant()
                            ),
                        ]
                        .spacing(0),
                    )
                    .padding(10.0)
                    .width(Length::Fill)
                    .style(theme::card_elevated),
                );
                form_column = form_column.push(space().height(Length::Fixed(12.0)));
            }

            if fields.is_empty() && source.is_some() {
                form_column = form_column.push(label(
                    "This server did not describe the fields for this source. Refresh sources before connecting.",TypeRole::LabelSmall,
                    theme::primary(),
                ));
                form_column = form_column.push(space().height(Length::Fixed(8.0)));
            }

            for field in fields_for_mode(&fields, &form.mode) {
                let value = form.values.get(&field.name).map_or("", String::as_str);
                form_column = form_column.push(label(
                    format!(
                        "{}{}",
                        field.display_label(),
                        if field.required { " · required" } else { "" }
                    ),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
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
                    .padding(Padding::from([15, 16]))
                    .size(TypeRole::BodyLarge.style().size)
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
                    form_column = form_column.push(label(
                        help.clone(),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                }
                form_column = form_column.push(space().height(Length::Fixed(8.0)));
            }

            if let Some(error) = &self.account_error {
                form_column =
                    form_column.push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
                form_column = form_column.push(space().height(Length::Fixed(6.0)));
            }
            form_column = form_column.push(
                button(label(
                    "Create account",
                    TypeRole::LabelLarge,
                    theme::on_primary(),
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::filled_button)
                .on_press(Message::SubmitAccount),
            );

            body = body.push(
                container(form_column)
                    .width(Length::Fill)
                    .padding(14.0)
                    .style(theme::card_elevated),
            );
            body = body.push(space().height(Length::Fixed(18.0)));
        }

        body = body.push(label(
            "Bridge accounts",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(8.0)));

        if self.accounts.is_empty() {
            body = body.push(
                container(
                    column![
                        reading("No bridge accounts connected.",TypeRole::BodyLarge, theme::on_surface()),
                        space().height(Length::Fixed(4.0)),
                        label(
                            "Connect a source below. WhatsApp can also be paired from its own screen.",TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                    ]
                    .spacing(0),
                )
                .padding(12.0)
                .width(Length::Fill)
                .style(theme::card_elevated),
            );
        } else {
            for account in &self.accounts {
                let busy = self.accounts_busy.contains(&account.id);
                let mut row_content = column![
                    row![
                        chip(
                            source_short(&account.source),
                            theme::on_primary(),
                            theme::primary()
                        ),
                        gap(6),
                        medium(
                            account.display_name.clone(),
                            TypeRole::TitleSmall,
                            theme::on_surface()
                        ),
                        gap(6),
                        label(
                            account.status_label(),
                            TypeRole::LabelSmall,
                            if account.status == "error" {
                                theme::error()
                            } else if account.is_connected() {
                                theme::on_surface_variant()
                            } else {
                                theme::primary()
                            }
                        ),
                        space().width(Length::Fill),
                        label(
                            account
                                .remote_account_id
                                .as_deref()
                                .map(|remote| truncate(remote, 18))
                                .unwrap_or_default(),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                    ]
                    .align_y(Alignment::Center),
                    space().height(Length::Fixed(3.0)),
                    label(
                        capability_summary(&account.effective_capabilities()),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                ]
                .spacing(0)
                .width(Length::Fill);

                if let Some(error) = &account.last_error {
                    row_content = row_content.push(space().height(Length::Fixed(4.0)));
                    row_content = row_content.push(label(
                        error.clone(),
                        TypeRole::LabelSmall,
                        theme::error(),
                    ));
                }

                let mut actions = row![].spacing(4).align_y(Alignment::Center);
                if account.is_connected() {
                    actions = actions.push(
                        button(label("Stop", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::AccountAction {
                                account_id: account.id.clone(),
                                action: AccountAction::Stop,
                            }),
                    );
                    actions = actions.push(
                        button(label("Log out", TypeRole::LabelLarge, theme::error()))
                            .padding(Padding::from([10, 20]))
                            .style(theme::danger_outlined_button)
                            .on_press(Message::RequestAccountLogout(account.id.clone())),
                    );
                } else {
                    actions = actions.push(
                        button(label(
                            if busy { "Starting…" } else { "Start" },
                            TypeRole::LabelLarge,
                            theme::primary(),
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::AccountAction {
                            account_id: account.id.clone(),
                            action: AccountAction::Start,
                        }),
                    );
                }
                actions = actions.push(
                    button(label("Rename", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::BeginRenameAccount(account.id.clone())),
                );
                actions = actions.push(
                    button(label("View chats", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::ViewAccountChats(account.id.clone())),
                );
                actions = actions.push(
                    button(label("Delete", TypeRole::LabelLarge, theme::error()))
                        .padding(Padding::from([10, 20]))
                        .style(theme::danger_outlined_button)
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
                                .padding(Padding::from([15, 16]))
                                .size(TypeRole::BodyLarge.style().size)
                                .font(ui_font())
                                .style(theme::field)
                                .width(Length::Fill),
                            gap(5),
                            button(label("Save", TypeRole::LabelLarge, theme::on_primary()))
                                .padding(Padding::from([10, 24]))
                                .style(theme::filled_button)
                                .on_press(Message::SubmitAccountRename),
                        ]
                        .align_y(Alignment::Center),
                    );
                }

                body = body.push(
                    container(row_content)
                        .width(Length::Fill)
                        .padding(Padding::from([9, 10]))
                        .style(theme::card_elevated),
                );
                body = body.push(space().height(Length::Fixed(8.0)));
            }
        }

        body = body.push(space().height(Length::Fixed(10.0)));
        body = body.push(hr());
        body = body.push(space().height(Length::Fixed(16.0)));
        body = body.push(label(
            "Available sources",
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
        body = body.push(space().height(Length::Fixed(8.0)));

        for source in &self.sources {
            let caps = source.effective_capabilities();
            let account_count = self
                .accounts
                .iter()
                .filter(|account| account.source == source.id)
                .count();
            let mut row = row![
                chip(
                    source_short(&source.id),
                    theme::on_surface_variant(),
                    theme::surface()
                ),
                gap(8),
                column![
                    medium(
                        source.display_label(),
                        TypeRole::TitleSmall,
                        theme::on_surface()
                    ),
                    label(
                        capability_summary(&caps),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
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
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                gap(6),
            ]
            .align_y(Alignment::Center);
            if source.id == "whatsapp" {
                row = row.push(
                    button(label(
                        "Pair WhatsApp",
                        TypeRole::LabelLarge,
                        theme::primary(),
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::OpenWhatsApp),
                );
            } else if source.id == "sms" {
                row = row.push(label(
                    "Managed on your phone",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
            } else if source.credential_fields.is_empty() {
                row = row.push(label(
                    "No fields published",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
            } else {
                row = row.push(
                    button(label("Connect", TypeRole::LabelLarge, theme::on_primary()))
                        .padding(Padding::from([10, 24]))
                        .style(theme::filled_button)
                        .on_press(Message::BeginConnect(source.id.clone())),
                );
            }
            body = body.push(
                container(row)
                    .width(Length::Fill)
                    .padding(Padding::from([7, 8]))
                    .style(theme::card_elevated),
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
        .style(theme::surface_style)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Interactive sign-in                                                   */
    /* --------------------------------------------------------------------- */

    fn account_login_panel(&self, login: &AccountLoginState) -> Element<'static, Message> {
        let mut panel = column![
            row![
                chip("Sign in", theme::on_primary(), theme::primary()),
                gap(6),
                medium(
                    login.display_name.clone(),
                    TypeRole::TitleMedium,
                    theme::on_surface()
                ),
                gap(6),
                label(
                    source_label(&login.source),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
                space().width(Length::Fill),
                button(label("Cancel", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::CancelLogin),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(5.0)),
            label(
                "The account is saved. Finish sign-in now, or cancel and reconnect later.",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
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
                    TypeRole::BodySmall,
                    theme::on_surface(),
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
                    .style(theme::card_elevated),
                );
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(label(
                    format!(
                        "The code expires in {}s. It is a credential: do not screenshot it.",
                        qr.seconds_left()
                    ),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
                panel = panel.push(space().height(Length::Fixed(4.0)));
                panel = panel.push(label(
                    format!("Ticket: {}", qr.payload),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ));
            }
            if expired {
                panel = panel.push(label(
                    "The code expired before it was scanned.",
                    TypeRole::BodySmall,
                    theme::on_surface(),
                ));
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(
                    button(label(
                        "Get a new code",
                        TypeRole::LabelLarge,
                        theme::on_primary(),
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::filled_button)
                    .on_press(Message::QrRefresh),
                );
            }
            if qr.phase == LoginQrPhase::Error {
                panel = panel.push(label(
                    qr.detail
                        .clone()
                        .unwrap_or_else(|| "The QR sign-in failed.".to_owned()),
                    TypeRole::LabelSmall,
                    theme::error(),
                ));
                panel = panel.push(space().height(Length::Fixed(8.0)));
                panel = panel.push(
                    button(label("Try again", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 24]))
                        .style(theme::outlined_button)
                        .on_press(Message::QrRefresh),
                );
            }
        } else {
            if let Some(detail) = &login.detail {
                panel = panel.push(label(
                    detail.clone(),
                    TypeRole::LabelSmall,
                    theme::on_surface(),
                ));
                panel = panel.push(space().height(Length::Fixed(6.0)));
            }
            if let Some(error) = &login.error {
                panel = panel.push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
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
                        button(label(verb, TypeRole::LabelLarge, theme::on_primary()))
                            .padding(Padding::from([10, 24]))
                            .style(theme::filled_button)
                            .on_press(Message::StartLogin),
                    );
                }
                LoginPhase::Code => {
                    panel = panel.push(label(
                        "6-digit login code",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                    panel = panel.push(space().height(Length::Fixed(4.0)));
                    panel = panel.push(
                        text_input("123456", &login.code)
                            .on_input(Message::LoginCodeChanged)
                            .padding(Padding::from([15, 16]))
                            .size(TypeRole::BodyLarge.style().size)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                    );
                    panel = panel.push(space().height(Length::Fixed(8.0)));
                    panel = panel.push(
                        button(label(
                            "Verify code",
                            TypeRole::LabelLarge,
                            theme::on_primary(),
                        ))
                        .padding(Padding::from([10, 24]))
                        .style(theme::filled_button)
                        .on_press(Message::SubmitLoginVerify),
                    );
                }
                LoginPhase::Password => {
                    panel = panel.push(label(
                        "Account password",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                    panel = panel.push(space().height(Length::Fixed(4.0)));
                    panel = panel.push(
                        text_input("", &login.password)
                            .on_input(Message::LoginPasswordChanged)
                            .secure(true)
                            .padding(Padding::from([15, 16]))
                            .size(TypeRole::BodyLarge.style().size)
                            .font(ui_font())
                            .style(theme::field)
                            .width(Length::Fill),
                    );
                    panel = panel.push(space().height(Length::Fixed(8.0)));
                    panel = panel.push(
                        button(label(
                            "Verify password",
                            TypeRole::LabelLarge,
                            theme::on_primary(),
                        ))
                        .padding(Padding::from([10, 24]))
                        .style(theme::filled_button)
                        .on_press(Message::SubmitLoginVerify),
                    );
                }
                LoginPhase::Connected => {
                    panel = panel.push(label(
                        "Sign-in accepted.",
                        TypeRole::BodySmall,
                        theme::on_surface(),
                    ));
                }
            }
        }

        if login.busy {
            panel = panel.push(space().height(Length::Fixed(6.0)));
            panel = panel.push(label(
                "Working…",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
        }

        container(panel)
            .width(Length::Fill)
            .padding(14.0)
            .style(theme::card_elevated)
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
                medium(title, TypeRole::TitleSmall, theme::primary()),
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
            medium(
                user.username.clone(),
                TypeRole::TitleLarge,
                theme::on_surface()
            ),
            space().height(Length::Fixed(4.0)),
            label(
                format!("User id · {}", user.id),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(4.0)),
            label(
                storage_label(user.storage_mode),
                TypeRole::BodySmall,
                if encrypted {
                    theme::on_surface()
                } else {
                    theme::primary()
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
                },TypeRole::BodyMedium,
                theme::on_surface()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(8.0)),
            reading(
                "This is encryption at rest, not end-to-end encryption. The server holds the key in memory while the vault is unlocked so it can sync with WhatsApp. Locking drops that key.",TypeRole::BodySmall,
                theme::on_surface_variant()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    row![
                        button(label("Lock now",TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 24]))
                            .style(theme::outlined_button)
                            .on_press(Message::RequestConfirm(Confirm::Lock)),
                        gap(8),
                        label("The server zeroizes the key immediately.",TypeRole::LabelSmall, theme::on_surface_variant()),
                    ]
                    .align_y(Alignment::Center),
                )
            } else {
                Element::from(label(
                    "Plain mode has no vault key to lock.",TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ))
            },
        ]
        .spacing(0);

        let motion = row![
            column![
                medium("Reduce motion",TypeRole::TitleSmall, theme::on_surface()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Material 3 motion collapses to short opacity changes; slides, scales and stagger are skipped.", TypeRole::LabelSmall,
                    theme::on_surface_variant()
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
            label("Server URL",TypeRole::BodySmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            row![
                text_input("https://ppipac.solta.tech", &self.server_input)
                    .on_input(Message::SettingsServerUrl)
                    .padding(Padding::from([15, 16]))
                    .size(TypeRole::BodyLarge.style().size)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fill),
                gap(8),
                button(label("Use this server",TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 24]))
                    .style(theme::outlined_button)
                    .on_press(Message::SaveSettingsServer),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(8.0)),
            label(
                "Changing servers signs you out locally. The cache for this account is kept until you log out.",TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0);

        let danger = column![
            label(
                "Logging out clears the local cache and the saved session token. The server keeps your messages according to its own retention rules.",TypeRole::BodySmall,
                theme::on_surface_variant()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            button(label("Log out",TypeRole::LabelLarge, theme::on_error()))
                .padding(Padding::from([10, 24]))
                .style(theme::danger_button)
                .on_press(Message::RequestConfirm(Confirm::Logout)),
        ]
        .spacing(0);

        let body = column![
            button(label("← Conversation",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Settings",TypeRole::HeadlineSmall, theme::on_surface()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Account, storage, color scheme, preferences, motion, and the machine this client talks to.",TypeRole::BodyLarge,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(22.0)),
            section("Account", account.into()),
            section("Storage mode", storage.into()),
            section("Appearance", self.scheme_section()),
            section("Preferences", self.preferences_section()),
            section("Motion", motion.into()),
            section("Updates", self.updates_section()),
            section("Server", server.into()),
            section("Danger zone", danger.into()),
            label(
                "Account deletion is not part of phase 1 and is not offered here.",TypeRole::LabelSmall,
                theme::on_surface_variant()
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
        .style(theme::surface_style)
        .into()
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
                medium("Check for updates automatically",TypeRole::TitleSmall, theme::on_surface()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Once per launch, in the background, with a 10 s timeout. Only github.com is contacted.",TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            toggler(self.config.check_updates)
                .on_toggle(Message::SetCheckUpdates)
                .style(theme::toggler_style),
        ]
        .align_y(Alignment::Center);

        let status: Element<'static, Message> = match &self.update {
            UpdateUi::Idle => label(
                if self.config.check_updates {
                    format!(
                        "{} · no newer release at the last check",
                        update::CURRENT_VERSION
                    )
                } else {
                    format!("{} · automatic checks are off", update::CURRENT_VERSION)
                },
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            )
            .into(),
            UpdateUi::Checking => label(
                "Checking…",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            )
            .into(),
            UpdateUi::Available(release) => column![
                label(
                    format!("{} is available ({})", release.version, release.tag),
                    TypeRole::BodySmall,
                    theme::on_surface()
                ),
                space().height(Length::Fixed(6.0)),
                row![
                    button(label(
                        "Download and install",
                        TypeRole::LabelLarge,
                        theme::primary()
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::outlined_button)
                    .on_press(Message::InstallUpdate),
                    gap(8),
                    label(
                        "Checked against its published sha256.",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                ]
                .align_y(Alignment::Center),
            ]
            .spacing(0)
            .into(),
            UpdateUi::Installing => label(
                "Downloading, verifying the sha256, and replacing the binary…",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            )
            .into(),
            UpdateUi::Ready { version, .. } => column![
                label(
                    format!("{version} is installed. It runs after a restart."),
                    TypeRole::BodySmall,
                    theme::on_surface()
                ),
                space().height(Length::Fixed(6.0)),
                button(label(
                    "Restart now",
                    TypeRole::LabelLarge,
                    theme::on_primary()
                ))
                .padding(Padding::from([10, 24]))
                .style(theme::filled_button)
                .on_press(Message::RestartForUpdate),
            ]
            .spacing(0)
            .into(),
            UpdateUi::Failed(error) => column![
                label(error.clone(), TypeRole::LabelSmall, theme::error()),
                space().height(Length::Fixed(6.0)),
                button(label("Check again", TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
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
                button(label("Check now",TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::CheckUpdatesNow),
                gap(8),
                label(
                    format!("{} · {}", update::host_target(), update::TAG_PREFIX),TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(6.0)),
            label(
                "Install to a directory you own (~/.local/bin). In a root-owned location the update refuses and says so.",TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0)
        .into()
    }

    /// A single calm line in the conversation list header. It is never a modal,
    /// never steals focus, and disappears when there is nothing to install.
    fn update_affordance(&self) -> Element<'static, Message> {
        let (text, action, message) = match &self.update {
            UpdateUi::Available(release) => (
                format!("Update available — v{}", release.version),
                "Install",
                Message::InstallUpdate,
            ),
            UpdateUi::Installing => ("Update downloading…".to_owned(), "Wait", Message::Noop),
            UpdateUi::Ready { version, .. } => (
                format!("v{version} installed — restart"),
                "Restart",
                Message::RestartForUpdate,
            ),
            _ => {
                return space().height(Length::Fixed(0.0)).into();
            }
        };

        container(
            row![
                label(text, TypeRole::LabelSmall, theme::on_secondary_container()),
                space().width(Length::Fill),
                button(label(action, TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(message),
            ]
            .align_y(Alignment::Center),
        )
        .width(Length::Fill)
        .padding(Padding::from([4, 7]))
        .style(|_theme| iced::widget::container::Style {
            background: Some(theme::secondary_container().into()),
            border: iced::Border::default().rounded(m3::shape::SMALL),
            ..iced::widget::container::Style::default()
        })
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Appearance — only Color scheme (System / Light / Dark)                */
    /* --------------------------------------------------------------------- */

    fn scheme_section(&self) -> Element<'static, Message> {
        let buttons = ThemeScheme::ALL
            .iter()
            .map(|scheme| {
                let active = self.config.theme_scheme == *scheme;
                button(label(
                    scheme.label(),
                    TypeRole::LabelLarge,
                    if active {
                        theme::on_secondary_container()
                    } else {
                        theme::on_surface_variant()
                    },
                ))
                .padding(Padding::from([8, 18]))
                .style(theme::choice(active))
                .on_press(Message::SetThemeScheme(*scheme))
                .into()
            })
            .collect();
        let resolved = if self.config.theme_scheme == ThemeScheme::System {
            format!(
                "System currently resolves to {}.",
                if self.system_dark { "Dark" } else { "Light" }
            )
        } else {
            "The M3 baseline light and dark schemes are fixed; no custom palettes or wallpapers."
                .to_owned()
        };
        pref_segmented(
            "Color scheme",
            format!(
                "System follows the operating system (Light when it reports no preference). {resolved}"
            ),
            buttons,
        )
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
        let selected: Vec<&str> = self.custom_emoji_input.split_whitespace().collect();
        let mut grid = column![].spacing(4);
        for chunk in CHOICES.chunks(10) {
            let mut line = row![].spacing(3).align_y(Alignment::Center);
            for emoji in chunk {
                let active = selected.contains(emoji);
                line = line.push(
                    button(label(
                        *emoji,
                        TypeRole::LabelLarge,
                        if active {
                            theme::primary()
                        } else {
                            theme::on_surface()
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
            medium("Quick reactions",TypeRole::TitleSmall, theme::on_surface()),
            space().height(Length::Fixed(3.0)),
            label(
                "Pick up to six quick reactions for the message reaction row. Save to apply them to your account; Clear returns to the default six.",TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ),
            space().height(Length::Fixed(8.0)),
            grid,
            space().height(Length::Fixed(8.0)),
            row![
                toggler(self.custom_emoji_enabled)
                    .label("Enabled")
                    .on_toggle(Message::ToggleCustomPaletteEnabled)
                    .style(theme::toggler_style),
                gap(8),
                button(label("Save reactions",TypeRole::LabelLarge, theme::on_primary()))
                    .padding(Padding::from([10, 24]))
                    .style(theme::filled_button)
                    .on_press(Message::SaveCustomPalette),
                gap(6),
                button(label("Clear",TypeRole::LabelLarge, theme::primary()))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::ClearCustomPalette),
                gap(8),
                label(
                    if selected.is_empty() {
                        "Using the default six reactions.".to_owned()
                    } else {
                        format!("Quick reactions: {}", selected.join(" "))
                    },TypeRole::LabelSmall,
                    theme::on_surface_variant(),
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
                medium(title, TypeRole::TitleSmall, theme::primary()),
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
                TypeRole::BodyMedium,
                theme::on_surface_variant()
            )
            .width(Length::Fill),
            space().height(Length::Fixed(6.0)),
            label(
                "Rows marked 0.5.0 are saved now; this build does not apply them yet.",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(12.0)),
        ]
        .spacing(0);

        if self.preferences_loading {
            body = body.push(label(
                "Reading preferences…",
                TypeRole::LabelSmall,
                theme::on_surface_variant(),
            ));
            body = body.push(space().height(Length::Fixed(8.0)));
        }
        if let Some(error) = &self.preferences_error {
            body = body.push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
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
            button(label("← Conversation",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 12]))
                .style(theme::text_button)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Saved",TypeRole::HeadlineSmall, theme::on_surface()),
            space().height(Length::Fixed(6.0)),
            reading(
                "Messages you keep for later, across every source. Saving is local to your ppipac server and never tells the other network.",TypeRole::BodyLarge,
                theme::on_surface_variant()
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
                },TypeRole::LabelSmall,
                theme::on_surface_variant()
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
                    medium(
                        "Saved messages could not load.",
                        TypeRole::TitleMedium,
                        theme::on_surface()
                    ),
                    space().height(Length::Fixed(4.0)),
                    label(
                        error.clone(),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                    space().height(Length::Fixed(10.0)),
                    button(label("Try again", TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 24]))
                        .style(theme::outlined_button)
                        .on_press(Message::OpenSaved),
                ]
                .spacing(0),
            );
        } else if self.saved_loading && self.saved_messages.is_empty() {
            body = body.push(label(
                "Reading saved messages…",
                TypeRole::BodySmall,
                theme::on_surface_variant(),
            ));
        } else if self.saved_messages.is_empty() {
            body = body.push(
                column![
                    reading("Nothing saved yet.",TypeRole::TitleLarge, theme::on_surface()),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Open a conversation, use the message menu, and choose Star. Saved items then appear here with a jump back to their conversation.",TypeRole::BodySmall,
                        theme::on_surface_variant()
                    )
                    .width(Length::Fill),
                    space().height(Length::Fixed(12.0)),
                    button(label("Refresh",TypeRole::LabelLarge, theme::primary()))
                        .padding(Padding::from([10, 24]))
                        .style(theme::outlined_button)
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
                    chip(
                        source_short(&source),
                        theme::on_surface_variant(),
                        theme::surface()
                    ),
                    button(label(
                        truncate(&title, 48),
                        TypeRole::LabelLarge,
                        theme::primary()
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::SelectChat(message.chat_id.clone())),
                    label(
                        format!("· {sender}"),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant()
                    ),
                    space().width(Length::Fill),
                    label(time, TypeRole::LabelSmall, theme::on_surface_variant()),
                ]
                .align_y(Alignment::Center)
                .spacing(6);

                header = if removing {
                    header.push(label(
                        "Removing…",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ))
                } else {
                    header.push(
                        button(label("★ Saved", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 12]))
                            .style(theme::text_button)
                            .on_press(Message::RemoveSaved(message.id.clone())),
                    )
                };

                let mut entry = column![
                    header,
                    space().height(Length::Fixed(4.0)),
                    text_role(snippet, TypeRole::BodyMedium, theme::on_surface(), false)
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                ]
                .spacing(0)
                .width(Length::Fill);

                if let Some(poll) = &message.poll {
                    entry = entry.push(label(
                        format!("Poll · {}", poll.question),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                }
                if let Some(media) = &message.media {
                    if !message.deleted {
                        entry = entry.push(label(
                            format!("{} attachment", media.kind),
                            TypeRole::LabelSmall,
                            theme::on_surface_variant(),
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
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 24]))
                        .style(theme::outlined_button)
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
        .style(theme::surface_style)
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Details drawer                                                        */
    /* --------------------------------------------------------------------- */

    fn details_view(&self, value: f32) -> Element<'_, Message> {
        // M3 navigation/side drawer width 360, level 1, radius 16 on the edge.
        let width = 360.0 * value.clamp(0.0, 1.0);
        let Some(chat) = self.selected_chat() else {
            return container(space())
                .width(Length::Fixed(width))
                .height(Length::Fill)
                .style(theme::drawer_style(1.0))
                .into();
        };

        let contact = self.selected_contact();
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
            container(label(
                initials(&name),
                TypeRole::TitleMedium,
                theme::on_primary_container()
            ))
            .width(Length::Fixed(40.0))
            .height(Length::Fixed(40.0))
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::primary_container().into()),
                border: iced::Border::default().rounded(m3::shape::FULL),
                ..iced::widget::container::Style::default()
            }),
            space().height(Length::Fixed(10.0)),
            medium(name.clone(), TypeRole::TitleMedium, theme::on_surface()),
            if phone.is_empty() {
                Element::from(space().height(Length::Fixed(0.0)))
            } else {
                Element::from(label(
                    phone,
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ))
            },
            space().height(Length::Fixed(5.0)),
            label(
                source_label(&chat.source),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            if let Some(account) = self.account_for(chat.account_id.as_deref()) {
                Element::from(label(
                    account.display_name.clone(),
                    TypeRole::LabelSmall,
                    theme::on_surface_variant(),
                ))
            } else {
                Element::from(space().height(Length::Fixed(0.0)))
            },
            if let Some(seconds) = chat.disappearing_seconds {
                Element::from(label(
                    disappearing_label(seconds),
                    TypeRole::LabelSmall,
                    theme::primary(),
                ))
            } else {
                Element::from(space().height(Length::Fixed(0.0)))
            },
            space().height(Length::Fixed(6.0)),
            label(
                capability_summary(&self.capabilities_for_chat(chat)),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0);

        let vault = column![
            label("Vault", TypeRole::LabelSmall, theme::on_surface_variant()),
            space().height(Length::Fixed(4.0)),
            medium(
                if !encrypted {
                    "Plain"
                } else if self.dek.is_some() {
                    "Encrypted · unlocked"
                } else {
                    "Encrypted · locked"
                },
                TypeRole::TitleSmall,
                theme::on_surface()
            ),
            space().height(Length::Fixed(4.0)),
            label(
                if encrypted {
                    "The key is held in memory while unlocked and dropped on lock."
                } else {
                    "Messages are stored without encryption on this server."
                },
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0);

        let mut body = column![
            label(
                "Conversation",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(14.0)),
            identity,
            space().height(Length::Fixed(20.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            vault,
            space().height(Length::Fixed(16.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label(
                format!("{} unread", chat.unread_count),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(8.0)),
            button(label(
                "Copy chat title",
                TypeRole::LabelLarge,
                theme::primary()
            ))
            .padding(Padding::from([10, 12]))
            .style(theme::text_button)
            .on_press(Message::CopyText(chat.title.clone())),
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
            label(
                "Notifications",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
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
                            TypeRole::LabelLarge,
                            if active {
                                theme::primary()
                            } else {
                                theme::on_surface_variant()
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
                    label(hint, TypeRole::LabelSmall, theme::on_surface_variant())
                ];
                if let Some(notice) = &self.mute_notice {
                    block = block.push(label(
                        notice.clone(),
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ));
                }
                if let Some(error) = &self.mute_error {
                    block = block.push(label(error.clone(), TypeRole::LabelSmall, theme::error()));
                }
                Element::from(block)
            },
            space().height(Length::Fixed(14.0)),
            hr(),
            space().height(Length::Fixed(14.0)),
            label(
                "Local organisation",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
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
                        label(
                            "Labels (comma separated, local only)",
                            TypeRole::LabelSmall,
                            theme::on_surface_variant()
                        ),
                        space().height(Length::Fixed(4.0)),
                        row![
                            text_input("family, work", &self.labels_input)
                                .on_input(Message::LabelsChanged)
                                .on_submit(Message::SaveLabels)
                                .padding(Padding::from([15, 16]))
                                .size(TypeRole::BodyLarge.style().size)
                                .font(ui_font())
                                .style(theme::field)
                                .width(Length::Fill),
                            gap(4),
                            button(label("Save", TypeRole::LabelLarge, theme::on_primary()))
                                .padding(Padding::from([10, 24]))
                                .style(theme::filled_button)
                                .on_press(Message::SaveLabels),
                        ]
                        .align_y(Alignment::Center),
                        space().height(Length::Fixed(8.0)),
                        button(label(
                            "Export conversation JSON",
                            TypeRole::LabelLarge,
                            theme::primary()
                        ))
                        .padding(Padding::from([10, 12]))
                        .style(theme::text_button)
                        .on_press(Message::ExportConversation),
                    ]
                    .spacing(0),
                )
            },
            space().height(Length::Fixed(22.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label("Danger zone", TypeRole::LabelSmall, theme::error()),
            space().height(Length::Fixed(6.0)),
            label(
                "Logging out clears this device’s cache and session.",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    row![
                        button(label("Lock now", TypeRole::LabelLarge, theme::primary()))
                            .padding(Padding::from([10, 24]))
                            .style(theme::outlined_button)
                            .on_press(Message::RequestConfirm(Confirm::Lock)),
                        gap(6),
                        button(label("Log out", TypeRole::LabelLarge, theme::error()))
                            .padding(Padding::from([10, 20]))
                            .style(theme::danger_outlined_button)
                            .on_press(Message::RequestConfirm(Confirm::Logout)),
                    ]
                    .align_y(Alignment::Center),
                )
            } else {
                Element::from(
                    button(label("Log out", TypeRole::LabelLarge, theme::error()))
                        .padding(Padding::from([10, 20]))
                        .style(theme::danger_outlined_button)
                        .on_press(Message::RequestConfirm(Confirm::Logout)),
                )
            },
        ]
        .spacing(0);

        body = body.push(space().height(Length::Fill));
        body = body.push(
            button(label(
                "Close details",
                TypeRole::LabelLarge,
                theme::primary(),
            ))
            .padding(Padding::from([10, 12]))
            .style(theme::text_button)
            .on_press(Message::ToggleDetails),
        );

        container(
            scrollable(container(body).padding(Padding::from([20, 16])))
                .height(Length::Fill)
                .style(theme::scrollable_style),
        )
        .width(Length::Fixed(width))
        .height(Length::Fill)
        .style(theme::drawer_style(1.0))
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Overlays                                                              */
    /* --------------------------------------------------------------------- */

    fn toast_view(&self) -> Element<'_, Message> {
        let Some(toast) = &self.toast else {
            return space().into();
        };
        let t = if self.reduce_motion {
            1.0
        } else {
            toast.anim.interpolate_with(|value| value, self.now)
        }
        .clamp(0.0, 1.0);
        let foreground = theme::with_alpha(theme::inverse_on_surface(), t);
        let action_color = theme::with_alpha(theme::inverse_primary(), t);
        let (tone_glyph, tone_color) = match toast.tone {
            ToastTone::Info => ("●", theme::inverse_primary()),
            ToastTone::Success => ("✓", theme::inverse_primary()),
            ToastTone::Error => ("✕", theme::inverse_primary()),
        };
        let bottom = 16.0 * t;
        container(
            container(
                row![
                    glyph(tone_glyph, theme::with_alpha(tone_color, t)),
                    gap(12),
                    reading(toast.text.clone(), TypeRole::BodyMedium, foreground)
                        .width(Length::Fill),
                    gap(12),
                    button(label("Dismiss", TypeRole::LabelLarge, action_color))
                        .padding(Padding::from([6, 12]))
                        .style(theme::snackbar_action)
                        .on_press(Message::DismissToast),
                ]
                .align_y(Alignment::Center),
            )
            .width(Length::Fill)
            .max_width(672.0)
            .padding(Padding::from([12, 16]))
            .style(theme::snackbar_style(t)),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .align_x(Alignment::Center)
        .align_y(Alignment::End)
        .padding(Padding {
            top: 0.0,
            right: 16.0,
            bottom,
            left: 16.0,
        })
        .into()
    }

    fn confirm_view(&self) -> Element<'_, Message> {
        let Some(confirm) = &self.confirm else {
            return space().into();
        };
        let t = if self.reduce_motion {
            1.0
        } else {
            self.confirm_anim
                .interpolate_with(|value| value, self.now)
                .clamp(0.0, 1.0)
        };
        let scale_start = if self.confirm_closing { 0.95 } else { 0.9 };
        let scale = if self.reduce_motion {
            1.0
        } else {
            scale_start + (1.0 - scale_start) * t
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
        };

        let fade = |color: Color| theme::with_alpha(color, t);
        let mut actions = row![].spacing(8).align_y(Alignment::Center);

        match confirm {
            Confirm::Reveal { .. } => {
                actions = actions.push(
                    button(label(
                        "Reveal",
                        TypeRole::LabelLarge,
                        fade(theme::primary()),
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::ConfirmAction),
                );
            }
            Confirm::DeleteMessage { message_id, .. } => {
                actions = actions.push(
                    button(label(
                        "Delete for me",
                        TypeRole::LabelLarge,
                        fade(theme::primary()),
                    ))
                    .padding(Padding::from([10, 12]))
                    .style(theme::text_button)
                    .on_press(Message::DeleteMessage {
                        message_id: message_id.clone(),
                        for_everyone: false,
                    }),
                );
                actions = actions.push(
                    button(label(
                        "Delete for everyone",
                        TypeRole::LabelLarge,
                        fade(theme::on_error()),
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::danger_button)
                    .on_press(Message::DeleteMessage {
                        message_id: message_id.clone(),
                        for_everyone: true,
                    }),
                );
            }
            _ => {
                actions = actions.push(
                    button(label(
                        "Confirm",
                        TypeRole::LabelLarge,
                        fade(theme::on_error()),
                    ))
                    .padding(Padding::from([10, 24]))
                    .style(theme::danger_button)
                    .on_press(Message::ConfirmAction),
                );
            }
        }

        actions = actions.push(
            button(label(
                "Cancel",
                TypeRole::LabelLarge,
                fade(theme::primary()),
            ))
            .padding(Padding::from([10, 12]))
            .style(theme::text_button)
            .on_press(Message::CancelConfirm),
        );

        let base_width = (self.window_size.width - 48.0).clamp(280.0, 520.0);
        let dialog = container(
            column![
                label(title, TypeRole::HeadlineSmall, fade(theme::on_surface())),
                space().height(Length::Fixed(12.0)),
                reading(
                    body,
                    TypeRole::BodyMedium,
                    fade(theme::on_surface_variant())
                )
                .width(Length::Fill),
                space().height(Length::Fixed(24.0)),
                actions,
            ]
            .spacing(0),
        )
        .width(Length::Fixed(base_width * scale))
        .padding(Padding::from([24, 24]))
        .style(theme::dialog_style(t));

        iced::widget::opaque(
            container(dialog)
                .width(Length::Fill)
                .height(Length::Fill)
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .style(theme::scrim_style(t)),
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
        medium(title, TypeRole::TitleSmall, theme::on_surface()),
        label(subtitle, TypeRole::LabelSmall, theme::on_surface_variant())
    ]
    .spacing(1)
    .width(Length::Fill);
    if let Some(explanation) = explanation {
        body = body.push(label(
            explanation,
            TypeRole::LabelSmall,
            theme::on_surface_variant(),
        ));
    }
    if let Some(error) = error {
        body = body.push(label(error, TypeRole::LabelSmall, theme::error()));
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
            TypeRole::LabelSmall,
            if disabled {
                theme::on_surface_variant()
            } else {
                theme::primary()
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
        theme::on_secondary_container()
    } else {
        theme::on_surface_variant()
    };
    let mut content = column![
        medium(short, TypeRole::LabelMedium, color),
        space().height(Length::Fixed(2.0)),
        label(label_text, TypeRole::LabelSmall, color),
        if unread > 0 {
            Element::from(label(
                format!("{unread}"),
                TypeRole::LabelSmall,
                theme::primary(),
            ))
        } else {
            Element::from(space().height(Length::Fixed(0.0)))
        },
    ]
    .spacing(0)
    .width(Length::Fill)
    .align_x(Alignment::Center);
    content = content.push(if connected {
        glyph("●", theme::primary())
    } else {
        glyph("○", theme::outline())
    });
    button(content)
        .width(Length::Fill)
        .padding(Padding::from([8, 4]))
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
        TypeRole::LabelLarge,
        if active {
            theme::on_secondary_container()
        } else {
            theme::on_surface_variant()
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
    let seconds = duration_ms / 1_000;
    if seconds >= 3_600 {
        format!(
            "{}:{:02}:{:02}",
            seconds / 3_600,
            (seconds % 3_600) / 60,
            seconds % 60
        )
    } else {
        format!("{}:{:02}", seconds / 60, seconds % 60)
    }
}

fn waveform_peaks(message: &WireMessage, _media: &MediaRef) -> Vec<f32> {
    message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get("waveform"))
        .and_then(|value| value.as_array())
        .map(|peaks| {
            peaks
                .iter()
                .filter_map(serde_json::Value::as_f64)
                .map(|peak| peak.clamp(0.0, 1.0) as f32)
                .take(96)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn voice_transcript(message: &WireMessage) -> Option<String> {
    message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| {
            metadata
                .get("transcript")
                .or_else(|| metadata.get("caption"))
        })
        .and_then(serde_json::Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
}

fn primary_action(
    label_text: &'static str,
    message: Message,
    enabled: bool,
) -> Element<'static, Message> {
    button(label(label_text, TypeRole::LabelLarge, theme::on_primary()))
        .padding(Padding::from([10, 24]))
        .style(theme::filled_button)
        .on_press_maybe(if enabled { Some(message) } else { None })
        .into()
}

fn error_line(error: Option<&str>) -> Element<'static, Message> {
    if let Some(error) = error {
        column![
            space().height(Length::Fixed(12.0)),
            label(error.to_owned(), TypeRole::LabelSmall, theme::error())
        ]
        .into()
    } else {
        space().height(Length::Fixed(0.0)).into()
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
            medium(title, TypeRole::BodyLarge, theme::on_surface()),
            space().height(Length::Fixed(3.0)),
            label(note, TypeRole::BodyMedium, theme::on_surface_variant()),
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
        medium(title, TypeRole::BodyLarge, theme::on_surface()),
        space().height(Length::Fixed(3.0)),
        label(note, TypeRole::BodyMedium, theme::on_surface_variant()),
        space().height(Length::Fixed(8.0)),
        row(buttons).spacing(8),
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
                TypeRole::LabelLarge,
                if active {
                    theme::on_secondary_container()
                } else {
                    theme::on_surface_variant()
                },
            ))
            .padding(Padding::from([8, 16]))
            .style(theme::choice(active));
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
                TypeRole::LabelLarge,
                if active {
                    theme::on_secondary_container()
                } else {
                    theme::on_surface_variant()
                },
            ))
            .padding(Padding::from([8, 16]))
            .style(theme::choice(active));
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
                        theme::primary()
                    } else {
                        theme::on_surface_variant()
                    }
                ),
                gap(7),
                medium(title, TypeRole::TitleSmall, theme::on_surface()),
                if encrypted {
                    Element::from(gap(6))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
                if encrypted {
                    Element::from(label(
                        "recommended",
                        TypeRole::LabelSmall,
                        theme::on_surface_variant(),
                    ))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(5.0)),
            label(
                description,
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            )
            .width(Length::Fill),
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
        theme::on_secondary_container()
    } else {
        theme::on_surface_variant()
    };
    button(label(value, TypeRole::LabelLarge, color))
        .padding(Padding::from([8, 14]))
        .style(theme::choice(active))
        .on_press(Message::SetFilter(filter))
        .into()
}

fn circuit(
    expanded: bool,
    label_text: &'static str,
    state: &'static str,
    glyph_element: Element<'static, Message>,
    message: Message,
    active: bool,
) -> Element<'static, Message> {
    let primary_color = if active {
        theme::on_secondary_container()
    } else {
        theme::on_surface()
    };
    let secondary_color = if active {
        theme::on_secondary_container()
    } else {
        theme::on_surface_variant()
    };
    let content: Element<'static, Message> = if expanded {
        column![
            row![
                glyph_element,
                gap(8),
                label(state, TypeRole::LabelMedium, primary_color)
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(2.0)),
            label(label_text, TypeRole::LabelSmall, secondary_color),
        ]
        .spacing(0)
        .into()
    } else {
        column![
            container(glyph_element)
                .width(Length::Fill)
                .center_x(Length::Fill),
            space().height(Length::Fixed(2.0)),
            container(label(state, TypeRole::LabelSmall, secondary_color))
                .width(Length::Fill)
                .center_x(Length::Fill),
        ]
        .spacing(0)
        .into()
    };

    button(content)
        .width(Length::Fill)
        .padding(Padding::from([10, 8]))
        .style(theme::nav_indicator(active))
        .on_press(message)
        .into()
}

fn day_separator(value: &str) -> Element<'static, Message> {
    container(
        row![
            rule::horizontal(1).style(theme::rule_line),
            container(label(
                format_day(value),
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ))
            .padding(Padding::from([0, 10])),
            rule::horizontal(1).style(theme::rule_line),
        ]
        .align_y(Alignment::Center),
    )
    .padding(Padding::from([14, 0]))
    .width(Length::Fill)
    .into()
}

fn deleted_placeholder(message_id: &str) -> Element<'static, Message> {
    container(
        row![
            column![
                medium(
                    "Message deleted",
                    TypeRole::LabelMedium,
                    theme::on_surface()
                ),
                space().height(Length::Fixed(3.0)),
                label(
                    "The content is hidden. The owner can reveal the archived copy.",
                    TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal", TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 24]))
                .style(theme::outlined_button)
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
        background: Some(theme::surface().into()),
        border: iced::Border::default()
            .color(theme::outline_variant())
            .width(1.0)
            .rounded(m3::shape::MEDIUM),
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
                medium(format!("View once · {kind}"),TypeRole::LabelMedium, theme::on_surface()),
                space().height(Length::Fixed(3.0)),
                label(
                    "Opening records the view. The media is then served once; after that it becomes an archived copy you can reveal.",TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Open once",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 24]))
                .style(theme::outlined_button)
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
        background: Some(theme::surface().into()),
        border: iced::Border::default().color(theme::outline_variant()).width(1.0).rounded(m3::shape::MEDIUM),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn opened_placeholder(message_id: &str) -> Element<'static, Message> {
    container(
        row![
            column![
                medium("Opened once",TypeRole::LabelMedium, theme::on_surface()),
                space().height(Length::Fixed(3.0)),
                label(
                    "This view-once media was already opened. Revealing keeps the archived copy in your history.",TypeRole::LabelSmall,
                    theme::on_surface_variant()
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal archive",TypeRole::LabelLarge, theme::primary()))
                .padding(Padding::from([10, 24]))
                .style(theme::outlined_button)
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
        background: Some(theme::surface().into()),
        border: iced::Border::default().color(theme::outline_variant()).width(1.0).rounded(m3::shape::MEDIUM),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn media_placeholder(media: &MediaRef) -> Element<'static, Message> {
    let kind = match media.kind.as_str() {
        "video" => "Video",
        "audio" => "Audio",
        "sticker" => "Sticker",
        _ => "Document",
    };
    let name = media
        .file_name
        .clone()
        .unwrap_or_else(|| format!("{kind} attachment"));
    container(
        column![
            medium(
                format!("{kind} · {}", format_size(media.size_bytes)),
                TypeRole::LabelMedium,
                theme::on_surface()
            ),
            space().height(Length::Fixed(4.0)),
            label(name, TypeRole::LabelSmall, theme::on_surface_variant()),
            space().height(Length::Fixed(6.0)),
            label(
                "Saved encrypted on the server. This client shows a placeholder.",
                TypeRole::LabelSmall,
                theme::on_surface_variant()
            ),
        ]
        .spacing(0),
    )
    .padding(12.0)
    .width(Length::Fixed(380.0))
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::surface().into()),
        border: iced::Border::default()
            .color(theme::outline_variant())
            .width(1.0)
            .rounded(m3::shape::MEDIUM),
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

fn image_size(media: &MediaRef) -> (f32, f32) {
    if media.kind == "sticker" {
        return (160.0, 160.0);
    }
    let mut width = media.width.unwrap_or(360).clamp(120, 360) as f32;
    let mut height = media
        .height
        .map(|height| width * height as f32 / media.width.unwrap_or(1).max(1) as f32)
        .unwrap_or(width * 0.66);
    if height > 480.0 {
        width *= 480.0 / height;
        height = 480.0;
    }
    (width.max(90.0), height.max(60.0))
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
        let media = MediaRef {
            id: "m".to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/jpeg".to_owned(),
            file_name: None,
            size_bytes: 1,
            width: Some(800),
            height: Some(400),
            duration_ms: None,
            thumbnail_available: true,
        };
        let (width, height) = image_size(&media);
        assert!((width / height - 2.0).abs() < 0.1);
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
}
