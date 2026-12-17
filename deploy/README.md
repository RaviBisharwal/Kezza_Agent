# Putting Kezza on the internet

One server runs the API and the web app at one HTTPS address. A managed PostgreSQL database holds the data. After this, the app keeps working when your own computer is off.

```text
phone or browser ──HTTPS──> Caddy ──┬── /api/v1/…   API (this server only, port 8000) ──TLS──> PostgreSQL
                                    └── everything else: the web app
```

| File | Runs on | What it does |
| --- | --- | --- |
| [deploy.sh](deploy.sh) | Your computer | Tests and builds the latest commit, sends it and starts it |
| [server/setup.sh](server/setup.sh) | The server, once | Installs Caddy and Python, the firewall and security updates |
| [server/kezza.py](server/kezza.py) | The server | The `kezza` command: settings, releases, administrators, backups |

## 1. Create these first

1. **An SSH key** on your computer, if you have none: `ssh-keygen -t ed25519`. Add the contents of `~/.ssh/id_ed25519.pub` to the hosting account.
2. **A server**: Ubuntu 24.04, 1 GB of memory or more, in the same region as the database. Choose the SSH key as the sign-in method and turn on IPv6.
3. **A managed PostgreSQL database, version 16**, in the same region. Under its trusted sources, allow only the server, and your own address if you use DBeaver. Download its CA certificate and copy its connection string.
4. **DNS records** for the app's address, such as `app.kezza.co.in`: an `A` record with the server's IPv4 address and an `AAAA` record with its IPv6 address.

Never put the connection string, a password or a key in this repository or a chat. The repository is public.

## 2. Prepare the server

On your computer, with the server's address:

```bash
export KEZZA_SERVER=root@203.0.113.10
bash deploy/deploy.sh setup
scp ~/Downloads/ca-certificate.crt $KEZZA_SERVER:/root/
ssh -t $KEZZA_SERVER kezza configure
```

`kezza configure` asks for the app's address and the connection string. It creates an empty database and new secrets, which stay on the server. It shows a backup passphrase once: save it in a password manager.

## 3. Release

```bash
bash deploy/deploy.sh
```

Run the same command for every later update. It releases the latest commit, so commit first. The server backs up the database, updates it, starts the new release and goes back to the old one if the new one does not answer. `bash deploy/deploy.sh build` checks the build without sending anything.

## 4. First administrator and SMS

```bash
ssh -t $KEZZA_SERVER kezza admin provision --email you@example.com --name "'Your Name'" --super-admin
ssh -t $KEZZA_SERVER kezza admin enroll-mfa --email you@example.com
ssh -t $KEZZA_SERVER kezza sms
```

Administrators need the authenticator app to sign in. `kezza sms` asks for the MSG91 template ID and auth key. Until then nobody can sign in with a mobile number. See [SMS verification codes](../backend/README.md#sms-verification-codes) for the DLT and MSG91 setup.

## 5. Check before you share the address

Use made-up patients and your own phones, with your own computer switched off.

- [ ] The address opens over HTTPS on a phone using mobile data.
- [ ] A new number receives its code by SMS, and can join as a partner or a patient.
- [ ] A partner's QR code opens the sign-up form with the partner's code.
- [ ] A partner adds a patient and sees them in the list and the 100 coins in the wallet.
- [ ] The administrator signs in with the authenticator code and sees the referral.
- [ ] `kezza status` shows the API running and a backup less than a day old, and `kezza check-backup` passes.
- [ ] A backup restores on another computer: copy one from `/var/backups/kezza`, then follow [Backups](../backend/README.md#security-operations).
- [ ] The remaining items in [the security release checks](../docs/security-release.md) are done.

## Everyday commands

Run these on the server, or from your computer with `ssh -t $KEZZA_SERVER` in front.

| Command | Use |
| --- | --- |
| `kezza status` | What is running, and the age of the last backup |
| `kezza rollback` | Go back to the release before. Database changes stay |
| `kezza set NAME` | Change an optional setting. `kezza set ALLOW_PUBLIC_AGENT_REGISTRATION` with `false` stops people joining as partners by themselves |
| `kezza backup` | Back up now. It also runs every night at 02:30 India time and keeps 30 days |
| `journalctl -u kezza-api -n 50` | The API's latest messages |

The nightly backup is on the server and the database is not, so losing one does not lose both. Keep the database host's own daily backups on too.

## Phone apps

A build for Play Store or App Store needs the full address: `EXPO_PUBLIC_API_URL=https://app.kezza.co.in/api/v1`. The stores also ask for an app icon and a privacy policy page, which the app does not have yet. People delete their own account at the end of their profile.

## Tests

```bash
backend/.venv/bin/python -m pytest deploy/server
```

These cover the `kezza` command with the server's own commands replaced. `setup.sh`, systemd and the HTTPS certificate can only be checked on a real server, so do steps 2 to 5 there before real patients use it.
