import { SendEmailCommand, SESClient } from "@aws-sdk/client-ses";
import { createTransport, type Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import React, { type ReactElement } from "react";
import { render, toPlainText } from "react-email";

type SendEmailArgs = {
  from: string;
  to: string;
  subject: string;
  body: ReactElement | { html: string; text: string };
};

export class EmailAdapter {
  private readonly ses: SESClient | undefined;
  private readonly transporter:
    | Transporter<SMTPTransport.SentMessageInfo>
    | undefined;

  public constructor(options: { connectionUrl: string }) {
    const connectionUrl = new URL(options.connectionUrl);

    if (connectionUrl.protocol === "ses:") {
      this.ses = new SESClient({ region: connectionUrl.hostname });
    } else {
      this.transporter = createTransport(options.connectionUrl);
    }
  }

  public async sendEmail(args: SendEmailArgs): Promise<string> {
    const { html, text } = React.isValidElement(args.body)
      ? await renderBody(args.body)
      : args.body;

    if (this.ses) {
      const command = new SendEmailCommand({
        Source: args.from,
        Destination: {
          ToAddresses: [args.to],
        },
        Message: {
          // SES defaults each Content to 7-bit ASCII.
          Subject: { Data: args.subject, Charset: "UTF-8" },
          Body: {
            Text: { Data: text, Charset: "UTF-8" },
            Html: { Data: html, Charset: "UTF-8" },
          },
        },
      });
      const result = await this.ses.send(command);
      if (!result.MessageId) {
        throw new Error("Result has no MessageId");
      }
      return result.MessageId;
    }

    if (!this.transporter) {
      throw new Error("No email transport configured");
    }

    const result = await this.transporter.sendMail({
      from: args.from,
      to: args.to,
      subject: args.subject,
      html,
      text,
    });

    return result.messageId;
  }
}

async function renderBody(body: ReactElement) {
  const html = await render(body);
  return { html, text: toPlainText(html) };
}
