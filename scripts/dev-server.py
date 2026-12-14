#!/usr/bin/env python3
"""
Local preview server for the app.

Serves tizen/ on http://localhost:8080 and proxies /proxy/<host>/<path> to https://<host>/<path> for the three
Init7 hosts the app uses, so the UI, the lineup and the programme guide can be tested in a desktop browser
(a browser page may not read them across origins; the packaged app on the TV can). HLS channels with H.264
play through hls.js; multicast channels need the TV.

Works only on an Init7 connection, like the app itself.
"""
import http.server
import os
import ssl
import sys
import urllib.error
import urllib.request

PORT = int(os.environ.get("PORT", "8080"))
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "tizen"))
ALLOWED_HOSTS = {"api.tv.init7.net", "api.init7.net", "www.init7.net"}


class DevHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def do_GET(self):
        if self.path.startswith("/proxy/"):
            rest = self.path[len("/proxy/"):]
            host, _, path = rest.partition("/")
            if host not in ALLOWED_HOSTS:
                self.send_error(403, "host not allowed")
                return
            self.forward("https://%s/%s" % (host, path))
            return
        super().do_GET()

    def forward(self, url):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Init7TV-Tizen-Preview", "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=20, context=ssl.create_default_context()) as resp:
                body = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", resp.headers.get("Content-Type", "application/octet-stream"))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as e:
            self.send_response(e.code)
            self.end_headers()
        except Exception as e:  # network error, timeout
            self.send_response(502)
            self.end_headers()
            self.wfile.write(str(e).encode("utf-8"))

    def log_message(self, fmt, *args):
        sys.stdout.write("[dev-server] %s - %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(("0.0.0.0", PORT), DevHandler) as httpd:
        print("Vorschau läuft auf http://localhost:%d" % PORT)
        httpd.serve_forever()
