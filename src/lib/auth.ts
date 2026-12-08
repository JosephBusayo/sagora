import "server-only";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { siteUrl } from "./site";
import { authConnection } from "./db";
import { notify } from "./outbox";
import { OTP_LENGTH_PUBLIC } from "./constants";

/** Length of every emailed code: set once, in lib/constants, which the boxes read too. */
export const OTP_LENGTH = OTP_LENGTH_PUBLIC;
/** Codes expire after 10 minutes and allow 5 wrong tries. */
const OTP_TTL_SECONDS = 600;

const SUBJECTS = {
  "email-verification": "Confirm your Sagora email",
  "forget-password": "Reset your Sagora password",
  "sign-in": "Your Sagora sign-in code",
  "change-email": "Confirm your new Sagora email",
} as const;

export const auth = betterAuth({
  appName: "Sagora",
  baseURL: siteUrl(),
  secret: process.env.BETTER_AUTH_SECRET,
  // Whichever driver lib/db.ts chose: a `pg` Pool when DATABASE_URL is set, Node's SQLite
  // otherwise. Better Auth takes either and manages its own four tables.
  database: authConnection,

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    // Unverified accounts cannot sign in, so they cannot reach setup.
    requireEmailVerification: true,
    autoSignIn: false,
    // "Reset access while another browser is signed in; the old session must fail."
    revokeSessionsOnPasswordReset: true,
  },

  emailVerification: {
    // Sign in right after the code is accepted, so setup can resume.
    autoSignInAfterVerification: true,
  },

  user: {
    additionalFields: {
      // Provided at sign-up (provider form). Normalised to +232XXXXXXXX before saving.
      phone: { type: "string", required: false, input: true },
      businessName: { type: "string", required: false, input: true },
      // Never settable from the client. Farmer accounts will be added in a later stage.
      role: { type: "string", required: false, defaultValue: "provider", input: false },
      // Staff only. Gates the finance desk — preparing and approving payouts and refunds. Defaults
      // to true so every existing staff account keeps working the day this ships; an admin narrows
      // it per person once Sagora names who actually sits at the finance desk (WAITING-ON #9).
      financeAccess: { type: "boolean", required: false, defaultValue: true, input: false },
    },
  },

  // Who signed in and when, for the admin Analytics screen. Loaded when needed rather than
  // imported, because analytics reaches the outbox and this file is loaded by nearly everything.
  databaseHooks: {
    session: {
      create: {
        after: async (session) => {
          try {
            const { recordSignIn } = await import("./analytics");
            await recordSignIn(session.userId, (session as { userAgent?: string | null }).userAgent);
          } catch {
            // Never let the record of a sign-in stop the sign-in.
          }
        },
      },
    },
  },

  plugins: [
    emailOTP({
      otpLength: OTP_LENGTH,
      expiresIn: OTP_TTL_SECONDS,
      allowedAttempts: 5,
      storeOTP: "hashed",
      sendVerificationOnSignUp: true,
      overrideDefaultEmailVerification: true,
      rateLimit: { window: 60, max: 3 },
      // Settings > Account > Change email: the code goes to the new address, and only once it
      // is entered does the email change. The current password is checked before any code is sent.
      changeEmail: { enabled: true },
      async sendVerificationOTP({ email, otp, type }) {
        // Saved to the outbox, which then sends. Sign-up never fails because email did.
        await notify({
          kind: `otp.${type}`,
          to: email,
          subject: SUBJECTS[type],
          text:
            `Your Sagora code is ${otp}\n\n` +
            `It expires in ${OTP_TTL_SECONDS / 60} minutes. ` +
            `If you did not ask for this, you can ignore this email.`,
        });
      },
    }),
    nextCookies(), // keep last: lets server actions set the session cookie
  ],
});

export type Session = typeof auth.$Infer.Session;
