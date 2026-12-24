# Health Connect

A private, single-phone pipeline. **Pi is optional.** Raccoon Capture reads the Android categories you grant, uploads batches to a private HTTPS endpoint, and the receiver maintains versioned records in SQLite. An optional read-only analytics worker projects selected data to Pi. The optional contact alarm watches a timestamp, not your measurements.

This is a source preview. The portable deployment examples and configurable Android build have not been verified end to end. Don't point them at your only database. No health data, credentials, signing identities or binaries are provided.

## 1. Receiver

1. Use a private Linux host. The [systemd examples](deployment/) assume an unprivileged system user and group `capture-health`, root-managed sources under `/opt/capture` and a Python 3.14 installation with timezone data. Copy this directory there without any local builds or state. Provision Python somewhere the service can read under `ProtectHome=yes`. In `/opt/capture`, run `uv sync --locked --no-dev --python /usr/bin/python3.14`. Keep code and environment read-only to the service.
2. Create `/etc/capture` privately as root. Generate a unique token outside the repository. For a **new** installation only, from a root shell: `(umask 077; set -C; openssl rand -hex 32 > /etc/capture/upload-token)`. Transfer it to the phone privately. Never paste into chat, pass on the command line, log it or give it to the Pi user. This token authorizes both cursor reads and writes.
3. Review and install `deployment/capture-receiver.service` in `/etc/systemd/system`. Run `systemctl daemon-reload` then `systemctl enable --now capture-receiver.service`. The listener is `127.0.0.1:8786` only. If running without systemd, set `HEALTH_DB` to a protected SQLite path with a private parent directory, `HEALTH_TOKEN_FILE` to the private token file, and run `.venv/bin/python -B -m receiver.server` from this folder under the dedicated receiver account.
4. Put a **private** TLS reverse proxy in front of loopback. Preserve authorization and the full path, allow requests up to 16 MiB, use a certificate trusted by the phone, disable sensitive logging and restrict ingress to your private network. Do not publish the server to the Internet. An unauthenticated GET of `/api/telemetry/health-connect/sync-state` should return 401. Never use an authenticated request as a liveness probe: it changes the phone-contact timestamp.

## 2. Android companion

Use JDK 17, Android SDK 37 and Gradle 9.4.1. From `android/`, replace the example origin with the private HTTPS origin you control. No URL paths, embedded credentials or query strings. The origin is visible in the APK. The default unconfigured build cannot pair.

```sh
gradle -PcaptureEndpoint=https://health.example.invalid:9444/ :app:assembleDebug
```

For ongoing use build a release and sign with your own stable, private Android signing identity. Do not distribute debug builds as production updates. The app ID is `com.raccoon.capture`; Android will not install another publisher's build over yours. A changed endpoint requires fresh pairing. Do not reuse sync checkpoints against another server: use a fresh installation and baseline for a new receiver.

Check the displayed server address, save the pairing token directly in Capture, grant selected Health Connect categories and tap **Sync now**. Start small. History and background reads need separate permissions. Initial scans may take time. Enable automatic sync only when ready; Android can defer background work. Disconnect stops future transfers, not in-flight work or previously stored data. Revoke permissions separately in Health Connect. Keep private backups of the entire server state using consistent SQLite backups, including any pending WAL state.

## 3. Pi analytics (optional)

Install `health-connect/plugin` in Pi. The sample `raccoon-analysis.socket` and `raccoon-analysis@.service` use a local Unix socket and fixed projections, not arbitrary SQL. Install both system units as above, change `SocketUser` to Pi's Unix account and set `HEALTH_ZONE` in the service to your IANA home zone (default UTC). Use Python 3.14 for the worker. Enable only the socket: `systemctl enable --now raccoon-analysis.socket` after daemon reload. No alarm service is needed. The receiver writes `last-contact` beside its database by default.

See [projection details](analytics/README.md). Only use this with a trusted Pi: shell code running as Pi can invoke the socket directly. Requested data can remain in chats and reach model providers. Do not treat missing data as zero or projections as medical advice.

## 4. Contact alarm (optional)

After the first successful upload, create a separate `capture-alerts` system user and group. Install `alerts/plugin` plus `raccoon-inbox.socket`, `raccoon-inbox@.service`, `capture-silence.service` and `capture-silence.timer`. Adjust `SocketUser` and Python paths, reload systemd, then enable `raccoon-inbox.socket` and `capture-silence.timer`. The timer reads the last contact timestamp using a read-only bind mount. It does not need access to the database. The inbox displays incidents after three hours of silence and supports acknowledgment. Contact means an authenticated request, not a successful sync. Phone-local alerts operate separately.

## Wire contract

Version 3. See [validated request and response types](receiver/contracts.py), [HTTP handling](receiver/server.py) and [Android serialization](android/core/src/main/kotlin/com/raccoon/health/HealthConnectWireJson.kt). Under `/api/telemetry/health-connect/`, GET `sync-state` reads progress, POST `sync-state/baselines` and `sync-state/baselines/complete` bound a baseline, POST `batches` uploads records and explicit deletions, and POST `step-aggregates` carries source-prioritized step snapshots. Preserve request identities during retries. A partial scan is not evidence of deletion. Historical versions can outlive a change or deletion on the phone.
