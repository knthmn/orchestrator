import { Trans } from "@lingui/react/macro";

export function NotFound() {
  return (
    <div className="flex grow flex-col items-center justify-center gap-2">
      <h1>
        <Trans>Page not found</Trans>
      </h1>
      <p>
        <Trans>The page you are looking for does not exist.</Trans>
      </p>
    </div>
  );
}
