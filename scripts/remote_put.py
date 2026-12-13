import os
import sys
import paramiko

host = os.environ.get('SSH_HOST', '10.14.35.75')
port = int(os.environ.get('SSH_PORT', '63008'))
user = os.environ.get('SSH_USER', 'root')
password = os.environ.get('SSH_PASS')
if len(sys.argv) != 3:
    print('usage: remote_put.py <local> <remote>', file=sys.stderr)
    sys.exit(2)
local, remote = sys.argv[1], sys.argv[2]
client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect(host, port=port, username=user, password=password, timeout=20, banner_timeout=20, auth_timeout=20)
sftp = client.open_sftp()
sftp.put(local, remote)
sftp.close()
client.close()
print('uploaded', remote)
