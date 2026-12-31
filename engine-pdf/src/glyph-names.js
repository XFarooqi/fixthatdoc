// The names that fonts use for their glyphs: what they mean, and the tables that PDF and the font formats know by
// heart. Whatever a rule can say is left to a rule, so the lists stay short.

const words = text => text.trim().split(/\s+/);

/** Names that are only numbers, as older programs use them for Cyrillic, Hebrew and Arabic letters. */
const afii = (first, count) => Array.from({ length: count }, (_, i) => 'afii' + (first + i));

const ASCII = words(`
  space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma
  hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question
  at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore
  grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde`);

/** Lines for drawing frames, which have numbers too. */
const frames = text =>
  words(text).map(number => (number === '.' ? number : 'SF' + number + '0000'));

/** Runs of names whose characters follow each other, with the first character. A dot stands for no name. */
const RUNS = [
  [0x20, ASCII],
  [
    0xa1,
    words(`exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft
      logicalnot . registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered
      cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown`),
  ],
  [0xc6, ['AE']],
  [0xd0, ['Eth']],
  [0xd7, words('multiply Oslash')],
  [0xde, words('Thorn germandbls')],
  [0xe6, ['ae']],
  [0xf0, ['eth']],
  [0xf7, words('divide oslash')],
  [0xfe, ['thorn']],
  [0x110, words('Dcroat dcroat')],
  [0x126, words('Hbar hbar')],
  [0x131, words('dotlessi IJ ij')],
  [0x138, ['kgreenlandic']],
  [0x13f, words('Ldot ldot Lslash lslash')],
  [0x149, words('napostrophe Eng eng')],
  [0x152, words('OE oe')],
  [0x166, words('Tbar tbar')],
  [0x17f, ['longs']],
  [0x192, ['florin']],
  [0x1a0, words('Ohorn ohorn')],
  [0x1af, words('Uhorn uhorn')],
  [0x1c7, words('LJ Lj lj NJ Nj nj')],
  [0x1f1, words('DZ Dz dz')],
  [0x1fa, words('Aringacute aringacute AEacute aeacute Oslashacute oslashacute')],
  [0x218, words('Scommaaccent scommaaccent')],
  [0x2c6, words('circumflex caron')],
  [0x2d8, words('breve dotaccent ring ogonek tilde hungarumlaut')],
  [0x300, words('gravecomb acutecomb . tildecomb . . . . . hookabovecomb')],
  [0x323, ['dotbelowcomb']],
  [
    0x384,
    words(`tonos dieresistonos Alphatonos anoteleia Epsilontonos Etatonos Iotatonos . Omicrontonos . Upsilontonos
      Omegatonos iotadieresistonos Alpha Beta Gamma . Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi
      Rho . Sigma Tau Upsilon Phi Chi Psi . Iotadieresis Upsilondieresis alphatonos epsilontonos etatonos iotatonos
      upsilondieresistonos alpha beta gamma delta epsilon zeta eta theta iota kappa lambda . nu xi omicron pi rho
      sigma1 sigma tau upsilon phi chi psi omega iotadieresis upsilondieresis omicrontonos upsilontonos omegatonos`),
  ],
  [0x3d1, words('theta1 Upsilon1 . . phi1 omega1')],
  [0x401, ['afii10023', ...afii(10051, 11), '.', 'afii10062', 'afii10145']],
  [0x410, afii(10017, 6)],
  [0x416, afii(10024, 26)],
  [0x430, afii(10065, 6)],
  [0x436, afii(10072, 26)],
  [0x451, ['afii10071', ...afii(10099, 11), '.', 'afii10110', 'afii10193']],
  [0x490, words('afii10050 afii10098')],
  [
    0x5d0,
    words(`alef bet gimel dalet he vav zayin het tet yod finalkaf kaf lamed finalmem mem finalnun nun samekh ayin
      finalpe pe finaltsadi tsadi qof resh shin tav`),
  ],
  [0x5d0, afii(57664, 27)],
  [0x60c, ['afii57388']],
  [0x61b, words('afii57403 . . . afii57407')],
  [0x621, afii(57409, 26)],
  [0x640, [...afii(57440, 7), 'afii57470', ...afii(57448, 11)]],
  [0x660, afii(57392, 10)],
  [0x679, ['afii57511']],
  [0x67e, ['afii57506']],
  [0x686, words('afii57507 . afii57512')],
  [0x691, ['afii57513']],
  [0x698, ['afii57508']],
  [0x6a4, ['afii57505']],
  [0x6af, ['afii57509']],
  [0x6ba, ['afii57514']],
  [0x6d2, ['afii57519']],
  [0x6d5, ['afii57534']],
  [0x2012, words('figuredash endash emdash . . underscoredbl')],
  [
    0x2018,
    words(`quoteleft quoteright quotesinglbase quotereversed quotedblleft quotedblright quotedblbase . dagger
      daggerdbl bullet . onedotenleader twodotenleader ellipsis`),
  ],
  [0x2030, words('perthousand . minute second')],
  [0x2039, words('guilsinglleft guilsinglright . exclamdbl')],
  [0x2044, ['fraction']],
  [0x20a1, words('colonmonetary . franc lira . . peseta . won . dong Euro')],
  [0x2111, words('Ifraktur . . . . afii61352 . weierstrass . . . Rfraktur . prescription')],
  [0x2122, words('trademark . . . Omega')],
  [0x212e, words('estimated . . . . . . aleph')],
  [0x2153, words('onethird twothirds . . . . . . oneeighth threeeighths fiveeighths seveneighths')],
  [0x2190, words('arrowleft arrowup arrowright arrowdown arrowboth arrowupdn')],
  [0x21a8, ['arrowupdnbse']],
  [0x21b5, ['carriagereturn']],
  [0x21d0, words('arrowdblleft arrowdblup arrowdblright arrowdbldown arrowdblboth')],
  [
    0x2200,
    words(
      'universal . partialdiff existential . emptyset Delta gradient element notelement . suchthat',
    ),
  ],
  [0x220f, words('product . summation minus . . . . asteriskmath')],
  [0x221a, words('radical . . proportional infinity orthogonal angle')],
  [0x2227, words('logicaland logicalor intersection union integral')],
  [0x2234, ['therefore']],
  [0x223c, ['similar']],
  [0x2245, words('congruent . . approxequal')],
  [0x2260, words('notequal equivalence . . lessequal greaterequal')],
  [0x2282, words('propersubset propersuperset notsubset . reflexsubset reflexsuperset')],
  [0x2295, words('circleplus . circlemultiply')],
  [0x22a5, ['perpendicular']],
  [0x22c5, ['dotmath']],
  [0x2302, ['house']],
  [0x2310, ['revlogicalnot']],
  [0x2320, words('integraltp integralbt')],
  [0x2329, words('angleleft angleright')],
  [0x2500, frames('10 . 11')],
  [
    0x250c,
    frames(`01 . . . 03 . . . 02 . . . 04 . . . 08 . . . . . . . 09 . . . . . . . 06 . . . . . . . 07 . . . . . . .
      05`),
  ],
  [
    0x2550,
    frames(
      '43 24 51 52 39 22 21 25 50 49 38 28 27 26 36 37 42 19 20 23 47 48 41 45 46 40 54 53 44',
    ),
  ],
  [
    0x2580,
    words('upblock . . . dnblock . . . block . . . lfblock . . . rtblock ltshade shade dkshade'),
  ],
  [0x25a0, words('filledbox H22073 . . . . . . . . H18543 H18551 filledrect')],
  [0x25b2, words('triagup . . . . . . . triagrt . triagdn . . . . . . . triaglf')],
  [0x25ca, words('lozenge circle . . . H18533')],
  [0x25d8, words('invbullet invcircle')],
  [0x25e6, ['openbullet']],
  [0x263a, words('smileface invsmileface sun . . . female . male')],
  [0x2660, words('spade . . club . heart diamond')],
  [0x266a, words('musicalnote musicalnotedbl')],
  [0xf8ff, ['apple']],
  [0xfb00, words('ff fi fl ffi ffl')],
];

/** Names of accents and the characters that put them on the letter before. */
const ACCENTS = {
  grave: 0x300,
  acute: 0x301,
  circumflex: 0x302,
  tilde: 0x303,
  macron: 0x304,
  breve: 0x306,
  dotaccent: 0x307,
  dieresis: 0x308,
  ring: 0x30a,
  hungarumlaut: 0x30b,
  caron: 0x30c,
  cedilla: 0x327,
  commaaccent: 0x327, // these names mean the letters with a cedilla too, although they are drawn with a comma
  ogonek: 0x328,
};

const textOfName = new Map();
const nameOfText = new Map();
for (const [first, names] of RUNS)
  names.forEach((name, i) => {
    if (name === '.') return;
    textOfName.set(name, String.fromCharCode(first + i));
    nameOfText.set(String.fromCharCode(first + i), name);
  });
// Two characters look like a letter of the Greek alphabet and mean something else.
nameOfText.set('\u03a9', 'Omega').set('\u0394', 'Delta').set('\u03bc', 'mu').set('\u00a0', 'space');
nameOfText.set('\u00ad', 'hyphen');

/** "Aacute" -> "Á" */
function accented(name) {
  const [, letter, accent] = /^([A-Za-z]|AE|ae)([a-z]{4,})$/.exec(name) || [];
  if (!Object.hasOwn(ACCENTS, accent)) return null;
  const text = textOfName.get(letter) + String.fromCharCode(ACCENTS[accent]);
  return text.normalize('NFC').length === 1 ? text.normalize('NFC') : null;
}

/** "uni00410301" and "u1F600" */
function numbered(name) {
  const [, four, long] = /^(?:uni((?:[0-9A-F]{4})+)|u([0-9A-F]{4,6}))$/.exec(name) || [];
  const points = four ? four.match(/.{4}/g) : long ? [long] : [];
  const values = points.map(point => parseInt(point, 16));
  const isText = value => value <= 0x10ffff && (value < 0xd800 || value > 0xdfff);
  return values.length && values.every(isText) ? String.fromCodePoint(...values) : null;
}

/** The text that a name stands for, or null when it has no meaning that everybody knows. */
export function textOf(name) {
  const parts = name.split('.')[0].split('_'); // "f_i.alt" is another drawing of "fi"
  const texts = parts.map(part => textOfName.get(part) ?? accented(part) ?? numbered(part));
  return texts.every(Boolean) ? texts.join('') : null;
}

/** The usual name of a character, or null. */
export function nameFor(char) {
  if (nameOfText.has(char)) return nameOfText.get(char);
  const [letter, mark, ...rest] = char.normalize('NFD');
  const accent = Object.keys(ACCENTS).find(key => ACCENTS[key] === mark?.charCodeAt(0));
  return accent && !rest.length && /[A-Za-z]/.test(letter) ? letter + accent : null;
}

/* ---------- encodings: 256 names, undefined where a code has none ---------- */

const namesOf = chars =>
  Array.from(chars, (char, code) => (code < 32 ? undefined : nameFor(char) || undefined));
const ALL_CODES = Uint8Array.from({ length: 256 }, (_, code) => code);

/** The codes from 127 on. Windows does not use all of them, and those stand for a bullet in a PDF. */
const WINDOWS = '•€•‚ƒ„…†‡ˆ‰Š‹Œ•Ž••‘’“”•–—˜™š›œ•žŸ';
export const WIN_ANSI = namesOf(
  Array.from(ALL_CODES, code => WINDOWS[code - 127] ?? String.fromCharCode(code)),
);
/** Apple has put the euro into its table later, but not into that of the PDF format. */
export const MAC_ROMAN = namesOf(new TextDecoder('macintosh').decode(ALL_CODES));
MAC_ROMAN[127] = undefined;
MAC_ROMAN[219] = 'currency';

const LATIN_ACCENTS = words('grave acute circumflex tilde macron breve dotaccent dieresis');

/** The names that CFF fonts know without writing them down, by their number. */
export const CFF_STRINGS = [
  '.notdef',
  ...ASCII.map(name => ({ quotesingle: 'quoteright', grave: 'quoteleft' })[name] || name),
  ...words(`exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft
    guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet quotesinglbase
    quotedblbase quotedblright guillemotright ellipsis perthousand questiondown`),
  ...LATIN_ACCENTS,
  ...words(`ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi
    lslash oslash oe germandbls onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide
    brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior copyright
    Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis Egrave Iacute
    Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex
    Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave aring atilde ccedilla eacute
    ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve
    otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron
    exclamsmall Hungarumlautsmall dollaroldstyle dollarsuperior ampersandsmall Acutesmall parenleftsuperior
    parenrightsuperior twodotenleader onedotenleader zerooldstyle oneoldstyle twooldstyle threeoldstyle
    fouroldstyle fiveoldstyle sixoldstyle sevenoldstyle eightoldstyle nineoldstyle commasuperior
    threequartersemdash periodsuperior questionsmall asuperior bsuperior centsuperior dsuperior esuperior
    isuperior lsuperior msuperior nsuperior osuperior rsuperior ssuperior tsuperior ff ffi ffl parenleftinferior
    parenrightinferior Circumflexsmall hyphensuperior Gravesmall`),
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letter => letter + 'small'),
  ...words(`colonmonetary onefitted rupiah Tildesmall exclamdownsmall centoldstyle Lslashsmall Scaronsmall
    Zcaronsmall Dieresissmall Brevesmall Caronsmall Dotaccentsmall Macronsmall figuredash hypheninferior
    Ogoneksmall Ringsmall Cedillasmall questiondownsmall oneeighth threeeighths fiveeighths seveneighths onethird
    twothirds zerosuperior foursuperior fivesuperior sixsuperior sevensuperior eightsuperior ninesuperior
    zeroinferior oneinferior twoinferior threeinferior fourinferior fiveinferior sixinferior seveninferior
    eightinferior nineinferior centinferior dollarinferior periodinferior commainferior Agravesmall Aacutesmall
    Acircumflexsmall Atildesmall Adieresissmall Aringsmall AEsmall Ccedillasmall Egravesmall Eacutesmall
    Ecircumflexsmall Edieresissmall Igravesmall Iacutesmall Icircumflexsmall Idieresissmall Ethsmall Ntildesmall
    Ogravesmall Oacutesmall Ocircumflexsmall Otildesmall Odieresissmall OEsmall Oslashsmall Ugravesmall
    Uacutesmall Ucircumflexsmall Udieresissmall Yacutesmall Thornsmall Ydieresissmall
    001.000 001.001 001.002 001.003 Black Bold Book Light Medium Regular Roman Semibold`),
];

/** Codes above 126 that Adobe's standard encoding uses: runs of the names above, as [code, number, length]. */
const STANDARD_RUNS = [
  [32, 1, 95],
  [161, 96, 15],
  [177, 111, 4],
  [182, 115, 8],
  [191, 123, 1],
  [193, 124, 8],
  [202, 132, 2],
  [205, 134, 4],
  [225, 138, 1],
  [227, 139, 1],
  [232, 140, 4],
  [241, 144, 1],
  [245, 145, 1],
  [248, 146, 4],
];
export const STANDARD = Array(256).fill(undefined);
for (const [code, number, length] of STANDARD_RUNS)
  for (let i = 0; i < length; i++) STANDARD[code + i] = CFF_STRINGS[number + i];

/** The names of the first 258 glyphs in the "post" table of TrueType fonts. */
export const MAC_ORDER = [
  ...words('.notdef .null nonmarkingreturn'),
  ...ASCII,
  ...MAC_ROMAN.slice(128).map((name, i) => (i + 128 === 202 ? 'nonbreakingspace' : name)),
  ...words(`Lslash lslash Scaron scaron Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply
    onesuperior twosuperior threesuperior onehalf onequarter threequarters franc Gbreve gbreve Idotaccent
    Scedilla scedilla Cacute cacute Ccaron ccaron dcroat`),
];
