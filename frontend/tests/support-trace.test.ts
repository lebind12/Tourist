import { expect, test } from "vitest";
import { readTraceEvents } from "../src/admin/trace-api";

test("reads split SSE frames in order and rejects a stream without completion", async () => {
  const encode = new TextEncoder();
  const stream = (frames: string[]) => new ReadableStream<Uint8Array>({
    start(controller) {
      frames.forEach((frame) => controller.enqueue(encode.encode(frame)));
      controller.close();
    },
  });
  const events: string[] = [];
  await readTraceEvents(stream([
    'data: {"type":"start","traceId":"abc"}\n',
    '\ndata: {"type":"stage","traceId":"abc","stage":{"name":"search","status":"ok","durationMs":1,"summary":{}}}\n\n',
    'data: {"type":"done","traceId":"abc"}\n\n',
  ]), (event) => events.push(event.type));
  expect(events).toEqual(["start", "stage", "done"]);
  await expect(readTraceEvents(stream([
    'data: {"type":"start","traceId":"abc"}\n\n',
  ]), () => undefined)).rejects.toThrow();
});
