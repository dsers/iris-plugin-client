import assert from "node:assert/strict"
import test from "node:test"

import { serviceNames } from "./serviceName.ts"

test("serviceNames includes router", () => {
  assert.ok(serviceNames.includes("router"))
})

test("serviceNames includes chat", () => {
  assert.ok(serviceNames.includes("chat"))
})