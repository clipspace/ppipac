#Co-created by ai DeepSeek V4.1 Flash 1017

# Vote — graphite-minimal

## Ranking

| # | Proposal | In one line |
|---|---|---|
| 1 | graphite-minimal | Real poster path, brass identity, lowest-risk migration |
| 2 | paper-mono | Purest minimalism; gives up the brand |
| 3 | warm-charcoal | Warm and familiar; amber does too much |
| 4 | night-slate | Most rigorous contrast; teal is a different product |
| 5 | ink-blue | Sharp and calm; blue, and audio still goes to the OS |
| 6 | signal-clean | Competent, but three semantic hues and a system-app feel |

**Winner: graphite-minimal.**

## Reasons

All six clear the same baseline — no green ground, no full-width ledger rows, no
repeated sender/time — so the vote turns on media and identity. Graphite is the
only entry that pairs a real video poster path (`thumbnail_available`, an honest
16:9 well when absent, tap-to-open, no fake player) with brass as the sole accent
and an explicit statement that inline playback waits for a runtime; it also
matches the code as it is, where `thumbSource` already includes video and only the
28 pt badge and missing duration need fixing. Its geometry is decisive where it
counts: 307 pt media on a 375 pt screen, a 45 % height cap, one 4 pt tail at group
end, names only at group start in non-direct chats, and a `showTime` flag derived
from the newer neighbour in an inverted list, while the alias table
(`paper → ground`, `signal → accent`, `spine*` deleted, sheets inherit tokens) is
the lowest-risk way to touch 36 files tonight. Paper-mono is the purer exercise in
minimalism but deliberately drops the brand; warm-charcoal is nearly as warm but
overloads amber; night-slate trades brass for teal; ink-blue still routes audio to
the OS despite `expo-audio`; signal-clean spends three semantic hues and reads
like a system utility.

## Biggest risk

The 1.12:1 step between `bubbleIn` and `bubbleOut` is the whole separation
mechanism, so in sunlight or for a low-vision user a run of same-sender messages
can collapse into one slab; alignment and the 4 pt tail are the only cues, and
the fallback (`bubbleOut` → `#37302A`, 1.30:1) is still subtle. If device QA at
250–350 nits shows mush, spend the one remaining structural change there — not on
borders or more colour.
