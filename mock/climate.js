// SPDX-License-Identifier: BSL-1.0
"use strict";
/*
 * More thermostats for the runtime's mock bridge: wraps its __flingportCall and answers climate.* itself.
 * ?climate=NAME picks one of STATES; perms=climate (without climate.set) makes it read-only, as Flingport does.
 * In the console: climateMock.put({current: 20}), climateMock.fail("refused"), climateMock.sent.
 */
(() => {
const q = new URLSearchParams(location.search);
const perms = (q.get("perms") ?? "climate,climate.set").split(",");
const source = (more = {}) => ({ id: "c1", name: "Demo hallway", current: 21.8, target: 22.2, low: null, high: null, min: 7.2, max: 33.3, step: 0.5,
	unit: "C", humidity: 34, mode: "heat", modes: ["off", "heat", "cool", "heat_cool"], canSet: true, readAt: Date.now(), error: null, ...more });
const none = { current: null, target: null, humidity: null, mode: null, modes: [], canSet: false, readAt: null };
const STATES = {
	heat: () => [source()],
	range: () => [source({ mode: "heat_cool", target: null, low: 20, high: 24.5 })],
	fahrenheit: () => [source({ unit: "F", current: 71, target: 72, min: 45, max: 92, step: 1 })],
	several: () => [source(), source({ id: "c2", name: "Attic with a rather long name of its own", current: 18.4, target: 19 }),
		source({ ...none, id: "c3", name: "Demo shelf", current: 20.1, humidity: 41, readAt: Date.now() })],
	off: () => [source({ mode: "off", target: null })],
	sensor: () => [source({ ...none, name: "Demo shelf", current: 20.1, humidity: 41, readAt: Date.now() })],
	unreachable: () => [source({ ...none, error: "unreachable" })],
	stale: () => [source({ error: "unreachable", canSet: false, readAt: Date.now() - 25 * 60000 })],
	old: () => [source({ readAt: Date.now() - 5 * 60000 })],
	token: () => [source({ ...none, error: "auth" })],
	reading: () => [source(none)],
	setup: () => null
};
const start = STATES[q.get("climate") || "heat"]();
const state = { configured: start !== null, sources: start || [] };
const mock = { sent: [], setups: 0, gets: 0, delay: Number(q.get("delay") || 0), error: "" };
const event = () => globalThis.__flingportEvent("climate", JSON.stringify(view()));
const view = () => ({ ...state, sources: state.sources.map((s) => ({ ...s, canSet: s.canSet && perms.includes("climate.set") })) });
mock.put = (more) => {
	Object.assign(state.sources[0], more);
	event();
};
mock.fail = (code) => {
	mock.error = code;
};
globalThis.climateMock = mock;

const methods = {
	"climate.get" () {
		if (!perms.includes("climate")) throw new Error("permission: climate");
		mock.gets++;
		return view();
	},
	async "climate.set" ({ id, ...change }) {
		if (!perms.includes("climate.set")) throw new Error("permission: climate.set");
		mock.sent.push(change);
		if (mock.delay) await new Promise((r) => setTimeout(r, mock.delay));
		if (mock.error) throw new Error(mock.error);
		const s = state.sources.find((x) => x.id === id);
		for (const k of ["target", "low", "high"]) if (k in change) s[k] = Math.min(s.max, Math.max(s.min, Math.floor(change[k] / s.step + 0.5) * s.step));
		if ("mode" in change) {
			const range = change.mode === "heat_cool";
			Object.assign(s, { mode: change.mode, target: range || change.mode === "off" ? null : 22, low: range ? 20 : null, high: range ? 24 : null });
		}
		setTimeout(event, 0);
		return view().sources.find((x) => x.id === id);
	},
	"climate.setup" () {
		mock.setups++;
		return null;
	}
};
let bridge;
Object.defineProperty(globalThis, "__flingportCall", {
	configurable: true,
	get: () => bridge,
	set (real) {
		bridge = async (method, json) => (Object.hasOwn(methods, method) ? JSON.stringify(await methods[method](JSON.parse(json))) : real(method, json));
	}
});
})();
