import assert from "node:assert/strict";
import test from "node:test";
import { checkNativePin, checkNativeReleaseDrift } from "../scripts/check-native-pin.mjs";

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

test("accepts a pin that is the latest native release", () => {
  assert.equal(checkNativeReleaseDrift({ tag: "v1.12.0", wrapperVersion: "1.6.0" }, "v1.12.0"), true);
});

test("refuses a pin that lags the latest native release", () => {
  assert.throws(
    () => checkNativeReleaseDrift({ tag: "v1.8.2", wrapperVersion: "1.4.1" }, "v1.11.0"),
    /pinned native release v1\.8\.2 is not the latest one \(v1\.11\.0\)/u,
  );
});

test("refuses a pin that records no tag to compare", () => {
  assert.throws(
    () => checkNativeReleaseDrift({ wrapperVersion: "1.4.1" }, "v1.11.0"),
    /records no tag/u,
  );
});
