/**
 * Fork: turns English prose into the words a voice should say. Speech models guess at digits,
 * times and symbols, and guess differently per voice, so nothing but plain words reaches one:
 * links and directory paths are named, numbers, times, dates and amounts are spelled out, and
 * symbols are worded or dropped.
 */

import { keepSpeechCues } from "@t3tools/shared/speech";

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", " thousand", " million", " billion", " trillion"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const IRREGULAR_ORDINALS: Record<string, string> = {
  one: "first",
  two: "second",
  three: "third",
  five: "fifth",
  eight: "eighth",
  nine: "ninth",
  twelve: "twelfth",
};
const UNITS: Record<string, readonly [singular: string, plural: string]> = {
  KB: ["kilobyte", "kilobytes"],
  kB: ["kilobyte", "kilobytes"],
  MB: ["megabyte", "megabytes"],
  GB: ["gigabyte", "gigabytes"],
  TB: ["terabyte", "terabytes"],
  ms: ["millisecond", "milliseconds"],
  s: ["second", "seconds"],
  sec: ["second", "seconds"],
  secs: ["second", "seconds"],
  min: ["minute", "minutes"],
  mins: ["minute", "minutes"],
  h: ["hour", "hours"],
  hr: ["hour", "hours"],
  hrs: ["hour", "hours"],
  px: ["pixel", "pixels"],
  Hz: ["hertz", "hertz"],
  kHz: ["kilohertz", "kilohertz"],
  MHz: ["megahertz", "megahertz"],
  kbps: ["kilobit per second", "kilobits per second"],
  Mbps: ["megabit per second", "megabits per second"],
  fps: ["frame per second", "frames per second"],
  x: ["times", "times"],
  "×": ["times", "times"],
  k: ["thousand", "thousand"],
  K: ["thousand", "thousand"],
  M: ["million", "million"],
  B: ["billion", "billion"],
  bn: ["billion", "billion"],
};
const CURRENCIES: Record<string, readonly [unit: string, units: string, cent: string]> = {
  $: ["dollar", "dollars", "cent"],
  "£": ["pound", "pounds", "pence"],
  "€": ["euro", "euros", "cent"],
};
const MAGNITUDES: Record<string, string> = {
  k: "thousand",
  K: "thousand",
  thousand: "thousand",
  m: "million",
  M: "million",
  million: "million",
  b: "billion",
  B: "billion",
  bn: "billion",
  billion: "billion",
};
/** File endings worth saying as "name dot ending"; anything else after a dot is left to prose. */
const FILE_ENDINGS =
  "md|txt|json|jsonl|yaml|yml|toml|ts|tsx|js|jsx|mjs|cjs|py|rb|rs|go|swift|kt|java|c|h|cpp|cs|sh|html|css|scss|sql|png|jpg|jpeg|gif|svg|webp|pdf|csv|xml|log|lock|env|wav|mp3|mp4|m4a|mov|zip|gz|gguf|wasm|plist|ipa|apk|dmg|exe|db|sqlite";
const DOMAIN_ENDINGS = "com|org|net|io|dev|ai|app|co|au|uk|codes|sh|gov|edu";
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

function underThousand(value: number): string {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const tail =
    rest === 0
      ? ""
      : rest < 20
        ? ONES[rest]!
        : `${TENS[Math.floor(rest / 10)]}${rest % 10 === 0 ? "" : `-${ONES[rest % 10]}`}`;
  if (hundreds === 0) return tail;
  return `${ONES[hundreds]} hundred${tail === "" ? "" : ` and ${tail}`}`;
}

function digitByDigit(digits: string): string {
  return [...digits].map((digit) => ONES[Number(digit)]).join(" ");
}

/** A whole number in words, British style: "one hundred and forty-eight". */
export function cardinal(digits: string): string {
  const whole = digits.replace(/^0+(?=\d)/, "");
  if (whole.length > 15) return digitByDigit(whole);
  if (/^0*$/.test(whole)) return "zero";
  const groups: number[] = [];
  for (let end = whole.length; end > 0; end -= 3) {
    groups.unshift(Number(whole.slice(Math.max(0, end - 3), end)));
  }
  const words: string[] = [];
  groups.forEach((group, index) => {
    if (group === 0) return;
    const last = index === groups.length - 1;
    const text = underThousand(group);
    // "one thousand and five": the last group joins with "and" when it has no hundreds.
    words.push(last && words.length > 0 && group < 100 ? `and ${text}` : text);
    words[words.length - 1] += SCALES[groups.length - 1 - index]!;
  });
  return words.join(" ");
}

function ordinal(digits: string): string {
  const words = cardinal(digits);
  const split = Math.max(words.lastIndexOf(" "), words.lastIndexOf("-")) + 1;
  const last = words.slice(split);
  const irregular = IRREGULAR_ORDINALS[last];
  const ending = irregular ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return words.slice(0, split) + ending;
}

/** A number as written, commas and decimals included: "1,204.50" is "one thousand two hundred and four point five zero". */
function spokenNumber(written: string): string {
  const [whole = "0", fraction] = written.replaceAll(",", "").split(".");
  return fraction === undefined
    ? cardinal(whole)
    : `${cardinal(whole)} point ${digitByDigit(fraction)}`;
}

function spokenYear(year: number): string {
  if (year < 1100 || year > 2099) return cardinal(String(year));
  if (year >= 2000 && year < 2010) return cardinal(String(year));
  const tail = year % 100;
  return `${underThousand(Math.floor(year / 100))} ${
    tail === 0 ? "hundred" : tail < 10 ? `oh ${ONES[tail]}` : underThousand(tail)
  }`;
}

function dayPart(hour24: number): string {
  if (hour24 < 1) return "at night";
  if (hour24 < 12) return "in the morning";
  if (hour24 < 17) return "in the afternoon";
  return hour24 < 21 ? "in the evening" : "at night";
}

function spokenTime(hour: number, minute: number, meridiem: "am" | "pm" | null): string | null {
  if (minute > 59 || hour > 23 || (meridiem !== null && (hour < 1 || hour > 12))) return null;
  const hour24 = meridiem === null ? hour : (hour % 12) + (meridiem === "pm" ? 12 : 0);
  const hourWords = cardinal(String(hour24 % 12 === 0 ? 12 : hour24 % 12));
  const minuteWords =
    minute === 0 ? "" : minute < 10 ? ` oh ${ONES[minute]}` : ` ${underThousand(minute)}`;
  return `${hourWords}${minuteWords}`;
}

function spokenDate(year: number, month: number, day: number): string | null {
  const name = MONTHS[month - 1];
  if (name === undefined || day < 1 || day > 31) return null;
  return `the ${ordinal(String(day))} of ${name} ${spokenYear(year)}`;
}

function spokenMoney(
  symbol: string,
  whole: string,
  fraction: string | undefined,
  magnitude: string | undefined,
): string {
  const [unit, units, cent] = CURRENCIES[symbol]!;
  const amount = whole.replaceAll(",", "");
  if (magnitude !== undefined) {
    const number = fraction === undefined ? amount : `${amount}.${fraction}`;
    return `${spokenNumber(number)} ${MAGNITUDES[magnitude]} ${units}`;
  }
  if (fraction !== undefined && fraction.length !== 2) {
    return `${spokenNumber(`${amount}.${fraction}`)} ${units}`;
  }
  const cents = Number(fraction ?? "0");
  const main = `${cardinal(amount)} ${Number(amount) === 1 ? unit : units}`;
  if (cents === 0) return main;
  const small = `${underThousand(cents)} ${cent === "cent" && cents !== 1 ? "cents" : cent}`;
  return Number(amount) === 0 ? small : `${main} and ${small}`;
}

function spokenHost(host: string): string {
  return host.replace(/^www\./i, "").replaceAll(".", " dot ");
}

/** Whether what follows a replaced abbreviation starts a new sentence, so its full stop is kept. */
function endsSentence(after: string): boolean {
  return /^\s*(?:$|\n|[A-Z"'(])/.test(after);
}

type Rule = readonly [pattern: RegExp, replace: (...match: string[]) => string];

const month = MONTHS.map((name) => `${name}|${name.slice(0, 3)}`).join("|");
// Only an abbreviation ("Dec.") owns a dot; after a full name it is the sentence's full stop.
const monthDot = String.raw`(?<=\b(?:${MONTHS.filter((name) => name.length > 3)
  .map((name) => name.slice(0, 3))
  .join("|")}))\.`;
const monthName = (written: string) =>
  MONTHS.find((name) => name.toLowerCase().startsWith(written.slice(0, 3).toLowerCase()))!;

// Applied in order: each rule sees the output of the ones before it, so the specific readings
// (a time, a date, an amount of money) claim their digits before the plain-number rule does.
const RULES: ReadonlyArray<Rule> = [
  [/\p{Extended_Pictographic}️?/gu, () => " "],
  [/https?:\/\/(?:www\.)?([^\s/?#)\]]+)[^\s)\]]*/gi, (_, host) => `a link to ${spokenHost(host!)}`],
  [/\b([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)\b/g, (_, name, host) => `${name} at ${spokenHost(host!)}`],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, () => "an ID"],
  // A directory path is noise to a listener: only its last part is said.
  [
    /(?<![\w/])(?:~|\.{1,2})?(?:\/[\w@.+-]+){2,}\/?(?::\d+(?::\d+)?)?|(?<![\w/])[\w@.+-]+(?:\/[\w@.+-]+){2,}(?::\d+(?::\d+)?)?/g,
    (path) =>
      path
        .replace(/:\d+(?::\d+)?$/, "")
        .split("/")
        .findLast((part) => part.length > 0) ?? "",
  ],
  [
    /\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?(?!\d)/g,
    (written, year, monthNumber, day, hour, minute, zone) => {
      const date = spokenDate(Number(year), Number(monthNumber), Number(day));
      if (date === null) return written;
      if (hour === undefined) return date;
      const time = spokenTime(Number(hour), Number(minute), null);
      if (time === null) return date;
      return `${date} at ${time} ${dayPart(Number(hour))}${zone === "Z" ? " UTC" : ""}`;
    },
  ],
  [
    /\b(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([ap])\.?m\b\.?)?(Z\b)?/gi,
    (written, hour, minute, meridiem, zone, offset, whole) => {
      const half = meridiem === undefined ? null : meridiem.toLowerCase() === "a" ? "am" : "pm";
      const time = spokenTime(Number(hour), Number(minute), half);
      if (time === null) return written;
      const after = String(whole).slice(Number(offset) + written.length);
      // Without a.m. or p.m., only a twenty-four hour time says which half of the day it is.
      const clock24 = half === null && (hour!.length === 2 || Number(hour) > 12);
      const part =
        half === null
          ? clock24
            ? ` ${dayPart(Number(hour))}`
            : ""
          : ` ${dayPart((Number(hour) % 12) + (half === "pm" ? 12 : 0))}`;
      const stop = written.endsWith(".") && endsSentence(after) ? "." : "";
      return `${time}${part}${zone === undefined ? "" : " UTC"}${stop}`;
    },
  ],
  [
    /\b(\d{1,2})\s*([ap])\.?m\b\.?/gi,
    (written, hour, meridiem, offset, whole) => {
      const half = meridiem!.toLowerCase() === "a" ? "am" : "pm";
      const time = spokenTime(Number(hour), 0, half);
      if (time === null) return written;
      const after = String(whole).slice(Number(offset) + written.length);
      const part = dayPart((Number(hour) % 12) + (half === "pm" ? 12 : 0));
      return `${time} ${part}${written.endsWith(".") && endsSentence(after) ? "." : ""}`;
    },
  ],
  [
    new RegExp(
      String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${month})\b(${monthDot})?(?:,?\s+(\d{4})\b)?`,
      "g",
    ),
    (written, day, name, dot, year, offset, whole) => {
      const after = String(whole).slice(Number(offset) + written!.length);
      const stop = dot !== undefined && year === undefined && endsSentence(after) ? "." : "";
      return `the ${ordinal(day!)} of ${monthName(name!)}${year === undefined ? "" : ` ${spokenYear(Number(year))}`}${stop}`;
    },
  ],
  [
    new RegExp(
      String.raw`\b(${month})\b(?:${monthDot})?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?![:.]\d)(?:,?\s+(\d{4})\b)?`,
      "g",
    ),
    (_, name, day, year) =>
      `${monthName(name!)} the ${ordinal(day!)}${year === undefined ? "" : ` ${spokenYear(Number(year))}`}`,
  ],
  [
    new RegExp(String.raw`\b(${month})\b(?:${monthDot})?\s+((?:19|20)\d{2})\b`, "g"),
    (_, name, year) => `${monthName(name!)} ${spokenYear(Number(year))}`,
  ],
  [
    /\b(in|since|by|from|until|during|before|after)\s+((?:19|20)\d{2})\b(?![,.]\d|\s*(?:%|[A-Za-z]{1,4}\b))/g,
    (_, word, year) => `${word} ${spokenYear(Number(year))}`,
  ],
  [/[≈~]\s?(?=[$£€]?\d)/g, () => "about "],
  [
    /(?:\b(?:US|AU|A|NZ|C))?([$£€])\s?(\d[\d,]*)(?:\.(\d+))?(?:\s?(k|K|m|M|b|B|bn|thousand|million|billion)\b)?/g,
    (_, symbol, whole, fraction, magnitude) => spokenMoney(symbol!, whole!, fraction, magnitude),
  ],
  [new RegExp(String.raw`(${NUMBER})\s?%`, "g"), (_, number) => `${spokenNumber(number!)} percent`],
  [/\b24\/7\b/g, () => "twenty-four seven"],
  [
    /\b(\d+)h\s?(\d+)m(?:in)?\b|\b(\d+)m(?:in)?\s?(\d+)s\b/g,
    (_, hours, minutes, minutesOnly, seconds) =>
      hours === undefined
        ? `${cardinal(minutesOnly!)} minutes and ${cardinal(seconds!)} seconds`
        : `${cardinal(hours)} hours and ${cardinal(minutes!)} minutes`,
  ],
  [
    /\bv(\d+(?:\.\d+)*)\b/g,
    (_, version) => `version ${version!.split(".").map(cardinal).join(" point ")}`,
  ],
  [/\b\d+(?:\.\d+){2,}\b/g, (version) => version.split(".").map(cardinal).join(" point ")],
  [/\b(\d+)(?:st|nd|rd|th)\b/g, (_, number) => ordinal(number!)],
  [
    new RegExp(
      String.raw`(?<![\w.])(${NUMBER})\s?(${Object.keys(UNITS)
        .toSorted((left, right) => right.length - left.length)
        .join("|")})(?![\w])`,
      "g",
    ),
    (_, number, unit) => {
      const [singular, plural] = UNITS[unit!]!;
      return `${spokenNumber(number!)} ${Number(number!.replaceAll(",", "")) === 1 ? singular : plural}`;
    },
  ],
  [/#(\d+)\b/g, (_, number) => `number ${cardinal(number!)}`],
  [
    new RegExp(String.raw`(?<![\w.,/])(\d+)\s?\/\s?(\d+)(?![\w/])`, "g"),
    (_, part, total) => `${cardinal(part!)} out of ${cardinal(total!)}`,
  ],
  [
    // oxlint-disable-next-line t3code/no-em-dash-copy -- matches the dashes a reply writes a range with
    new RegExp(String.raw`(?<![\w.,-])(${NUMBER})\s?[-\u2013\u2014]\s?(${NUMBER})(?![\w-])`, "g"),
    (_, from, to) => `${spokenNumber(from!)} to ${spokenNumber(to!)}`,
  ],
  [/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, () => "an ID"],
  [/(?<![\w.])[-−](?=\d)/g, () => "minus "],
  [new RegExp(NUMBER, "g"), (number) => ` ${spokenNumber(number)} `],
  [
    new RegExp(String.raw`\b([\w-]+(?:\.[\w-]+)*)\.(${DOMAIN_ENDINGS})\b(?!\.\w)`, "g"),
    (_, name, ending) => `${spokenHost(name!)} dot ${ending}`,
  ],
  [
    new RegExp(String.raw`([\w-]+)\.(${FILE_ENDINGS})\b(?!\.\w)`, "gi"),
    (_, name, ending) => `${name} dot ${ending}`,
  ],
  [/\be\.g\.,?/gi, () => "for example,"],
  [/\bi\.e\.,?/gi, () => "that is,"],
  [
    /\betc\.(?=(\s*)(.?))/gi,
    (_, space, next) => (next === "" || /[A-Z]/.test(next!) ? "et cetera." : "et cetera"),
  ],
  [/\bvs\.?(?=\s)/gi, () => "versus"],
  [/\bw\/o\b/gi, () => "without"],
  [/\bw\/(?=\s|\w)/gi, () => "with "],
  [/\s*(?:→|⇒|->|=>)\s*/g, () => ", then "],
  [/\s*≈\s*/g, () => " about "],
  [/\s*(?:≥|>=)\s*/g, () => " at least "],
  [/\s*(?:≤|<=)\s*/g, () => " at most "],
  [
    /\s*<\s*(?=(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|[a-z]+ty|[a-z]+teen|eleven|twelve)\b)/g,
    () => " under ",
  ],
  [
    /\s*>\s*(?=(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|[a-z]+ty|[a-z]+teen|eleven|twelve)\b)/g,
    () => " over ",
  ],
  [/\s*&\s*/g, () => " and "],
  [/\s+\+\s+|(?<=[a-z])\+(?=[a-z])/g, () => " plus "],
  [/\s+=\s+/g, () => " equals "],
  [/\s*°\s*/g, () => " degrees "],
  [/\s+[×x]\s+(?=[a-z])/g, () => " by "],
  [
    /\s?\/\s?(s|sec|min|h|hr|hour|day|week|month|year)\b/g,
    (_, unit) =>
      ` per ${{ s: "second", sec: "second", min: "minute", h: "hour", hr: "hour" }[unit!] ?? unit}`,
  ],
  [/\b([A-Z]{1,4})\/([A-Z]{1,4})\b/g, (_, left, right) => `${left} ${right}`],
  [/\b([A-Za-z]{2,})\/([A-Za-z]{2,})\b/g, (_, left, right) => `${left} or ${right}`],
  [/(?<=\w)_+(?=\w)/g, () => " "],
  [/\s+[—–]\s+|—/g, () => ", "],
  [/\s*[•·|]\s*/g, () => ", "],
  [/(?<![\w])@(?=\w)/g, () => ""],
  [/[*_`~^\\#<>{}[\]|=$]|(?<!\w)\/|\/(?!\w)/g, () => " "],
];

/** What a voice's catalog entry says it does beyond reading plain words. */
export interface SpokenVoice {
  /** Cues it performs, such as `laughs` for `[laughs]`. Every other cue is removed. */
  readonly cues?: ReadonlyArray<string>;
  /** Says a minutes-and-seconds hold, such as "plank 1:24", as a duration rather than a time. */
  readonly durations?: boolean;
  /** Whole words it says wrong, each with a spelling it says right. */
  readonly respellings?: Readonly<Record<string, string>>;
}

/** Stands in for a kept cue while the rules run, as no rule reads a private-use character. */
const CUE_MARK = "\uE000";
const KEPT_CUE = /\[[a-z][a-z ]{0,30}\]/g;
const HOLD =
  /\b(planks?|held|holds?|holding)\s+(for\s+)?(\d{1,2}):([0-5]\d)\b(?!:|\s*[ap]\.?m\b)/gi;

function spokenDuration(minutes: number, seconds: number): string {
  const minuteWords =
    minutes === 0 ? "" : `${cardinal(String(minutes))} minute${minutes === 1 ? "" : "s"}`;
  if (seconds === 0) return minuteWords || "zero seconds";
  return minutes === 0
    ? `${cardinal(String(seconds))} seconds`
    : `${minuteWords} ${cardinal(String(seconds))}`;
}

/**
 * English prose as the words a voice should say. Line breaks survive: they mark its sentences.
 * Cues stay only where `voice` performs them, and never at the end of a line, where they would
 * shape nothing.
 */
export function toSpokenForm(text: string, voice: SpokenVoice = {}): string {
  const cues: string[] = [];
  let spoken = keepSpeechCues(text.normalize("NFC").replace(/\u00A0/g, " "), voice.cues).replace(
    KEPT_CUE,
    (cue) => {
      cues.push(cue);
      return ` ${CUE_MARK} `;
    },
  );
  for (const [word, spelling] of Object.entries(voice.respellings ?? {})) {
    spoken = spoken.replace(new RegExp(String.raw`\b${word}\b`, "gi"), spelling);
  }
  if (voice.durations) {
    spoken = spoken.replace(
      HOLD,
      (_, hold: string, isFor: string | undefined, minutes: string, seconds: string) =>
        `${hold}${isFor ? " for" : ","} ${spokenDuration(Number(minutes), Number(seconds))}`,
    );
  }
  for (const [pattern, replace] of RULES) {
    spoken = spoken.replace(pattern, (...match) => replace(...(match as string[])));
  }
  let cue = 0;
  return spoken
    .replace(new RegExp(CUE_MARK, "g"), () => cues[cue++]!)
    .split("\n")
    .map((line) =>
      line
        .replace(/\s+/g, " ")
        .replace(/\s+([,.;:!?)])/g, "$1")
        .replace(/([(])\s+/g, "$1")
        .replace(/,(?:\s*,)+/g, ",")
        .replace(/^[\s,;:]+/, "")
        .replace(/\s*\[[a-z][a-z ]*\]([,.;:!?]*)\s*$/, "$1")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join("\n");
}
