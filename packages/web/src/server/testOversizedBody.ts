export function oversizedBody(limit: number): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(limit));
      controller.enqueue(Uint8Array.of(1));
    },
    cancel() {
      throw new Error("Cancellation failed");
    },
  });
}
