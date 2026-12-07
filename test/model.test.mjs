// SPDX-License-Identifier: BSL-1.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { Changes, CODES, STALE_MS, codeOf, convert, fixOf, isStale, nudge, stepChange } = require("../climate-model.js");
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const heat = { id: "a", target: 22.2, low: null, high: null, min: 7.2, max: 33.3, step: 0.5, mode: "heat" };
const range = { id: "a", target: null, low: 20, high: 21, min: 7, max: 30, step: 0.5, mode: "heat_cool" };

test("a step goes to the next point of the grid", () => {
	assert.deepEqual([nudge(22.2, 1, 0.5, 7, 35), nudge(22.2, -1, 0.5, 7, 35), nudge(22.5, 1, 0.5, 7, 35), nudge(22.5, -1, 0.5, 7, 35)], [22.5, 22, 23, 22]);
	assert.deepEqual([nudge(72, 1, 1, 45, 92), nudge(33, 1, 0.5, 7.2, 33.3), nudge(7.5, -1, 0.5, 7.2, 33.3)], [73, 33.3, 7.2]);
	let v = 20;
	for (let i = 0; i < 100; i++) v = nudge(v, 1, 0.1, 7, 35);
	assert.equal(v, 30);
});

test("changes for climate.set", () => {
	assert.deepEqual(stepChange(heat, "target", 1), { target: 22.5 });
	assert.equal(stepChange({ ...heat, target: 33.3 }, "target", 1), null);
	assert.equal(stepChange({ ...heat, target: 7.2 }, "target", -1), null);
	assert.deepEqual(stepChange(range, "low", -1), { low: 19.5, high: 21 });
	assert.deepEqual(stepChange(range, "low", 1), { low: 20.5, high: 21 });
	assert.equal(stepChange({ ...range, low: 20.5 }, "low", 1), null);
	assert.equal(stepChange({ ...range, low: 20.5 }, "high", -1), null);
	assert.equal(stepChange(heat, "low", 1), null);
});

test("units and age", () => {
	assert.deepEqual([convert(20, "C", "F"), convert(68, "F", "C"), convert(20, "C", "C"), convert(null, "C", "F")], [68, 20, 20, null]);
	assert.equal(isStale({ readAt: 1000, error: null }, 1000 + STALE_MS), false);
	assert.equal(isStale({ readAt: 1000, error: null }, 1001 + STALE_MS), true);
	assert.equal(isStale({ readAt: 1000, error: "unreachable" }, 1001), true);
	assert.equal(isStale({ readAt: null, error: "unreachable" }, 1e9), false);
});

test("errors", () => {
	assert.equal(codeOf(new Error("refused")), "refused");
	assert.equal(codeOf("Error: climate.set: not_ha"), "not_ha");
	assert.equal(codeOf(new Error("permission: climate")), "");
	assert.equal(codeOf(undefined), "");
	assert.deepEqual([fixOf("auth"), fixOf("unreachable"), fixOf("something new")], ["settings", "retry", "retry"]);
});

test("quick taps: one request, the last value", async () => {
	const sent = [], done = [];
	const c = new Changes(async (id, change) => (sent.push(change), { ...heat, ...change }), (id, s, e) => done.push([s.target, e]), 20);
	for (const target of [22.5, 23, 23.5, 24]) {
		c.push("a", { target });
		assert.equal(c.over(heat).target, target);             // shown at once
		await wait(5);
	}
	assert.deepEqual(c.over({ ...heat, id: "b" }).target, 22.2);   // another thermostat is left alone
	await wait(60);
	assert.deepEqual(sent, [{ target: 24 }]);
	assert.deepEqual(done, [[24, null]]);
	assert.equal(c.over(heat), heat);
});

test("a tap while one is being sent", async () => {
	const sent = [], done = [];
	const c = new Changes(async (id, change) => {
		sent.push(change.target);
		await wait(50);
		return { ...heat, ...change };
	}, (id, s) => done.push(s.target), 5);
	c.push("a", { target: 23 });
	await wait(20);
	c.push("a", { target: 24 });
	c.push("a", { target: 25 });
	assert.equal(c.over(heat).target, 25);
	await wait(150);
	assert.deepEqual(sent, [23, 25]);
	assert.deepEqual(done, [25]);                              // the answer to 23 never flickers through
});

test("a failed change goes back, unless a newer one waits", async () => {
	const done = [];
	let fail = true;
	const c = new Changes(async (id, change) => {
		await wait(20);
		if (fail) throw new Error("refused");
		return { ...heat, ...change };
	}, (id, s, e) => done.push([s && s.target, e && e.message]), 1);
	c.push("a", { target: 23 });
	await wait(40);
	assert.deepEqual(done, [[null, "refused"]]);
	assert.equal(c.over(heat).target, 22.2);
	c.push("a", { target: 24 });
	await wait(10);
	c.push("a", { target: 25 });
	fail = false;
	await wait(80);
	assert.deepEqual(done.slice(1), [[25, null]]);
});

test("mode and target are separate, and a range ignores an old target", () => {
	const c = new Changes(() => new Promise(() => {}), () => {}, 1);
	c.push("a", { target: 23 });
	c.push("a", { mode: "cool" });
	assert.deepEqual([c.over(heat).target, c.over(heat).mode], [23, "cool"]);
	assert.equal(c.over({ ...range, mode: "heat_cool" }).target, null);
});

test("every text exists in both languages", () => {
	const en = JSON.parse(read("translations/en.json")), ru = JSON.parse(read("translations/ru.json"));
	assert.deepEqual(Object.keys(ru), Object.keys(en));
	for (const key in en) {
		assert.deepEqual((ru[key].match(/\{\w+\}/g) || []).sort(), (en[key].match(/\{\w+\}/g) || []).sort(), key);
		assert.doesNotMatch(en[key], /[а-яё]/i);
	}
	for (const code of CODES) assert.ok(`ERROR_${code.toUpperCase()}` in en, code);
	for (const [, key] of read("MMM-FlingportClimate.js").matchAll(/translate\("([A-Z_]+)"/g)) assert.ok(key in en, key);
});

test("what Flingport reads from the folder", () => {
	const p = JSON.parse(read("package.json"));
	assert.deepEqual(p.flingport, { permissions: ["climate", "climate.set"], hosts: [] });
	for (const file of ["MMM-FlingportClimate.js", "climate-model.js", "MMM-FlingportClimate.css"]) {
		assert.doesNotMatch(read(file), /https?:|fetch\(|XMLHttpRequest|WebSocket|innerHTML/, file);
	}
});
