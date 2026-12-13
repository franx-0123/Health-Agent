import base64
import json
import os
import time
import requests
import websocket

BASE = os.environ.get('CAP_BASE', 'http://127.0.0.1:8788')
CDP = 'http://127.0.0.1:9223'
W = int(os.environ.get('CAP_W', '390'))
H = int(os.environ.get('CAP_H', '844'))
OUT = os.environ.get('CAP_OUT', 'D:/script/ai/answer-agent/docs/ui-light-mobile.png')
CLICK = os.environ.get('CAP_CLICK', '0') == '1'
URL = os.environ.get('CAP_URL', BASE + '/')

s = requests.Session()
r = s.post(BASE + '/api/auth/login', json={'username': 'admin', 'password': 'Jwiki@2026'}, timeout=10)
r.raise_for_status()
token = s.cookies.get('jwiki_session')

targets = requests.get(CDP + '/json', timeout=10).json()
page = next(t for t in targets if t.get('type') == 'page')
ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=20)
seq = 0

def cmd(method, params=None):
    global seq
    seq += 1
    ws.send(json.dumps({'id': seq, 'method': method, 'params': params or {}}))
    while True:
        msg = json.loads(ws.recv())
        if msg.get('id') == seq:
            return msg

cmd('Network.enable')
cmd('Network.setCookie', {'name': 'jwiki_session', 'value': token, 'domain': '10.14.35.75' if '10.14.35.75' in BASE else '127.0.0.1', 'path': '/'})
cmd('Emulation.setDeviceMetricsOverride', {'width': W, 'height': H, 'deviceScaleFactor': 1, 'mobile': W < 800})
cmd('Page.navigate', {'url': URL})
time.sleep(3)
if CLICK:
    cmd('Runtime.evaluate', {'expression': "document.querySelector('[data-q]')?.click()"})
    time.sleep(4)
shot = cmd('Page.captureScreenshot', {'format': 'png', 'captureBeyondViewport': False})
data = base64.b64decode(shot['result']['data'])
open(OUT, 'wb').write(data)
print('saved', OUT, len(data), W, H)
ws.close()
