import { expect, test } from "bun:test";

import { clickToKey, swipeToKey } from "./remote";

test("a swipe moves in its main direction", () => {
  expect(swipeToKey(60, 10)).toBe("right");
  expect(swipeToKey(-60, 10)).toBe("left");
  expect(swipeToKey(5, -80)).toBe("up");
  expect(swipeToKey(5, 80)).toBe("down");
});

test("a finger that barely moves is not a swipe", () => {
  expect(swipeToKey(6, 4)).toBeUndefined();
});

test("a click in the middle selects, on the ring it moves", () => {
  expect(clickToKey(100, 100, 200)).toBe("select");
  expect(clickToKey(100, 10, 200)).toBe("up");
  expect(clickToKey(100, 190, 200)).toBe("down");
  expect(clickToKey(10, 100, 200)).toBe("left");
  expect(clickToKey(190, 100, 200)).toBe("right");
});
