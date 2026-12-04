import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ppipac",
    short_name: "ppipac",
    description:
      "A self-hosted control room for conversations that live on your machine.",
    start_url: "/app",
    display: "standalone",
    background_color: "#e8ece4",
    theme_color: "#e8ece4",
    icons: [
      {
        src: "/brand/app/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/brand/app/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/brand/app/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
