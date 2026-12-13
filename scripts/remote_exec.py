import os
import sys
import paramiko

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

host = os.environ.get('SSH_HOST', '10.14.35.75')
port = int(os.environ.get('SSH_PORT', '63008'))
user = os.environ.get('SSH_USER', 'root')
password = os.environ.get('SSH_PASS')
if not password:
    print('SSH_PASS missing', file=sys.stderr)
    sys.exit(2)
command = sys.argv[1] if len(sys.argv) > 1 else 'hostname; uname -a'

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect(host, port=port, username=user, password=password, timeout=20, banner_timeout=20, auth_timeout=20)
stdin, stdout, stderr = client.exec_command(command, timeout=120)
out = stdout.read().decode('utf-8', 'replace')
err = stderr.read().decode('utf-8', 'replace')
code = stdout.channel.recv_exit_status()
print(out, end='')
if err:
    print('\n[stderr]\n' + err, end='', file=sys.stderr)
client.close()
sys.exit(code)
