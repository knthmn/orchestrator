try {
  const { runModelPoolTransition } =
    await import("./modelPoolTransitionCommand");
  const result = await runModelPoolTransition(process.argv.slice(2), {
    DATABASE_URL: process.env["DATABASE_URL"],
  });
  process.stdout.write(`${JSON.stringify({ status: "ok", ...result })}\n`);
} catch {
  process.stderr.write(
    `${JSON.stringify({ status: "failed", code: "MODEL_POOL_TRANSITION_FAILED" })}\n`,
  );
  process.exitCode = 1;
}
