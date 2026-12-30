//Co-created by ai DeepSeek V4.1 Flash 1214

/**
 * Web miniature of the mobile `AppearancePreview` card: inbox row, two
 * bubbles and the composer strip, painted from the effective token set so a
 * look's card shows exactly what tapping it paints.
 */
import {
  appearancePreviewGeometry,
  contrastInkOn,
  effectiveAppearanceTokens,
  type AppearanceMode,
  type AppearanceScheme,
} from "@/lib/appearance";
import type { CustomPaletteChoice } from "@/lib/palette-custom";
import type { PaletteSelection } from "@/lib/palettes";

function SendGlyph({ color }: { color: string }) {
  return (
    <svg
      aria-hidden="true"
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      style={{ color }}
    >
      <path
        d="M10.5 1.5 1.5 5.3l3.4 1.3 1.3 3.4 4.3-8.5Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AppearancePreview({
  mode,
  scheme,
  paletteSelection = null,
  customPalette = null,
}: {
  mode: AppearanceMode;
  scheme: AppearanceScheme;
  paletteSelection?: PaletteSelection;
  customPalette?: CustomPaletteChoice | null;
}) {
  const tokens = effectiveAppearanceTokens(
    mode,
    scheme,
    mode === "ppipac" ? paletteSelection : null,
    customPalette,
  );
  const geometry = appearancePreviewGeometry(mode);
  const accentInk = contrastInkOn(tokens.signal);

  return (
    <span
      aria-hidden="true"
      className="block overflow-hidden rounded-[6px] border"
      style={{
        backgroundColor: tokens.paper,
        borderColor: tokens.edge,
      }}
    >
      <span
        className="flex min-h-[52px] items-center gap-2.5 px-3 py-2"
        style={{ backgroundColor: tokens.paper }}
      >
        <span
          className="h-8 w-8 shrink-0 rounded-full"
          style={{ backgroundColor: tokens.paperRaised }}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span
              className="min-w-0 flex-1 truncate text-[12.5px] leading-4 font-semibold"
              style={{ color: tokens.ink }}
            >
              Nina
            </span>
            <span
              className="shrink-0 text-[8.5px] leading-3"
              style={{ color: tokens.moss }}
            >
              12:40
            </span>
          </span>
          <span className="mt-1 flex items-center gap-1.5">
            <span
              className="min-w-0 flex-1 truncate text-[10.5px] leading-[14px]"
              style={{ color: tokens.moss }}
            >
              Jsi už na cestě?
            </span>
            <span
              className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full px-1 text-[8.5px] leading-none font-semibold"
              style={{ backgroundColor: tokens.signal, color: accentInk }}
            >
              2
            </span>
          </span>
        </span>
      </span>

      <span
        className="ml-[53px] block h-px"
        style={{ backgroundColor: tokens.rule }}
      />

      <span className="flex flex-col gap-1.5 px-2.5 pt-2">
        <span
          className="flex max-w-full items-end gap-1.5 self-start"
          style={{
            maxWidth: `${geometry.bubbleMaxWidthPct}%`,
            backgroundColor: tokens.bubbleIn,
            borderRadius: geometry.bubbleRadius,
            borderBottomLeftRadius: geometry.tailRadius,
            padding: "5px 8px",
          }}
        >
          <span
            className="min-w-0 text-[10.5px] leading-[14px]"
            style={{ color: tokens.bubbleInInk }}
          >
            Ahoj, jsi na cestě?
          </span>
          <span
            className="shrink-0 pb-px text-[8.5px] leading-none"
            style={{ color: tokens.bubbleInSoft }}
          >
            12:38
          </span>
        </span>

        <span
          className="flex max-w-full items-end gap-1.5 self-end"
          style={{
            maxWidth: `${geometry.bubbleMaxWidthPct}%`,
            backgroundColor: tokens.bubbleOut,
            borderRadius: geometry.bubbleRadius,
            borderBottomRightRadius: geometry.tailRadius,
            padding: "5px 8px",
          }}
        >
          <span
            className="min-w-0 text-[10.5px] leading-[14px]"
            style={{ color: tokens.bubbleOutInk }}
          >
            Na nádraží, za pět
          </span>
          <span
            className="flex shrink-0 items-center gap-0.5 pb-px text-[8.5px] leading-none"
            style={{ color: tokens.bubbleOutSoft }}
          >
            12:39
            <span aria-hidden="true">✓✓</span>
          </span>
        </span>
      </span>

      <span
        className="mt-2 flex items-center gap-1.5 px-2 pt-1.5 pb-2"
        style={{ backgroundColor: tokens.paper }}
      >
        <span
          className="flex min-h-[30px] flex-1 items-center px-2.5 text-[10px] leading-3"
          style={{
            backgroundColor: tokens.paperRaised,
            borderRadius: geometry.composerRadius,
            color: tokens.moss,
          }}
        >
          Message
        </span>
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full"
          style={{ backgroundColor: tokens.signal, color: accentInk }}
        >
          <SendGlyph color={accentInk} />
        </span>
      </span>
    </span>
  );
}
