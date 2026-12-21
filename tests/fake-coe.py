"""Stands in for Coe's server while the Mac app is tested, and writes down what the app said."""
import json, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port = int(sys.argv[1])

class Coe(BaseHTTPRequestHandler):
    def answer(self, data):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header('content-type', 'application/json')
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def note(self, size=0):
        print(json.dumps({'method': self.command, 'path': self.path, 'origin': self.headers.get('origin'), 'type': self.headers.get('content-type'), 'size': size}), flush=True)

    def do_GET(self):
        if self.path == '/coe-config.json':
            return self.answer({'server': f'http://127.0.0.1:{port}'})
        self.note()
        self.answer({'billing': True, 'quotas': {'hear': {'used': 0, 'limit': 6}}})

    def do_POST(self):
        size = len(self.rfile.read(int(self.headers.get('content-length') or 0)))
        self.note(size)
        self.answer({'heard': {'instruments': [{'name': 'strings', 'confidence': 'high'}]}})

    def log_message(self, *args):
        pass

ThreadingHTTPServer(('127.0.0.1', port), Coe).serve_forever()
