import assert from "node:assert/strict";
import test from "node:test";
import { checkNativePin, checkNativeReleaseDrift, newestNativeReleaseTag } from "../scripts/check-native-pin.mjs";
import { parseArguments } from "../scripts/pin-native-release.mjs";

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

test("finds the newest published release whatever order the channel lists", () => {
  assert.equal(
    newestNativeReleaseTag([
      { tag_name: "v1.9.1" },
      { tag_name: "v1.12.1" },
      { tag_name: "v1.11.0" },
      { tag_name: "v1.12.0" },
      { tag_name: "v1.10.0" },
    ]),
    "v1.12.1",
  );
});

test("ignores drafts and pre-releases, which are not released", () => {
  assert.equal(
    newestNativeReleaseTag([
      { tag_name: "v1.12.3", draft: true },
      { tag_name: "v1.12.2", prerelease: true },
      { tag_name: "v1.12.1" },
    ]),
    "v1.12.1",
  );
});

test("does not read a hotfix for an older line as the newest release", () => {
  assert.equal(newestNativeReleaseTag([{ tag_name: "v1.11.1" }, { tag_name: "v1.12.1" }]), "v1.12.1");
});

test("ignores a tag that is not vX.Y.Z when a version tag is published", () => {
  assert.equal(newestNativeReleaseTag([{ tag_name: "nightly" }, { tag_name: "v1.12.1" }]), "v1.12.1");
});

test("refuses a channel that publishes no vX.Y.Z release", () => {
  assert.throws(() => newestNativeReleaseTag([{ tag_name: "nightly" }]), /publishes no release tagged/u);
  assert.throws(() => newestNativeReleaseTag([{ tag_name: "v1.12.1", draft: true }]), /publishes no release tagged/u);
  assert.throws(() => newestNativeReleaseTag(null), /did not answer with a list/u);
});

test("refuses a pin that a release published after it left behind", () => {
  const channel = [{ tag_name: "v1.12.2" }, { tag_name: "v1.12.1" }];
  assert.throws(
    () => checkNativeReleaseDrift({ tag: "v1.12.1", wrapperVersion: "1.6.1" }, newestNativeReleaseTag(channel)),
    /pinned native release v1\.12\.1 is not the latest one \(v1\.12\.2\)/u,
  );
});

test("refuses a pin naming a release the channel has not published", () => {
  assert.throws(
    () => checkNativeReleaseDrift({ tag: "v1.13.0", wrapperVersion: "1.7.0" }, "v1.12.1"),
    /newer than every published nhrbuilds\/flashbrowse release/u,
  );
});

test("the repin command it prints is one pin:native accepts", () => {
  const refusals = [
    () => checkNativeReleaseDrift({ tag: "v1.12.1", wrapperVersion: "1.6.1" }, "v1.12.2"),
    () => checkNativeReleaseDrift({ tag: "v1.13.0", wrapperVersion: "1.7.0" }, "v1.12.1"),
    () => checkNativePin({ tag: "v1.12.2" }, "1.6.2"),
  ];
  for (const refuse of refusals) {
    let message = "";
    try {
      refuse();
    } catch (error) {
      message = error.message;
    }
    assert.notEqual(message, "", "the check refused");
    const tag = /pin:native -- (v\d+\.\d+\.\d+) --wrapper-version/u.exec(message)?.[1];
    assert.ok(tag, `the refusal names a release tag: ${message}`);
    // parseArguments is pin:native's own parser: a command it refuses is not advice.
    assert.equal(parseArguments([tag, "--wrapper-version", "1.6.2"]).tag, tag);
  }
});
