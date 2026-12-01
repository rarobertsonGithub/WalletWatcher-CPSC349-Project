// Use Node’s built-in file, HTTP, and path modules to serve the project files.
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { join } = require("node:path");

// List every public URL with its file and response type. Both home paths use
// the same entry, and paths outside this table have no file mapping.
const index = ["index.html", "text/html"];
// Ignore query parameters when matching the requested path.
const routes = new Map([
    ["/", index],
    ["/index.html", index],
    ["/analytics.html", ["analytics.html", "text/html"]],
    ["/assistant.html", ["assistant.html", "text/html"]],
    ["/styles.css", ["styles.css", "text/css"]],
    ["/wallet.js", ["wallet.js", "text/javascript"]],
]);

// Listen on the local loopback address. PORT can override the default of 3000.
const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 3000);

// Handle each request by looking up a static file and returning its contents.
const server = createServer(async (request, response) => {
    // Support GET for the file body and HEAD for the same headers without a body.
    if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end("Method not allowed");
        return;
    }

    const route = routes.get(request.url.split("?")[0]);
    if (!route) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Page not found");
        return;
    }

    // Resolve the file from the server script’s directory so serving works even
    // when Node is started from a different working directory.
    const [filename, contentType] = route;
    try {
        const content = await readFile(join(__dirname, filename));
        // Send the file’s media type and byte count for both GET and HEAD.
        response.writeHead(200, {
            "Content-Type": `${contentType}; charset=utf-8`,
            "Content-Length": content.length,
        });
        response.end(request.method === "HEAD" ? undefined : content);
    // Log the underlying file-read error and send a generic server error response.
    } catch (error) {
        console.error(`Could not read ${filename}`, error);
        response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Could not load this page");
    }
});

// Print the bound address after startup, including the actual port if PORT is 0.
server.listen(port, host, () => {
    console.log(`WalletWatcher is running at http://${host}:${server.address().port}/`);
});
