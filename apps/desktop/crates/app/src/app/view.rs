//! Native iced views for every ppipac desktop screen.

use chrono::{Local, Utc};
use iced::widget::{
    button, canvas, column, container, image, progress_bar, row, rule, scrollable, space, text,
    text_editor, text_input, toggler,
};
use iced::{Alignment, Color, ContentFit, Element, Font, Length, Padding};

use ppipac_desktop_core::models::{MediaRef, Message as WireMessage, StorageMode};
use ppipac_desktop_core::sync;

use super::{
    day_key, format_day, format_size, format_time, initials, storage_label, App, Confirm, Filter,
    MediaState, Message, Screen, SyncState, TestState, ToastTone, WorkspaceView,
};
use crate::qr::{QrCanvas, TypingDots};
use crate::theme;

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

fn quiet_action(value: &'static str, message: Message) -> Element<'static, Message> {
    button(label(value, 11, theme::MOSS))
        .padding(Padding::from([2, 4]))
        .style(theme::ghost)
        .on_press(message)
        .into()
}

fn glyph(symbol: &'static str, color: Color) -> Element<'static, Message> {
    text(symbol).size(11.0).font(ui_font()).color(color).into()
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
                label("ppipac", 30, theme::INK),
                space().height(Length::Fixed(10.0)),
                reading(
                    "Connecting to your server. The vault stays locked until you enter your PIN.",
                    17,
                    theme::MOSS,
                )
                .width(Length::Fill),
                space().height(Length::Fixed(14.0)),
                label(&self.config.server_url, 12, theme::MOSS),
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
            label("Server", 22, theme::INK),
            space().height(Length::Fixed(6.0)),
            reading(
                "ppipac runs on a machine you control. Enter the origin of your server.",
                16,
                theme::MOSS,
            )
            .width(Length::Fill),
            space().height(6),
            label(
                "Use https:// for any server that is not on this machine.",
                11,
                theme::MOSS,
            ),
            space().height(Length::Fixed(22.0)),
            label("Server URL", 12, theme::MOSS),
            space().height(Length::Fixed(6.0)),
            text_input("http://127.0.0.1:8080", &self.server_input)
                .on_input(Message::ServerUrlChanged)
                .on_submit(Message::TestConnection)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            row![
                button(label("Test connection", 13, theme::INK))
                    .padding(Padding::from([8, 12]))
                    .style(theme::secondary)
                    .on_press(Message::TestConnection),
                gap(8),
                button(label("Save and continue", 13, theme::PAPER))
                    .padding(Padding::from([8, 12]))
                    .style(theme::primary)
                    .on_press(Message::SaveServer),
            ],
            space().height(Length::Fixed(12.0)),
            match &self.test_state {
                TestState::Idle => label("The server URL is kept locally.", 11, theme::MOSS),
                TestState::Testing => label("Testing…", 11, theme::MOSS),
                TestState::Ok(version) => medium(format!("Connected · {version}"), 11, theme::MOSS),
                TestState::Failed(error) => label(error, 11, theme::DANGER),
            },
        ]
        .spacing(0);

        self.letterhead_layout(
            "A control room for conversations that live on your machine.",
            form,
            Some(column![
                label("No cloud account.", 12, theme::MOSS),
                label("No telemetry.", 12, theme::MOSS),
                label("Your server.", 12, theme::MOSS),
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
            label("ppipac", 46, theme::INK),
            space().height(Length::Fixed(22.0)),
            reading(statement, 27, theme::INK)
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
            label("Sign in", 22, theme::INK),
            space().height(Length::Fixed(6.0)),
            reading(
                "Your messages are on your server. Sign in to this session, then unlock the vault.",
                16,
                theme::MOSS,
            )
            .width(Length::Fill),
            space().height(Length::Fixed(22.0)),
            label("Username", 12, theme::MOSS),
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
            label("Password", 12, theme::MOSS),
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
                label("New here?", 12, theme::MOSS),
                gap(6),
                button(label("Create an account", 12, theme::SIGNAL))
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
                        theme::MOSS
                    ),
                    space().height(Length::Fixed(10.0)),
                    button(label("Use a different server", 11, theme::MOSS))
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
            label("Create an account", 22, theme::INK),
            space().height(Length::Fixed(6.0)),
            reading(
                "Choose how this server stores your messages. The choice is visible from now on.",
                16,
                theme::MOSS,
            )
            .width(Length::Fill),
            space().height(Length::Fixed(20.0)),
            label("Username", 12, theme::MOSS),
            space().height(Length::Fixed(6.0)),
            text_input("alice", &self.register_username)
                .on_input(Message::RegisterUsername)
                .padding(10.0)
                .size(14.0)
                .font(ui_font())
                .style(theme::field)
                .width(Length::Fill),
            space().height(Length::Fixed(12.0)),
            label("Password", 12, theme::MOSS),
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
            label("Storage", 12, theme::MOSS),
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
                        label("Vault PIN", 12, theme::MOSS),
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
                        label("Confirm vault PIN", 12, theme::MOSS),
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
                            theme::MOSS,
                        ),
                    ]
                    .spacing(0),
                )
            } else {
                Element::from(
                    column![
                        space().height(Length::Fixed(16.0)),
                        label("Plain mode is a deliberate choice, not a failure.", 11, theme::MOSS),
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
                label("Already have an account?", 12, theme::MOSS),
                gap(6),
                button(label("Sign in", 12, theme::SIGNAL))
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
        let title_color = theme::blend(theme::PAPER, theme::INK, fade);
        let body_color = theme::blend(theme::PAPER, theme::MOSS, fade);
        let username = self
            .user
            .as_ref()
            .map(|user| user.username.clone())
            .or_else(|| self.config.username.clone())
            .unwrap_or_else(|| "this account".to_owned());

        let body = column![
            container(label("Vault", 11, theme::SPINE_INK))
                .padding(Padding::from([2, 7]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::SPINE.into()),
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
            space().height(Length::Fixed(24.0)),
            label("Vault PIN", 12, theme::MOSS),
            space().height(Length::Fixed(6.0)),
            text_input("Your PIN", &self.pin_input)
                .secure(true)
                .on_input(Message::PinInput)
                .on_submit(Message::SubmitUnlock)
                .padding(11.0)
                .size(15.0)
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
                "Your PIN never leaves this device. It derives the key that protects your messages.",
                12,
                body_color,
            )
            .width(Length::Fill),
            error_line(self.auth_error.as_deref()),
            space().height(Length::Fixed(24.0)),
            button(label("Sign out", 12, theme::MOSS))
                .padding(Padding::from([4, 6]))
                .style(theme::ghost)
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
                    background: Some(theme::blend(theme::PAPER, theme::PAPER_RAISED, fade).into()),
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
        let chat_list = self.chat_list_view();
        let main = match self.workspace_view {
            WorkspaceView::Conversation => self.conversation_view(),
            WorkspaceView::WhatsApp => self.whatsapp_view(),
            WorkspaceView::Settings => self.settings_view(),
        };

        let base = row![spine, chat_list, vr(), main]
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
            medium("ppipac", 20, theme::SPINE_INK)
        } else {
            medium("pp", 18, theme::SPINE_INK)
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
            ..theme::SPINE_SIGNAL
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
            glyph("■", theme::SPINE_INK)
        } else {
            glyph("□", theme::SPINE_SOFT)
        };
        let vault_action = if self.dek.is_some() {
            Message::RequestConfirm(Confirm::Lock)
        } else {
            Message::OpenSettings
        };

        let (wa_state, wa_glyph) = match self.whatsapp.state.as_str() {
            "connected" => ("Connected", glyph("■", theme::SPINE_INK)),
            "pairing" => ("Pairing", glyph("◧", pulse_signal)),
            "error" => ("Error", glyph("✕", pulse_signal)),
            _ => ("Off", glyph("□", theme::SPINE_SOFT)),
        };

        let (sync_state, sync_glyph, sync_color) = match self.sync_state {
            SyncState::Live => ("Live", glyph("■", theme::SPINE_INK), theme::SPINE_INK),
            SyncState::Syncing => (
                "Syncing",
                glyph("◧", theme::SPINE_SIGNAL),
                theme::SPINE_SIGNAL,
            ),
            SyncState::Reconnecting => (
                "Retrying",
                glyph("◧", theme::SPINE_SIGNAL),
                theme::SPINE_SIGNAL,
            ),
            SyncState::Offline => (
                "Offline",
                glyph("✕", theme::SPINE_SIGNAL),
                theme::SPINE_SIGNAL,
            ),
            SyncState::Idle => ("Idle", glyph("□", theme::SPINE_SOFT), theme::SPINE_SOFT),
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
                container(label(initials(&account_name), 11, theme::SPINE_INK))
                    .width(Length::Fixed(28.0))
                    .height(Length::Fixed(28.0))
                    .center_x(Length::Fill)
                    .center_y(Length::Fill)
                    .style(|_theme| iced::widget::container::Style {
                        background: Some(Color::from_rgba8(255, 255, 255, 0.08).into()),
                        border: iced::Border::default().rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
                if expanded {
                    Element::from(
                        column![
                            space().height(Length::Fixed(6.0)),
                            label(&account_name, 11, theme::SPINE_INK),
                            label("Settings", 10, theme::SPINE_SOFT),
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

    fn chat_list_view(&self) -> Element<'_, Message> {
        let chats = self.filtered_chats();
        let filtered_empty = chats.is_empty();
        let mut rows = column![].spacing(0).width(Length::Fill);
        for entry in chats {
            let selected = self.selected_chat.as_deref() == Some(entry.chat.id.as_str());
            rows = rows.push(self.chat_row(entry, selected));
        }

        let unread_total: u32 = self.chats.iter().map(|entry| entry.chat.unread_count).sum();

        let header = column![
            row![
                label("Conversations", 21, theme::INK),
                space().width(Length::Fill),
                if unread_total > 0 {
                    Element::from(chip(format!("{unread_total}"), theme::PAPER, theme::SIGNAL))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                }
            ],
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
                filter_button("All", Filter::All, self.filter),
                gap(4),
                filter_button("Unread", Filter::Unread, self.filter),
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
                    theme::MOSS,
                ),
            ],
            space().height(Length::Fixed(10.0)),
            hr(),
        ]
        .spacing(0)
        .padding(Padding::from([18, 16]));

        let body: Element<'_, Message> = if self.chats.is_empty() {
            container(
                column![
                    reading("No conversations yet.", 18, theme::INK),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Connect WhatsApp to bring your chats here.",
                        12,
                        theme::MOSS
                    ),
                    space().height(Length::Fixed(14.0)),
                    button(label("Connect WhatsApp", 12, theme::PAPER))
                        .padding(Padding::from([7, 11]))
                        .style(theme::primary)
                        .on_press(Message::OpenWhatsApp),
                ]
                .spacing(0),
            )
            .padding(24.0)
            .into()
        } else if filtered_empty {
            container(label("No chats match that search.", 12, theme::MOSS))
                .padding(24.0)
                .into()
        } else {
            scrollable(rows)
                .id(iced::widget::Id::new("chats"))
                .height(Length::Fill)
                .style(theme::scrollable_style)
                .into()
        };

        container(column![header, body].height(Length::Fill))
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
        let unread = entry.chat.unread_count;

        let title = row![
            text(entry.chat.title.clone())
                .size(14.0)
                .font(if unread > 0 {
                    ui_semibold()
                } else {
                    ui_medium()
                })
                .color(theme::INK)
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
            text(time).size(10.0).font(ui_font()).color(theme::MOSS),
        ]
        .align_y(Alignment::Center)
        .spacing(6);

        let lower = row![
            text(preview)
                .size(12.0)
                .font(ui_font())
                .color(theme::MOSS)
                .width(Length::Fill)
                .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
            if unread > 0 {
                Element::from(chip(format!("{unread}"), theme::PAPER, theme::SIGNAL))
            } else if entry.chat.source == "whatsapp" {
                Element::from(label("WhatsApp", 9, theme::MOSS))
            } else {
                Element::from(space().width(Length::Fixed(0.0)))
            },
        ]
        .spacing(6)
        .align_y(Alignment::Center);

        button(
            column![title, space().height(Length::Fixed(5.0)), lower]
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
                    reading("Choose a conversation.", 22, theme::INK),
                    space().height(Length::Fixed(6.0)),
                    label(
                        "The list on the left keeps your correspondence in one place.",
                        13,
                        theme::MOSS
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

        let typing = self.typing_now(&chat.id);
        let presence = self.presence.get(&chat.id).copied();

        let subtitle: Element<'_, Message> = if typing {
            row![
                canvas(TypingDots {
                    phase: current_typing_phase(self.now, self.anim_origin),
                    color: theme::MOSS,
                })
                .width(Length::Fixed(30.0))
                .height(Length::Fixed(14.0)),
                label("typing…", 11, theme::MOSS),
            ]
            .spacing(2)
            .align_y(Alignment::Center)
            .into()
        } else {
            let mut parts: Vec<Element<'_, Message>> = vec![label(
                if chat.source == "whatsapp" {
                    "WhatsApp"
                } else {
                    "Local"
                },
                11,
                theme::MOSS,
            )
            .into()];
            if let Some(online) = presence {
                parts.push(gap(6));
                parts
                    .push(label(if online { "online" } else { "offline" }, 11, theme::MOSS).into());
            }
            if chat.unread_count > 0 {
                parts.push(gap(6));
                parts
                    .push(label(format!("{} unread", chat.unread_count), 11, theme::SIGNAL).into());
            }
            row(parts).align_y(Alignment::Center).into()
        };

        let details_label = if self.details_open {
            "Hide details"
        } else {
            "Details"
        };

        let header = container(
            row![
                column![
                    text(chat.title.clone())
                        .size(18.0)
                        .font(ui_semibold())
                        .color(theme::INK),
                    space().height(Length::Fixed(3.0)),
                    subtitle,
                ]
                .spacing(0)
                .width(Length::Fill),
                button(label(details_label, 11, theme::MOSS))
                    .padding(Padding::from([5, 7]))
                    .style(theme::ghost)
                    .on_press(Message::ToggleDetails),
            ]
            .align_y(Alignment::Center),
        )
        .width(Length::Fill)
        .padding(Padding::from([10, 22]))
        .style(|_theme| iced::widget::container::Style {
            background: Some(theme::PAPER.into()),
            border: iced::Border::default().color(theme::RULE).width(0.0),
            ..iced::widget::container::Style::default()
        });

        let body = self.message_list();
        let composer = self.composer_view();

        container(column![header, hr(), body, composer].height(Length::Fill))
            .width(Length::Fill)
            .height(Length::Fill)
            .style(theme::paper)
            .into()
    }

    fn message_list(&self) -> Element<'static, Message> {
        if self.messages.is_empty() {
            return container(
                column![
                    if self.loading_messages {
                        Element::from(label("Loading messages…", 12, theme::MOSS))
                    } else {
                        Element::from(reading(
                            "No messages in this conversation yet.",
                            18,
                            theme::INK,
                        ))
                    },
                    space().height(Length::Fixed(6.0)),
                    label(
                        "Enter sends; Shift+Enter starts a new line.",
                        11,
                        theme::MOSS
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
                    button(label("Load older messages", 11, theme::MOSS))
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

        for message in &self.messages {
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

            content = content.push(self.message_view(message, show_meta));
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

    fn message_view(&self, message: &WireMessage, show_meta: bool) -> Element<'static, Message> {
        let outgoing = message.is_outgoing();
        let revealed = self.revealed.contains(&message.id);
        let opened = self.view_once_open.contains(&message.id)
            || self.view_once_opened.contains(&message.id);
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
                        label(reply, 11, theme::MOSS),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([2, 0])),
            );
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
                format!(" · {}", status_label(&message.status))
            } else {
                String::new()
            };
            let edited = if message.edited_at.is_some() {
                " · edited"
            } else {
                ""
            };
            body = body.push(
                row![
                    medium(name, 12, theme::INK),
                    label(
                        format!("  {}", format_time(&message.timestamp)),
                        11,
                        theme::MOSS
                    ),
                    label(format!("{status}{edited}"), 11, theme::MOSS),
                ]
                .align_y(Alignment::Center),
            );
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
                body = body.push(self.media_view(message, media, revealed));
                if message.view_once && self.view_once_open.contains(&message.id) {
                    body = body.push(
                        row![
                            button(label("Close once", 10, theme::MOSS))
                                .padding(Padding::from([2, 5]))
                                .style(theme::ghost)
                                .on_press(Message::CloseOnce(message.id.clone())),
                            gap(6),
                            label("Closing hides the one-time render.", 10, theme::MOSS),
                        ]
                        .align_y(Alignment::Center),
                    );
                }
            }
            if let Some(value) = &message.text {
                body = body.push(
                    text(value.clone())
                        .size(17.0)
                        .font(reading_font())
                        .color(theme::INK)
                        .line_height(1.55)
                        .width(Length::Fill)
                        .wrapping(iced::widget::text::Wrapping::WordOrGlyph),
                );
            }
            if message.deleted && revealed {
                body = body.push(label("Revealed from the archived copy.", 10, theme::MOSS));
            }
        }

        if !message.reactions.is_empty() {
            let mut counts: Vec<(String, usize)> = Vec::new();
            for reaction in &message.reactions {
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
                    theme::INK,
                    theme::PAPER,
                ));
            }
            body = body.push(reaction_row);
        }

        let mut actions = row![].spacing(2).align_y(Alignment::Center);
        actions = actions.push(quiet_action("Reply", Message::Reply(message.id.clone())));
        if outgoing && !message.deleted && message.text.is_some() {
            actions = actions.push(quiet_action("Edit", Message::Edit(message.id.clone())));
        }
        if outgoing && !message.deleted {
            actions = actions.push(quiet_action(
                "Delete",
                Message::RequestConfirm(Confirm::DeleteMessage {
                    message_id: message.id.clone(),
                    view_once: message.view_once,
                }),
            ));
        }
        if message.text.is_some() && !message.deleted {
            actions = actions.push(quiet_action(
                "Copy",
                Message::CopyText(message.text.clone().unwrap_or_default()),
            ));
        }
        if message.is_failed() {
            actions = actions.push(quiet_action(
                "Retry",
                Message::RetrySend(message.id.clone()),
            ));
        }
        body = body.push(actions);

        let background = if outgoing { Some(theme::WASH) } else { None };
        let text_color = theme::INK;

        container(body)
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
                border: iced::Border::default().rounded(2),
                ..iced::widget::container::Style::default()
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
                    11,
                    theme::MOSS
                ),]
                .spacing(0),
            )
            .width(Length::Fixed(width))
            .height(Length::Fixed(height.min(220.0)))
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::RULE.into()),
                border: iced::Border::default().rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into(),
            Some(MediaState::Gone(text)) | Some(MediaState::Failed(text)) => container(
                column![
                    label("Media unavailable", 12, theme::INK),
                    space().height(Length::Fixed(4.0)),
                    label(truncate(text, 120), 10, theme::MOSS),
                ]
                .spacing(0),
            )
            .width(Length::Fixed(width))
            .padding(12.0)
            .style(|_theme| iced::widget::container::Style {
                background: Some(theme::PAPER.into()),
                border: iced::Border::default()
                    .color(theme::RULE)
                    .width(1.0)
                    .rounded(2),
                ..iced::widget::container::Style::default()
            })
            .into(),
        }
    }

    fn composer_view(&self) -> Element<'_, Message> {
        let mut content = column![].spacing(7).width(Length::Fill);

        if let Some(reply) = &self.reply_to {
            content = content.push(
                container(
                    row![
                        rule::vertical(2.0).style(theme::rule_line),
                        gap(8),
                        column![
                            label("Replying to", 10, theme::MOSS),
                            label(
                                truncate(reply.text.as_deref().unwrap_or("Attachment"), 90),
                                11,
                                theme::INK
                            ),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                        button(label("Cancel", 10, theme::MOSS))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CancelReply),
                    ]
                    .spacing(4)
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::WASH.into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            );
        }

        if let Some(editing) = &self.editing {
            content = content.push(
                container(
                    row![
                        label("Editing a message", 11, theme::INK),
                        space().width(Length::Fill),
                        button(label("Cancel", 10, theme::MOSS))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::CancelEdit),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::WASH.into()),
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
                        label(format!("Uploading {file_name}"), 11, theme::INK),
                        space().width(Length::Fill),
                        label(
                            format!("{}%", (progress * 100.0).round() as u32),
                            10,
                            theme::MOSS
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
                            theme::INK
                        ),
                        space().width(Length::Fill),
                        button(label("Remove", 10, theme::MOSS))
                            .padding(Padding::from([2, 5]))
                            .style(theme::ghost)
                            .on_press(Message::ClearAttachment),
                    ]
                    .align_y(Alignment::Center),
                )
                .padding(Padding::from([5, 8]))
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::PAPER.into()),
                    border: iced::Border::default()
                        .color(theme::RULE)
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
                    button(label("Attach file", 11, theme::PAPER))
                        .padding(Padding::from([6, 9]))
                        .style(theme::primary)
                        .on_press(Message::AddAttachment),
                    gap(4),
                    button(label("Cancel", 11, theme::MOSS))
                        .padding(Padding::from([6, 8]))
                        .style(theme::ghost)
                        .on_press(Message::ToggleAttach),
                ]
                .align_y(Alignment::Center),
            );
        }

        let footer = row![
            button(label("Attach", 11, theme::MOSS))
                .padding(Padding::from([4, 7]))
                .style(theme::ghost)
                .on_press(Message::ToggleAttach),
            gap(2),
            button(label(
                if self.view_once {
                    "View once · on"
                } else {
                    "View once"
                },
                11,
                if self.view_once {
                    theme::SIGNAL
                } else {
                    theme::MOSS
                }
            ))
            .padding(Padding::from([4, 7]))
            .style(theme::ghost)
            .on_press(Message::ToggleViewOnce),
            space().width(Length::Fill),
            label("Enter sends · Shift+Enter newline", 10, theme::MOSS),
            gap(10),
            button(label(
                if self.editing.is_some() {
                    "Save"
                } else {
                    "Send"
                },
                12,
                theme::PAPER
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
                background: Some(theme::PAPER.into()),
                border: iced::Border::default().color(theme::RULE).width(1.0),
                ..iced::widget::container::Style::default()
            })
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
            button(label("← Conversation", 10, theme::MOSS))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("WhatsApp", 24, theme::INK),
            space().height(Length::Fixed(5.0)),
            label(
                "The bridge is the only line in phase 1. Chats arrive here.",
                13,
                theme::MOSS
            ),
            space().height(Length::Fixed(18.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            row![
                column![
                    label("Connection", 11, theme::MOSS),
                    space().height(Length::Fixed(3.0)),
                    medium(state_word, 18, theme::INK),
                    space().height(Length::Fixed(5.0)),
                    if let Some(phone) = &self.whatsapp.phone_number {
                        Element::from(label(phone, 12, theme::MOSS))
                    } else {
                        Element::from(label("No phone paired.", 12, theme::MOSS))
                    },
                ]
                .spacing(0)
                .width(Length::Fill),
                if connected {
                    button(label("Disconnect", 11, theme::DANGER))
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
                        theme::PAPER,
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
                        theme::MOSS
                    )
                    .width(Length::Fill),
                )
                .padding(14.0)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::WASH.into()),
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
                        background: Some(theme::PAPER_RAISED.into()),
                        border: iced::Border::default()
                            .color(theme::RULE)
                            .width(1.0)
                            .rounded(2),
                        ..iced::widget::container::Style::default()
                    }),
                    space().height(Length::Fixed(12.0)),
                    label(countdown, 12, theme::MOSS),
                    space().height(Length::Fixed(10.0)),
                    button(label("New code", 11, theme::MOSS))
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
                        theme::MOSS
                    )
                    .width(Length::Fill),
                    space().height(Length::Fixed(10.0)),
                    label(
                        "Click Connect to ask the bridge for a pairing code. The QR arrives over the live connection.",
                        12,
                        theme::MOSS
                    ),
                ]
                .spacing(0),
            );
        }

        if let Some(error) = &self.qr_error {
            body = body.push(
                column![
                    space().height(Length::Fixed(14.0)),
                    label(error, 11, theme::DANGER),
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
                label(title, 11, theme::MOSS),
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
            medium(user.username.clone(), 18, theme::INK),
            space().height(Length::Fixed(4.0)),
            label(format!("User id · {}", user.id), 10, theme::MOSS),
            space().height(Length::Fixed(4.0)),
            label(
                storage_label(user.storage_mode),
                12,
                if encrypted { theme::INK } else { theme::SIGNAL }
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
                theme::INK
            )
            .width(Length::Fill),
            space().height(Length::Fixed(8.0)),
            reading(
                "This is encryption at rest, not end-to-end encryption. The server holds the key in memory while the vault is unlocked so it can sync with WhatsApp. Locking drops that key.",
                12,
                theme::MOSS
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    row![
                        button(label("Lock now", 11, theme::INK))
                            .padding(Padding::from([5, 8]))
                            .style(theme::secondary)
                            .on_press(Message::RequestConfirm(Confirm::Lock)),
                        gap(8),
                        label("The server zeroizes the key immediately.", 11, theme::MOSS),
                    ]
                    .align_y(Alignment::Center),
                )
            } else {
                Element::from(label(
                    "Plain mode has no vault key to lock.",
                    11,
                    theme::MOSS
                ))
            },
        ]
        .spacing(0);

        let motion = row![
            column![
                medium("Reduce motion", 14, theme::INK),
                space().height(Length::Fixed(3.0)),
                label(
                    "Arrival fades, drawer slides, and the rail expansion are skipped.",
                    11,
                    theme::MOSS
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
            label("Server URL", 12, theme::MOSS),
            space().height(Length::Fixed(6.0)),
            row![
                text_input("http://127.0.0.1:8080", &self.server_input)
                    .on_input(Message::SettingsServerUrl)
                    .padding(9.0)
                    .size(13.0)
                    .font(ui_font())
                    .style(theme::field)
                    .width(Length::Fill),
                gap(8),
                button(label("Use this server", 11, theme::INK))
                    .padding(Padding::from([7, 10]))
                    .style(theme::secondary)
                    .on_press(Message::SaveSettingsServer),
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(8.0)),
            label(
                "Changing servers signs you out locally. The cache for this account is kept until you log out.",
                11,
                theme::MOSS
            ),
        ]
        .spacing(0);

        let danger = column![
            label(
                "Logging out clears the local cache and the saved session token. The server keeps your messages according to its own retention rules.",
                12,
                theme::MOSS
            )
            .width(Length::Fill),
            space().height(Length::Fixed(10.0)),
            button(label("Log out", 11, theme::PAPER))
                .padding(Padding::from([7, 11]))
                .style(theme::danger)
                .on_press(Message::RequestConfirm(Confirm::Logout)),
        ]
        .spacing(0);

        let body = column![
            button(label("← Conversation", 10, theme::MOSS))
                .padding(Padding::from([2, 4]))
                .style(theme::ghost)
                .on_press(Message::OpenConversation),
            space().height(10),
            label("Settings", 24, theme::INK),
            space().height(Length::Fixed(6.0)),
            reading(
                "Account, storage, motion, and the machine this client talks to.",
                15,
                theme::MOSS
            ),
            space().height(Length::Fixed(22.0)),
            section("Account", account.into()),
            section("Storage mode", storage.into()),
            section("Motion", motion.into()),
            section("Server", server.into()),
            section("Danger zone", danger.into()),
            label(
                "Account deletion is not part of phase 1 and is not offered here.",
                11,
                theme::MOSS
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
            container(label(initials(&name), 16, theme::PAPER))
                .width(Length::Fixed(44.0))
                .height(Length::Fixed(44.0))
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .style(|_theme| iced::widget::container::Style {
                    background: Some(theme::SPINE.into()),
                    border: iced::Border::default().rounded(2),
                    ..iced::widget::container::Style::default()
                }),
            space().height(Length::Fixed(10.0)),
            medium(name.clone(), 17, theme::INK),
            if phone.is_empty() {
                Element::from(space().height(Length::Fixed(0.0)))
            } else {
                Element::from(label(phone, 11, theme::MOSS))
            },
            space().height(Length::Fixed(5.0)),
            label(
                if chat.source == "whatsapp" {
                    "WhatsApp"
                } else {
                    "Local conversation"
                },
                11,
                theme::MOSS
            ),
        ]
        .spacing(0);

        let vault = column![
            label("Vault", 11, theme::MOSS),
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
                theme::INK
            ),
            space().height(Length::Fixed(4.0)),
            label(
                if encrypted {
                    "The key is held in memory while unlocked and dropped on lock."
                } else {
                    "Messages are stored without encryption on this server."
                },
                11,
                theme::MOSS
            ),
        ]
        .spacing(0);

        let mut body = column![
            label("Conversation", 11, theme::MOSS),
            space().height(Length::Fixed(14.0)),
            identity,
            space().height(Length::Fixed(20.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            vault,
            space().height(Length::Fixed(16.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label(format!("{} unread", chat.unread_count), 11, theme::MOSS),
            space().height(Length::Fixed(8.0)),
            button(label("Copy chat title", 11, theme::MOSS))
                .padding(Padding::from([3, 5]))
                .style(theme::ghost)
                .on_press(Message::CopyText(chat.title.clone())),
            space().height(Length::Fixed(22.0)),
            hr(),
            space().height(Length::Fixed(16.0)),
            label("Danger zone", 11, theme::DANGER),
            space().height(Length::Fixed(6.0)),
            label(
                "Logging out clears this device’s cache and session.",
                11,
                theme::MOSS
            ),
            space().height(Length::Fixed(10.0)),
            if encrypted {
                Element::from(
                    row![
                        button(label("Lock now", 11, theme::INK))
                            .padding(Padding::from([5, 8]))
                            .style(theme::secondary)
                            .on_press(Message::RequestConfirm(Confirm::Lock)),
                        gap(6),
                        button(label("Log out", 11, theme::DANGER))
                            .padding(Padding::from([5, 8]))
                            .style(theme::danger_outline)
                            .on_press(Message::RequestConfirm(Confirm::Logout)),
                    ]
                    .align_y(Alignment::Center),
                )
            } else {
                Element::from(
                    button(label("Log out", 11, theme::DANGER))
                        .padding(Padding::from([5, 8]))
                        .style(theme::danger_outline)
                        .on_press(Message::RequestConfirm(Confirm::Logout)),
                )
            },
        ]
        .spacing(0);

        body = body.push(space().height(Length::Fill));
        body = body.push(
            button(label("Close details", 10, theme::MOSS))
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
            background: Some(theme::PAPER_RAISED.into()),
            border: iced::Border::default().color(theme::RULE).width(1.0),
            ..iced::widget::container::Style::default()
        })
        .into()
    }

    /* --------------------------------------------------------------------- */
    /* Overlays                                                              */
    /* --------------------------------------------------------------------- */

    fn toast_view(&self) -> Element<'_, Message> {
        let Some(toast) = &self.toast else {
            return space().into();
        };
        let (background, foreground) = match toast.tone {
            ToastTone::Info => (theme::INK, theme::PAPER),
            ToastTone::Success => (theme::SPINE, theme::SPINE_INK),
            ToastTone::Error => (theme::DANGER, theme::PAPER),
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

        let mut actions = row![].spacing(8).align_y(Alignment::Center);

        match confirm {
            Confirm::Reveal { .. } => {
                actions = actions.push(
                    button(label("Reveal", 12, theme::PAPER))
                        .padding(Padding::from([7, 11]))
                        .style(theme::primary)
                        .on_press(Message::ConfirmAction),
                );
            }
            Confirm::DeleteMessage { message_id, .. } => {
                actions = actions.push(
                    button(label("Delete for me", 11, theme::INK))
                        .padding(Padding::from([7, 10]))
                        .style(theme::secondary)
                        .on_press(Message::DeleteMessage {
                            message_id: message_id.clone(),
                            for_everyone: false,
                        }),
                );
                actions = actions.push(
                    button(label("Delete for everyone", 11, theme::PAPER))
                        .padding(Padding::from([7, 10]))
                        .style(theme::danger)
                        .on_press(Message::DeleteMessage {
                            message_id: message_id.clone(),
                            for_everyone: true,
                        }),
                );
            }
            _ => {
                actions = actions.push(
                    button(label("Confirm", 12, theme::PAPER))
                        .padding(Padding::from([7, 11]))
                        .style(theme::primary)
                        .on_press(Message::ConfirmAction),
                );
            }
        }

        actions = actions.push(
            button(label("Cancel", 12, theme::MOSS))
                .padding(Padding::from([7, 10]))
                .style(theme::ghost)
                .on_press(Message::CancelConfirm),
        );

        let dialog = container(
            column![
                label(title, 19, theme::INK),
                space().height(Length::Fixed(8.0)),
                reading(body, 13, theme::MOSS)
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
            background: Some(theme::PAPER_RAISED.into()),
            border: iced::Border::default()
                .color(theme::EDGE)
                .width(1.0)
                .rounded(2),
            shadow: iced::Shadow {
                color: Color::from_rgba8(0x16, 0x24, 0x1B, 0.18),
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
                    background: Some(Color::from_rgba8(0x16, 0x24, 0x1B, 0.34).into()),
                    ..iced::widget::container::Style::default()
                }),
        )
    }
}

/* ------------------------------------------------------------------------- */
/* Standalone widgets                                                        */
/* ------------------------------------------------------------------------- */

fn primary_action(
    label_text: &'static str,
    message: Message,
    enabled: bool,
) -> Element<'static, Message> {
    button(label(label_text, 13, theme::PAPER))
        .padding(Padding::from([9, 14]))
        .style(theme::primary)
        .on_press_maybe(if enabled { Some(message) } else { None })
        .into()
}

fn error_line(error: Option<&str>) -> Element<'static, Message> {
    if let Some(error) = error {
        column![
            space().height(Length::Fixed(12.0)),
            label(error.to_owned(), 11, theme::DANGER)
        ]
        .into()
    } else {
        space().height(Length::Fixed(0.0)).into()
    }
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
                glyph(mark, if selected { theme::SIGNAL } else { theme::MOSS }),
                gap(7),
                medium(title, 13, theme::INK),
                if encrypted {
                    Element::from(gap(6))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
                if encrypted {
                    Element::from(label("recommended", 9, theme::MOSS))
                } else {
                    Element::from(space().width(Length::Fixed(0.0)))
                },
            ]
            .align_y(Alignment::Center),
            space().height(Length::Fixed(5.0)),
            label(description, 11, theme::MOSS).width(Length::Fill),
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
    let color = if active { theme::SIGNAL } else { theme::MOSS };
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
            row![glyph_element, gap(7), label(state, 11, theme::SPINE_INK),]
                .align_y(Alignment::Center),
            space().height(Length::Fixed(2.0)),
            label(label_text, 9, theme::SPINE_SOFT),
        ]
        .spacing(0)
        .into()
    } else {
        column![
            container(glyph_element)
                .width(Length::Fill)
                .center_x(Length::Fill),
            space().height(Length::Fixed(2.0)),
            container(label(state, 8, theme::SPINE_SOFT))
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
            container(label(format_day(value), 10, theme::MOSS)).padding(Padding::from([0, 10])),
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
                medium("Message deleted", 12, theme::INK),
                space().height(Length::Fixed(3.0)),
                label(
                    "The content is hidden. The owner can reveal the archived copy.",
                    11,
                    theme::MOSS
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal", 11, theme::INK))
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
        background: Some(theme::PAPER.into()),
        border: iced::Border::default()
            .color(theme::RULE)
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
                medium(format!("View once · {kind}"), 12, theme::INK),
                space().height(Length::Fixed(3.0)),
                label(
                    "Opening records the view. The media is then served once; after that it becomes an archived copy you can reveal.",
                    11,
                    theme::MOSS
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Open once", 11, theme::INK))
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
        background: Some(theme::PAPER.into()),
        border: iced::Border::default().color(theme::RULE).width(1.0).rounded(2),
        ..iced::widget::container::Style::default()
    })
    .into()
}

fn opened_placeholder(message_id: &str) -> Element<'static, Message> {
    container(
        row![
            column![
                medium("Opened once", 12, theme::INK),
                space().height(Length::Fixed(3.0)),
                label(
                    "This view-once media was already opened. Revealing keeps the archived copy in your history.",
                    11,
                    theme::MOSS
                ),
            ]
            .spacing(0)
            .width(Length::Fill),
            button(label("Reveal archive", 11, theme::INK))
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
        background: Some(theme::PAPER.into()),
        border: iced::Border::default().color(theme::RULE).width(1.0).rounded(2),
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
                12,
                theme::INK
            ),
            space().height(Length::Fixed(4.0)),
            label(name, 11, theme::MOSS),
            space().height(Length::Fixed(6.0)),
            label(
                "Saved encrypted on the server. This client shows a placeholder.",
                10,
                theme::MOSS
            ),
        ]
        .spacing(0),
    )
    .padding(12.0)
    .width(Length::Fixed(380.0))
    .style(|_theme| iced::widget::container::Style {
        background: Some(theme::PAPER.into()),
        border: iced::Border::default()
            .color(theme::RULE)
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
}
