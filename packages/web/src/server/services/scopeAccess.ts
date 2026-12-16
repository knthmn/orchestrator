import { setTimeout as wait } from "node:timers/promises";

import { err } from "neverthrow";

export class ScopeAccess {
  #readers = 0;
  #moving: Promise<undefined> | undefined;

  async use<T>(run: () => Promise<T>): Promise<T> {
    while (this.#moving) await this.#moving;
    this.#readers++;
    try {
      return await run();
    } finally {
      this.#readers--;
    }
  }

  async move<T>(run: () => Promise<T>) {
    for (let i = 0; i < 20 && this.#readers && !this.#moving; i++)
      await wait(25);
    if (this.#readers || this.#moving)
      return err({ type: "TREE_BUSY" } as const);
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#moving = promise;
    try {
      return await run();
    } finally {
      this.#moving = undefined;
      resolve(undefined);
    }
  }
}
