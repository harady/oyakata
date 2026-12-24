#!/bin/bash
# Does a jump host's ssh ask, though ours has BatchMode? sshd's of this machine, on ports of their own.
set -u
W=$(mktemp -d); cd "$W"; mkdir -p "$HOME/.ssh"; U=$(id -un); ssh -V
ssh-keygen -q -t ed25519 -N '' -f hostkey; ssh-keygen -q -t ed25519 -N 'secret' -f locked; ssh-keygen -q -t ed25519 -N '' -f open
cat locked.pub open.pub > auth; chmod 600 auth
for p in 2301 2302; do printf 'Port %s\nListenAddress 127.0.0.1\nHostKey %s/hostkey\nAuthorizedKeysFile %s/auth\nPidFile none\nStrictModes no\nUsePAM no\nPasswordAuthentication no\n' $p "$W" "$W" > sshd$p; /usr/sbin/sshd -f "$W/sshd$p" -E "$W/log$p" 2>/dev/null || sudo sh -c "mkdir -p /run/sshd; /usr/sbin/sshd -f $W/sshd$p -E $W/log$p"; done
printf '#!/bin/sh\necho "ASKED: $*" >> %s/asked\nexit 1\n' "$W" > ask; chmod +x ask
k() { printf '[127.0.0.1]:%s %s\n' $1 "$(cut -d' ' -f1,2 hostkey.pub)"; }
conf() { # jumpkey targetkey knownfile
printf 'Host jump\n HostName 127.0.0.1\n Port 2301\n User %s\n IdentityFile %s/%s\n IdentitiesOnly yes\n UserKnownHostsFile %s/%s\nHost target\n HostName 127.0.0.1\n Port 2302\n User %s\n IdentityFile %s/%s\n IdentitiesOnly yes\n UserKnownHostsFile %s/known\n ProxyJump jump\n' $U "$W" $1 "$W" $3 $U "$W" $2 "$W" > conf; }
k 2301 > known; k 2302 >> known; : > none
t() { rm -f asked; s=$(date +%s); out=$(env DISPLAY=:9 SSH_ASKPASS="$W/ask" "${@:2}" timeout 40 setsid ssh -F conf -T -o BatchMode=yes -o ConnectTimeout=20 target echo REACHED </dev/null 2>&1); echo "TRY $1 | rc $? | $(( $(date +%s)-s ))s | asked: $(cat asked 2>/dev/null | tr '\n' ';' || true) | $(echo "$out" | tail -2 | tr '\n' ' ')"; }
for how in "" "SSH_ASKPASS_REQUIRE=never" "SSH_ASKPASS_REQUIRE=force"; do
conf open open known; t "all fine [$how]" $how
conf locked open known; t "jump key has a passphrase [$how]" $how
conf open open none; t "jump not known [$how]" $how
conf open locked known; t "target key has a passphrase [$how]" $how
done
