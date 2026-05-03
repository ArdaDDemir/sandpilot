import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPortInUseMessage } from "./port-errors.js";

test("runner port-in-use helper formats Windows and Unix recovery commands", () => {
  const message = formatPortInUseMessage(4001);

  assert.match(message, /Sandpilot runner port 4001 is already in use\./);
  assert.match(message, /Get-NetTCPConnection -LocalPort 4001/);
  assert.match(message, /Stop-Process -Id <PID> -Force/);
  assert.match(message, /lsof -i :4001/);
  assert.match(message, /kill -9 <PID>/);
});
