# Accounts

Install `accounts` on Pi Roam 1.10.0 and open **Preferences → Accounts** as owner. Enable at least one of Gmail, YouTube, Video Transcripts or Calendar separately. The overview checks local grant presence, not provider availability. Select a service for its live test. Show recent activity merges up to 50 metadata entries per installed provider in this view only, filterable by service and operation. Earlier plugins without an Overview still open normally. Direct preference pages still work without this plugin.

This is a web-only hub. It mounts optional status reporters and one reviewed plugin panel at a time through Pi's PreferenceSections registry. It has no credential store, provider calls, agent tools or new background permissions. Each service still owns its server-side checks and grants. Removing Accounts does not disconnect providers.

YouTube reports freshness of local imports rather than Google grant validity. The plugin and the three collectors are separately deployable.
