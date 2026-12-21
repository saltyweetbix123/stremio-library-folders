/* Stremio Library Folders: serves the folders interface to the Stremio window on 127.0.0.1:17641. */
;(function () {
    try {
        var http = require('http'), https = require('https'), fs = require('fs'), path = require('path');
        // Stremio's streaming server only answers pages it recognises. Let the folders page through by
        // presenting it as the server's own local address; every other website is treated as before.
        [http.Server, https.Server].forEach(function (Server) {
            var emit = Server.prototype.emit;
            Server.prototype.emit = function (type, req) {
                if (type === 'request' && req && req.headers && /^http:\/\/(127\.0\.0\.1|localhost):17641$/.test(req.headers.origin || '')) {
                    req.headers.origin = 'http://127.0.0.1:11470';
                }
                return emit.apply(this, arguments);
            };
        });
        // The interface lives outside Stremio's own folder so Stremio updates can't remove it.
        var roots = [path.join(process.env.LOCALAPPDATA || '', 'StremioLibraryFolders', 'folders-ui'), path.join(path.dirname(process.execPath), 'folders-ui')];
        var root = roots.filter(function (candidate) { return fs.existsSync(path.join(candidate, 'index.html')); })[0];
        if (!root) return;
        var PORT = 17641;
        var mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
        var server = http.createServer(function (req, res) {
            try {
                var host = req.headers.host;
                if (host !== '127.0.0.1:' + PORT && host !== 'localhost:' + PORT) { res.writeHead(403); return res.end(); }
                if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
                if (req.url === '/__folders_health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('stremio-library-folders-v1'); }
                var pathname = decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/\/+/g, '/');
                if (pathname.indexOf('\\') !== -1 || pathname.indexOf('\0') !== -1 || pathname.indexOf(':') !== -1) { res.writeHead(400); return res.end(); }
                var file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
                if (file.indexOf(root + path.sep) !== 0) { res.writeHead(403); return res.end(); }
                fs.stat(file, function (err, stat) {
                    if (err || !stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
                    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
                    if (req.method === 'HEAD') return res.end();
                    var stream = fs.createReadStream(file);
                    stream.on('error', function () { res.destroy(); });
                    stream.pipe(res);
                });
            } catch (e) { try { res.writeHead(500); res.end(); } catch (_) { /* ignore */ } }
        });
        var attempts = 0;
        server.on('error', function () { if (++attempts < 60) setTimeout(function () { server.listen(PORT, '127.0.0.1'); }, 1000); });
        server.listen(PORT, '127.0.0.1');
    } catch (e) { /* Never let the folders interface stop Stremio's own server. */ }
})();
