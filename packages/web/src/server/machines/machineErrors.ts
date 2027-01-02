export class MachineUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`The machine is unavailable: ${message}`, options);
    this.name = "MachineUnavailableError";
  }
}

export class MachineWaitError extends MachineUnavailableError {}

export class MachineLostError extends Error {}

export function machineFailure(error: Error): string | undefined {
  return error.cause instanceof MachineWaitError ||
    error.cause instanceof MachineLostError
    ? error.message
    : undefined;
}
