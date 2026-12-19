/**
 * Curated Gen Z reaction emoji.
 *
 * Single source of truth for the Gen Z section at the top of the emoji
 * gallery, the Gen Z mode palette and the Gen Z single-emoji memes. The order
 * matters: the first six are the quick reaction row, so keep them stable.
 *
 * Names and tags are derived from Unicode emoji data via EmojiBase
 * (https://emojibase.dev, MIT / Unicode CLDR); Czech aliases are local.
 */

export interface GenZEmojiEntry {
  readonly char: string;
  readonly name: string;
  readonly keywords: readonly string[];
}

export const GEN_Z_QUICK_EMOJI: readonly string[] = Object.freeze([
  "💀", "😭", "🔥", "💅", "🥀", "🤭",
]);

/** The full curated Gen Z set, quick reactions first. */
export const GEN_Z_EMOJI: readonly GenZEmojiEntry[] = Object.freeze([
  { char: "💀", name: "skull", keywords: ["lebka", "smrt", "death", "face", "fairy tale", "fairy", "tale", "monster"] },
  { char: "😭", name: "loudly crying face", keywords: ["pláč", "brek", "cry", "face", "sad", "sob", "tear"] },
  { char: "🔥", name: "fire", keywords: ["oheň", "plamen", "hot", "flame", "tool"] },
  { char: "💅", name: "nail polish", keywords: ["nehty", "manikúra", "care", "cosmetics", "manicure", "nail", "polish", "nail care"] },
  { char: "🥀", name: "wilted flower", keywords: ["zvadlá růže", "zvadlá", "růže", "zvadlý", "flower", "wilted"] },
  { char: "🤭", name: "face with hand over mouth", keywords: ["ruka přes pusu", "ruka", "přes", "pusu", "smích", "whoops", "hand over mouth", "hand", "over", "mouth"] },
  { char: "🫡", name: "saluting face", keywords: ["salutování", "rozkaz", "ok", "salute", "sunny", "troops", "yes"] },
  { char: "😩", name: "weary face", keywords: ["face", "tired", "weary"] },
  { char: "🫶", name: "heart hands", keywords: ["srdce ruce", "srdce", "ruce", "láska", "love"] },
  { char: "🙄", name: "face with rolling eyes", keywords: ["eyeroll", "eyes", "face", "rolling", "rolling eyes"] },
  { char: "✨", name: "sparkles", keywords: ["jiskry", "třpyt", "kouzlo", "*", "sparkle", "star"] },
  { char: "🙏", name: "folded hands", keywords: ["prosba", "díky", "modlení", "ask", "hand", "high 5", "high", "high five", "five", "please", "pray", "thanks"] },
  { char: "😮‍💨", name: "face exhaling", keywords: ["exhale", "gasp", "groan", "relief", "whisper", "whistle", "exhaling"] },
  { char: "💔", name: "broken heart", keywords: ["zlomené srdce", "zlomené", "srdce", "smutek", "break", "broken"] },
  { char: "🥺", name: "pleading face", keywords: ["prosebný", "štěněčí oči", "štěněčí", "oči", "begging", "mercy", "puppy eyes", "puppy", "eyes", "pleading"] },
  { char: "😤", name: "face with steam from nose", keywords: ["vztek", "naštvaný", "pára", "face", "triumph", "won", "nose steam", "nose", "steam"] },
  { char: "🤨", name: "face with raised eyebrow", keywords: ["podezřelý", "obrácené obočí", "obrácené", "obočí", "distrust", "skeptic", "raised eyebrow", "raised", "eyebrow"] },
  { char: "🤡", name: "clown face", keywords: ["klaun", "šašek", "clown", "face"] },
  { char: "😎", name: "smiling face with sunglasses", keywords: ["cool", "brýle", "sluneční brýle", "sluneční", "bright", "face", "sun", "sunglasses", "sunglasses cool", "too cool", "too"] },
  { char: "🥶", name: "cold face", keywords: ["zima", "mráz", "blue-faced", "cold", "freezing", "frostbite", "icicles"] },
  { char: "🤞", name: "crossed fingers", keywords: ["prsty", "držím palce", "držím", "palce", "cross", "finger", "hand", "luck", "fingers crossed", "fingers", "crossed"] },
  { char: "🙌", name: "raising hands", keywords: ["ruce nahoru", "ruce", "nahoru", "oslavuj", "celebration", "gesture", "hand", "hooray", "raised", "raised hands", "hands"] },
  { char: "👀", name: "eyes", keywords: ["oči", "koukání", "dívám se", "dívám", "eye", "face"] },
  { char: "💯", name: "hundred points", keywords: ["sto", "stoprocentní", "100", "full", "hundred", "score"] },
  { char: "🗿", name: "moai", keywords: ["socha", "kámen", "face", "moyai", "statue"] },
  { char: "🫠", name: "melting face", keywords: ["tání", "rozplývání", "disappear", "dissolve", "liquid", "melt"] },
  { char: "😈", name: "smiling face with horns", keywords: ["čert", "diábel", "face", "fairy tale", "fairy", "tale", "fantasy", "horns", "smile", "smiling imp", "smiling", "imp"] },
  { char: "🫣", name: "face with peeking eye", keywords: ["nakukování", "jedním okem", "jedním", "okem", "captivated", "peep", "stare", "peek"] },
  { char: "🤪", name: "zany face", keywords: ["bláznivý", "žert", "eye", "goofy", "large", "small", "zany"] },
  { char: "👻", name: "ghost", keywords: ["duch", "strašidlo", "creature", "face", "fairy tale", "fairy", "tale", "fantasy", "monster"] },
  { char: "❤️‍🔥", name: "heart on fire", keywords: ["hořící srdce", "hořící", "srdce", "láska", "burn", "heart", "love", "lust", "sacred heart", "sacred"] },
  { char: "🤌", name: "pinched fingers", keywords: ["gesto", "prsty", "fingers", "hand gesture", "hand", "gesture", "interrogation", "pinched", "sarcastic", "pinch"] },
  { char: "🫧", name: "bubbles", keywords: ["bubliny", "mýdlové bubliny", "mýdlové", "burp", "clean", "soap", "underwater"] },
  { char: "🚩", name: "triangular flag", keywords: ["červená vlajka", "červená", "vlajka", "red flag", "red", "flag", "post", "triangular flag on post", "triangular"] },
  { char: "💩", name: "pile of poo", keywords: ["hovno", "hromada", "kaká", "dung", "face", "monster", "poo", "poop", "shit"] },
  { char: "😂", name: "face with tears of joy", keywords: ["smích", "pláč", "slzy", "face", "joy", "laugh", "tear", "lmao", "tears of joy", "tears"] },
  { char: "✌️", name: "victory hand", keywords: ["mír", "vítězství", "hand", "v", "victory"] },
  { char: "🫥", name: "dotted line face", keywords: ["neviditelný", "zmizelý", "depressed", "disappear", "hide", "introvert", "invisible"] },
  { char: "🥹", name: "face holding back tears", keywords: ["dojemný", "slzy", "drží slzy", "drží", "angry", "cry", "proud", "resist", "sad", "watery eyes", "watery", "eyes"] },
  { char: "🫢", name: "face with open eyes and hand over mouth", keywords: ["úžas", "překvapení", "amazement", "awe", "disbelief", "embarrass", "scared", "surprise", "face with open eyes hand over mouth", "face", "open", "eyes"] },
  { char: "🫰", name: "hand with index finger and thumb crossed", keywords: ["lusknutí", "srdce", "expensive", "heart", "love", "money", "snap"] },
  { char: "🫵", name: "index pointing at the viewer", keywords: ["ty", "ukazuje na tebe", "ukazuje", "tebe", "point", "you", "point forward", "forward"] },
  { char: "🎀", name: "ribbon", keywords: ["mašle", "stužka", "celebration"] },
  { char: "🍿", name: "popcorn", keywords: ["popcorn"] },
  { char: "🩷", name: "pink heart", keywords: ["srdce", "růžové srdce", "růžové", "cute", "heart", "like", "love", "pink"] },
  { char: "🪩", name: "mirror ball", keywords: ["disco", "koule", "dance", "glitter", "party", "disco ball", "ball"] },
  { char: "🫀", name: "anatomical heart", keywords: ["srdce", "orgán", "anatomical", "cardiology", "heart", "organ", "pulse"] },
  { char: "🧸", name: "teddy bear", keywords: ["medvěd", "plyšák", "plaything", "plush", "stuffed", "toy"] },
  { char: "🍒", name: "cherries", keywords: ["třešně", "berries", "cherry", "fruit", "red"] },
  { char: "🍋‍🟩", name: "lime", keywords: ["limeta", "limetka", "citrus", "fruit", "green", "lemon", "square"] },
  { char: "🪐", name: "ringed planet", keywords: ["planeta", "saturn", "saturnine"] },
  { char: "🌷", name: "tulip", keywords: ["tulipán", "flower"] },
  { char: "🕊️", name: "dove", keywords: ["holubice", "mír", "bird", "fly", "peace"] },
  { char: "🧍", name: "person standing", keywords: ["stojící", "stát", "stand", "standing"] },
  { char: "🧎", name: "person kneeling", keywords: ["klečení", "klečí", "kneel", "kneeling"] },
  { char: "💃", name: "woman dancing", keywords: ["tanec", "tanečnice", "dance", "dancing", "woman", "dancer"] },
  { char: "🕺", name: "man dancing", keywords: ["tanec", "tanečník", "dance", "dancing", "man"] },
  { char: "🎧", name: "headphone", keywords: ["sluchátka", "hudba", "earbud", "headphones"] },
  { char: "📿", name: "prayer beads", keywords: ["růženec", "korálky", "beads", "clothing", "necklace", "prayer", "religion"] },
  { char: "🛐", name: "place of worship", keywords: ["modlení", "religion", "worship"] },
  { char: "🧋", name: "bubble tea", keywords: ["bublaný čaj", "bublaný", "čaj", "boba", "bubble", "milk", "pearl", "tea", "boba drink", "drink"] },
  { char: "🧊", name: "ice", keywords: ["led", "kostka", "cold", "ice cube", "cube", "iceberg"] },
  { char: "🍓", name: "strawberry", keywords: ["jahoda", "berry", "fruit"] },
  { char: "🍣", name: "sushi", keywords: ["suši"] },
  { char: "🥲", name: "smiling face with tear", keywords: ["slza", "úsměv se slzou", "úsměv", "slzou", "grateful", "proud", "relieved", "smiling", "tear", "touched"] },
  { char: "😵‍💫", name: "face with spiral eyes", keywords: ["závrať", "omámený", "dizzy", "hypnotized", "spiral", "trouble", "whoa", "dizzy eyes", "eyes"] },
  { char: "🤯", name: "exploding head", keywords: ["výbuch hlavy", "výbuch", "hlavy", "šok", "mind blown", "mind", "blown", "shocked"] },
  { char: "🤙", name: "call me hand", keywords: ["volej mi", "volej", "hang loose", "hang", "loose", "call", "hand", "shaka"] },
  { char: "🦋", name: "butterfly", keywords: ["motýl", "insect", "pretty"] },
]);

/** Every Gen Z emoji character, in curated order. */
export const GEN_Z_EMOJI_CHARS: readonly string[] = Object.freeze(
  GEN_Z_EMOJI.map((entry) => entry.char),
);
