import { describe, expect, it } from "vitest";

import {
  normalizeInstagramAuthor,
  normalizeInstagramReel,
  normalizeInstagramStoriesTray,
} from "../src/instagram-user/browse.js";
import { instagramAvatarUrl } from "../src/instagram-user/session.js";

/** Same shape as a real CDN URL; the signature and names are made up. */
function signed(name: string, size: string): string {
  return (
    `https://scontent-prg1-1.cdninstagram.com/v/t51.2885-19/${name}_n.jpg` +
    `?stp=dst-jpg_${size}_tt6&_nc_ht=scontent-prg1-1.cdninstagram.com&_nc_cat=1` +
    "&_nc_ohc=FAKEfakeFAKEfakeFAKE&edm=ACWDqb8BAAAA&ccb=7-5" +
    "&oh=00_AfFAKEfakeFAKEfakeFAKEfakeFAKEfakeFAKEfake12&oe=7FFFFFFF&_nc_sid=000000"
  );
}

const small = signed("111_222", "s150x150");

describe("signed Instagram CDN URLs", () => {
  it("never alters a signed avatar in feeds, stories or DMs", () => {
    const user = { pk: 42, username: "alice", profile_pic_url: small };
    expect(normalizeInstagramAuthor(user)?.avatar_url).toBe(small);
    expect(instagramAvatarUrl(user)).toBe(small);
    const tray = normalizeInstagramStoriesTray({
      status: "ok",
      tray: [{ user, media_count: 1, latest_reel_media: 1_700_000_000 }],
    });
    expect(tray?.[0]?.user.avatar_url).toBe(small);
  });

  it("never alters a signed cover image", () => {
    const reel = normalizeInstagramReel({
      pk: "1",
      user: { pk: 42 },
      video_versions: [{ url: signed("video", "none"), width: 1, height: 1 }],
      image_versions2: { candidates: [{ url: small, width: 150, height: 150 }] },
    });
    expect(reel?.thumbnail_url).toBe(small);
  });

  it("prefers a larger picture that Instagram supplied and signed", () => {
    const info320 = signed("info", "s320x320");
    const hd = signed("hd", "s1080x1080");
    const base = { pk: 42, profile_pic_url: small };
    expect(
      instagramAvatarUrl({ ...base, profile_pic_url_info: { url: info320 } }),
    ).toBe(info320);
    expect(
      instagramAvatarUrl({ ...base, hd_profile_pic_url_info: { url: hd } }),
    ).toBe(hd);
    expect(
      instagramAvatarUrl({
        ...base,
        hd_profile_pic_url_info: { url: hd },
        hd_profile_pic_versions: [
          { url: signed("v640", "s640x640"), width: 640, height: 640 },
          { url: signed("v320", "s320x320"), width: 320, height: 320 },
        ],
      }),
    ).toBe(signed("v320", "s320x320"));
    expect(
      instagramAvatarUrl({ ...base, profile_pic_url_info: { url: "broken" } }),
    ).toBe(small);
  });

  it("still upgrades unsigned legacy crops", () => {
    expect(
      instagramAvatarUrl({
        profile_pic_url: "https://cdn.example/a.jpg?stp=dst-jpg_s150x150",
      }),
    ).toBe("https://cdn.example/a.jpg?stp=dst-jpg_s320x320");
  });
});
