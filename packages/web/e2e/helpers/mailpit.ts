import { readFile } from "node:fs/promises";

import { SERVER_ENV_FILE } from "../serverEnv";

async function getMailpitBaseUrl() {
  try {
    const serverEnv = JSON.parse(await readFile(SERVER_ENV_FILE, "utf8")) as {
      mailpitBaseUrl: string;
    };
    return serverEnv.mailpitBaseUrl;
  } catch {
    return "http://localhost:8025";
  }
}

export async function getOtpFromEmail(
  email: string,
  timeoutMs: number = 10000,
): Promise<string> {
  const startTime = Date.now();
  const mailpitBaseUrl = await getMailpitBaseUrl();

  const fetchUrl = new URL(mailpitBaseUrl);
  fetchUrl.pathname = "/api/v1/search";
  fetchUrl.searchParams.set("query", `to:"${email}"`);

  while (Date.now() - startTime < timeoutMs) {
    const response = await fetch(fetchUrl.toString());
    if (!response.ok) {
      throw new Error(
        `Failed to fetch messages: ${response.status.toString()}`,
      );
    }
    const data = (await response.json()) as {
      messages: Array<{ ID: string }>;
    };
    const message = data.messages[0];
    if (message) {
      const contentResponse = await fetch(
        `${mailpitBaseUrl}/api/v1/message/${message.ID}`,
      );
      if (!contentResponse.ok) {
        throw new Error(
          `Failed to fetch message content: ${contentResponse.status.toString()}`,
        );
      }
      const content = (await contentResponse.json()) as { Text: string };
      const otpMatch = content.Text.match(/\b(\d{6})\b/);
      if (otpMatch?.[1]) {
        return otpMatch[1];
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `No OTP found in email to ${email} within ${timeoutMs.toString()}ms`,
  );
}
