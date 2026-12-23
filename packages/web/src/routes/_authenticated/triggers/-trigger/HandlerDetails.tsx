import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon } from "lucide-react";
import { type Ref, useState } from "react";

import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import type { TriggerDto } from "@/definitions/trigger.defn";

import { HandlerCode } from "./HandlerCode";
import { Row, Rows } from "./Rows";
import { TestPanel, type TestRequest } from "./TestPanel";

export function HandlerDetails({
  trigger,
  request,
  onRequestChange,
  testing,
  onTestingChange,
  testButtonRef,
  canTest = true,
}: {
  trigger: TriggerDto;
  canTest?: boolean;
  request: TestRequest;
  onRequestChange: (request: TestRequest) => void;
  testing: boolean;
  onTestingChange: (testing: boolean) => void;
  testButtonRef: Ref<HTMLButtonElement>;
}) {
  const signingKey = trigger.webhook?.signingSecretKey ?? null;
  const shared = trigger.secretKeys.filter((key) => key !== signingKey);
  const ownSecrets = trigger.privateSecrets.filter(
    (secret) => secret.purpose === "handler",
  );
  const hasSecrets = shared.length > 0 || ownSecrets.length > 0;
  const hasState = trigger.state !== null && trigger.state !== undefined;
  return (
    <>
      <Section
        title={<Trans>Handler</Trans>}
        action={
          canTest ? (
            <Button
              ref={testButtonRef}
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              aria-expanded={testing}
              onClick={() => {
                onTestingChange(!testing);
              }}
            >
              {testing ? <Trans>Close test</Trans> : <Trans>Test</Trans>}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <HandlerCode code={trigger.handler ?? ""} />
          {trigger.allowedHosts.length > 0 || hasSecrets || hasState ? (
            <Rows>
              {trigger.allowedHosts.length === 0 ? null : (
                <Row label={<Trans>Allowed hosts</Trans>}>
                  <span className="font-mono text-xs">
                    {trigger.allowedHosts.join(", ")}
                  </span>
                </Row>
              )}
              {hasSecrets ? (
                <Row label={<Trans>Secrets</Trans>}>
                  <ul className="space-y-1">
                    {ownSecrets.map((secret) => (
                      <li
                        key={`private-${secret.name}`}
                        className="flex flex-wrap items-baseline gap-x-2"
                      >
                        <span className="font-mono text-xs break-all">
                          {secret.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          <Trans>Private</Trans>
                        </span>
                      </li>
                    ))}
                    {shared.map((key) => (
                      <li
                        key={`shared-${key}`}
                        className="flex flex-wrap items-baseline gap-x-2"
                      >
                        <Link
                          to="/settings/secrets"
                          className="font-mono text-xs break-all underline-offset-4 hover:underline"
                        >
                          {key}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          <Trans>Shared</Trans>
                        </span>
                        {trigger.unusableKeys.includes(key) ? (
                          <span className="inline-flex min-w-0 items-center gap-1 text-xs text-attention">
                            <AlertTriangleIcon
                              aria-hidden
                              className="size-3.5 shrink-0"
                            />
                            <span className="min-w-0">
                              <Trans>
                                Runs leave it out: the agent has no access.
                              </Trans>
                            </span>
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Row>
              ) : null}
              {hasState ? (
                <Row label={<Trans>Saved state</Trans>}>
                  <code className="font-mono text-xs break-all">
                    {JSON.stringify(trigger.state)}
                  </code>
                </Row>
              ) : null}
            </Rows>
          ) : null}
        </div>
      </Section>
      {testing && canTest ? (
        <TestPanel
          trigger={trigger}
          request={request}
          onRequestChange={onRequestChange}
        />
      ) : null}
    </>
  );
}

export function useHandlerTest() {
  const [testing, setTesting] = useState(false);
  const [request, setRequest] = useState<TestRequest>("latest");
  return { testing, setTesting, request, setRequest };
}
