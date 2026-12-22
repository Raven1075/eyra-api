import { env } from "../config/env.js";

export async function sendAccountEmail(to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (env.NODE_ENV === "production") {
      throw new Error("Email delivery is not configured");
    }
    console.info(`[development email] To: ${to}; Subject: ${subject}`);
    console.info(html);
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html })
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error("Email provider rejected message", response.status, detail);
    throw new Error("Unable to deliver account email");
  }
}
