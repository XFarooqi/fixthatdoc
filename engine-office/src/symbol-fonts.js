// Signs of the symbol fonts of Windows and macOS. In a file they have codes of their own, which only mean something in that
// font: in Wingdings, the letter "ü" is a tick. Every row holds the signs of 16 codes, starting at 0x20, and � stands for
// a code without a sign. Where Unicode has several signs of the same meaning, this is the one that most fonts can show.
const SIGNS = {
  symbol: `
 !∀#∃%&∋()*+,−./
0123456789:;<=>?
≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟ
ΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_
‾αβχδεφγηιϕκλμνο
πθρστυϖωξψζ{|}~�
����������������
����������������
€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓
°±″≥×∝∂•÷≠≡≈…|—↵
ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉
∠∇®©™∏√·¬∧∨⇔⇐⇑⇒⇓
◊⟨®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪
�⟩∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭�
`,
  wingdings: `
 ✎✂✁👓🔔📖🕯☎✆✉✉📪📫📬📭
📁📂📄📄📑🗄⌛⌨🖱🖲💻💾💾💾✇✍
✍✌👌👍👎☜☞☝☟✋☺😐☹💣☠⚐
⚑✈☼💧❄✝✞✟✠✡☪☯ॐ☸♈♉
♊♋♌♍♎♏♐♑♒♓&&●❍■□
□❑❒◆◆◆❖◆☒⍓⌘❀✿❝❞�
⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹
❺❻❼❽❾❿❧❧❧❧❧❧❧❧·•
▪○○○◉◎❍▪□✦✦★✶✴✹✵
⌖⌖✧✧⍰✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘
🕙🕚🕛↲↳↰↱↰↱↲↳❧❧❧❧❧
❧❧❧❧❧⌫⌦◀➢▲▼⬅➲⬆⬇←
→↑↓↖↗↙↘⬅➔⬆⬇⬉⬈⬋⬊⇦
⇨⇧⇩⬄⇳⬁⬀⬃⬂▭▫✗✓☒☑�
`,
  wingdings2: `
 ✎✒🖌🖍✄✀☎☎📄📄📑📌📄📝📄
📄📑📋🗑🖼🖥🖨📠💿📼🖱🖱👍👎☜☞
☜☞👈👉☜☞☝☟☝☟👆👇☝☟✋✗
✓☒☑☒☒⊗⊗⊘⊘&&&&‽‽‽
‽❧❧❧❧❧❧❧❧⓪①②③④⑤⑥
⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿�
☉○☽☾¶✝✝🕜🕝🕞🕟🕠🕡🕢🕣🕤
🕥🕦🕧❧❧·•●●○○○○⊙◉▪
▪▪■□□□□▣▣▣▣▪◆◆◆◇
◇◈◈◈◈◆▪◆◊◇◖◗◓◒■◆
⬟⬢⬢⬢⯃⯄++++✚✚✚×××
✕✕✖✖**✱✱✱✱✱✱✱✱✱✱
✱✱✱✱✱✦✦✦✦★✶✶✶✴✴✹
✹✦✦✯✶✹✧✧※⁂������
`,
  wingdings3: `
 ←→↑↓↖↗↙↘⇤⇥⤒⤓⇤⇥⤒
⤓↔↕⇠⇢⇡⇣↯↵↳↰↱↰↱↲↳
⏎↳↰↱⇄⇅↹↹⇇⇉⇈⇊↺⤸⤶↻
↻↺⎋⌤⌃⌥␣⍽⇪⇪←→↑↓↖↗
↙↘⇦⇨⇦⇨←→↑↓↖↗↙↘↔↕
▲▼△▽◀▶◁▷◣◢◤◥◀▶▲�
▼▲▼◀▶◀▶▲▼←→↑↓←→↑
↓←→↑↓←→↑↓←→↑↓←→↑
↓←→↑↓←→←→←→→←→↑↓
→←→←→←→↑↓←→↑↓←→↑
↓←→↑↓⬅➔⬆⬇↰↱↲↳↰↱↲
↳←→↑↓↖↗↙↘←→↑↓↖↗↙
↘⬅➔⬆⬇⬉⬈⬋⬊←→↑↓←→↑
↓���������������
`,
  webdings: `
 🕷🕸🕷🕶🏆🎖🖇💬💬💬💬🌶🎗❦❦
🗕🗖🗗⏴⏵⏶⏷⏪⏩⏮⏭⏸⏹⏺A🗳
⚒🏗🏘🏙🏚🏜🏭🏛🏠🏖🏝🛣🔍🏔👁👂
🏞🏕🛤🏟🛳📢📢🔈🔈♥🎕💬❦💬💬💬
↻✔🚲□🛡📦🚒■🚑ℹ✈🛰🟈🕴●🛥
🚔↻✕❓🚆🚇🚍⛳⊘⊖🚭❮⏐💥⚡�
🚹🚺🛉🛊🚼👽🏋⛷🏂🏌🏊🏄🏍🏎🚘📈
🛢💰🏷💳👪🗡🗢🗣✯✉✉✉✉📄📄🖼
🕵🕰🖽🖾📋🗒🗓📖📚🗞🗟🗃🗂🖼🎭🎜
🎘🎙🎧💿🎞📷🎟🎬📽📹📾📻🎚🎛📺💻
🖥💾🖧🕹🎮📞📞📟📱📞🖨🔢🖿📠🗜🔒
🔓🗝📥📤🕳🌣🌤🌥🌦☁🌨🌧🌩🌪🌬🌫
🌜🌡🛋🛏🍽🍸🛎🛍Ⓟ♿🛆🖈🎓✦✦✦
✦🛪🐿🐦🐟🐕🐈❧❧❧❧🗺🌍🌏🌎🕊
`,
  zapfdingbats: `
 ✁✂✃✄☎✆✇✈✉☛☞✌✍✎✏
✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟
✠✡✢✣✤✥✦✧★✩✪✫✬✭✮✯
✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿
❀❁❂❃❄❅❆❇❈❉❊❋●❍■❏
❐❑❒▲▼◆❖◗❘❙❚❛❜❝❞�
❨❩❪❫❬❭❮❯❰❱❲❳❴❵��
����������������
�❡❢❣❤❥❦❧♣♦♥♠①②③④
⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿
①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻
❼❽❾❿➔→↔↕➘➙➚➛➜➝➞➟
➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯
�➱➲➳➴➵➶➷➸➹➺➻➼➽➾�
`,
};

/** The drawings of Windows itself. Some people type a tick with them. Only these signs are common. */
const MARLETT = { ' ': ' ', a: '✓', b: '✓', r: '✕', 3: '◂', 4: '▸', 5: '▴', 6: '▾' };

const FIRST_CODE = 0x20;
const NO_SIGN = '�';
/** Stands in a result for a sign that nobody can name. */
export const UNKNOWN_SIGN = '▯';

/** The signs of one font by their codes. */
function signsByCode(rows) {
  const signs = new Map();
  for (const [place, sign] of [...rows.replaceAll('\n', '')].entries())
    if (sign !== NO_SIGN) signs.set(FIRST_CODE + place, sign);
  return signs;
}

const tables = Object.fromEntries(
  Object.entries(SIGNS).map(([font, rows]) => [font, signsByCode(rows)]),
);
tables.marlett = new Map(
  Object.entries(MARLETT).map(([letter, sign]) => [letter.charCodeAt(0), sign]),
);
const OTHER_NAMES = {
  itczapfdingbats: 'zapfdingbats',
  dingbats: 'zapfdingbats',
  monotypesorts: 'zapfdingbats',
};

/** The signs of a symbol font. Nothing for a font with normal letters. PDF files write names such as ABCDEF+Wingdings-Regular. */
function signsOf(font) {
  const name = String(font ?? '')
    .replace(/^[A-Z]{6}\+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(mt|ps|regular|bold|italic)+$/, '');
  return tables[OTHER_NAMES[name] ?? name];
}

/** Fonts with icons, in which the private codes mean something else, for example a telephone in FontAwesome. */
const ICON_FONT = /awesome|icon|symbol|dingbat|mdl2|glyph|material|outlook|mt ?extra/i;

/** The signs for these codes come from Symbol when a file does not name the font. All others then come from Wingdings. */
const USUAL_IN_SYMBOL = new Set([0x2d, 0xae, 0xb7, 0xbe, 0xde]);

const guess = code => tables[USUAL_IN_SYMBOL.has(code) ? 'symbol' : 'wingdings'].get(code);

export const isSymbolFont = font => signsOf(font) !== undefined;

/** Files write the codes of symbol fonts as 0x20 to 0xff or as 0xf020 to 0xf0ff. Anything else is a normal letter. */
const isPrivate = code => code >= 0xf020 && code <= 0xf0ff;

/**
 * Text as a font shows it, in normal signs: { text, unknown }. `unknown` is the number of signs that nobody can name. They
 * become UNKNOWN_SIGN. Text in a font with normal letters stays as it is, except for the private codes of symbol fonts.
 */
export function readSigns(text, font) {
  const signs = signsOf(font);
  if (!signs && !/[\uf020-\uf0ff]/.test(text)) return { text, unknown: 0 };
  let unknown = 0;
  const signFor = letter => {
    const code = letter.codePointAt(0);
    const isSign = isPrivate(code) || (signs && code >= FIRST_CODE && code <= 0xff);
    if (!isSign) return letter;
    const low = code & 0xff;
    const sign = signs ? signs.get(low) : !ICON_FONT.test(font) && guess(low);
    if (sign) return sign;
    unknown++;
    return UNKNOWN_SIGN;
  };
  return { text: Array.from(text, signFor).join(''), unknown };
}

/** The signs for private codes when nobody knows the font: { '\uf0fc': '✓' }. */
export const SYM = Object.fromEntries(
  Array.from({ length: 0xe0 }, (_, place) => FIRST_CODE + place)
    .filter(guess)
    .map(code => [String.fromCharCode(0xf000 + code), guess(code)]),
);
