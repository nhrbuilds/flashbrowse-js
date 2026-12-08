import assert from "node:assert/strict";
import test from "node:test";
import { checkNativePin } from "../scripts/check-native-pin.mjs";

test("accepts a pin that belongs to the wrapper release", () => {
  assert.equal(checkNativePin({ tag: "v1.8.0", wrapperVersion: "1.4.0" }, "1.4.0"), true);
});

test("refuses a pin that belongs to another wrapper release", () => {
  assert.throws(
    () => checkNativePin({ tag: "v1.8.0", wrapperVersion: "1.3.2" }, "1.4.0"),
    /meant for wrapper 1\.3\.2, not for 1\.4\.0/u,
  );
});

test("refuses a pin that records no wrapper version", () => {
  assert.throws(
    () => checkNativePin({ tag: "v1.8.0" }, "1.4.0"),
    /records no wrapper version/u,
  );
});
