import assert from "node:assert/strict"
import test from "node:test"
import type { Chat, ChatConnection } from "./chat.ts"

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

test("Chat opens and closes without a connection", () => {
  const chat = {
    open: (_options?: { draft?: string }) => {},
    close: () => {},
  } satisfies Chat
  assert.equal(typeof chat.open, "function")
  assert.equal(typeof chat.close, "function")
})
