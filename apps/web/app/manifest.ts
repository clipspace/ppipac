import type { MetadataRoute } from "next";

const ICON_192 = "/brand/app/icon-192.png";
const ICON_512 = "/brand/app/icon-512.png";

const shortcutIcon = {
  src: ICON_192,
  sizes: "192x192",
  type: "image/png" as const,
};

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: "ppipac",
    short_name: "ppipac",
    description:
      "A self-hosted control room for conversations that live on your machine.",
    lang: "en",
    dir: "ltr",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#000000",
    theme_color: "#000000",
    categories: ["communication", "productivity", "social"],
    icons: [
      {
        src: ICON_192,
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: ICON_512,
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/brand/app/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Chats",
        short_name: "Chats",
        description: "Open your conversations",
        url: "/app",
        icons: [shortcutIcon],
      },
      {
        name: "Saved",
        short_name: "Saved",
        description: "Open saved messages",
        url: "/app/saved",
        icons: [shortcutIcon],
      },
      {
        name: "Rules",
        short_name: "Rules",
        description: "Open your automation rules",
        url: "/app/rules",
        icons: [shortcutIcon],
      },
      {
        name: "Sources",
        short_name: "Sources",
        description: "Manage connected accounts and sources",
        url: "/app/sources",
        icons: [shortcutIcon],
      },
      {
        name: "Settings",
        short_name: "Settings",
        description: "Open settings",
        url: "/app/settings",
        icons: [shortcutIcon],
      },
    ],
  };
}
