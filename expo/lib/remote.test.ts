import { expect, test } from "bun:test";

import { candidatePorts, cleanCode, clickToKey, pauseSeconds, SWIPE_REPEAT, swipeToKey } from "./remote-keys";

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

test("a pairing code is four digits, however it is typed", () => {
  expect(cleanCode("1234")).toBe("1234");
  expect(cleanCode(" 12 34 ")).toBe("1234");
  expect(cleanCode("123")).toBeUndefined();
  expect(cleanCode("12a4")).toBeUndefined();
});

test("the port from last time is tried first, once", () => {
  const ports = candidatePorts(49160);
  expect(ports[0]).toBe(49160);
  expect(ports.filter((port) => port === 49160)).toHaveLength(1);
  expect(candidatePorts()[0]).toBe(49152);
});

test("a finger that keeps sliding needs a longer stretch for each further step", () => {
  expect(swipeToKey(26, 0)).toBe("right");
  expect(swipeToKey(26, 0, SWIPE_REPEAT)).toBeUndefined();
  expect(swipeToKey(0, -SWIPE_REPEAT, SWIPE_REPEAT)).toBe("up");
});

test("a television that asks for a pause is asked again after it; other refusals are not retried", () => {
  expect(pauseSeconds(10, 3)).toBe(10);
  expect(pauseSeconds(undefined, 7)).toBe(3);
  expect(pauseSeconds(0, 6)).toBe(2);
  expect(pauseSeconds(300, 3)).toBeUndefined();
  expect(pauseSeconds(undefined, 2)).toBeUndefined();
  expect(pauseSeconds(undefined, 5)).toBeUndefined();
});
