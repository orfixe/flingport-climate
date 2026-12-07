// SPDX-License-Identifier: BSL-1.0
/*
 * The module in Flingport's widget runtime, in headless Chrome or Edge with a temporary profile.
 *   MM_RUNTIME=path/to/mm-runtime node --test test/browser.test.mjs
 * Without MM_RUNTIME or a browser the tests are skipped. SHOTS=folder also saves screenshots. CHROME=path picks a browser.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { serve } from "../mock/serve.mjs";

const runtime = process.env.MM_RUNTIME;
const chrome = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
const skip = !runtime ? "MM_RUNTIME is not set" : !chrome ? "no Chrome or Edge" : false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe("in the runtime", { skip }, () => {
	let server, browser, ws, profile, base, id = 0;
	const waiting = new Map(), seen = [];
	const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
		waiting.set(++id, { ok, no });
		ws.send(JSON.stringify({ id, method, params, sessionId }));
	});

	before(async () => {
		server = await serve(runtime);
		base = `http://127.0.0.1:${server.address().port}`;
		profile = mkdtempSync(join(tmpdir(), "fpc-"));
		browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions",
			"--disable-background-networking", "--disable-sync", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
		const url = await new Promise((ok, no) => {
			let text = "";
			browser.stderr.on("data", (d) => {
				const m = /DevTools listening on (ws:\S+)/.exec(text += d);
				if (m) ok(m[1]);
			});
			browser.on("exit", () => no(new Error(text)));
		});
		ws = new WebSocket(url);
		await new Promise((ok) => ws.addEventListener("open", ok));
		ws.addEventListener("message", (e) => {
			const m = JSON.parse(e.data);
			if (!m.id) return void seen.push(m);
			const w = waiting.get(m.id);
			waiting.delete(m.id);
			if (m.error) w.no(new Error(m.error.message));
			else w.ok(m.result);
		});
	});

	after(async () => {
		await send("Browser.close").catch(() => {});
		ws.close();
		server.close();
		await wait(500);
		try {
			rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
		} catch { /* the browser still holds a file */ }
	});

	/** A page of its own; every one must end without an error in the console and without an outside request. */
	async function page (params, name, use) {
		const { targetId } = await send("Target.createTarget", { url: "about:blank" });
		const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
		const s = (m, p) => send(m, p, sessionId);
		for (const d of ["Runtime", "Page", "Network"]) await s(`${d}.enable`);
		const size = (height) => s("Emulation.setDeviceMetricsOverride", { width: Number(params.width || 320), height, deviceScaleFactor: 2, mobile: false });
		await size(300);
		await s("Page.navigate", { url: params.url || `${base}/index.html?${new URLSearchParams({ module: "MMM-FlingportClimate", ...params })}` });
		const run = async (expression) => {
			const r = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
			if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
			return r.result.value;
		};
		const until = async (expression) => {
			for (const end = Date.now() + 8000; !(await run(expression)); await wait(30)) assert.ok(Date.now() < end, `waited for ${expression}`);
		};
		const key = async (k, code = k) => {
			const vk = { Tab: 9, Enter: 13, ArrowUp: 38, ArrowDown: 40 }[k];
			await s("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k === "Enter" ? "\r" : undefined });
			await s("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
		};
		await until("document.querySelector('.fpc-card') !== null");
		await wait(150);
		const text = () => run("document.querySelector('.fpc-card').innerText.replace(/\\s+/g, ' ').trim()");
		const shot = async (label = name) => {
			if (!process.env.SHOTS) return;
			mkdirSync(process.env.SHOTS, { recursive: true });
			await size(Math.min(400, Math.max(40, (await run("globalThis.__mockHeight")) || 100)));
			await wait(100);
			const { data } = await s("Page.captureScreenshot", { format: "png" });
			writeFileSync(join(process.env.SHOTS, `${label}.png`), Buffer.from(data, "base64"));
		};
		await use({ run, until, key, text, shot, s });
		const mine = seen.filter((m) => m.sessionId === sessionId);
		const errors = mine.filter((m) => m.method === "Runtime.exceptionThrown" || (m.method === "Runtime.consoleAPICalled" && m.params.type === "error"));
		assert.deepEqual(errors.map((m) => JSON.stringify(m.params)), []);
		const outside = mine.filter((m) => m.method === "Network.requestWillBeSent").map((m) => m.params.request.url).filter((u) => !u.startsWith(base) && u !== "about:blank" && !u.startsWith("data:"));
		assert.deepEqual(outside, []);
		await send("Target.closeTarget", { targetId });
	}

	const press = (row, button, times = 1) => `for (let i = 0; i < ${times}; i++) document.querySelectorAll(".fpc-row")[${row}].querySelectorAll("button")[${button}].click()`;

	it("shows the values in both languages and themes", async () => {
		await page({ climate: "heat", lang: "en", dark: 1 }, "heat-en-dark", async ({ text, shot, run }) => {
			const t = await text();
			for (const part of ["Demo hallway", "21.8°", "Humidity 34%", "Target", "22.2°"]) assert.ok(t.includes(part), `${part} in ${t}`);
			assert.ok(!t.includes("From"));
			assert.equal(await run("document.querySelector('.region').style.zoom"), "");      // it fits without shrinking
			await shot();
		});
		await page({ climate: "heat", lang: "ru", dark: 0 }, "heat-ru-light", async ({ text, shot }) => {
			const t = await text();
			for (const part of ["21,8°", "Влажность 34 %", "Цель", "22,2°"]) assert.ok(t.includes(part), `${part} in ${t}`);
			await shot();
		});
	});

	it("text is readable in both themes", async () => {
		for (const dark of [1, 0]) {
			await page({ climate: "several", dark }, "", async ({ run }) => {
				const worst = await run(`(() => {
					const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
					const bg = lum(getComputedStyle(document.body).backgroundColor);
					return Math.min(...[...document.querySelectorAll(".fpc-card *")].filter((e) => e.offsetParent && !e.children.length && e.textContent && !e.closest(".fpc-live"))
						.map((e) => { const l = lum(getComputedStyle(e).color); return (Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05); }));
				})()`);
				assert.ok(worst >= 4.5, `contrast ${worst}`);
			});
		}
	});

	it("quick taps send the last value once", async () => {
		await page({ climate: "heat", delay: 150 }, "", async ({ run, until, text }) => {
			await run(press(0, 1, 5));
			assert.ok((await text()).includes("24.5°"));                // at once
			await run("climateMock.put({ current: 21.9 })");            // a reading with the old target comes in between
			assert.ok((await text()).includes("24.5°"));
			await until("climateMock.sent.length === 1");
			await run(press(0, 0, 2));
			await until("climateMock.sent.length === 2");
			await wait(400);
			assert.deepEqual(await run("climateMock.sent"), [{ target: 24.5 }, { target: 23.5 }]);
			assert.ok((await text()).includes("23.5°"));
			assert.equal(await run("document.querySelector('.fpc-live').textContent"), "Target set to 23.5°");
		});
	});

	it("stops at the ends of the scale", async () => {
		await page({ climate: "heat" }, "", async ({ run, text }) => {
			await run(press(0, 1, 40));
			assert.ok((await text()).includes("33.3°"));
			assert.equal(await run("document.querySelectorAll('.fpc-row')[0].querySelectorAll('button')[1].getAttribute('aria-disabled')"), "true");
		});
	});

	it("low and high in heat / cool", async () => {
		await page({ climate: "range" }, "range", async ({ run, until, text, shot }) => {
			const t = await text();
			for (const part of ["From", "20°", "To", "24.5°"]) assert.ok(t.includes(part), `${part} in ${t}`);
			await shot();
			await run(press(1, 1));
			await until("climateMock.sent.length === 1");
			assert.deepEqual(await run("climateMock.sent"), [{ low: 20.5, high: 24.5 }]);
		});
	});

	it("changes the mode", async () => {
		await page({ climate: "heat" }, "", async ({ run, until, text }) => {
			await run("{ const m = document.querySelectorAll('.fpc-select')[1]; m.value = 'heat_cool'; m.dispatchEvent(new Event('change')); }");
			await until("climateMock.sent.length === 1");
			await wait(100);
			assert.deepEqual(await run("climateMock.sent"), [{ mode: "heat_cool" }]);
			assert.ok((await text()).includes("From"));
		});
	});

	it("°F, and °C from a °F thermostat", async () => {
		await page({ climate: "fahrenheit" }, "fahrenheit", async ({ run, until, text, shot }) => {
			assert.ok((await text()).includes("71°"));
			await shot();
			await run(press(0, 1));
			await until("climateMock.sent.length === 1");
			assert.deepEqual(await run("climateMock.sent"), [{ target: 73 }]);
		});
		await page({ climate: "fahrenheit", config: "{\"units\":\"C\"}" }, "", async ({ text }) => assert.ok((await text()).includes("21.7°")));
	});

	it("several thermostats: the choice is remembered", async () => {
		await page({ climate: "several", lang: "ru" }, "several", async ({ run, text, shot }) => {
			await run("{ const p = document.querySelector('.fpc-select'); p.value = 'c2'; p.dispatchEvent(new Event('change')); }");
			assert.ok((await text()).includes("18,4°"));
			await shot();
		});
		await page({ climate: "several" }, "", async ({ run, text }) => {
			assert.ok((await text()).includes("18.4°"));
			await run("{ const p = document.querySelector('.fpc-select'); p.value = 'c3'; p.dispatchEvent(new Event('change')); }");
			const t = await text();
			assert.ok(t.includes("20.1°") && !t.includes("Target"), t);
		});
	});

	it("not set up, no connection, an old reading, a refused token", async () => {
		await page({ climate: "setup" }, "setup", async ({ run, text, shot }) => {
			assert.equal(await text(), "Show the room temperature here Set up");
			await shot();
			await run("document.querySelector('.fpc-act').click()");
			assert.equal(await run("climateMock.setups"), 1);
		});
		await page({ climate: "unreachable" }, "unreachable", async ({ run, text, shot }) => {
			assert.equal(await text(), "Demo hallway No connection to the thermostat. Try again");
			await shot();
			const n = await run("climateMock.gets");
			await run("document.querySelector('.fpc-act').click()");
			assert.equal(await run("climateMock.gets"), n + 1);
		});
		await page({ climate: "stale", lang: "ru" }, "stale", async ({ text, shot, run }) => {
			assert.match(await text(), /21,8°.*Нет связи с термостатом\. Данные на .*\d\d:\d\d\. Повторить/);
			assert.equal(await run("[...document.querySelectorAll('.fpc-step')].filter((b) => b.offsetParent).length"), 0);
			await shot();
		});
		await page({ climate: "old" }, "", async ({ text }) => assert.match(await text(), /21\.8°.*As of .*\. Try again/));
		await page({ climate: "token" }, "", async ({ run, text }) => {
			assert.match(await text(), /no longer accepts the token\. Set up/);
			await run("document.querySelector('.fpc-act').click()");
			assert.equal(await run("climateMock.setups"), 1);
		});
	});

	it("read-only without climate.set, and nothing without climate", async () => {
		await page({ climate: "heat", perms: "climate" }, "read-only", async ({ run, text, shot }) => {
			const t = await text();
			assert.ok(t.includes("22.2°") && t.includes("View only") && t.includes("Heat"), t);
			assert.equal(await run("[...document.querySelectorAll('.fpc-step')].filter((b) => b.offsetParent).length"), 0);
			await shot();
		});
		await page({ climate: "heat", perms: "" }, "", async ({ text }) => assert.match(await text(), /Check its permissions/));
	});

	it("a refused change goes back and says so", async () => {
		await page({ climate: "heat" }, "refused", async ({ run, until, text, shot }) => {
			await run("climateMock.fail('refused')");
			await run(press(0, 1));
			await until("document.querySelector('.fpc-note:not([hidden])') !== null");
			const t = await text();
			assert.ok(t.includes("22.2°") && t.includes("didn't take the change"), t);
			await shot();
		});
	});

	it("works from the keyboard and keeps the focus", async () => {
		await page({ climate: "heat" }, "keyboard", async ({ run, until, key, shot }) => {
			const focus = () => run("document.activeElement.getAttribute('aria-label')");
			await key("Tab");
			assert.equal(await focus(), "Mode");
			await key("Tab");
			assert.equal(await focus(), "Lower: Target, now 22.2°");
			await key("Tab");
			await key("Enter");
			assert.equal(await focus(), "Raise: Target, now 22.5°");
			await key("ArrowUp");
			await key("ArrowDown");
			await key("ArrowDown");
			assert.equal(await focus(), "Raise: Target, now 22°");
			await shot();
			await until("climateMock.sent.length === 1");
			await wait(100);
			assert.deepEqual(await run("climateMock.sent"), [{ target: 22 }]);
			assert.equal(await focus(), "Raise: Target, now 22°");
		});
	});

	it("every control has a name", async () => {
		await page({ climate: "several" }, "", async ({ run, s }) => {
			await run("{ const p = document.querySelector('.fpc-select'); p.value = 'c1'; p.dispatchEvent(new Event('change')); }");
			const { nodes } = await s("Accessibility.getFullAXTree");
			const controls = nodes.filter((n) => !n.ignored && ["button", "combobox"].includes(n.role?.value));
			assert.equal(controls.length, 4);
			for (const c of controls) assert.ok(c.name?.value, JSON.stringify(c));
		});
	});

	it("moves nothing with animations off", async () => {
		await page({ climate: "heat", motion: 0 }, "", async ({ run }) => {
			assert.ok(["0s", "none"].includes(await run("getComputedStyle(document.querySelector('.fpc-step')).transitionDuration")));
		});
	});

	it("fits a narrow card", async () => {
		await page({ climate: "range", lang: "ru", width: 240 }, "narrow", async ({ run, shot }) => {
			assert.equal(await run("document.querySelector('.region').style.zoom"), "");
			await shot();
		});
	});

	it("in a MagicMirror, without Flingport, says what it needs", async () => {
		const files = ["climate-model.js", "MMM-FlingportClimate.js"].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
		const en = readFileSync(new URL("../translations/en.json", import.meta.url), "utf8");
		const html = `<!DOCTYPE html><body><script>const Module = { register (n, m) { Object.assign(m, { config: m.defaults, file: (f) => f, translate: (k) => (${en})[k] || k });
			m.start(); document.body.append(m.getDom()); } }; globalThis.Module = Module;</script>${files.map((f) => `<script>${f}</script>`).join("")}`;
		await page({ url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` }, "", async ({ text }) => {
			assert.equal(await text(), "This module needs Flingport: it gets the temperature from the Flingport app.");
		});
	});
});
