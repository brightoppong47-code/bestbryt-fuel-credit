import { Email } from "@convex-dev/auth/providers/Email";

export const PasswordReset = Email({
  id: "resend-password-reset",
  name: "BESTBRYT Password Recovery",
  from: "BESTBRYT Fuel <no-reply@mail.bestbrytventures.com>",
  maxAge: 60 * 10,
  async sendVerificationRequest({ identifier, token }) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new Error("Password recovery is not configured.");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "BESTBRYT Fuel <no-reply@mail.bestbrytventures.com>",
        to: [identifier],
        subject: "BESTBRYT Fuel - Password Reset",
        text: `Your password reset code is: ${token}\n\nThis code expires in 10 minutes.\nDo not share this code with anyone.\nIf you did not request a password reset, ignore this email.\n\nBESTBRYT FUEL VENTURES`,
      }),
    });
    if (!response.ok) throw new Error("Unable to send password reset email.");
  },
});
