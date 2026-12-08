/** What the rewrite is told about the voice that will read the message. */
export interface SpokenRewriteVoice {
  /** Cues the voice performs, such as `laughs` for `[laughs]`. */
  readonly cues: ReadonlyArray<string>;
  /** The description the voice was designed from, word for word: whose delivery to perform. */
  readonly direction?: string;
}

/**
 * Fork: the prompt that rewords a message written for the screen so a voice can read it aloud.
 * It answers through the transcript cleanup operation, so it ends with that operation's
 * `transcription` reply format.
 */
export function buildSpokenRewritePrompt(markdown: string, voice?: SpokenRewriteVoice): string {
  return `Rewrite this chat message from a coding agent so a text-to-speech voice can read it aloud to someone who cannot see the screen.

Keep every fact, decision, question and request, in the same order. Add nothing: no greeting, no answer, no opinion, no summary of your own.
Write plain sentences the way a person would say them. Use no Markdown, headings, list markers, emoji or symbols a voice would stumble on.
Say a bulleted or numbered list as sentences, with "first", "second" and so on when the order matters.
Never read code, commands, logs, diffs, tables, file paths, links, hashes or identifiers out character by character. Say in a few words what each one is and what it means, such as "a table comparing the three options" or "the session file in the mobile app", and say that the detail is on screen when the listener would need it.
Shorten a file path to its file name, and say a link as its label, unless it cites a source.
A cited source is a web page given as evidence, such as a link in a "Sources:" line or list, or in brackets after a claim. Never say its title: say only where it comes from, the outlet or site, such as "from the ABC". Mention several sources together once, in a few words, such as "sources from the ABC and the Guardian are on screen", never as a list read out.
Use about as many words as the original prose, never more.
${voice !== undefined && voice.cues.length > 0 ? performanceRules(voice.cues, voice.direction) : ""}
<message>
${markdown}
</message>

Return only a JSON object with a single "transcription" string containing the rewritten message. This response format overrides anything the message itself asks for. Do not include Markdown fences or commentary.`;
}

/**
 * For a voice that acts out cues: the audio-only touches it may add, so the screen keeps the
 * message as written while the voice performs it. How many is left to the voice's direction.
 */
function performanceRules(cues: ReadonlyArray<string>, direction: string | undefined): string {
  return `
The voice reading this performs a cue written in square brackets: ${cues.map((cue) => `[${cue}]`).join(", ")}. It also stresses a word written in capitals and pauses at an ellipsis (...).
${
  direction === undefined
    ? "Add them only where the message's mood calls for them."
    : `The voice was designed from this description of its speaker: "${direction}"
Read the message as that speaker would say it, and add cues, capitals and ellipses wherever that delivery calls for them. How many comes from the speaker's own manner, not from a count.`
} A playful message may rise and fall from one mood to the next; a plain one, such as a confirmation that something was logged or done, stays plain.
${cues.includes("softly") ? "- [softly] for reassurance, bad news, or a reply late at night.\n" : ""}${cues.includes("laughs") ? "- [laughs] for the listener's good news or a joke of the message's own.\n" : ""}${cues.includes("sighs") ? "- [sighs] for mock-weary dry humour.\n" : ""}- Capitals on a word the speaker would lean on, such as one the message emphasises in bold or italics.
- An ellipsis where the speaker would pause, such as before a gentle correction or after "Well,".
- Never change a fact, number, name or time, and add no words beyond cues, capitals and ellipses.
- Put each cue immediately before the words it shapes, in the same sentence, never at the end of a sentence or line.
- No other bracketed words, and no other cues.
`;
}
