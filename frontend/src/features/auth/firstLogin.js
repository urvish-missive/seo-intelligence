// frontend/src/features/auth/firstLogin.js
// Keeps the password just typed on the login page in memory only (never stored),
// so the "choose your password" screen doesn't ask for the temporary one again.
// Lost on page reload, in which case the screen simply asks for it.

let pending = null;

export function rememberLoginPassword(password) {
  pending = password ? { password, at: Date.now() } : null;
}

// Non-destructive (React may render twice); expires after 10 minutes
export function peekLoginPassword() {
  if (!pending || Date.now() - pending.at > 10 * 60 * 1000) return null;
  return pending.password;
}

export function forgetLoginPassword() {
  pending = null;
}
