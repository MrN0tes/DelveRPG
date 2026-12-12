"""Wi-Fi test server for trying the game on a phone: serves www/ on port 8001 and tells the browser
never to keep an old copy, so a reload always shows the newest build."""
import functools, http.server, os, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Expires', '0')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8001
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'www')
handler = functools.partial(NoCache, directory=root)
print(f'Serving www/ on port {port} (no caching)', flush=True)
http.server.ThreadingHTTPServer(('0.0.0.0', port), handler).serve_forever()
