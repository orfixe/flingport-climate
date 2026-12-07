// SPDX-License-Identifier: BSL-1.0
/*
 * Opens the module in a browser without Flingport:
 *   node mock/serve.mjs PATH_TO_MM_RUNTIME      (the folder with index.html, runtime/, vendor/ and mock/ from Flingport)
 * then  http://127.0.0.1:8766/index.html?climate=range&lang=ru&dark=0      mock/climate.js has the names of the states.
 * PATH_TO_MM_RUNTIME can also be in the variable MM_RUNTIME. Local only, Node's own library only.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "MMM-FlingportClimate";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
// as the runtime's README asks of the platforms, with no host allowed
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
	+ "font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export function serve (runtime, port = 0) {
	const server = createServer(async (req, res) => {
		const url = new URL(req.url, "http://127.0.0.1");
		let path = decodeURIComponent(url.pathname), base = resolve(runtime);
		if (path === "/index.html" && !url.searchParams.has("module")) {
			url.searchParams.set("module", NAME);
			res.writeHead(302, { Location: `/index.html?${url.searchParams}` }).end();
			return;
		}
		if (path.startsWith(`/modules/${NAME}/`)) [base, path] = [HERE, path.slice(`/modules/${NAME}`.length)];
		const file = resolve(join(base, path));
		try {
			if (!file.startsWith(base + sep)) throw new Error("outside");
			let body = await readFile(file);
			if (path === "/index.html") {
				body = body.toString().replace("<body>", `<body>\n<script src="modules/${NAME}/mock/climate.js"></script>\n<script src="mock/bridge.js"></script>`);
			}
			res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store", "Content-Security-Policy": POLICY });
			res.end(body);
		} catch {
			res.writeHead(404).end();
		}
	});
	return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const runtime = process.argv[2] || process.env.MM_RUNTIME;
	if (!runtime) {
		console.error("node mock/serve.mjs PATH_TO_MM_RUNTIME");
		process.exit(2);
	}
	const server = await serve(runtime, 8766);
	console.log(`http://127.0.0.1:${server.address().port}/index.html?climate=heat`);
}
