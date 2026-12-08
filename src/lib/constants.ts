/**
 * Length of every emailed code, and of the boxes that take it: the one place it is set, so the
 * two cannot drift apart. Six, not the seven the design drew (Joseph, 8 Dec 2026): a seven-digit
 * number reads as a local phone number (123-4567), so phone mail apps turned it into a call link
 * and code autofill on iOS and Android, built around six digits, offered the wrong thing.
 */
export const OTP_LENGTH_PUBLIC = 6;
