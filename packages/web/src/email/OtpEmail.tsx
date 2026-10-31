import { type I18n, setupI18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  pixelBasedPreset,
  Preview as EmailPreview,
  Section,
  Tailwind,
  Text,
} from "react-email";

export function OtpEmail(props: { baseUrl: string; otp: string; i18n: I18n }) {
  const productName = props.i18n._(msg`Agent Orchestrator`);

  return (
    <I18nProvider i18n={props.i18n}>
      <Html>
        <Head />
        <Tailwind config={{ presets: [pixelBasedPreset] }}>
          <Body className="bg-white font-sans text-[#404040]">
            <EmailPreview>
              {props.i18n._(msg`Your sign-in code for Agent Orchestrator`)}
            </EmailPreview>
            <Container className="mx-auto max-w-[560px] px-6 py-[32px]">
              <Img
                src={`${props.baseUrl}/logo.png`}
                alt={productName}
                width="40"
                height="40"
              />
              <Heading className="mt-[24px] mb-0 text-[24px] font-semibold text-[#171717]">
                {props.i18n._(msg`Your sign-in code for Agent Orchestrator`)}
              </Heading>
              <Text className="mt-[8px] text-[16px]">
                {props.i18n._(msg`Enter this code to finish signing in.`)}
              </Text>
              <Section className="my-[24px] rounded-md border border-solid border-[#e5e5e5] px-6 py-5 text-center">
                <Text className="m-0 font-mono text-[32px] font-semibold tracking-[0.3em] text-[#171717]">
                  {props.otp}
                </Text>
              </Section>
              <Text className="text-[14px]">
                {props.i18n._(
                  msg`This code will only be valid for the next 5 minutes. If it expires, request a new code from the sign-in page.`,
                )}
              </Text>
              <Hr className="mt-[32px] border-[#e5e5e5]" />
              <Link href={props.baseUrl} className="text-[12px] text-[#737373]">
                {productName}
              </Link>
            </Container>
          </Body>
        </Tailwind>
      </Html>
    </I18nProvider>
  );
}

export default function Preview() {
  const i18n = setupI18n({ locale: "en" });
  return <OtpEmail otp="483920" baseUrl="http://localhost:3000" i18n={i18n} />;
}
