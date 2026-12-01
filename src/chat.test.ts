import assert from "node:assert/strict"
import test from "node:test"
import type { ChatConnection } from "./chat.ts"

test("ChatConnection documents send/subscribe/dispose", () => {
  const conn = {
    send: async (_text: string) => {},
    subscribe: (_handler: (event: unknown) => void) => () => {},
    dispose: () => {},
  } satisfies ChatConnection
  assert.equal(typeof conn.send, "function")
  assert.equal(typeof conn.subscribe, "function")
  assert.equal(typeof conn.dispose, "function")
})