import bcrypt from "bcryptjs";

export const minimumPasswordCharacters = 15;

export function passwordPolicyError(password: string, confirmation: string) {
  if (password !== confirmation) return "Passwords do not match.";
  if ([...password].length < minimumPasswordCharacters) return `Use at least ${minimumPasswordCharacters} characters.`;
  if (/[\u0000\uD800-\uDFFF]/u.test(password)) return "Use a password made of valid UTF-8 text without null characters.";
  if (bcrypt.truncates(password)) return "Use a password that fits in 72 UTF-8 bytes.";
  return null;
}
