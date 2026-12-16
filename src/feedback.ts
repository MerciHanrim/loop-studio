// The in-app feedback channel — the project's GitHub Discussions, linked from
// the Help menu (added after a request on the DCInside promo thread for an
// in-app feedback channel). It replaced the English-language Tally form
// (itself moved from Typeform in 2026-09) on 2026-12-16; the label now names GitHub in every
// language instead of saying the form is in English (`tour.help.feedback` /
// `tour.help.feedbackAria`).
//
// Opened in a new tab with `rel="noreferrer noopener"`, so the referring URL is
// not sent and the new tab gets no `window.opener` handle. Loop Studio does NOT
// attach model content, document data, user identifiers, or current-page
// information to this URL — it is a fixed link with no query string. (Opening
// any external site still exposes normal connection metadata, e.g. IP and
// user-agent, to that site.)
//
// Single source of truth: both the desktop Help menu and the mobile Help
// sub-sheet import this.
export const FEEDBACK_URL = 'https://github.com/MerciHanrim/loop-studio/discussions'
