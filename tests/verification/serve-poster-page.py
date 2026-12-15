from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit,unquote
import mimetypes,json,base64,re
root=Path(__file__).resolve().parents[2];out=root/'.local/poster-page-verification';out.mkdir(parents=True,exist_ok=True)
# A new run must never reuse a completed result from an earlier build.
(out/'browser-result.json').unlink(missing_ok=True)
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  p=unquote(urlsplit(self.path).path);data=None;mime=None
  if p=='/':f=root/'tests/verification/poster-page-runner.html'
  elif p=='/checks.js':f=root/'tests/verification/poster-page-checks.js'
  elif p=='/fixture/index.html':
   data=(root/'dist/index.html').read_text().replace('src="./app.js"','src="/checks.js"').replace('<head>','<head><base href="/dist/">',1).encode();mime='text/html';f=None
  elif p.startswith('/dist/'):
   f=(root/p.lstrip('/')).resolve()
   if not f.is_relative_to(root):self.send_error(403);return
   if p=='/dist/app.js':
    # Test-only host gate: the real page logic uses isolated SDK doubles on localhost.
    source=f.read_text();assert 'const ownToy=isOwnToyAddress(location.href);' in source
    data=source.replace('const ownToy=isOwnToyAddress(location.href);','const ownToy=true;',1).encode();mime='text/javascript'
  else:self.send_error(404);return
  if data is None:
   if not f.is_file():self.send_error(404);return
   data=f.read_bytes();mime=mimetypes.guess_type(str(f))[0]or'application/octet-stream'
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',len(data));self.end_headers();self.wfile.write(data)
 def do_POST(self):
  if self.path=='/poster-evidence':
   n=int(self.headers.get('Content-Length','0'))
   if not 0<n<6000000:self.send_error(400);return
   d=json.loads(self.rfile.read(n))
   if not re.fullmatch(r'(?:victory|cycle)-[0-9]{3,4}',d.get('name','')) or not d.get('base64','').startswith('data:image/png;base64,'):self.send_error(400);return
   (out/(d['name']+'.png')).write_bytes(base64.b64decode(d['base64'].split(',',1)[1],validate=True));self.send_response(200);self.end_headers();return
  if self.path!='/result':self.send_error(404);return
  n=int(self.headers.get('Content-Length','0'))
  if not 0<n<100000:self.send_error(400);return
  d=json.loads(self.rfile.read(n));(out/'browser-result.json').write_text(json.dumps(d,ensure_ascii=False,indent=2));print(json.dumps(d,ensure_ascii=False),flush=True);self.send_response(200);self.end_headers()
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);(out/'port.txt').write_text(str(server.server_port));print('Poster test URL: http://127.0.0.1:'+str(server.server_port)+'/',flush=True);server.serve_forever()
