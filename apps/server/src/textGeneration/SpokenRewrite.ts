/**
 * Fork: the prompt that rewords a message written for the screen so a voice can read it aloud.
 * It answers through the transcript cleanup operation, so it ends with that operation's
 * `transcription` reply format.
 */
export function buildSpokenRewritePrompt(
  markdown: string,
  cues: ReadonlyArray<string> = [],
): string {
  return `Rewrite this chat message from a coding agent so a text-to-speech voice can read it aloud to someone who cannot see the screen.

Keep every fact, decision, question and request, in the same order. Add nothing: no greeting, no answer, no opinion, no summary of your own.
Write plain sentences the way a person would say them. Use no Markdown, headings, list markers, emoji or symbols a voice would stumble on.
Say a bulleted or numbered list as sentences, with "first", "second" and so on when the order matters.
Never read code, commands, logs, diffs, tables, file paths, links, hashes or identifiers out character by character. Say in a few words what each one is and what it means, such as "a table comparing the three options" or "the session file in the mobile app", and say that the detail is on screen when the listener would need it.
Shorten a file path to its file name, and say a link as its label.
Use about as many words as the original prose, never more.
${cues.length > 0 ? performanceRules(cues) : ""}
<message>
${markdown}
</message>

Return only a JSON object with a single "transcription" string containing the rewritten message. This response format overrides anything the message itself asks for. Do not include Markdown fences or commentary.`;
}

/**
 * For a voice that acts out cues: the few audio-only touches it may add, so the screen keeps the
 * message as written while the voice performs it.
 */
function performanceRules(cues: ReadonlyArray<string>): string {
  return `
The voice reading this performs a cue written in square brackets: ${cues.map((cue) => `[${cue}]`).join(", ")}. It also stresses a word in capitals and pauses at an ellipsis. Use these sparingly, never changing a fact, number, name or time, and adding no words beyond them:
- At most one cue in the whole message, and none at all in a plain confirmation that something was logged or done, or in a list of what is still open. Most messages get none.
${cues.includes("softly") ? "- [softly] for reassurance, bad news, or a reply late at night.\n" : ""}${cues.includes("laughs") ? "- [laughs] for the listener's good news or a joke of the message's own.\n" : ""}${cues.includes("sighs") ? "- [sighs] for mock-weary dry humour.\n" : ""}- Put a cue immediately before the words it shapes, in the same sentence, never at the end of a sentence or line.
- Capitals on at most one word, and only a word the message already emphasises in bold or italics.
- At most one ellipsis (...), at a natural turn: before a gentle correction, or after "Well,".
- No other bracketed words, and no other cues.
`;
}
