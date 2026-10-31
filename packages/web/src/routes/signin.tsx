import { zodResolver } from "@hookform/resolvers/zod";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import { BaseContainer } from "@/components/ui/base-container";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { InputFormField } from "@/components/ui/form-fields";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { authClient } from "@/lib/authClient";
import { sharedEnv } from "@/shared-env";

const RequestSignInFormSchema = z.object({
  email: z.email(),
});

const VerifySignInFormSchema = z.object({
  otp: z.string().length(6),
});

type RequestSignInForm = z.infer<typeof RequestSignInFormSchema>;
type VerifySignInForm = z.infer<typeof VerifySignInFormSchema>;

export const Route = createFileRoute("/signin")({
  component: SignInPage,
  validateSearch: z.object({
    redirectUrl: z.string().optional(),
  }),
});

function normalizeRedirectUrl(redirectUrl: string | undefined) {
  if (!redirectUrl) {
    return null;
  }

  const origin = new URL(sharedEnv.ORIGIN).origin;
  let resolved;
  try {
    resolved = new URL(redirectUrl, origin);
  } catch {
    return null;
  }

  // A path of `//host` stays same-origin here but is protocol-relative once
  // handed to a navigation sink.
  if (resolved.origin !== origin || resolved.pathname.startsWith("//")) {
    return null;
  }

  return resolved.pathname + resolved.search + resolved.hash;
}

function SignInRequestForm({
  onSwitchToVerify,
}: {
  onSwitchToVerify: (email: string) => void;
}) {
  const { t } = useLingui();
  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailInputRef.current?.focus();
  }, []);

  const form = useForm<RequestSignInForm>({
    resolver: zodResolver(RequestSignInFormSchema, {
      error: (iss) => {
        if (iss.path?.[0] === "email") {
          return t`Please enter a valid email`;
        }
        return iss.code;
      },
    }),
    defaultValues: {
      email: "",
    },
  });

  const requestOtpMutation = useMutation({
    mutationFn: async ({ email }: RequestSignInForm) => {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });
      if (result.error) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw result.error;
      }
      return email;
    },
    onSuccess: (email) => {
      onSwitchToVerify(email);
      toast.success(t`Code sent successfully. Please check your email.`);
    },
    onError: () => {
      form.setError("email", {
        message: t`Failed to send code. Please try again later.`,
      });
      toast.error(t`Failed to send code. Please try again later.`);
    },
  });

  return (
    <form
      onSubmit={(event) => {
        void form.handleSubmit((data) => {
          requestOtpMutation.mutate(data);
        })(event);
      }}
      className="space-y-4"
    >
      <InputFormField
        control={form.control}
        name="email"
        inputRef={emailInputRef}
        label={t`Email`}
        type="email"
        autoComplete="email"
        inputMode="email"
      />
      <Button
        type="submit"
        isPending={requestOtpMutation.isPending}
        className="w-full"
      >
        <Trans>Send Sign-In Code</Trans>
      </Button>
      <Link
        to="/"
        className={buttonVariants({
          variant: "secondary",
          className: "flex w-full",
        })}
      >
        <Trans>Return to Home</Trans>
      </Link>
    </form>
  );
}

function SignInVerifyForm({
  callbackUrl,
  email,
  onSwitchToRequest,
}: {
  callbackUrl: string;
  email: string;
  onSwitchToRequest: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const otpId = useId();
  const otpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    otpInputRef.current?.focus();
  }, []);

  const form = useForm<VerifySignInForm>({
    resolver: zodResolver(VerifySignInFormSchema),
    defaultValues: {
      otp: "",
    },
  });

  const otp = useWatch({
    control: form.control,
    name: "otp",
  });

  const resendOtpMutation = useMutation({
    mutationFn: async () => {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });

      if (result.error) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw result.error;
      }
    },
    onSuccess: () => {
      toast.success(t`A new code is on its way.`);
    },
    onError: () => {
      setVerifyError(t`Failed to resend code. Please try again later.`);
      toast.error(t`Failed to resend code. Please try again later.`);
    },
  });

  const verifyOtpMutation = useMutation({
    mutationFn: async ({ otp }: VerifySignInForm) => {
      const result = await authClient.signIn.emailOtp({
        email,
        otp,
      });

      if (result.error) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw result.error;
      }
    },
    onSuccess: () => {
      setVerifyError(null);
      const urlObject = new URL(callbackUrl);
      void navigate({
        to: urlObject.pathname + urlObject.search + urlObject.hash,
      });
    },
    onError: (error: { code?: string; message?: string; status?: number }) => {
      switch (error.code) {
        case "INVALID_OTP":
          form.setValue("otp", "", {
            shouldDirty: true,
            shouldTouch: true,
          });
          setVerifyError(t`That code is not valid. Please try again.`);
          break;
        case "OTP_EXPIRED":
          setVerifyError(t`That code has expired. Request a new one.`);
          break;
        case "TOO_MANY_ATTEMPTS":
          setVerifyError(t`Too many failed attempts. Request a new code.`);
          break;
        default:
          setVerifyError(t`Failed to verify code. Please try again later.`);
      }

      otpInputRef.current?.focus();
    },
  });

  return (
    <form
      onSubmit={(event) => {
        void form.handleSubmit((data) => {
          verifyOtpMutation.mutate(data);
        })(event);
      }}
      className="space-y-2"
    >
      <Field className="my-4">
        <FieldLabel htmlFor={otpId}>
          <Trans>Verification Code</Trans>
        </FieldLabel>
        <FieldDescription id="otp-description">
          <Trans>
            Enter the 6-digit code sent to{" "}
            <span className="font-medium text-foreground">{email}</span>.
          </Trans>
        </FieldDescription>
        <Controller
          control={form.control}
          name="otp"
          render={({ field, fieldState }) => (
            <>
              <InputOTP
                ref={otpInputRef}
                value={field.value}
                onChange={(value) => {
                  field.onChange(value);
                  if (verifyError !== null) {
                    setVerifyError(null);
                  }
                }}
                id={otpId}
                maxLength={6}
                aria-invalid={fieldState.invalid || verifyError !== null}
                aria-describedby={
                  [
                    "otp-description",
                    fieldState.invalid ? "otp-field-error" : null,
                    verifyError ? "otp-verify-error" : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                containerClassName="justify-center"
                className="w-full"
              >
                <InputOTPGroup className="mx-auto">
                  <InputOTPSlot index={0} className="size-12 text-base" />
                  <InputOTPSlot index={1} className="size-12 text-base" />
                  <InputOTPSlot index={2} className="size-12 text-base" />
                  <InputOTPSlot index={3} className="size-12 text-base" />
                  <InputOTPSlot index={4} className="size-12 text-base" />
                  <InputOTPSlot index={5} className="size-12 text-base" />
                </InputOTPGroup>
              </InputOTP>
              {fieldState.invalid ? (
                <FieldError id="otp-field-error" errors={[fieldState.error]} />
              ) : null}
            </>
          )}
        />
        {verifyError ? (
          <FieldError id="otp-verify-error">{verifyError}</FieldError>
        ) : null}
      </Field>
      <Button
        type="submit"
        isPending={verifyOtpMutation.isPending}
        disabled={otp.length !== 6}
        className="w-full"
      >
        <Trans>Verify and Sign In</Trans>
      </Button>
      <Button
        type="button"
        variant="secondary"
        isPending={resendOtpMutation.isPending}
        onClick={() => {
          setVerifyError(null);
          form.reset({ otp: "" });
          otpInputRef.current?.focus();
          resendOtpMutation.mutate();
        }}
        className="w-full"
      >
        <Trans>Resend Code</Trans>
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          form.reset();
          setVerifyError(null);
          onSwitchToRequest();
        }}
        className="w-full"
      >
        <Trans>Use Another Email</Trans>
      </Button>
    </form>
  );
}

function SignInPage() {
  const navigate = useNavigate();
  const [stage, setStage] = useState<"request" | "verify">("request");
  const [emailForVerification, setEmailForVerification] = useState("");
  const { redirectUrl } = Route.useSearch();
  const validatedRedirect = normalizeRedirectUrl(redirectUrl);
  const callbackUrl = validatedRedirect
    ? `${sharedEnv.ORIGIN}${validatedRedirect}`
    : `${sharedEnv.ORIGIN}/dashboard`;

  const { data: authState, isPending } = authClient.useSession();

  useEffect(() => {
    if (isPending || !authState?.user) {
      return;
    }

    const urlObject = new URL(callbackUrl);
    void navigate({
      to: urlObject.pathname + urlObject.search + urlObject.hash,
    });
  }, [authState?.user, callbackUrl, isPending, navigate]);

  return (
    <BaseContainer className="flex min-h-svh items-center justify-center py-12">
      <div className="w-full max-w-lg space-y-4 rounded-lg border bg-card p-6">
        <h1 className="text-2xl font-semibold">
          <Trans>Welcome</Trans>
        </h1>
        <p className="text-sm text-muted-foreground">
          {stage === "request" ? (
            <Trans>Sign in with your email to receive a one-time code.</Trans>
          ) : null}
        </p>
        {stage === "request" ? (
          <SignInRequestForm
            onSwitchToVerify={(email) => {
              setEmailForVerification(email);
              setStage("verify");
            }}
          />
        ) : (
          <SignInVerifyForm
            callbackUrl={callbackUrl}
            email={emailForVerification}
            onSwitchToRequest={() => {
              setStage("request");
              setEmailForVerification("");
            }}
          />
        )}
      </div>
    </BaseContainer>
  );
}
