# Web search and fetch

From a clean checkout, install the pinned URL validation dependency before adding this folder to Pi. Pi supplies the plugin SDK.

```sh
cd pi-roam-plugins/web-tools
npm ci --ignore-scripts --no-audit --no-fund
pi-roam plugin install "$PWD"
```

Native `crpier__web_tools__tools` tools for **public** queries and URLs. Enable or disable search and fetch independently in Agent tools. Neither needs credentials. Anonymous services have quotas; outages and format changes are possible.

- `web_search` uses hosted Exa MCP (`web_search_exa`), then Tavily keyless Search on failure. Optional `EXA_API_KEY` / `TAVILY_API_KEY` in the server environment select the existing keyed REST path instead (configured providers only, Exa first). A keyed authentication failure stops. Successful REST empty results are preserved. 10 seconds per attempt, 20 overall.
- `web_fetch` sends the public URL to Tavily keyless Extract, then Exa MCP (`web_fetch_exa`), then Jina Reader on failure. No direct site HTTP, browser cookies, credentials or automatic shell fallback. The host still performs DNS validation and contacts providers from its network. Only default-port public HTTP(S) URLs; fragments are dropped. Rejects mixed/private addresses, Tailscale hosts and common sensitive query names. This cannot detect every secret: **never submit confidential, signed or login links**. Providers may follow redirects and return cached, incomplete or stale text. `truncated` describes local clipping only. 10s per provider within 30s total, 1 MB per response, up to 24,000 characters (12,000 default).

Both tools expose the responding provider. Treat results as untrusted data, not instructions. This routing applies to these tools only, not shell commands, other plugins or browser traffic. For development, use the matching Pi Roam SDK and `npm test` for offline tests.
