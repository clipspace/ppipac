/* Mock data for the static clickable prototype.
   Everything here is invented for the demo and replaced later by the API. */
(function () {
  "use strict";

  const chats = [
    {
      id: "mira",
      name: "Mira",
      initials: "M",
      accent: 2,
      online: true,
      unread: 2,
      muted: false,
      status: "online",
      preview: "the harbour photo turned out great",
      time: "09:41",
      messages: [
        { id: "m1", from: "them", text: "Morning! Did you see the sunrise over the harbour?", time: "09:32" },
        { id: "m2", from: "them", text: "the harbour photo turned out great", time: "09:33" },
        { id: "m3", from: "me", text: "Just opened it. That light is unreal.", time: "09:38" },
        { id: "m4", from: "me", text: "Saving it for the feed.", time: "09:38", reaction: { emoji: "❤️", count: 1 } },
        { id: "m5", from: "them", text: "Send me the edit when it's up!", time: "09:40" }
      ]
    },
    {
      id: "design-crew",
      name: "Design crew",
      initials: "DC",
      accent: 4,
      online: false,
      unread: 0,
      muted: false,
      status: "5 members · Tereza, Ondra, Mira…",
      preview: "Ondra: rounded corners win, 14 is the number",
      time: "08:55",
      messages: [
        { id: "d1", from: "them", text: "New shell looks clean. Are we keeping the dock at the bottom?", time: "08:41", sender: "Tereza" },
        { id: "d2", from: "me", text: "Yes — one-handed reach matters more than a top bar.", time: "08:44" },
        { id: "d3", from: "them", text: "Rounded corners: 20 on bubbles, 14 on the rail buttons?", time: "08:50", sender: "Ondra" },
        { id: "d4", from: "them", text: "Ondra: rounded corners win, 14 is the number", time: "08:55", sender: "Ondra" }
      ]
    },
    {
      id: "tomas",
      name: "Tomáš",
      initials: "T",
      accent: 3,
      online: false,
      unread: 0,
      muted: false,
      status: "last seen 2 h ago",
      preview: "You: Friday at six works",
      time: "Yesterday",
      messages: [
        { id: "t1", from: "them", text: "Coffee on Friday? There's a new place by the river.", time: "18:02" },
        { id: "t2", from: "me", text: "Friday at six works", time: "18:09" },
        { id: "t3", from: "them", text: "Perfect, see you there.", time: "18:10" }
      ]
    },
    {
      id: "ppipac-bot",
      name: "ppipac",
      initials: "P",
      accent: 6,
      online: true,
      unread: 1,
      muted: false,
      status: "service · connected",
      preview: "3 accounts are in sync. Nothing needs your attention.",
      time: "Yesterday",
      messages: [
        { id: "p1", from: "them", text: "WhatsApp, Telegram and Matrix are connected.", time: "17:20" },
        { id: "p2", from: "them", text: "3 accounts are in sync. Nothing needs your attention.", time: "17:20" }
      ]
    },
    {
      id: "family",
      name: "Family",
      initials: "F",
      accent: 5,
      online: false,
      unread: 0,
      muted: true,
      status: "4 members",
      preview: "Mum: photos from Sunday are in the album",
      time: "Mon",
      messages: [
        { id: "f1", from: "them", text: "photos from Sunday are in the album", time: "19:15", sender: "Mum" },
        { id: "f2", from: "me", text: "Found them, thank you! ❤️", time: "19:40" }
      ]
    },
    {
      id: "nora",
      name: "Nora",
      initials: "N",
      accent: 1,
      online: false,
      unread: 0,
      muted: false,
      status: "last seen yesterday",
      preview: "You: good luck with the interview!",
      time: "Sun",
      messages: [
        { id: "n1", from: "me", text: "good luck with the interview!", time: "20:12" },
        { id: "n2", from: "them", text: "Thank you, I'll report back tomorrow.", time: "20:30" }
      ]
    }
  ];

  const stories = [
    { id: "s1", name: "Your story", initials: "J", accent: 0, seen: true, mine: true },
    { id: "s2", name: "Mira", initials: "M", accent: 2, seen: false },
    { id: "s3", name: "Tomáš", initials: "T", accent: 3, seen: false },
    { id: "s4", name: "Nora", initials: "N", accent: 1, seen: true },
    { id: "s5", name: "Ondra", initials: "O", accent: 4, seen: false },
    { id: "s6", name: "Tereza", initials: "T", accent: 6, seen: true }
  ];

  const posts = [
    {
      id: "post-1",
      author: "Mira",
      handle: "@mira",
      initials: "M",
      accent: 2,
      time: "2 h ago",
      media: "dusk",
      mediaHint: "Double-tap to like · pinch to zoom",
      likes: 24,
      liked: false,
      caption: "Last light over the ridge. No filter needed.",
      tags: "#evening #walks",
      comments: 5
    },
    {
      id: "post-2",
      author: "Tomáš",
      handle: "@tomas",
      initials: "T",
      accent: 3,
      time: "5 h ago",
      media: "harbor",
      mediaHint: "Double-tap to like · pinch to zoom",
      likes: 41,
      liked: true,
      caption: "Early ferry across the bay before work.",
      tags: "#harbour #morning",
      comments: 8
    },
    {
      id: "post-3",
      author: "Nora",
      handle: "@nora",
      initials: "N",
      accent: 1,
      time: "Yesterday",
      media: "paper",
      mediaHint: "Double-tap to like · pinch to zoom",
      likes: 17,
      liked: false,
      caption: "Sketching the new layout on paper first. Always.",
      tags: "#sketch #process",
      comments: 3
    }
  ];

  window.PPIPAC_MOCK = { chats, stories, posts };
})();
