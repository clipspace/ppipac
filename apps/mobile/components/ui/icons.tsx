import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

import { colors } from "@/lib/theme";

export type IconName =
  | "back"
  | "chevronRight"
  | "chevronDown"
  | "close"
  | "search"
  | "send"
  | "attach"
  | "more"
  | "lock"
  | "unlock"
  | "eye"
  | "reply"
  | "edit"
  | "trash"
  | "retry"
  | "check"
  | "checks"
  | "qr"
  | "wifi"
  | "wifiOff"
  | "image"
  | "camera"
  | "sticker"
  | "video"
  | "phone"
  | "audio"
  | "mic"
  | "document"
  | "play"
  | "pause"
  | "stop"
  | "volume"
  | "volumeOff"
  | "download"
  | "share"
  | "settings"
  | "server"
  | "user"
  | "users"
  | "logout"
  | "alert"
  | "copy"
  | "arrowUp"
  | "chat"
  | "comment"
  | "sliders"
  | "status"
  | "poll"
  | "thread"
  | "clock"
  | "bell"
  | "bellOff"
  | "pin"
  | "pinOff"
  | "star"
  | "heart"
  | "fingerprint"
  | "link"
  | "flip"
  | "flash"
  | "flashOff"
  | "grid";

export function Icon({
  name,
  size = 20,
  color = colors.ink,
  strokeWidth = 1.6,
  filled = false,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** Fill the glyph where a filled state exists (currently the heart). */
  filled?: boolean;
}) {
  const stroke = {
    stroke: color,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none" as const,
  };

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {name === "back" ? <Path d="M15 5 8 12l7 7" {...stroke} /> : null}
      {name === "chevronRight" ? <Path d="m9 5 7 7-7 7" {...stroke} /> : null}
      {name === "chevronDown" ? <Path d="m5 9 7 7 7-7" {...stroke} /> : null}
      {name === "close" ? <Path d="m6 6 12 12M18 6 6 18" {...stroke} /> : null}
      {name === "search" ? (
        <>
          <Circle cx={11} cy={11} r={6.5} {...stroke} />
          <Line x1={16} y1={16} x2={21} y2={21} {...stroke} />
        </>
      ) : null}
      {name === "send" ? (
        <Path d="M4 12 20 4l-6 16-3-7-7-1Z" {...stroke} />
      ) : null}
      {name === "attach" ? (
        <Path
          d="m20 11-7.5 7.5a4.5 4.5 0 0 1-6.4-6.4L14 4a3 3 0 0 1 4.3 4.3l-8.2 8.2a1.5 1.5 0 0 1-2.1-2.1l7.4-7.4"
          {...stroke}
        />
      ) : null}
      {name === "more" ? (
        <>
          <Circle cx={5} cy={12} r={1.4} fill={color} />
          <Circle cx={12} cy={12} r={1.4} fill={color} />
          <Circle cx={19} cy={12} r={1.4} fill={color} />
        </>
      ) : null}
      {name === "lock" || name === "unlock" ? (
        <>
          <Rect x={5} y={11} width={14} height={9.5} rx={1.5} {...stroke} />
          <Path
            d={
              name === "lock"
                ? "M8 11V8a4 4 0 0 1 8 0v3"
                : "M8 11V8a4 4 0 0 1 7-2.6"
            }
            {...stroke}
          />
        </>
      ) : null}
      {name === "eye" ? (
        <>
          <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" {...stroke} />
          <Circle cx={12} cy={12} r={3} {...stroke} />
        </>
      ) : null}
      {name === "reply" ? (
        <>
          <Path d="M9 8 4 12l5 4" {...stroke} />
          <Path d="M4 12h9a6 6 0 0 1 6 6v1" {...stroke} />
        </>
      ) : null}
      {name === "edit" ? (
        <>
          <Path d="M4 20h4L20 8l-4-4L4 16v4Z" {...stroke} />
          <Path d="m14 6 4 4" {...stroke} />
        </>
      ) : null}
      {name === "trash" ? (
        <>
          <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" {...stroke} />
        </>
      ) : null}
      {name === "retry" ? (
        <>
          <Path d="M20 12a8 8 0 1 1-2.3-5.7" {...stroke} />
          <Path d="M20 4v5h-5" {...stroke} />
        </>
      ) : null}
      {name === "check" ? <Path d="m5 12 4.5 4.5L19 7" {...stroke} /> : null}
      {name === "checks" ? (
        <>
          <Path d="m2 12 4 4L14 8" {...stroke} />
          <Path d="m10 15 1 1L21 6" {...stroke} />
        </>
      ) : null}
      {name === "qr" ? (
        <>
          <Rect x={4} y={4} width={6} height={6} rx={1} {...stroke} />
          <Rect x={14} y={4} width={6} height={6} rx={1} {...stroke} />
          <Rect x={4} y={14} width={6} height={6} rx={1} {...stroke} />
          <Path d="M14 14h2v2h-2Zm4 0h2v6h-6v-2" {...stroke} />
        </>
      ) : null}
      {name === "wifi" ? (
        <>
          <Path d="M3 9a13 13 0 0 1 18 0" {...stroke} />
          <Path d="M6.5 12.5a8.5 8.5 0 0 1 11 0" {...stroke} />
          <Path d="M10 16a4 4 0 0 1 4 0" {...stroke} />
          <Circle cx={12} cy={19} r={1} fill={color} />
        </>
      ) : null}
      {name === "wifiOff" ? (
        <>
          <Path d="M3 9a13 13 0 0 1 18 0" {...stroke} />
          <Path d="M6.5 12.5a8.5 8.5 0 0 1 11 0" {...stroke} />
          <Path d="M10 16a4 4 0 0 1 4 0" {...stroke} />
          <Line x1={3} y1={3} x2={21} y2={21} {...stroke} />
        </>
      ) : null}
      {name === "image" ? (
        <>
          <Rect x={3} y={4} width={18} height={16} rx={2} {...stroke} />
          <Circle cx={8.5} cy={9.5} r={1.5} {...stroke} />
          <Path d="m4 18 5-5 4 4 3-3 4 4" {...stroke} />
        </>
      ) : null}
      {name === "camera" ? (
        <>
          <Path d="M4 8h3l1.5-2.5h7L17 8h3v11H4Z" {...stroke} />
          <Circle cx={12} cy={13.5} r={3.5} {...stroke} />
        </>
      ) : null}
      {name === "sticker" ? (
        <>
          <Path d="M7 3h7l6 6v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z" {...stroke} />
          <Path d="M14 3v4a2 2 0 0 0 2 2h4" {...stroke} />
          <Path d="M8 13c1 1.5 2.3 2.2 4 2.2s3-.7 4-2.2" {...stroke} />
        </>
      ) : null}
      {name === "video" ? (
        <>
          <Rect x={3} y={6} width={13} height={12} rx={2} {...stroke} />
          <Path d="m16 10 5-3v10l-5-3" {...stroke} />
        </>
      ) : null}
      {name === "phone" ? (
        <Path
          d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"
          {...stroke}
        />
      ) : null}
      {name === "mic" ? (
        <>
          <Rect x={9} y={3} width={6} height={11} rx={3} {...stroke} />
          <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" {...stroke} />
        </>
      ) : null}
      {name === "audio" ? (
        <>
          <Path d="M9 17V7l10-2v10" {...stroke} />
          <Circle cx={6} cy={17} r={3} {...stroke} />
          <Circle cx={16} cy={15} r={3} {...stroke} />
        </>
      ) : null}
      {name === "document" ? (
        <>
          <Path d="M6 3h8l4 4v14H6Z" {...stroke} />
          <Path d="M14 3v5h5M9 13h6M9 17h6" {...stroke} />
        </>
      ) : null}
      {name === "play" ? <Path d="m8 5 11 7-11 7Z" {...stroke} /> : null}
      {name === "pause" ? (
        <>
          <Rect x={7} y={5} width={3.5} height={14} rx={1} {...stroke} />
          <Rect x={13.5} y={5} width={3.5} height={14} rx={1} {...stroke} />
        </>
      ) : null}
      {name === "stop" ? (
        <Rect x={6} y={6} width={12} height={12} rx={2} {...stroke} />
      ) : null}
      {name === "volume" || name === "volumeOff" ? (
        <>
          <Path d="M4 9.5h3L12 5v14l-5-4.5H4Z" {...stroke} />
          {name === "volume" ? (
            <>
              <Path d="M15.5 9a4 4 0 0 1 0 6" {...stroke} />
              <Path d="M18 6.5a8 8 0 0 1 0 11" {...stroke} />
            </>
          ) : (
            <>
              <Line x1={16} y1={9} x2={21} y2={15} {...stroke} />
              <Line x1={21} y1={9} x2={16} y2={15} {...stroke} />
            </>
          )}
        </>
      ) : null}
      {name === "download" ? (
        <>
          <Path d="M12 3v12m0 0 5-5m-5 5-5-5" {...stroke} />
          <Path d="M5 21h14" {...stroke} />
        </>
      ) : null}
      {name === "share" ? (
        <>
          {/* A tray with the file leaving it: the system share sheet. */}
          <Path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" {...stroke} />
          <Path d="M12 15V3m0 0 4 4m-4-4-4 4" {...stroke} />
        </>
      ) : null}
      {name === "settings" ? (
        <>
          <Path d="M4 7h16M4 12h16M4 17h16" {...stroke} />
          <Circle cx={9} cy={7} r={2} {...stroke} fill={colors.paper} />
          <Circle cx={15} cy={12} r={2} {...stroke} fill={colors.paper} />
          <Circle cx={8} cy={17} r={2} {...stroke} fill={colors.paper} />
        </>
      ) : null}
      {name === "server" ? (
        <>
          <Rect x={3} y={4} width={18} height={7} rx={1.5} {...stroke} />
          <Rect x={3} y={13} width={18} height={7} rx={1.5} {...stroke} />
          <Circle cx={7} cy={7.5} r={1} fill={color} />
          <Circle cx={7} cy={16.5} r={1} fill={color} />
        </>
      ) : null}
      {name === "user" ? (
        <>
          <Circle cx={12} cy={8} r={4} {...stroke} />
          <Path d="M4 21a8 8 0 0 1 16 0" {...stroke} />
        </>
      ) : null}
      {name === "users" ? (
        <>
          <Circle cx={9} cy={7.5} r={3.5} {...stroke} />
          <Path d="M2.5 20a6.5 6.5 0 0 1 13 0" {...stroke} />
          <Path d="M16 3.6a3.5 3.5 0 0 1 0 6.8" {...stroke} />
          <Path d="M17.5 14.2a5.5 5.5 0 0 1 4 5.8" {...stroke} />
        </>
      ) : null}
      {name === "logout" ? (
        <>
          <Path d="M10 4H5v16h5" {...stroke} />
          <Path d="M13 8l4 4-4 4M9 12h16" {...stroke} />
        </>
      ) : null}
      {name === "alert" ? (
        <>
          <Path d="M12 3 22 20H2Z" {...stroke} />
          <Path d="M12 9v5" {...stroke} />
          <Circle cx={12} cy={17} r={0.9} fill={color} />
        </>
      ) : null}
      {name === "copy" ? (
        <>
          <Rect x={9} y={9} width={11} height={11} rx={1.5} {...stroke} />
          <Path d="M15 9V5H4v11h5" {...stroke} />
        </>
      ) : null}
      {name === "arrowUp" ? <Path d="M12 20V4m0 0-6 6m6-6 6 6" {...stroke} /> : null}
      {name === "chat" ? (
        <Path d="M4 5h16v11H9l-5 4V5Z" {...stroke} />
      ) : null}
      {name === "comment" ? (
        <Path
          d="M12 3.5c4.7 0 8.5 3.4 8.5 7.6s-3.8 7.6-8.5 7.6c-1 0-2-.15-2.9-.43L5 20.5v-3.7A7.3 7.3 0 0 1 3.5 11.1C3.5 6.9 7.3 3.5 12 3.5Z"
          {...stroke}
        />
      ) : null}
      {name === "sliders" ? (
        <>
          <Line x1={3} y1={6} x2={11} y2={6} {...stroke} />
          <Circle cx={14} cy={6} r={2} {...stroke} />
          <Line x1={17} y1={6} x2={21} y2={6} {...stroke} />
          <Line x1={3} y1={12} x2={5} y2={12} {...stroke} />
          <Circle cx={8} cy={12} r={2} {...stroke} />
          <Line x1={11} y1={12} x2={21} y2={12} {...stroke} />
          <Line x1={3} y1={18} x2={14} y2={18} {...stroke} />
          <Circle cx={17} cy={18} r={2} {...stroke} />
          <Line x1={20} y1={18} x2={21} y2={18} {...stroke} />
        </>
      ) : null}
      {name === "status" ? (
        <>
          <Path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M18 18h2" {...stroke} />
          <Circle cx={16} cy={6} r={2} {...stroke} />
          <Circle cx={10} cy={12} r={2} {...stroke} />
          <Circle cx={16} cy={18} r={2} {...stroke} />
        </>
      ) : null}
      {name === "poll" ? (
        <>
          <Path d="M5 20V10M12 20V4M19 20v-7" {...stroke} />
          <Path d="M3 20h18" {...stroke} />
        </>
      ) : null}
      {name === "thread" ? (
        <>
          <Path d="M4 5h11v8H8l-4 3V5Z" {...stroke} />
          <Path d="M9 17h11v-5" {...stroke} />
        </>
      ) : null}
      {name === "star" ? (
        <Path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" {...stroke} />
      ) : null}
      {name === "heart" ? (
        <Path
          d="M12 20.5S4.5 16 4.5 9.8A3.8 3.8 0 0 1 12 7.4a3.8 3.8 0 0 1 7.5 2.4C19.5 16 12 20.5 12 20.5Z"
          {...stroke}
          fill={filled ? color : "none"}
        />
      ) : null}
      {name === "clock" ? (
        <>
          <Circle cx={12} cy={12} r={8.5} {...stroke} />
          <Path d="M12 7.5V12l3 1.8" {...stroke} />
        </>
      ) : null}
      {name === "bell" ? (
        <>
          <Path d="M6.5 10a5.5 5.5 0 0 1 11 0v4.5l1.5 2h-14l1.5-2Z" {...stroke} />
          <Path d="M10 20a2 2 0 0 0 4 0" {...stroke} />
        </>
      ) : null}
      {name === "bellOff" ? (
        <>
          <Path d="M6.5 10a5.5 5.5 0 0 1 11 0v4.5l1.5 2h-14l1.5-2Z" {...stroke} />
          <Path d="M10 20a2 2 0 0 0 4 0" {...stroke} />
          <Line x1="4" y1="4" x2="20" y2="20" {...stroke} />
        </>
      ) : null}
      {name === "pin" ? (
        <>
          <Path d="M9 4h6l-1 6 4 3H6l4-3-1-6Z" {...stroke} />
          <Path d="M12 13v7" {...stroke} />
        </>
      ) : null}
      {name === "pinOff" ? (
        <>
          <Path d="M9 4h6l-1 6 4 3H6l4-3-1-6Z" {...stroke} />
          <Path d="M12 13v7" {...stroke} />
          <Line x1="4" y1="4" x2="20" y2="20" {...stroke} />
        </>
      ) : null}
      {name === "fingerprint" ? (
        <>
          <Path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" {...stroke} />
          <Path d="M14 13.12c0 2.38 0 6.38-1 8.88" {...stroke} />
          <Path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" {...stroke} />
          <Path d="M2 12a10 10 0 0 1 18-6" {...stroke} />
          <Path d="M2 16h.01" {...stroke} />
          <Path d="M21.8 16c.2-2 .131-5.354 0-6" {...stroke} />
          <Path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" {...stroke} />
          <Path d="M8.65 22c.21-.66.45-1.32.57-2" {...stroke} />
          <Path d="M9 6.8a6 6 0 0 1 9 5.2v2" {...stroke} />
        </>
      ) : null}
      {name === "link" ? (
        <>
          <Path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 0 0-5.7-5.7l-1.2 1.2" {...stroke} />
          <Path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.3 2.3a4 4 0 0 0 5.7 5.7l1.2-1.2" {...stroke} />
        </>
      ) : null}
      {name === "flip" ? (
        <>
          <Path d="M4 9a8 8 0 0 1 14-3" {...stroke} />
          <Path d="M18 2v4h-4" {...stroke} />
          <Path d="M20 15a8 8 0 0 1-14 3" {...stroke} />
          <Path d="M6 22v-4h4" {...stroke} />
        </>
      ) : null}
      {name === "flash" ? (
        <Path d="M13 2 5 13h6l-1 9 8-11h-6l1-9Z" {...stroke} />
      ) : null}
      {name === "flashOff" ? (
        <>
          <Path d="M13 2 5 13h6l-1 9 8-11h-6l1-9Z" {...stroke} />
          <Line x1="3" y1="3" x2="21" y2="21" {...stroke} />
        </>
      ) : null}
      {name === "grid" ? (
        <>
          <Rect x={4} y={4} width={16} height={16} rx={1.5} {...stroke} />
          <Path d="M9.33 4v16M14.67 4v16M4 9.33h16M4 14.67h16" {...stroke} />
        </>
      ) : null}
    </Svg>
  );
}
