// The words on the chat screen (R-016). Pure: no page access. Everything shown is text.

export const CHAT_MODE_WORDS = Object.freeze({
  demo: 'Updates and questions are handled by the free demo model: nothing leaves this machine.',
  anthropic: "Updates and questions are handled by Anthropic's model: what you type, and the notes you can read (yours and your circles'), are sent to Anthropic and are not anonymised.",
});
export const CHAT_MODE_UNKNOWN = 'Could not tell which model handles your updates.';
export const CHAT_MODE_LOADING = 'Checking which model handles your updates…';
export const CIRCLE_VISIBLE = 'Everyone in this circle can read what is added here, and it cannot be taken back.';
/** The same two lines for a circle whose members see only their own entries (R-030): to whoever runs it, and to a member. */
export const CIRCLE_VISIBLE_ORGANISER = 'Members of this circle see only what is for everyone and what is about them. After Send you check who will see each fact, and then it is recorded.';
export const CIRCLE_VISIBLE_MEMBER = 'You see what the organisers share with everyone and what is about your own entry. Other members do not see yours.';
export const CIRCLE_ORGANISERS_ADD = 'Only the organisers add updates here. You can type /help for your lists, such as /payments.';
export const CIRCLE_READ_ONLY = 'You can read this circle but not add to it. You can type /help for its lists, such as /tasks.';
export const CHAT_EMPTY_HINT = 'Type an update to record it, or a question to ask CaCi.';

/** The notice about which model is used, from the chat session's mode state. */
export function chatModeNotice(mode) {
  if (mode && mode.status === 'known' && Object.hasOwn(CHAT_MODE_WORDS, mode.value)) return CHAT_MODE_WORDS[mode.value];
  if (mode && mode.status === 'loading') return CHAT_MODE_LOADING;
  return CHAT_MODE_UNKNOWN;
}

/** The class of a message in the thread: the person's on one side, CaCi's on the other. */
export const messageClass = (message) => (message && message.from === 'me' ? 'msg me' : message && message.kind === 'error' ? 'msg cacci problem' : 'msg cacci');
